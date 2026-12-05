import { Request, Response } from 'express';
import { sendSuccess } from '@core/utils/api-response';
import { MessageService } from '../../domain/services/message.service';

export class MessageController {
  constructor(private readonly messageService: MessageService) {}

  listConversations = async (req: Request, res: Response): Promise<void> => {
    const data = await this.messageService.listConversations(req.user!.sub);
    sendSuccess(res, data);
  };

  listContacts = async (req: Request, res: Response): Promise<void> => {
    const query = typeof req.query.q === 'string' ? req.query.q : undefined;
    const limit = Number(req.query.limit ?? 30);
    const data = await this.messageService.listContacts(req.user!.sub, query, limit);
    sendSuccess(res, data);
  };

  getMessages = async (req: Request, res: Response): Promise<void> => {
    const page = Number(req.query.page ?? 1);
    const limit = Number(req.query.limit ?? 50);
    const data = await this.messageService.getMessages(
      req.user!.sub,
      req.params.peerId,
      page,
      limit,
    );
    sendSuccess(res, data);
  };

  sendMessage = async (req: Request, res: Response): Promise<void> => {
    const data = await this.messageService.sendMessage(
      req.user!.sub,
      req.params.peerId,
      req.body.text,
      {
        type: req.body.type,
        giftPayload: req.body.giftPayload,
        clientMessageId: req.body.clientMessageId,
        replyToMessageId: req.body.replyToMessageId,
      },
    );
    sendSuccess(res, data, 'Message sent', 201);
  };

  markConversationRead = async (req: Request, res: Response): Promise<void> => {
    const data = await this.messageService.markConversationRead(
      req.user!.sub,
      req.params.conversationId,
    );
    sendSuccess(res, data);
  };

  markPeerMessagesRead = async (req: Request, res: Response): Promise<void> => {
    const data = await this.messageService.markPeerMessagesRead(req.user!.sub, req.params.peerId);
    sendSuccess(res, data);
  };

  listOffers = async (req: Request, res: Response): Promise<void> => {
    const filter = req.query.filter === 'new' ? 'new' : 'all';
    const data = await this.messageService.listOffers(req.user!.sub, filter);
    sendSuccess(res, data);
  };

  markOfferRead = async (req: Request, res: Response): Promise<void> => {
    const data = await this.messageService.markOfferRead(req.user!.sub, req.params.offerId);
    sendSuccess(res, data);
  };

  markAllOffersRead = async (req: Request, res: Response): Promise<void> => {
    const data = await this.messageService.markAllOffersRead(req.user!.sub);
    sendSuccess(res, data);
  };

  claimOffer = async (req: Request, res: Response): Promise<void> => {
    const data = await this.messageService.claimOffer(req.user!.sub, req.params.offerId);
    sendSuccess(res, data, 'Offer claimed');
  };
}
