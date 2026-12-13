import { UserRole } from '@prisma/client';
import { LegalConfigEntity, UpdateLegalConfigInput } from '@modules/support/domain/legal-defaults';
import {
  AdminOfferEntity,
  CreateAdminOfferInput,
  ListAdminOffersFilter,
  UpdateAdminOfferInput,
} from '../entities/admin-offer.entity';
import {
  AdminTopUpPackageEntity,
  CreateAdminTopUpPackageInput,
  ListAdminTopUpPackagesFilter,
  UpdateAdminTopUpPackageInput,
} from '../entities/admin-topup-package.entity';
import {
  AdminPaymentMethodConfigEntity,
  AdminTopUpOrderEntity,
  ListAdminTopUpOrdersFilter,
  ListAdminTopUpOrdersResult,
  UpsertAdminPaymentMethodInput,
} from '../entities/admin-topup-payment.entity';
import {
  AdminResellerApplicationEntity,
  ListAdminResellersFilter,
  ListAdminResellersResult,
} from '../entities/admin-reseller.entity';
import {
  AdminReportEntity,
  AdminReportStatus,
  ListAdminReportsFilter,
  ListAdminReportsResult,
} from '../entities/admin-report.entity';
import {
  AdminUserEntity,
  BanAdminUserInput,
  ListAdminUsersFilter,
  ListAdminUsersResult,
  UpdateAdminUserVipInput,
  UpdateAdminUserWalletInput,
} from '../entities/admin-user.entity';
import {
  AdminWithdrawConfigEntity,
  AdminWithdrawRequestEntity,
  ListAdminWithdrawsFilter,
  ListAdminWithdrawsResult,
  UpdateAdminWithdrawConfigInput,
} from '../entities/admin-withdraw.entity';

export interface IAdminRepository {
  listOffers(filter?: ListAdminOffersFilter): Promise<AdminOfferEntity[]>;
  createOffer(input: CreateAdminOfferInput): Promise<AdminOfferEntity>;
  updateOffer(offerId: string, input: UpdateAdminOfferInput): Promise<AdminOfferEntity>;
  deleteOffer(offerId: string): Promise<{ deleted: boolean; offerId: string }>;

  listTopUpPackages(filter?: ListAdminTopUpPackagesFilter): Promise<AdminTopUpPackageEntity[]>;
  createTopUpPackage(input: CreateAdminTopUpPackageInput): Promise<AdminTopUpPackageEntity>;
  updateTopUpPackage(
    packageId: string,
    input: UpdateAdminTopUpPackageInput,
  ): Promise<AdminTopUpPackageEntity>;
  deleteTopUpPackage(packageId: string): Promise<{ deleted: boolean; packageId: string }>;

  listPaymentMethods(): Promise<AdminPaymentMethodConfigEntity[]>;
  upsertPaymentMethod(
    input: UpsertAdminPaymentMethodInput,
  ): Promise<AdminPaymentMethodConfigEntity>;
  listTopUpOrders(filter?: ListAdminTopUpOrdersFilter): Promise<ListAdminTopUpOrdersResult>;
  approveTopUpOrder(orderId: string): Promise<AdminTopUpOrderEntity>;
  rejectTopUpOrder(orderId: string, reason?: string): Promise<AdminTopUpOrderEntity>;

  getWithdrawConfig(): Promise<AdminWithdrawConfigEntity>;
  updateWithdrawConfig(input: UpdateAdminWithdrawConfigInput): Promise<AdminWithdrawConfigEntity>;
  listWithdraws(filter?: ListAdminWithdrawsFilter): Promise<ListAdminWithdrawsResult>;
  approveWithdraw(withdrawId: string, adminNote?: string): Promise<AdminWithdrawRequestEntity>;
  payWithdraw(withdrawId: string, adminNote?: string): Promise<AdminWithdrawRequestEntity>;
  rejectWithdraw(withdrawId: string, adminNote?: string): Promise<AdminWithdrawRequestEntity>;

  listResellers(filter?: ListAdminResellersFilter): Promise<ListAdminResellersResult>;
  approveReseller(
    applicationId: string,
    adminNote?: string,
  ): Promise<AdminResellerApplicationEntity>;
  rejectReseller(
    applicationId: string,
    adminNote?: string,
  ): Promise<AdminResellerApplicationEntity>;

  listUsers(filter?: ListAdminUsersFilter): Promise<ListAdminUsersResult>;
  getUserDetail(userId: string): Promise<AdminUserEntity>;
  banUser(
    targetUserId: string,
    actorUserId: string,
    input: BanAdminUserInput,
  ): Promise<AdminUserEntity>;
  unbanUser(targetUserId: string): Promise<AdminUserEntity>;
  updateUserRole(
    targetUserId: string,
    actorUserId: string,
    role: UserRole,
  ): Promise<AdminUserEntity>;
  updateUserVip(targetUserId: string, input: UpdateAdminUserVipInput): Promise<AdminUserEntity>;
  updateUserWallet(
    targetUserId: string,
    actorUserId: string,
    input: UpdateAdminUserWalletInput,
  ): Promise<AdminUserEntity>;

  listReports(filter?: ListAdminReportsFilter): Promise<ListAdminReportsResult>;
  updateReportStatus(reportId: string, status: AdminReportStatus): Promise<AdminReportEntity>;

  getLegalConfig(): Promise<LegalConfigEntity>;
  updateLegalConfig(actorUserId: string, input: UpdateLegalConfigInput): Promise<LegalConfigEntity>;
}
