import { Router } from 'express';
import { authMiddleware } from '@core/middleware/auth.middleware';
import { enforceTotalUploadSize, uploadImage } from '@core/middleware/upload.middleware';
import { validateRequest } from '@core/middleware/validate.middleware';
import { asyncHandler } from '@core/utils/async-handler';
import { ResellerController } from '../controllers/reseller.controller';
import { resellerApplySchema } from '../validators/reseller.validator';

export function createResellerRoutes(controller: ResellerController): Router {
  const router = Router();
  router.use(authMiddleware);

  router.post(
    '/apply',
    uploadImage.fields([
      { name: 'selfie', maxCount: 1 },
      { name: 'nidFront', maxCount: 1 },
      { name: 'nidBack', maxCount: 1 },
    ]),
    enforceTotalUploadSize(),
    validateRequest({ body: resellerApplySchema }),
    asyncHandler(controller.apply),
  );
  router.get('/application/me', asyncHandler(controller.getMyApplication));

  return router;
}
