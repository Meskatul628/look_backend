export type PeerActivityStatus = 'live' | 'party' | 'busy' | 'active' | 'offline';

export interface MessagePeerEntity {
  id: string;
  displayId: string;
  name: string;
  username: string;
  avatarUrl: string | null;
  isOnline: boolean;
  activityStatus?: PeerActivityStatus;
  lastSeenAt: string | null;
  level: number;
  isVip: boolean;
}

export interface ReplyPreviewEntity {
  id: string;
  senderId: string;
  senderName: string;
  text: string;
  type: string;
}

export interface ChatMessageEntity {
  id: string;
  conversationId: string;
  senderId: string;
  recipientId: string;
  type: string;
  text: string;
  giftPayload: Record<string, unknown> | null;
  mediaUrl?: string | null;
  mediaDurationMs?: number | null;
  replyTo: ReplyPreviewEntity | null;
  isRead: boolean;
  deliveredAt: string | null;
  readAt: string | null;
  createdAt: string;
  clientMessageId?: string;
}

export interface ConversationSummaryEntity {
  conversationId: string;
  peer: MessagePeerEntity;
  lastMessage: string;
  lastMessageSenderId: string | null;
  lastMessageIsRead: boolean;
  lastMessageDeliveredAt: string | null;
  lastMessageAt: string;
  unreadCount: number;
}

export interface ConversationMessagesEntity {
  conversationId: string;
  peer: MessagePeerEntity;
  messages: ChatMessageEntity[];
  hasMore: boolean;
  isMessageBlockedByMe?: boolean;
  isMessageBlockedByPeer?: boolean;
}

export interface MarkConversationReadResult {
  markedRead: boolean;
  conversationId: string;
  updatedCount: number;
  readAt: string;
}

export interface SendMessageOptions {
  type?: 'TEXT' | 'GIFT' | 'IMAGE' | 'VIDEO' | 'AUDIO';
  giftPayload?: Record<string, unknown>;
  mediaUrl?: string;
  mediaDurationMs?: number;
  clientMessageId?: string;
  replyToMessageId?: string;
}

export interface UploadedChatMediaFile {
  buffer: Buffer;
  originalName: string;
  mimeType: string;
}

export interface SendMediaMessageInput {
  text?: string;
  durationMs?: number;
  clientMessageId?: string;
  replyToMessageId?: string;
}

export interface OfferEntity {
  id: string;
  title: string;
  description: string;
  tag: string;
  rewardText: string;
  validUntil: string;
  accentColor: string;
  isNew: boolean;
  isClaimed: boolean;
  createdAt: string;
}
