import { Router } from 'express';
import { z } from 'zod';
import { authMiddleware } from '@core/middleware/auth.middleware';
import { validateRequest } from '@core/middleware/validate.middleware';
import { asyncHandler } from '@core/utils/async-handler';
import { objectIdParamSchema } from '@core/validators/common.validator';
import { DiscoverController } from '../controllers/discover.controller';

const discoverQuerySchema = z
  .object({
    tab: z.enum(['all', 'party', 'pk', 'following']).optional(),
    region: z.string().trim().max(40).optional(),
    search: z.string().trim().max(100).optional(),
    page: z.coerce.number().int().min(1).optional(),
    limit: z.coerce.number().int().min(1).max(50).optional(),
    seed: z.coerce.number().int().min(0).optional(),
  })
  .passthrough();

export function createDiscoverRoutes(controller: DiscoverController): Router {
  const router = Router();
  router.use(authMiddleware);

  router.get(
    '/discover',
    validateRequest({ query: discoverQuerySchema }),
    asyncHandler(controller.discoverHosts),
  );
  router.get('/regions', asyncHandler(controller.listRegions));
  router.get(
    '/details/:hostId',
    validateRequest({ params: objectIdParamSchema('hostId') }),
    asyncHandler(controller.getHostDetails),
  );

  return router;
}
