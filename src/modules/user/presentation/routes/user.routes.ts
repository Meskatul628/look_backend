import { Router } from 'express';
import { z } from 'zod';
import { authMiddleware } from '@core/middleware/auth.middleware';
import { authRateLimiter } from '@core/middleware/rate-limit.middleware';
import { enforceTotalUploadSize, uploadImage } from '@core/middleware/upload.middleware';
import { validateRequest } from '@core/middleware/validate.middleware';
import { asyncHandler } from '@core/utils/async-handler';
import {
  objectIdOrMeSchema,
  objectIdParamSchema,
  paginationQuerySchema,
} from '@core/validators/common.validator';
import { UserController } from '../controllers/user.controller';
import {
  changePasswordSchema,
  reportUserSchema,
  updateCallRateSchema,
  updateProfileSchema,
} from '../validators/user.validator';

export function createUserRoutes(controller: UserController): Router {
  const router = Router();
  router.use(authMiddleware);

  const userIdParams = objectIdParamSchema('userId');
  const profileUserIdParams = z.object({ userId: objectIdOrMeSchema });

  router.get('/user/profile', asyncHandler(controller.getMyProfile));
  router.put(
    '/user/profile/update',
    uploadImage.fields([
      { name: 'avatar', maxCount: 1 },
      { name: 'cover', maxCount: 1 },
    ]),
    enforceTotalUploadSize(),
    validateRequest({ body: updateProfileSchema }),
    asyncHandler(controller.updateMyProfile),
  );
  router.put(
    '/user/change-password',
    // Guessing the current password here is the same attack as guessing it at login.
    authRateLimiter,
    validateRequest({ body: changePasswordSchema }),
    asyncHandler(controller.changePassword),
  );
  router.get('/user/blocks', asyncHandler(controller.getBlockedUsers));
  router.put(
    '/user/call-rate',
    validateRequest({ body: updateCallRateSchema }),
    asyncHandler(controller.updateCallRate),
  );

  router.get(
    '/users/:userId/profile',
    validateRequest({ params: profileUserIdParams }),
    asyncHandler(controller.getPublicProfile),
  );
  router.post(
    '/users/:userId/follow',
    validateRequest({ params: userIdParams }),
    asyncHandler(controller.toggleFollow),
  );
  router.get(
    '/users/:userId/following',
    validateRequest({ params: profileUserIdParams, query: paginationQuerySchema }),
    asyncHandler(controller.getFollowing),
  );
  router.get(
    '/users/:userId/followers',
    validateRequest({ params: profileUserIdParams, query: paginationQuerySchema }),
    asyncHandler(controller.getFollowers),
  );
  router.post(
    '/users/:userId/block',
    validateRequest({ params: userIdParams }),
    asyncHandler(controller.blockUser),
  );
  router.delete(
    '/users/:userId/block',
    validateRequest({ params: userIdParams }),
    asyncHandler(controller.unblockUser),
  );
  router.post(
    '/users/:userId/report',
    validateRequest({ params: userIdParams, body: reportUserSchema }),
    asyncHandler(controller.reportUser),
  );

  return router;
}
