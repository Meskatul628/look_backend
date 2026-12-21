import { publicLevelWalletSelect, publicUserLevel } from '@core/utils/public-user-level';
import { Prisma } from '@prisma/client';
import { BadRequestError } from '@core/errors/app-error';
import {
  ChatMessageEntity,
  MessagePeerEntity,
  PeerActivityStatus,
  ReplyPreviewEntity,
} from '../../domain/entities/message.entity';

export const OBJECT_ID_REGEX = /^[a-fA-F0-9]{24}$/;

export function assertObjectId(id: string, label: string): string {
  const trimmed = id.trim();
  if (!OBJECT_ID_REGEX.test(trimmed)) {
    throw new BadRequestError(`Invalid ${label}`);
  }
  return trimmed;
}

export const PEER_SELECT = {
  id: true,
  displayId: true,
  name: true,
  username: true,
  avatarUrl: true,
  isOnline: true,
  lastSeenAt: true,
  level: true,
  wallet: publicLevelWalletSelect,
  isVip: true,
} as const;

export interface RawPeerUser {
  id: string;
  displayId: string;
  name: string;
  username: string;
  avatarUrl: string | null;
  isOnline: boolean;
  lastSeenAt: Date | null;
  level: number;
  wallet?: { diamonds: number } | null;
  isVip: boolean;
}

export function toPeerEntity(
  user: RawPeerUser,
  isOnlineOverride = false,
  liveActivity?: 'live' | 'party' | 'busy',
): MessagePeerEntity {
  const isOnline = isOnlineOverride || user.isOnline;
  const activityStatus: PeerActivityStatus =
    liveActivity ?? (isOnline ? 'active' : 'offline');
  return {
    id: user.id,
    displayId: user.displayId,
    name: user.name,
    username: user.username,
    avatarUrl: user.avatarUrl,
    isOnline,
    activityStatus,
    lastSeenAt: user.lastSeenAt ? user.lastSeenAt.toISOString() : null,
    level: publicUserLevel(user),
    isVip: user.isVip,
  };
}

export function parseReplyTo(raw: Prisma.JsonValue | null | undefined): ReplyPreviewEntity | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  if (typeof obj.id !== 'string' || typeof obj.text !== 'string') return null;
  return {
    id: obj.id,
    senderId: typeof obj.senderId === 'string' ? obj.senderId : '',
    senderName: typeof obj.senderName === 'string' ? obj.senderName : 'User',
    text: obj.text,
    type: typeof obj.type === 'string' ? obj.type : 'TEXT',
  };
}

export function toChatMessageEntity(
  msg: {
    id: string;
    conversationId: string;
    senderId: string;
    type: string;
    text: string;
    giftPayload: Prisma.JsonValue | null;
    mediaUrl?: string | null;
    mediaDurationMs?: number | null;
    replyTo?: Prisma.JsonValue | null;
    isRead: boolean;
    deliveredAt: Date | null;
    readAt: Date | null;
    createdAt: Date;
  },
  recipientId: string,
  clientMessageId?: string,
): ChatMessageEntity {
  return {
    id: msg.id,
    conversationId: msg.conversationId,
    senderId: msg.senderId,
    recipientId,
    type: msg.type,
    text: msg.text,
    giftPayload:
      msg.giftPayload && typeof msg.giftPayload === 'object' && !Array.isArray(msg.giftPayload)
        ? (msg.giftPayload as Record<string, unknown>)
        : null,
    mediaUrl: msg.mediaUrl ?? null,
    mediaDurationMs: msg.mediaDurationMs ?? null,
    replyTo: parseReplyTo(msg.replyTo),
    isRead: msg.isRead,
    deliveredAt: msg.deliveredAt ? msg.deliveredAt.toISOString() : null,
    readAt: msg.readAt ? msg.readAt.toISOString() : null,
    createdAt: msg.createdAt.toISOString(),
    ...(clientMessageId ? { clientMessageId } : {}),
  };
}
