import { Router } from 'express';
import { authMiddleware } from '@core/middleware/auth.middleware';
import { asyncHandler } from '@core/utils/async-handler';
import { InvitationController } from '../controllers/invitation.controller';

export function createInvitationRoutes(controller: InvitationController): Router {
  const router = Router();
  router.use(authMiddleware);

  router.get('/me', asyncHandler(controller.getMyInvitation));

  return router;
}
