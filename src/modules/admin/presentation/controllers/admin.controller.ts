import {
  ResellerStatus,
  TopUpCategory,
  TopUpStatus,
  UserRole,
  WithdrawStatus,
} from '@prisma/client';
import { Request, Response } from 'express';
import { sendSuccess } from '@core/utils/api-response';
import { AdminReportStatus } from '../../domain/entities/admin-report.entity';
import { AdminUserStandingFilter } from '../../domain/entities/admin-user.entity';
import { AdminService } from '../../domain/services/admin.service';

export class AdminController {
  constructor(private readonly adminService: AdminService) {}

  listOffers = async (req: Request, res: Response): Promise<void> => {
    const rawActive = req.query.isActive as string | undefined;
    const search = req.query.search as string | undefined;
    const data = await this.adminService.listOffers({
      ...(rawActive === 'true' ? { isActive: true } : {}),
      ...(rawActive === 'false' ? { isActive: false } : {}),
      ...(search ? { search } : {}),
    });
    sendSuccess(res, {
      totalCount: data.length,
      activeCount: data.filter((o) => o.isActive).length,
      offers: data,
    });
  };

  createOffer = async (req: Request, res: Response): Promise<void> => {
    const created = await this.adminService.createOffer(req.body);
    sendSuccess(res, created, 'Offer created', 201);
  };

  updateOffer = async (req: Request, res: Response): Promise<void> => {
    const updated = await this.adminService.updateOffer(req.params.offerId, req.body);
    sendSuccess(res, updated, 'Offer updated');
  };

  deleteOffer = async (req: Request, res: Response): Promise<void> => {
    const result = await this.adminService.deleteOffer(req.params.offerId);
    sendSuccess(res, result, 'Offer deleted');
  };

  listTopUpPackages = async (req: Request, res: Response): Promise<void> => {
    const rawActive = req.query.isActive as string | undefined;
    const category = req.query.category as TopUpCategory | undefined;
    const data = await this.adminService.listTopUpPackages({
      ...(category ? { category } : {}),
      ...(rawActive === 'true' ? { isActive: true } : {}),
      ...(rawActive === 'false' ? { isActive: false } : {}),
    });
    sendSuccess(res, {
      totalCount: data.length,
      activeCount: data.filter((p) => p.isActive).length,
      categories: ['Gold', 'Silver', 'Diamond'],
      packages: data,
    });
  };

  createTopUpPackage = async (req: Request, res: Response): Promise<void> => {
    const created = await this.adminService.createTopUpPackage(req.body);
    sendSuccess(res, created, 'Top-up package created', 201);
  };

  updateTopUpPackage = async (req: Request, res: Response): Promise<void> => {
    const updated = await this.adminService.updateTopUpPackage(req.params.packageId, req.body);
    sendSuccess(res, updated, 'Top-up package updated');
  };

  deleteTopUpPackage = async (req: Request, res: Response): Promise<void> => {
    const result = await this.adminService.deleteTopUpPackage(req.params.packageId);
    sendSuccess(res, result, 'Top-up package deleted');
  };

  listPaymentMethods = async (_req: Request, res: Response): Promise<void> => {
    const methods = await this.adminService.listPaymentMethods();
    sendSuccess(res, { methods });
  };

  upsertPaymentMethod = async (req: Request, res: Response): Promise<void> => {
    const updated = await this.adminService.updatePaymentMethod(req.body);
    sendSuccess(res, updated, 'Payment method updated');
  };

  listTopUpOrders = async (req: Request, res: Response): Promise<void> => {
    const status = req.query.status as TopUpStatus | undefined;
    const search = req.query.search as string | undefined;
    const page = req.query.page ? Number(req.query.page) : undefined;
    const limit = req.query.limit ? Number(req.query.limit) : undefined;
    const result = await this.adminService.listTopUpOrders({
      ...(status ? { status } : {}),
      ...(search ? { search } : {}),
      ...(page ? { page } : {}),
      ...(limit ? { limit } : {}),
    });
    sendSuccess(res, result);
  };

  approveTopUpOrder = async (req: Request, res: Response): Promise<void> => {
    const updated = await this.adminService.approveTopUpOrder(req.params.orderId);
    sendSuccess(res, updated, 'Top-up order approved and diamonds credited');
  };

  rejectTopUpOrder = async (req: Request, res: Response): Promise<void> => {
    const updated = await this.adminService.rejectTopUpOrder(req.params.orderId, req.body?.reason);
    sendSuccess(res, updated, 'Top-up order rejected');
  };

  getWithdrawConfig = async (_req: Request, res: Response): Promise<void> => {
    const cfg = await this.adminService.getWithdrawConfig();
    sendSuccess(res, cfg);
  };

  updateWithdrawConfig = async (req: Request, res: Response): Promise<void> => {
    const cfg = await this.adminService.updateWithdrawConfig(req.body);
    sendSuccess(res, cfg, 'Withdraw conversion rate updated');
  };

  listWithdraws = async (req: Request, res: Response): Promise<void> => {
    const status = req.query.status as WithdrawStatus | undefined;
    const search = req.query.search as string | undefined;
    const page = req.query.page ? Number(req.query.page) : undefined;
    const limit = req.query.limit ? Number(req.query.limit) : undefined;
    const result = await this.adminService.listWithdraws({
      ...(status ? { status } : {}),
      ...(search ? { search } : {}),
      ...(page ? { page } : {}),
      ...(limit ? { limit } : {}),
    });
    sendSuccess(res, result);
  };

  approveWithdraw = async (req: Request, res: Response): Promise<void> => {
    const updated = await this.adminService.approveWithdraw(
      req.params.withdrawId,
      req.body?.adminNote,
    );
    sendSuccess(res, updated, 'Withdraw request approved');
  };

  payWithdraw = async (req: Request, res: Response): Promise<void> => {
    const updated = await this.adminService.payWithdraw(req.params.withdrawId, req.body?.adminNote);
    sendSuccess(res, updated, 'Withdraw request marked as paid');
  };

  rejectWithdraw = async (req: Request, res: Response): Promise<void> => {
    const updated = await this.adminService.rejectWithdraw(
      req.params.withdrawId,
      req.body?.adminNote,
    );
    sendSuccess(res, updated, 'Withdraw request rejected and beans refunded');
  };

  listResellers = async (req: Request, res: Response): Promise<void> => {
    const status = req.query.status as ResellerStatus | undefined;
    const search = req.query.search as string | undefined;
    const page = req.query.page ? Number(req.query.page) : undefined;
    const limit = req.query.limit ? Number(req.query.limit) : undefined;

    const result = await this.adminService.listResellers({
      ...(status ? { status } : {}),
      ...(search ? { search } : {}),
      ...(page ? { page } : {}),
      ...(limit ? { limit } : {}),
    });
    sendSuccess(res, result);
  };

  approveReseller = async (req: Request, res: Response): Promise<void> => {
    const updated = await this.adminService.approveReseller(
      req.params.applicationId,
      req.body?.adminNote,
    );
    sendSuccess(res, updated, 'Reseller application approved');
  };

  rejectReseller = async (req: Request, res: Response): Promise<void> => {
    const updated = await this.adminService.rejectReseller(
      req.params.applicationId,
      req.body?.adminNote,
    );
    sendSuccess(res, updated, 'Reseller application rejected');
  };

  listUsers = async (req: Request, res: Response): Promise<void> => {
    const status = req.query.status as AdminUserStandingFilter | undefined;
    const role = req.query.role as UserRole | undefined;
    const search = req.query.search as string | undefined;
    const page = req.query.page ? Number(req.query.page) : undefined;
    const limit = req.query.limit ? Number(req.query.limit) : undefined;

    const result = await this.adminService.listUsers({
      ...(status ? { status } : {}),
      ...(role ? { role } : {}),
      ...(search ? { search } : {}),
      ...(page ? { page } : {}),
      ...(limit ? { limit } : {}),
    });
    sendSuccess(res, result);
  };

  getUserDetail = async (req: Request, res: Response): Promise<void> => {
    const user = await this.adminService.getUserDetail(req.params.userId);
    sendSuccess(res, user);
  };

  banUser = async (req: Request, res: Response): Promise<void> => {
    const updated = await this.adminService.banUser(req.params.userId, req.user!.sub, req.body);
    sendSuccess(
      res,
      updated,
      updated.isBanned ? 'User permanently blocked' : 'User temporarily suspended',
    );
  };

  unbanUser = async (req: Request, res: Response): Promise<void> => {
    const updated = await this.adminService.unbanUser(req.params.userId);
    sendSuccess(res, updated, 'User block lifted');
  };

  updateUserRole = async (req: Request, res: Response): Promise<void> => {
    const updated = await this.adminService.updateUserRole(
      req.params.userId,
      req.user!.sub,
      req.body.role,
    );
    sendSuccess(res, updated, 'User role updated');
  };

  updateUserVip = async (req: Request, res: Response): Promise<void> => {
    const updated = await this.adminService.updateUserVip(req.params.userId, req.body);
    sendSuccess(res, updated, 'User VIP status updated');
  };

  updateUserWallet = async (req: Request, res: Response): Promise<void> => {
    const updated = await this.adminService.updateUserWallet(
      req.params.userId,
      req.user!.sub,
      req.body,
    );
    sendSuccess(
      res,
      updated,
      req.body.bonusId ? 'Wallet bonus sent' : 'User wallet balance updated',
    );
  };

  listReports = async (req: Request, res: Response): Promise<void> => {
    const status = req.query.status as AdminReportStatus | 'ALL' | undefined;
    const search = req.query.search as string | undefined;
    const page = req.query.page ? Number(req.query.page) : undefined;
    const limit = req.query.limit ? Number(req.query.limit) : undefined;

    const result = await this.adminService.listReports({
      ...(status ? { status } : {}),
      ...(search ? { search } : {}),
      ...(page ? { page } : {}),
      ...(limit ? { limit } : {}),
    });
    sendSuccess(res, result);
  };

  updateReportStatus = async (req: Request, res: Response): Promise<void> => {
    const updated = await this.adminService.updateReportStatus(
      req.params.reportId,
      req.body.status,
    );
    sendSuccess(res, updated, 'Report status updated');
  };

  getLegalConfig = async (_req: Request, res: Response): Promise<void> => {
    const config = await this.adminService.getLegalConfig();
    sendSuccess(res, config);
  };

  updateLegalConfig = async (req: Request, res: Response): Promise<void> => {
    const updated = await this.adminService.updateLegalConfig(req.user!.sub, req.body);
    sendSuccess(res, updated, 'Legal policies updated');
  };
}
