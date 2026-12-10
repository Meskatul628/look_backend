import { Router } from 'express';
import { authMiddleware } from '@core/middleware/auth.middleware';
import { enforceTotalUploadSize, uploadMedia } from '@core/middleware/upload.middleware';
import { validateRequest } from '@core/middleware/validate.middleware';
import { asyncHandler } from '@core/utils/async-handler';
import {
  mediaFeedQuerySchema,
  objectIdParamSchema,
  paginationQuerySchema,
} from '@core/validators/common.validator';
import { MediaController } from '../controllers/media.controller';
import {
  createCommentSchema,
  createPostSchema,
  updatePostSchema,
} from '../validators/media.validator';

export function createMediaRoutes(controller: MediaController): Router {
  const router = Router();
  router.use(authMiddleware);

  const postParams = objectIdParamSchema('postId');

  router.get(
    '/posts',
    validateRequest({ query: mediaFeedQuerySchema }),
    asyncHandler(controller.listPosts),
  );
  router.post(
    '/posts',
    uploadMedia.array('files', 9),
    enforceTotalUploadSize(),
    validateRequest({ body: createPostSchema }),
    asyncHandler(controller.createPost),
  );
  router.delete(
    '/posts/:postId',
    validateRequest({ params: postParams }),
    asyncHandler(controller.deletePost),
  );
  router.patch(
    '/posts/:postId',
    uploadMedia.array('files', 9),
    enforceTotalUploadSize(),
    validateRequest({ params: postParams, body: updatePostSchema }),
    asyncHandler(controller.updatePost),
  );
  router.post(
    '/posts/:postId/like',
    validateRequest({ params: postParams }),
    asyncHandler(controller.toggleLike),
  );
  router.get(
    '/posts/:postId/comments',
    validateRequest({ params: postParams, query: paginationQuerySchema }),
    asyncHandler(controller.listComments),
  );
  router.post(
    '/posts/:postId/comments',
    validateRequest({ params: postParams, body: createCommentSchema }),
    asyncHandler(controller.addComment),
  );

  return router;
}
