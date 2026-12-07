import { UserRole } from '@prisma/client';
import { Router } from 'express';
import {
  AccountStatusLoader,
  authMiddleware,
  requireActiveAccount,
  requireRole,
} from '@core/middleware/auth.middleware';
import { validateRequest } from '@core/middleware/validate.middleware';
import { asyncHandler } from '@core/utils/async-handler';
import { objectIdParamSchema } from '@core/validators/common.validator';
import { AdminController } from '../controllers/admin.controller';
import {
  createAdminOfferSchema,
  createAdminTopUpPackageSchema,
  listAdminOffersQuerySchema,
  listAdminTopUpOrdersQuerySchema,
  listAdminTopUpPackagesQuerySchema,
  rejectAdminTopUpOrderSchema,
  updateAdminOfferSchema,
  updateAdminTopUpPackageSchema,
  upsertAdminPaymentMethodSchema,
} from '../validators/admin.validator';

export function createAdminRoutes(
  controller: AdminController,
  loadAccountStatus: AccountStatusLoader,
): Router {
  const router = Router();
  const offerParams = objectIdParamSchema('offerId');
  const packageParams = objectIdParamSchema('packageId');
  const orderParams = objectIdParamSchema('orderId');

  router.use(
    authMiddleware,
    requireActiveAccount(loadAccountStatus),
    requireRole(UserRole.ADMIN),
  );

  router.get(
    '/offers',
    validateRequest({ query: listAdminOffersQuerySchema }),
    asyncHandler(controller.listOffers),
  );
  router.post(
    '/offers',
    validateRequest({ body: createAdminOfferSchema }),
    asyncHandler(controller.createOffer),
  );
  router.patch(
    '/offers/:offerId',
    validateRequest({ params: offerParams, body: updateAdminOfferSchema }),
    asyncHandler(controller.updateOffer),
  );
  router.delete(
    '/offers/:offerId',
    validateRequest({ params: offerParams }),
    asyncHandler(controller.deleteOffer),
  );

  router.get(
    '/topup/packages',
    validateRequest({ query: listAdminTopUpPackagesQuerySchema }),
    asyncHandler(controller.listTopUpPackages),
  );
  router.post(
    '/topup/packages',
    validateRequest({ body: createAdminTopUpPackageSchema }),
    asyncHandler(controller.createTopUpPackage),
  );
  router.patch(
    '/topup/packages/:packageId',
    validateRequest({ params: packageParams, body: updateAdminTopUpPackageSchema }),
    asyncHandler(controller.updateTopUpPackage),
  );
  router.delete(
    '/topup/packages/:packageId',
    validateRequest({ params: packageParams }),
    asyncHandler(controller.deleteTopUpPackage),
  );

  router.get('/topup/payment-methods', asyncHandler(controller.listPaymentMethods));
  router.put(
    '/topup/payment-methods',
    validateRequest({ body: upsertAdminPaymentMethodSchema }),
    asyncHandler(controller.upsertPaymentMethod),
  );
  router.get(
    '/topup/orders',
    validateRequest({ query: listAdminTopUpOrdersQuerySchema }),
    asyncHandler(controller.listTopUpOrders),
  );
  router.post(
    '/topup/orders/:orderId/approve',
    validateRequest({ params: orderParams }),
    asyncHandler(controller.approveTopUpOrder),
  );
  router.post(
    '/topup/orders/:orderId/reject',
    validateRequest({ params: orderParams, body: rejectAdminTopUpOrderSchema }),
    asyncHandler(controller.rejectTopUpOrder),
  );

  return router;
}
