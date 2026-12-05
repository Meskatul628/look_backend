import { Router } from 'express';
import { z } from 'zod';
import { authMiddleware } from '@core/middleware/auth.middleware';
import { validateRequest } from '@core/middleware/validate.middleware';
import { asyncHandler } from '@core/utils/async-handler';
import { RankingController } from '../controllers/ranking.controller';

const rankingQuerySchema = z
  .object({
    period: z.enum(['weekly', 'monthly']).optional(),
  })
  .passthrough();

export function createRankingRoutes(controller: RankingController): Router {
  const router = Router();
  router.use(authMiddleware);

  router.get(
    '/',
    validateRequest({ query: rankingQuerySchema }),
    asyncHandler(controller.getTopRanking),
  );

  return router;
}
