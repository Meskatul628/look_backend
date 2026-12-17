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
  adminResellerActionNoteSchema,
  adminWithdrawActionNoteSchema,
  banAdminUserSchema,
  createAdminOfferSchema,
  createAdminTopUpPackageSchema,
  listAdminOffersQuerySchema,
  listAdminReportsQuerySchema,
  listAdminResellersQuerySchema,
  listAdminTopUpOrdersQuerySchema,
  listAdminTopUpPackagesQuerySchema,
  listAdminUsersQuerySchema,
  listAdminWithdrawsQuerySchema,
  rejectAdminTopUpOrderSchema,
  updateAdminOfferSchema,
  updateAdminReportStatusSchema,
  updateAdminLegalConfigSchema,
  updateAdminTopUpPackageSchema,
  updateAdminUserRoleSchema,
  updateAdminUserVipSchema,
  updateAdminUserWalletSchema,
  grantAdminUserWalletBonusSchema,
  updateAdminWithdrawConfigSchema,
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
  const withdrawParams = objectIdParamSchema('withdrawId');
  const resellerParams = objectIdParamSchema('applicationId');
  const userParams = objectIdParamSchema('userId');
  const reportParams = objectIdParamSchema('reportId');

  router.use(authMiddleware, requireActiveAccount(loadAccountStatus), requireRole(UserRole.ADMIN));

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

  router.get('/withdraws/config', asyncHandler(controller.getWithdrawConfig));
  router.put(
    '/withdraws/config',
    validateRequest({ body: updateAdminWithdrawConfigSchema }),
    asyncHandler(controller.updateWithdrawConfig),
  );
  router.get(
    '/withdraws',
    validateRequest({ query: listAdminWithdrawsQuerySchema }),
    asyncHandler(controller.listWithdraws),
  );
  router.post(
    '/withdraws/:withdrawId/approve',
    validateRequest({ params: withdrawParams, body: adminWithdrawActionNoteSchema }),
    asyncHandler(controller.approveWithdraw),
  );
  router.post(
    '/withdraws/:withdrawId/pay',
    validateRequest({ params: withdrawParams, body: adminWithdrawActionNoteSchema }),
    asyncHandler(controller.payWithdraw),
  );
  router.post(
    '/withdraws/:withdrawId/reject',
    validateRequest({ params: withdrawParams, body: adminWithdrawActionNoteSchema }),
    asyncHandler(controller.rejectWithdraw),
  );

  router.get(
    '/resellers',
    validateRequest({ query: listAdminResellersQuerySchema }),
    asyncHandler(controller.listResellers),
  );
  router.post(
    '/resellers/:applicationId/approve',
    validateRequest({ params: resellerParams, body: adminResellerActionNoteSchema }),
    asyncHandler(controller.approveReseller),
  );
  router.post(
    '/resellers/:applicationId/reject',
    validateRequest({ params: resellerParams, body: adminResellerActionNoteSchema }),
    asyncHandler(controller.rejectReseller),
  );

  router.get(
    '/users',
    validateRequest({ query: listAdminUsersQuerySchema }),
    asyncHandler(controller.listUsers),
  );
  router.get(
    '/users/:userId',
    validateRequest({ params: userParams }),
    asyncHandler(controller.getUserDetail),
  );
  router.post(
    '/users/:userId/ban',
    validateRequest({ params: userParams, body: banAdminUserSchema }),
    asyncHandler(controller.banUser),
  );
  router.post(
    '/users/:userId/unban',
    validateRequest({ params: userParams }),
    asyncHandler(controller.unbanUser),
  );
  router.patch(
    '/users/:userId/role',
    validateRequest({ params: userParams, body: updateAdminUserRoleSchema }),
    asyncHandler(controller.updateUserRole),
  );
  router.patch(
    '/users/:userId/vip',
    validateRequest({ params: userParams, body: updateAdminUserVipSchema }),
    asyncHandler(controller.updateUserVip),
  );
  router.patch(
    '/users/:userId/wallet',
    validateRequest({ params: userParams, body: updateAdminUserWalletSchema }),
    asyncHandler(controller.updateUserWallet),
  );

  router.post(
    '/users/:userId/wallet/bonuses',
    validateRequest({ params: userParams, body: grantAdminUserWalletBonusSchema }),
    asyncHandler(controller.updateUserWallet),
  );

  router.get(
    '/reports',
    validateRequest({ query: listAdminReportsQuerySchema }),
    asyncHandler(controller.listReports),
  );
  router.patch(
    '/reports/:reportId/status',
    validateRequest({ params: reportParams, body: updateAdminReportStatusSchema }),
    asyncHandler(controller.updateReportStatus),
  );

  router.get('/legal', asyncHandler(controller.getLegalConfig));
  router.put(
    '/legal',
    validateRequest({ body: updateAdminLegalConfigSchema }),
    asyncHandler(controller.updateLegalConfig),
  );

  return router;
}
