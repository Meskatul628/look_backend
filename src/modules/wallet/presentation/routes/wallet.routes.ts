import { Router } from 'express';
import { z } from 'zod';
import { authMiddleware } from '@core/middleware/auth.middleware';
import { validateRequest } from '@core/middleware/validate.middleware';
import { asyncHandler } from '@core/utils/async-handler';
import { objectIdParamSchema, paginationQuerySchema } from '@core/validators/common.validator';
import { WalletController } from '../controllers/wallet.controller';
import {
  createTopUpOrderSchema,
  createWithdrawSchema,
  sendGiftSchema,
  verifyPurchaseSchema,
} from '../validators/wallet.validator';

export function createWalletRoutes(controller: WalletController): Router {
  const router = Router();
  router.use(authMiddleware);

  const orderParams = objectIdParamSchema('orderId');

  router.get('/wallet/balance', asyncHandler(controller.getBalance));
  router.get(
    '/wallet/bonuses',
    validateRequest({ query: z.object({ cursor: z.string().uuid().optional() }) }),
    asyncHandler(controller.listBonuses),
  );
  router.patch('/wallet/bonuses/read', asyncHandler(controller.markBonusRead));
  router.patch(
    '/wallet/bonuses/:bonusId/read',
    validateRequest({ params: z.object({ bonusId: z.string().uuid() }) }),
    asyncHandler(controller.markBonusRead),
  );
  router.get('/wallet/packages', asyncHandler(controller.getPackages));
  router.get('/topup/payment-methods', asyncHandler(controller.getPaymentMethods));
  router.post(
    '/wallet/verify-purchase',
    validateRequest({ body: verifyPurchaseSchema }),
    asyncHandler(controller.verifyPurchase),
  );

  router.post(
    '/topup/orders',
    validateRequest({ body: createTopUpOrderSchema }),
    asyncHandler(controller.createTopUpOrder),
  );
  router.get(
    '/topup/orders',
    validateRequest({ query: paginationQuerySchema }),
    asyncHandler(controller.listTopUpOrders),
  );
  router.get(
    '/topup/orders/:orderId',
    validateRequest({ params: orderParams }),
    asyncHandler(controller.getTopUpOrderById),
  );

  router.get('/gifts/catalog', asyncHandler(controller.getGiftCatalog));
  router.post(
    '/gifts/send',
    validateRequest({ body: sendGiftSchema }),
    asyncHandler(controller.sendGift),
  );

  router.get('/withdraw/config', asyncHandler(controller.getWithdrawConfig));
  router.post(
    '/withdraw/requests',
    validateRequest({ body: createWithdrawSchema }),
    asyncHandler(controller.createWithdrawRequest),
  );
  router.get(
    '/withdraw/requests',
    validateRequest({ query: paginationQuerySchema }),
    asyncHandler(controller.listWithdrawRequests),
  );

  router.get('/levels/me', asyncHandler(controller.getMyLevelProgress));

  return router;
}
