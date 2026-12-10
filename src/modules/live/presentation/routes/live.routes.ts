import { Router } from 'express';
import { authMiddleware } from '@core/middleware/auth.middleware';
import { validateRequest } from '@core/middleware/validate.middleware';
import { asyncHandler } from '@core/utils/async-handler';
import { objectIdParamSchema, paginationQuerySchema } from '@core/validators/common.validator';
import { LiveController } from '../controllers/live.controller';
import {
  createRoomSchema,
  guestTargetSchema,
  multiGuestRequestSchema,
  togglePkSchema,
} from '../validators/live.validator';

export function createLiveRoutes(controller: LiveController): Router {
  const router = Router();
  router.use(authMiddleware);

  const roomParams = objectIdParamSchema('roomId');

  router.get('/config', asyncHandler(controller.getConfig));

  router.get(
    '/rooms',
    validateRequest({ query: paginationQuerySchema }),
    asyncHandler(controller.listRooms),
  );
  router.post(
    '/rooms',
    validateRequest({ body: createRoomSchema }),
    asyncHandler(controller.createRoom),
  );
  router.post(
    '/rooms/:roomId/join',
    validateRequest({ params: roomParams }),
    asyncHandler(controller.joinRoom),
  );
  router.post(
    '/rooms/:roomId/leave',
    validateRequest({ params: roomParams }),
    asyncHandler(controller.leaveRoom),
  );
  router.post(
    '/rooms/:roomId/end',
    validateRequest({ params: roomParams }),
    asyncHandler(controller.endRoom),
  );
  router.get(
    '/rooms/:roomId/token',
    validateRequest({ params: roomParams }),
    asyncHandler(controller.getToken),
  );
  router.post(
    '/rooms/:roomId/pk/toggle',
    validateRequest({ params: roomParams, body: togglePkSchema }),
    asyncHandler(controller.togglePk),
  );
  router.post(
    '/rooms/:roomId/multi-guest/request',
    validateRequest({ params: roomParams, body: multiGuestRequestSchema }),
    asyncHandler(controller.requestMultiGuest),
  );
  router.delete(
    '/rooms/:roomId/multi-guest/request',
    validateRequest({ params: roomParams }),
    asyncHandler(controller.cancelMultiGuest),
  );
  router.get(
    '/rooms/:roomId/comments',
    validateRequest({ params: roomParams }),
    asyncHandler(controller.listComments),
  );
  // Private (single) call: same seat flow as multi-guest; the host accepts it
  // with /multi-guest/approve and both leave it with /multi-guest/remove.
  router.post(
    '/rooms/:roomId/single-call/request',
    validateRequest({ params: roomParams }),
    asyncHandler(controller.requestSingleCall),
  );
  router.delete(
    '/rooms/:roomId/single-call/request',
    validateRequest({ params: roomParams }),
    asyncHandler(controller.cancelMultiGuest),
  );
  router.get(
    '/rooms/:roomId/viewers',
    validateRequest({ params: roomParams }),
    asyncHandler(controller.listViewers),
  );
  router.get(
    '/rooms/:roomId/guests',
    validateRequest({ params: roomParams }),
    asyncHandler(controller.listGuests),
  );
  router.post(
    '/rooms/:roomId/multi-guest/approve',
    validateRequest({ params: roomParams, body: guestTargetSchema }),
    asyncHandler(controller.approveMultiGuest),
  );
  router.post(
    '/rooms/:roomId/multi-guest/reject',
    validateRequest({ params: roomParams, body: guestTargetSchema }),
    asyncHandler(controller.rejectMultiGuest),
  );
  router.post(
    '/rooms/:roomId/multi-guest/remove',
    validateRequest({ params: roomParams, body: guestTargetSchema }),
    asyncHandler(controller.removeMultiGuest),
  );
  router.post(
    '/rooms/:roomId/call/start',
    validateRequest({ params: roomParams }),
    asyncHandler(controller.startPrivateCall),
  );

  return router;
}
