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
} from '../entities/message.entity';

export interface IMessageRepository {
  listConversations(userId: string): Promise<ConversationSummaryEntity[]>;
  listContacts(userId: string, query?: string, limit?: number): Promise<MessagePeerEntity[]>;
  getMessages(
    userId: string,
    peerId: string,
    page?: number,
    limit?: number,
  ): Promise<ConversationMessagesEntity>;
  sendMessage(
    userId: string,
    peerId: string,
    text: string,
    options?: SendMessageOptions,
  ): Promise<ChatMessageEntity>;
  sendMediaMessage?(
    userId: string,
    peerId: string,
    file: UploadedChatMediaFile,
    input?: SendMediaMessageInput,
  ): Promise<ChatMessageEntity>;
  markConversationRead(userId: string, conversationId: string): Promise<MarkConversationReadResult>;
  markPeerMessagesRead(userId: string, peerId: string): Promise<MarkConversationReadResult>;
  markPendingMessagesDelivered(recipientId: string): Promise<number>;
  blockPeerMessages?(userId: string, peerId: string): Promise<{ blocked: boolean }>;
  unblockPeerMessages?(userId: string, peerId: string): Promise<{ unblocked: boolean }>;
  listOffers(
    userId: string,
    filter?: 'all' | 'new',
  ): Promise<{ totalCount: number; newOfferCount: number; offers: OfferEntity[] }>;
  markOfferRead(userId: string, offerId: string): Promise<{ newOfferCount: number }>;
  markAllOffersRead(userId: string): Promise<{ newOfferCount: number }>;
  claimOffer(
    userId: string,
    offerId: string,
  ): Promise<{ offer: OfferEntity; newOfferCount: number }>;
}
