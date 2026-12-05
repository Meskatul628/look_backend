import { SendMessageOptions } from '../entities/message.entity';
import { IMessageRepository } from '../repositories/message.repository';

export class MessageService {
  constructor(private readonly messageRepo: IMessageRepository) {}

  listConversations(userId: string) {
    return this.messageRepo.listConversations(userId);
  }

  listContacts(userId: string, query?: string, limit = 30) {
    return this.messageRepo.listContacts(userId, query, limit);
  }

  getMessages(userId: string, peerId: string, page = 1, limit = 50) {
    return this.messageRepo.getMessages(userId, peerId, page, limit);
  }

  sendMessage(userId: string, peerId: string, text: string, options?: SendMessageOptions) {
    return this.messageRepo.sendMessage(userId, peerId, text, options);
  }

  markConversationRead(userId: string, conversationId: string) {
    return this.messageRepo.markConversationRead(userId, conversationId);
  }

  markPeerMessagesRead(userId: string, peerId: string) {
    return this.messageRepo.markPeerMessagesRead(userId, peerId);
  }

  markPendingMessagesDelivered(recipientId: string) {
    return this.messageRepo.markPendingMessagesDelivered(recipientId);
  }

  listOffers(userId: string, filter: 'all' | 'new' = 'all') {
    return this.messageRepo.listOffers(userId, filter);
  }

  markOfferRead(userId: string, offerId: string) {
    return this.messageRepo.markOfferRead(userId, offerId);
  }

  markAllOffersRead(userId: string) {
    return this.messageRepo.markAllOffersRead(userId);
  }

  claimOffer(userId: string, offerId: string) {
    return this.messageRepo.claimOffer(userId, offerId);
  }
}
