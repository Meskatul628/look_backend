import { Prisma, PrismaClient } from '@prisma/client';
import { BadRequestError, ForbiddenError, NotFoundError } from '@core/errors/app-error';
import { IPresenceTracker } from '@core/interfaces/presence-tracker';
import { IRealtimePublisher } from '@core/interfaces/realtime-publisher';
import { IStorageProvider } from '@core/interfaces/storage-provider';
import { isBlockedBetween } from '@core/utils/user-block';
import {
  ChatMessageEntity,
  ConversationMessagesEntity,
  ConversationSummaryEntity,
  MarkConversationReadResult,
  MessagePeerEntity,
  OfferEntity,
  SendMediaMessageInput,
  SendMessageOptions,
  UploadedChatMediaFile,
} from '../../domain/entities/message.entity';
import { IMessageRepository } from '../../domain/repositories/message.repository';
import {
  assertObjectId,
  PEER_SELECT,
  toChatMessageEntity,
  toPeerEntity,
} from '../mappers/message.mapper';
import { PrismaMessageDeliveryHelper } from './prisma-message-delivery.helper';
import { PrismaOfferHelper } from './prisma-offer.helper';

export class PrismaMessageRepository implements IMessageRepository {
  private readonly offers: PrismaOfferHelper;
  private readonly delivery: PrismaMessageDeliveryHelper;

  constructor(
    protected readonly prisma: PrismaClient,
    protected readonly realtime: IRealtimePublisher,
    protected readonly presence: IPresenceTracker,
    protected readonly storage?: IStorageProvider,
  ) {
    this.offers = new PrismaOfferHelper(prisma);
    this.delivery = new PrismaMessageDeliveryHelper(prisma, realtime, presence);
  }

  async listConversations(userId: string): Promise<ConversationSummaryEntity[]> {
    assertObjectId(userId, 'userId');

    const [conversations, blocks] = await Promise.all([
      this.prisma.conversation.findMany({
        where: { participantIds: { has: userId } },
        orderBy: { lastMessageAt: 'desc' },
        take: 100,
      }),
      this.prisma.userBlock
        ? this.prisma.userBlock.findMany({
            where: { OR: [{ blockerId: userId }, { blockedUserId: userId }] },
            select: { blockerId: true, blockedUserId: true },
          })
        : Promise.resolve([]),
    ]);
    if (conversations.length === 0) return [];

    const blockedIds = new Set<string>();
    for (const b of blocks) {
      if (b.blockerId !== userId) blockedIds.add(b.blockerId);
      if (b.blockedUserId !== userId) blockedIds.add(b.blockedUserId);
    }

    const visibleConversations = conversations.filter((c) => {
      const peerId = c.participantIds.find((id) => id !== userId);
      return Boolean(peerId && !blockedIds.has(peerId));
    });
    if (visibleConversations.length === 0) return [];

    const peerIds = Array.from(
      new Set(
        visibleConversations
          .map((c) => c.participantIds.find((id) => id !== userId))
          .filter((id): id is string => Boolean(id)),
      ),
    );
    const convIds = visibleConversations.map((c) => c.id);

    const [peers, unreadMessages, latestOutgoingMessages, activityMap] = await Promise.all([
      this.prisma.user.findMany({ where: { id: { in: peerIds } }, select: PEER_SELECT }),
      this.prisma.chatMessage.findMany({
        where: { conversationId: { in: convIds }, senderId: { not: userId }, isRead: false },
        select: { conversationId: true },
      }),
      this.prisma.chatMessage.findMany({
        where: { conversationId: { in: convIds }, senderId: userId },
        orderBy: { createdAt: 'desc' },
        select: { conversationId: true, isRead: true, deliveredAt: true },
      }),
      this.getPeerActivityStatuses(peerIds),
    ]);

    const peerMap = new Map(peers.map((p) => [p.id, p]));
    const unreadCountMap = new Map<string, number>();
    for (const msg of unreadMessages) {
      unreadCountMap.set(msg.conversationId, (unreadCountMap.get(msg.conversationId) ?? 0) + 1);
    }

    const latestOutgoingMap = new Map<string, { isRead: boolean; deliveredAt: Date | null }>();
    for (const msg of latestOutgoingMessages) {
      if (!latestOutgoingMap.has(msg.conversationId)) {
        latestOutgoingMap.set(msg.conversationId, {
          isRead: msg.isRead,
          deliveredAt: msg.deliveredAt,
        });
      }
    }

    const results: ConversationSummaryEntity[] = [];
    for (const conv of visibleConversations) {
      const peerId = conv.participantIds.find((id) => id !== userId);
      if (!peerId) continue;
      const peer = peerMap.get(peerId);
      if (!peer) continue;

      const lastOutgoing = latestOutgoingMap.get(conv.id);
      const isLastMine = conv.lastMessageSenderId === userId;

      results.push({
        conversationId: conv.id,
        peer: toPeerEntity(peer, this.presence.isUserOnline(peer.id), activityMap.get(peer.id)),
        lastMessage: conv.lastMessage,
        lastMessageSenderId: conv.lastMessageSenderId ?? null,
        lastMessageIsRead: isLastMine ? Boolean(lastOutgoing?.isRead) : true,
        lastMessageDeliveredAt:
          isLastMine && lastOutgoing?.deliveredAt ? lastOutgoing.deliveredAt.toISOString() : null,
        lastMessageAt: conv.lastMessageAt.toISOString(),
        unreadCount: unreadCountMap.get(conv.id) ?? 0,
      });
    }

    return results;
  }

  async listContacts(userId: string, query?: string, limit = 30): Promise<MessagePeerEntity[]> {
    assertObjectId(userId, 'userId');
    const safeLimit = Math.min(Math.max(limit, 1), 50);

    const blocks = await this.prisma.userBlock.findMany({
      where: { OR: [{ blockerId: userId }, { blockedUserId: userId }] },
      select: { blockerId: true, blockedUserId: true },
    });

    const excludedIds = new Set<string>([userId]);
    for (const b of blocks) {
      excludedIds.add(b.blockerId);
      excludedIds.add(b.blockedUserId);
    }

    const search = query?.trim();
    const where: Prisma.UserWhereInput = {
      id: { notIn: Array.from(excludedIds) },
      isVerified: true,
      ...(search
        ? {
            OR: [
              { name: { contains: search, mode: 'insensitive' } },
              { username: { contains: search, mode: 'insensitive' } },
              { displayId: { contains: search, mode: 'insensitive' } },
            ],
          }
        : {}),
    };

    const users = await this.prisma.user.findMany({
      where,
      orderBy: [{ isOnline: 'desc' }, { lastSeenAt: 'desc' }, { createdAt: 'desc' }],
      take: safeLimit,
      select: PEER_SELECT,
    });

    const activityMap = await this.getPeerActivityStatuses(users.map((u) => u.id));
    return users.map((u) =>
      toPeerEntity(u, this.presence.isUserOnline(u.id), activityMap.get(u.id)),
    );
  }

  async getMessages(
    userId: string,
    peerId: string,
    page = 1,
    limit = 50,
  ): Promise<ConversationMessagesEntity> {
    assertObjectId(userId, 'userId');
    assertObjectId(peerId, 'peerId');

    const peer = await this.prisma.user.findUnique({ where: { id: peerId }, select: PEER_SELECT });
    if (!peer) throw new NotFoundError('User not found');

    if (this.prisma.userBlock && (await isBlockedBetween(this.prisma, userId, peerId))) {
      throw new ForbiddenError('Messaging is unavailable for this user');
    }

    const [conversation, msgBlocks, activityMap] = await Promise.all([
      this.prisma.conversation.findFirst({
        where: { AND: [{ participantIds: { has: userId } }, { participantIds: { has: peerId } }] },
      }),
      this.prisma.messageBlock?.findMany({
        where: {
          OR: [
            { blockerId: userId, blockedUserId: peerId },
            { blockerId: peerId, blockedUserId: userId },
          ],
        },
        select: { blockerId: true },
      }) ?? Promise.resolve([]),
      this.getPeerActivityStatuses([peerId]),
    ]);

    const isMessageBlockedByMe = msgBlocks.some((b) => b.blockerId === userId);
    const isMessageBlockedByPeer = msgBlocks.some((b) => b.blockerId === peerId);

    if (!conversation) {
      return {
        conversationId: '',
        peer: toPeerEntity(peer, this.presence.isUserOnline(peer.id), activityMap.get(peer.id)),
        messages: [],
        hasMore: false,
        isMessageBlockedByMe,
        isMessageBlockedByPeer,
      };
    }

    const safePage = Math.max(page, 1);
    const safeLimit = Math.min(Math.max(limit, 1), 100);
    const rawMessages = await this.prisma.chatMessage.findMany({
      where: { conversationId: conversation.id },
      orderBy: { createdAt: 'desc' },
      skip: (safePage - 1) * safeLimit,
      take: safeLimit + 1,
    });

    const hasMore = rawMessages.length > safeLimit;
    const sliced = hasMore ? rawMessages.slice(0, safeLimit) : rawMessages;
    sliced.reverse();

    return {
      conversationId: conversation.id,
      peer: toPeerEntity(peer, this.presence.isUserOnline(peer.id), activityMap.get(peer.id)),
      messages: sliced.map((m) => toChatMessageEntity(m, m.senderId === userId ? peerId : userId)),
      hasMore,
      isMessageBlockedByMe,
      isMessageBlockedByPeer,
    };
  }

  sendMessage(
    userId: string,
    peerId: string,
    text: string,
    options?: SendMessageOptions,
  ): Promise<ChatMessageEntity> {
    return this.delivery.sendMessage(userId, peerId, text, options);
  }

  async sendMediaMessage(
    userId: string,
    peerId: string,
    file: UploadedChatMediaFile,
    input?: SendMediaMessageInput,
  ): Promise<ChatMessageEntity> {
    if (!this.storage) {
      throw new Error('Storage provider is not configured for chat media');
    }
    const mime = file.mimeType.toLowerCase();
    const type: 'IMAGE' | 'VIDEO' | 'AUDIO' = mime.startsWith('video/')
      ? 'VIDEO'
      : mime.startsWith('audio/')
        ? 'AUDIO'
        : 'IMAGE';
    const defaultLabel =
      type === 'VIDEO' ? '🎬 Video' : type === 'AUDIO' ? '🎤 Voice message' : '📷 Photo';
    const text = input?.text?.trim() || defaultLabel;

    const stored = await this.storage.saveFile({
      buffer: file.buffer,
      originalName: file.originalName,
      mimeType: file.mimeType,
      folder: 'chat',
    });

    return this.delivery.sendMessage(userId, peerId, text, {
      type,
      mediaUrl: stored.url,
      ...(typeof input?.durationMs === 'number' ? { mediaDurationMs: input.durationMs } : {}),
      ...(input?.clientMessageId ? { clientMessageId: input.clientMessageId } : {}),
      ...(input?.replyToMessageId ? { replyToMessageId: input.replyToMessageId } : {}),
    });
  }

  markConversationRead(
    userId: string,
    conversationId: string,
  ): Promise<MarkConversationReadResult> {
    return this.delivery.markConversationRead(userId, conversationId);
  }

  markPeerMessagesRead(userId: string, peerId: string): Promise<MarkConversationReadResult> {
    return this.delivery.markPeerMessagesRead(userId, peerId);
  }

  markPendingMessagesDelivered(recipientId: string): Promise<number> {
    return this.delivery.markPendingMessagesDelivered(recipientId);
  }

  listOffers(
    userId: string,
    filter: 'all' | 'new' = 'all',
  ): Promise<{ totalCount: number; newOfferCount: number; offers: OfferEntity[] }> {
    return this.offers.listOffers(userId, filter);
  }

  markOfferRead(userId: string, offerId: string): Promise<{ newOfferCount: number }> {
    return this.offers.markOfferRead(userId, offerId);
  }

  markAllOffersRead(userId: string): Promise<{ newOfferCount: number }> {
    return this.offers.markAllOffersRead(userId);
  }

  claimOffer(
    userId: string,
    offerId: string,
  ): Promise<{ offer: OfferEntity; newOfferCount: number }> {
    return this.offers.claimOffer(userId, offerId);
  }

  async blockPeerMessages(userId: string, peerId: string): Promise<{ blocked: boolean }> {
    assertObjectId(userId, 'userId');
    assertObjectId(peerId, 'peerId');
    if (userId === peerId) {
      throw new BadRequestError('You cannot block yourself');
    }
    const peer = await this.prisma.user.findUnique({ where: { id: peerId }, select: { id: true } });
    if (!peer) throw new NotFoundError('User not found');

    await this.prisma.messageBlock.upsert({
      where: { blockerId_blockedUserId: { blockerId: userId, blockedUserId: peerId } },
      create: { blockerId: userId, blockedUserId: peerId },
      update: {},
    });
    return { blocked: true };
  }

  async unblockPeerMessages(userId: string, peerId: string): Promise<{ unblocked: boolean }> {
    assertObjectId(userId, 'userId');
    assertObjectId(peerId, 'peerId');
    await this.prisma.messageBlock.deleteMany({
      where: { blockerId: userId, blockedUserId: peerId },
    });
    return { unblocked: true };
  }

  private async getPeerActivityStatuses(
    userIds: string[],
  ): Promise<Map<string, 'live' | 'party' | 'busy'>> {
    const map = new Map<string, 'live' | 'party' | 'busy'>();
    if (userIds.length === 0) return map;

    const [hostOrCallRooms, guestEntries] = await Promise.all([
      this.prisma.liveRoom.findMany({
        where: {
          status: 'LIVE',
          OR: [
            { hostId: { in: userIds } },
            { privateCallUserId: { in: userIds } },
          ],
        },
        select: { id: true, hostId: true, mode: true, privateCallUserId: true },
      }),
      this.prisma.multiGuestRequest.findMany({
        where: {
          userId: { in: userIds },
          status: 'APPROVED',
          kind: { in: ['MULTI', 'PK'] },
        },
        select: { userId: true, roomId: true },
      }),
    ]);

    const guestRoomIds = [...new Set(guestEntries.map((g) => g.roomId))];
    const guestRooms =
      guestRoomIds.length > 0
        ? await this.prisma.liveRoom.findMany({
            where: { id: { in: guestRoomIds }, status: 'LIVE' },
            select: { id: true, mode: true },
          })
        : [];
    const guestRoomMode = new Map(guestRooms.map((r) => [r.id, r.mode]));

    const assign = (uid: string, status: 'live' | 'party' | 'busy') => {
      const rank = { busy: 3, party: 2, live: 1 } as const;
      const cur = map.get(uid);
      if (!cur || rank[status] > rank[cur]) {
        map.set(uid, status);
      }
    };

    for (const room of hostOrCallRooms) {
      if (room.privateCallUserId) {
        if (userIds.includes(room.hostId)) assign(room.hostId, 'busy');
        if (userIds.includes(room.privateCallUserId)) {
          assign(room.privateCallUserId, 'busy');
        }
      } else if (userIds.includes(room.hostId)) {
        assign(room.hostId, room.mode === 'party' ? 'party' : 'live');
      }
    }

    for (const g of guestEntries) {
      const mode = guestRoomMode.get(g.roomId);
      if (!mode) continue;
      assign(g.userId, mode === 'party' ? 'party' : 'live');
    }

    return map;
  }
}
