import { Router } from 'express';
import { authMiddleware } from '@core/middleware/auth.middleware';
import { enforceTotalUploadSize, uploadChatMedia } from '@core/middleware/upload.middleware';
import { validateRequest } from '@core/middleware/validate.middleware';
import { asyncHandler } from '@core/utils/async-handler';
import {
  messageContactsQuerySchema,
  objectIdParamSchema,
  offersListQuerySchema,
  paginationQuerySchema,
} from '@core/validators/common.validator';
import { MessageController } from '../controllers/message.controller';
import { sendMediaMessageSchema, sendMessageSchema } from '../validators/message.validator';

export function createMessageRoutes(controller: MessageController): Router {
  const router = Router();
  router.use(authMiddleware);

  const peerParams = objectIdParamSchema('peerId');
  const conversationParams = objectIdParamSchema('conversationId');
  const offerParams = objectIdParamSchema('offerId');

  router.get(
    '/messages/contacts',
    validateRequest({ query: messageContactsQuerySchema }),
    asyncHandler(controller.listContacts),
  );
  router.get('/messages/conversations', asyncHandler(controller.listConversations));
  router.get(
    '/messages/conversations/:peerId/messages',
    validateRequest({ params: peerParams, query: paginationQuerySchema }),
    asyncHandler(controller.getMessages),
  );
  router.post(
    '/messages/conversations/:peerId/messages',
    validateRequest({ params: peerParams, body: sendMessageSchema }),
    asyncHandler(controller.sendMessage),
  );
  router.post(
    '/messages/conversations/:peerId/media',
    uploadChatMedia.single('file'),
    enforceTotalUploadSize(),
    validateRequest({ params: peerParams, body: sendMediaMessageSchema }),
    asyncHandler(controller.sendMediaMessage),
  );
  router.post(
    '/messages/conversations/:conversationId/read',
    validateRequest({ params: conversationParams }),
    asyncHandler(controller.markConversationRead),
  );
  router.post(
    '/messages/conversations/by-peer/:peerId/read',
    validateRequest({ params: peerParams }),
    asyncHandler(controller.markPeerMessagesRead),
  );
  router.post(
    '/messages/blocks/:peerId',
    validateRequest({ params: peerParams }),
    asyncHandler(controller.blockPeerMessages),
  );
  router.delete(
    '/messages/blocks/:peerId',
    validateRequest({ params: peerParams }),
    asyncHandler(controller.unblockPeerMessages),
  );

  router.get(
    '/offers',
    validateRequest({ query: offersListQuerySchema }),
    asyncHandler(controller.listOffers),
  );
  router.post('/offers/read-all', asyncHandler(controller.markAllOffersRead));
  router.post(
    '/offers/:offerId/read',
    validateRequest({ params: offerParams }),
    asyncHandler(controller.markOfferRead),
  );
  router.post(
    '/offers/:offerId/claim',
    validateRequest({ params: offerParams }),
    asyncHandler(controller.claimOffer),
  );

  return router;
}
