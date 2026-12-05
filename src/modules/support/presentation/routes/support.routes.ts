import { Router } from 'express';
import { authMiddleware } from '@core/middleware/auth.middleware';
import { validateRequest } from '@core/middleware/validate.middleware';
import { asyncHandler } from '@core/utils/async-handler';
import { SupportController } from '../controllers/support.controller';
import { createTicketSchema } from '../validators/support.validator';

export function createSupportRoutes(controller: SupportController): Router {
  const router = Router();
  router.use(authMiddleware);

  router.post(
    '/tickets',
    validateRequest({ body: createTicketSchema }),
    asyncHandler(controller.createTicket),
  );

  return router;
}
