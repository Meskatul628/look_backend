import { publicLevelWalletSelect, publicUserLevel } from '@core/utils/public-user-level';
import { Prisma, PrismaClient } from '@prisma/client';
import { BadRequestError, ForbiddenError, NotFoundError } from '@core/errors/app-error';
import { IPresenceTracker } from '@core/interfaces/presence-tracker';
import { IRealtimePublisher } from '@core/interfaces/realtime-publisher';
import { SocketEvents } from '@core/socket/socket-events';
import {
  ChatMessageEntity,
  MarkConversationReadResult,
  SendMessageOptions,
} from '../../domain/entities/message.entity';
import { assertObjectId, OBJECT_ID_REGEX, toChatMessageEntity } from '../mappers/message.mapper';

export class PrismaMessageDeliveryHelper {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly realtime: IRealtimePublisher,
    private readonly presence: IPresenceTracker,
  ) {}

  async sendMessage(
    userId: string,
    peerId: string,
    text: string,
    options?: SendMessageOptions,
  ): Promise<ChatMessageEntity> {
    assertObjectId(userId, 'userId');
    assertObjectId(peerId, 'peerId');

    if (userId === peerId) throw new BadRequestError('You cannot message yourself');
    const trimmedText = text.trim();
    if (!trimmedText) throw new BadRequestError('Message text cannot be empty');

    const [sender, peer, userBlock, messageBlock] = await Promise.all([
      this.prisma.user.findUnique({
        where: { id: userId },
        select: { id: true, name: true, avatarUrl: true, level: true, wallet: publicLevelWalletSelect },
      }),
      this.prisma.user.findUnique({
        where: { id: peerId },
        select: { id: true, name: true, isOnline: true },
      }),
      this.prisma.userBlock.findFirst({
        where: {
          OR: [
            { blockerId: userId, blockedUserId: peerId },
            { blockerId: peerId, blockedUserId: userId },
          ],
        },
      }),
      this.prisma.messageBlock?.findFirst({
        where: {
          OR: [
            { blockerId: userId, blockedUserId: peerId },
            { blockerId: peerId, blockedUserId: userId },
          ],
        },
      }) ?? Promise.resolve(null),
    ]);

    if (!sender || !peer) throw new NotFoundError('Recipient user not found');
    if (userBlock || messageBlock) {
      throw new ForbiddenError('Messaging is unavailable for this user');
    }

    const replyToMessageId =
      options?.replyToMessageId && OBJECT_ID_REGEX.test(options.replyToMessageId.trim())
        ? options.replyToMessageId.trim()
        : null;

    const now = new Date();
    const deliveredAt = this.presence.isUserOnline(peerId) ? now : null;
    const giftPayload = options?.giftPayload
      ? (options.giftPayload as Prisma.InputJsonValue)
      : null;

    const created = await this.prisma.$transaction(async (tx) => {
      let conversation = await tx.conversation.findFirst({
        where: { AND: [{ participantIds: { has: userId } }, { participantIds: { has: peerId } }] },
      });

      conversation = !conversation
        ? await tx.conversation.create({
            data: {
              participantIds: [userId, peerId],
              lastMessage: trimmedText,
              lastMessageSenderId: userId,
              lastMessageAt: now,
            },
          })
        : await tx.conversation.update({
            where: { id: conversation.id },
            data: { lastMessage: trimmedText, lastMessageSenderId: userId, lastMessageAt: now },
          });

      let resolvedReplyTo: Prisma.InputJsonValue | null = null;
      let resolvedReplyId: string | null = null;
      if (replyToMessageId) {
        const targetMsg = await tx.chatMessage.findUnique({
          where: { id: replyToMessageId },
          select: { id: true, conversationId: true, senderId: true, text: true, type: true },
        });
        if (targetMsg && targetMsg.conversationId === conversation.id) {
          resolvedReplyId = targetMsg.id;
          resolvedReplyTo = {
            id: targetMsg.id,
            senderId: targetMsg.senderId,
            senderName: targetMsg.senderId === userId ? sender.name : peer.name,
            text: targetMsg.text,
            type: targetMsg.type,
          } as unknown as Prisma.InputJsonValue;
        }
      }

      return tx.chatMessage.create({
        data: {
          conversationId: conversation.id,
          senderId: userId,
          type: options?.type ?? 'TEXT',
          text: trimmedText,
          giftPayload,
          mediaUrl: options?.mediaUrl ?? null,
          mediaDurationMs: options?.mediaDurationMs ?? null,
          replyToMessageId: resolvedReplyId,
          replyTo: resolvedReplyTo,
          isRead: false,
          deliveredAt,
          readAt: null,
          createdAt: now,
        },
      });
    });

    const entity = toChatMessageEntity(created, peerId, options?.clientMessageId);
    this.realtime.emitToUsers([peerId, userId], SocketEvents.CHAT_NEW_MESSAGE, {
      ...entity,
      senderName: sender.name,
      senderAvatar: sender.avatarUrl,
      senderLevel: publicUserLevel(sender),
    });
    return entity;
  }

  async markConversationRead(
    userId: string,
    conversationId: string,
  ): Promise<MarkConversationReadResult> {
    assertObjectId(userId, 'userId');
    assertObjectId(conversationId, 'conversationId');

    const conversation = await this.prisma.conversation.findUnique({
      where: { id: conversationId },
    });
    if (!conversation || !conversation.participantIds.includes(userId)) {
      throw new NotFoundError('Conversation not found');
    }

    const peerId = conversation.participantIds.find((id) => id !== userId) ?? '';
    const unreadMessages = await this.prisma.chatMessage.findMany({
      where: { conversationId, senderId: { not: userId }, isRead: false },
      select: { id: true },
    });

    const now = new Date();
    if (unreadMessages.length === 0) {
      return { markedRead: true, conversationId, updatedCount: 0, readAt: now.toISOString() };
    }

    const messageIds = unreadMessages.map((m) => m.id);
    await Promise.all([
      this.prisma.chatMessage.updateMany({
        where: {
          id: { in: messageIds },
          OR: [{ deliveredAt: null }, { deliveredAt: { isSet: false } }],
        },
        data: { isRead: true, readAt: now, deliveredAt: now },
      }),
      this.prisma.chatMessage.updateMany({
        where: { id: { in: messageIds }, deliveredAt: { isSet: true, not: null } },
        data: { isRead: true, readAt: now },
      }),
    ]);

    if (peerId) {
      this.realtime.emitToUsers([peerId, userId], SocketEvents.CHAT_MESSAGES_READ, {
        conversationId,
        readerId: userId,
        peerId,
        messageIds,
        readAt: now.toISOString(),
      });
    }

    return {
      markedRead: true,
      conversationId,
      updatedCount: messageIds.length,
      readAt: now.toISOString(),
    };
  }

  async markPeerMessagesRead(userId: string, peerId: string): Promise<MarkConversationReadResult> {
    assertObjectId(userId, 'userId');
    assertObjectId(peerId, 'peerId');

    const conversation = await this.prisma.conversation.findFirst({
      where: { AND: [{ participantIds: { has: userId } }, { participantIds: { has: peerId } }] },
    });
    if (!conversation) {
      return {
        markedRead: true,
        conversationId: '',
        updatedCount: 0,
        readAt: new Date().toISOString(),
      };
    }
    return this.markConversationRead(userId, conversation.id);
  }

  async markPendingMessagesDelivered(recipientId: string): Promise<number> {
    assertObjectId(recipientId, 'recipientId');
    const conversations = await this.prisma.conversation.findMany({
      where: { participantIds: { has: recipientId } },
      select: { id: true },
    });
    if (conversations.length === 0) return 0;

    const pending = await this.prisma.chatMessage.findMany({
      where: {
        conversationId: { in: conversations.map((c) => c.id) },
        senderId: { not: recipientId },
        isRead: false,
        OR: [{ deliveredAt: null }, { deliveredAt: { isSet: false } }],
      },
      select: { id: true, conversationId: true, senderId: true },
    });
    if (pending.length === 0) return 0;

    const now = new Date();
    await this.prisma.chatMessage.updateMany({
      where: { id: { in: pending.map((m) => m.id) } },
      data: { deliveredAt: now },
    });

    const bySenderConv = new Map<
      string,
      { senderId: string; conversationId: string; messageIds: string[] }
    >();
    for (const m of pending) {
      const key = `${m.senderId}:${m.conversationId}`;
      const bucket = bySenderConv.get(key) ?? {
        senderId: m.senderId,
        conversationId: m.conversationId,
        messageIds: [],
      };
      bucket.messageIds.push(m.id);
      bySenderConv.set(key, bucket);
    }

    for (const item of bySenderConv.values()) {
      this.realtime.emitToUser(item.senderId, SocketEvents.CHAT_DELIVERED, {
        conversationId: item.conversationId,
        recipientId,
        messageIds: item.messageIds,
        deliveredAt: now.toISOString(),
      });
    }

    return pending.length;
  }
}
