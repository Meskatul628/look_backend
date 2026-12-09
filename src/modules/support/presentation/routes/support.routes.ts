import { Router } from 'express';
import { authMiddleware } from '@core/middleware/auth.middleware';
import { enforceTotalUploadSize, uploadImage } from '@core/middleware/upload.middleware';
import { validateRequest } from '@core/middleware/validate.middleware';
import { asyncHandler } from '@core/utils/async-handler';
import { SupportController } from '../controllers/support.controller';
import { createTicketSchema } from '../validators/support.validator';

export const MAX_SUPPORT_IMAGES = 5;

export function createSupportRoutes(controller: SupportController): Router {
  const router = Router();

  router.get('/legal', asyncHandler(controller.getLegalConfig));

  router.use(authMiddleware);

  router.post(
    '/tickets',
    uploadImage.array('images', MAX_SUPPORT_IMAGES),
    enforceTotalUploadSize(),
    validateRequest({ body: createTicketSchema }),
    asyncHandler(controller.createTicket),
  );

  return router;
}
