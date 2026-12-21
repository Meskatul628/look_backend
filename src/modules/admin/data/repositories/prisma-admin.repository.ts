import {
  Gender,
  PaymentMethod,
  PrismaClient,
  ResellerStatus,
  TopUpPackage,
  TopUpStatus,
  UserRole,
  WalletCurrency,
  WalletTxType,
  WithdrawStatus,
} from '@prisma/client';
import { DEFAULT_TOPUP_PACKAGES } from '@core/constants/economy-catalog';
import { BadRequestError, ConflictError, NotFoundError } from '@core/errors/app-error';
import { runTxWithRetry } from '@core/utils/prisma-tx';
import {
  DEFAULT_PRIVACY_CONTENT,
  DEFAULT_TERMS_CONTENT,
  LegalConfigEntity,
  UpdateLegalConfigInput,
} from '@modules/support/domain/legal-defaults';
import {
  DEFAULT_WITHDRAW_PRESETS,
  getWithdrawConfig as loadWithdrawConfig,
} from '@modules/wallet/data/repositories/prisma-wallet-economy.helper';
import {
  creditTopUpOrderInTx,
  ensureDefaultPaymentConfigs,
  mapTopUpOrder,
  mapTopUpPaymentConfig,
} from '@modules/wallet/data/repositories/prisma-wallet-topup.helper';
import {
  AdminOfferEntity,
  CreateAdminOfferInput,
  ListAdminOffersFilter,
  UpdateAdminOfferInput,
} from '../../domain/entities/admin-offer.entity';
import {
  AdminTopUpPackageEntity,
  CreateAdminTopUpPackageInput,
  ListAdminTopUpPackagesFilter,
  UpdateAdminTopUpPackageInput,
} from '../../domain/entities/admin-topup-package.entity';
import {
  AdminPaymentMethodConfigEntity,
  AdminTopUpOrderEntity,
  ListAdminTopUpOrdersFilter,
  ListAdminTopUpOrdersResult,
  UpsertAdminPaymentMethodInput,
} from '../../domain/entities/admin-topup-payment.entity';
import {
  AdminResellerApplicationEntity,
  ListAdminResellersFilter,
  ListAdminResellersResult,
} from '../../domain/entities/admin-reseller.entity';
import {
  AdminReportEntity,
  AdminReportStatus,
  ListAdminReportsFilter,
  ListAdminReportsResult,
} from '../../domain/entities/admin-report.entity';
import {
  AdminUserEntity,
  BanAdminUserInput,
  ListAdminUsersFilter,
  ListAdminUsersResult,
  UpdateAdminUserVipInput,
  UpdateAdminUserWalletInput,
} from '../../domain/entities/admin-user.entity';
import {
  AdminWithdrawConfigEntity,
  AdminWithdrawRequestEntity,
  ListAdminWithdrawsFilter,
  ListAdminWithdrawsResult,
  UpdateAdminWithdrawConfigInput,
} from '../../domain/entities/admin-withdraw.entity';
import { IAdminRepository } from '../../domain/repositories/admin.repository';
import { listAdminReports, updateAdminReportStatus } from './prisma-admin-reports.helper';

const OBJECT_ID_REGEX = /^[a-fA-F0-9]{24}$/;

export class PrismaAdminRepository implements IAdminRepository {
  constructor(private readonly prisma: PrismaClient) {}

  private assertObjectId(id: string, label: string): string {
    if (!OBJECT_ID_REGEX.test(id)) {
      throw new BadRequestError(`Invalid ${label}`);
    }
    return id;
  }

  private toOfferEntity(
    offer: {
      id: string;
      title: string;
      description: string;
      tag: string;
      rewardText: string;
      validUntil: string;
      accentColor: string;
      isActive: boolean;
      createdAt: Date;
    },
    counts: { claimedCount: number; readCount: number },
  ): AdminOfferEntity {
    return {
      id: offer.id,
      title: offer.title,
      description: offer.description,
      tag: offer.tag,
      rewardText: offer.rewardText,
      validUntil: offer.validUntil,
      accentColor: offer.accentColor,
      isActive: offer.isActive,
      claimedCount: counts.claimedCount,
      readCount: counts.readCount,
      createdAt: offer.createdAt.toISOString(),
    };
  }

  async listOffers(filter: ListAdminOffersFilter = {}): Promise<AdminOfferEntity[]> {
    const trimmedSearch = filter.search?.trim();
    const offers = await this.prisma.offer.findMany({
      where: {
        ...(filter.isActive !== undefined ? { isActive: filter.isActive } : {}),
        ...(trimmedSearch
          ? {
              OR: [
                { title: { contains: trimmedSearch, mode: 'insensitive' } },
                { tag: { contains: trimmedSearch, mode: 'insensitive' } },
                { rewardText: { contains: trimmedSearch, mode: 'insensitive' } },
              ],
            }
          : {}),
      },
      orderBy: { createdAt: 'desc' },
    });

    if (offers.length === 0) return [];

    const offerIds = offers.map((o) => o.id);
    const states = await this.prisma.userOffer.findMany({
      where: { offerId: { in: offerIds } },
      select: { offerId: true, isNew: true, isClaimed: true },
    });

    const statsByOffer = new Map<string, { claimedCount: number; readCount: number }>();
    for (const s of states) {
      const current = statsByOffer.get(s.offerId) ?? { claimedCount: 0, readCount: 0 };
      if (s.isClaimed) current.claimedCount += 1;
      if (!s.isNew) current.readCount += 1;
      statsByOffer.set(s.offerId, current);
    }

    return offers.map((offer) =>
      this.toOfferEntity(offer, statsByOffer.get(offer.id) ?? { claimedCount: 0, readCount: 0 }),
    );
  }

  async createOffer(input: CreateAdminOfferInput): Promise<AdminOfferEntity> {
    const title = input.title.trim();
    const existing = await this.prisma.offer.findUnique({ where: { title } });
    if (existing) {
      throw new ConflictError('An offer with this title already exists.');
    }

    const created = await this.prisma.offer.create({
      data: {
        title,
        description: input.description.trim(),
        tag: input.tag.trim(),
        rewardText: input.rewardText.trim(),
        validUntil: input.validUntil.trim(),
        accentColor: (input.accentColor ?? '#FF1F6D').trim(),
        isActive: input.isActive ?? true,
      },
    });

    return this.toOfferEntity(created, { claimedCount: 0, readCount: 0 });
  }

  async updateOffer(offerId: string, input: UpdateAdminOfferInput): Promise<AdminOfferEntity> {
    this.assertObjectId(offerId, 'offerId');

    const existing = await this.prisma.offer.findUnique({ where: { id: offerId } });
    if (!existing) {
      throw new NotFoundError('Offer not found');
    }

    if (input.title !== undefined && input.title.trim() !== existing.title) {
      const duplicate = await this.prisma.offer.findUnique({
        where: { title: input.title.trim() },
      });
      if (duplicate) {
        throw new ConflictError('An offer with this title already exists.');
      }
    }

    const updated = await this.prisma.offer.update({
      where: { id: offerId },
      data: {
        ...(input.title !== undefined ? { title: input.title.trim() } : {}),
        ...(input.description !== undefined ? { description: input.description.trim() } : {}),
        ...(input.tag !== undefined ? { tag: input.tag.trim() } : {}),
        ...(input.rewardText !== undefined ? { rewardText: input.rewardText.trim() } : {}),
        ...(input.validUntil !== undefined ? { validUntil: input.validUntil.trim() } : {}),
        ...(input.accentColor !== undefined ? { accentColor: input.accentColor.trim() } : {}),
        ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
      },
    });

    const states = await this.prisma.userOffer.findMany({
      where: { offerId },
      select: { isNew: true, isClaimed: true },
    });
    const counts = states.reduce(
      (acc, s) => {
        if (s.isClaimed) acc.claimedCount += 1;
        if (!s.isNew) acc.readCount += 1;
        return acc;
      },
      { claimedCount: 0, readCount: 0 },
    );

    return this.toOfferEntity(updated, counts);
  }

  async deleteOffer(offerId: string): Promise<{ deleted: boolean; offerId: string }> {
    this.assertObjectId(offerId, 'offerId');

    const existing = await this.prisma.offer.findUnique({ where: { id: offerId } });
    if (!existing) {
      throw new NotFoundError('Offer not found');
    }

    await this.prisma.$transaction(async (tx) => {
      await tx.userOffer.deleteMany({ where: { offerId } });
      await tx.offer.delete({ where: { id: offerId } });
    });

    return { deleted: true, offerId };
  }

  private toTopUpPackageEntity(pkg: TopUpPackage, ordersCount: number): AdminTopUpPackageEntity {
    return {
      id: pkg.id,
      category: pkg.category,
      amount: pkg.amount,
      originalAmount: pkg.originalAmount,
      priceBdt: pkg.priceBdt,
      clusterCount: pkg.clusterCount,
      isPopular: pkg.isPopular,
      isActive: pkg.isActive,
      sortOrder: pkg.sortOrder,
      ordersCount,
    };
  }

  async listTopUpPackages(
    filter: ListAdminTopUpPackagesFilter = {},
  ): Promise<AdminTopUpPackageEntity[]> {
    const existingCount = await this.prisma.topUpPackage.count();
    if (existingCount === 0) {
      await this.prisma.topUpPackage
        .createMany({ data: DEFAULT_TOPUP_PACKAGES })
        .catch(() => undefined);
    }

    const packages = await this.prisma.topUpPackage.findMany({
      where: {
        ...(filter.category ? { category: filter.category } : {}),
        ...(filter.isActive !== undefined ? { isActive: filter.isActive } : {}),
      },
      orderBy: [{ category: 'asc' }, { sortOrder: 'asc' }, { amount: 'asc' }],
    });

    if (packages.length === 0) return [];

    const pkgIds = packages.map((p) => p.id);
    const orders = await this.prisma.topUpOrder.findMany({
      where: { packageId: { in: pkgIds } },
      select: { packageId: true },
    });
    const orderCounts = new Map<string, number>();
    for (const order of orders) {
      orderCounts.set(order.packageId, (orderCounts.get(order.packageId) ?? 0) + 1);
    }

    return packages.map((pkg) => this.toTopUpPackageEntity(pkg, orderCounts.get(pkg.id) ?? 0));
  }

  async createTopUpPackage(input: CreateAdminTopUpPackageInput): Promise<AdminTopUpPackageEntity> {
    const existingInCat = await this.prisma.topUpPackage.count({
      where: { category: input.category },
    });

    const created = await this.prisma.topUpPackage.create({
      data: {
        category: input.category,
        amount: input.amount,
        originalAmount: input.originalAmount ?? null,
        priceBdt: input.priceBdt,
        clusterCount: input.clusterCount ?? 1,
        isPopular: input.isPopular ?? false,
        isActive: input.isActive ?? true,
        sortOrder: input.sortOrder ?? existingInCat + 1,
      },
    });

    return this.toTopUpPackageEntity(created, 0);
  }

  async updateTopUpPackage(
    packageId: string,
    input: UpdateAdminTopUpPackageInput,
  ): Promise<AdminTopUpPackageEntity> {
    this.assertObjectId(packageId, 'packageId');

    const existing = await this.prisma.topUpPackage.findUnique({ where: { id: packageId } });
    if (!existing) {
      throw new NotFoundError('Top-up package not found');
    }

    const updated = await this.prisma.topUpPackage.update({
      where: { id: packageId },
      data: {
        ...(input.category !== undefined ? { category: input.category } : {}),
        ...(input.amount !== undefined ? { amount: input.amount } : {}),
        ...(input.originalAmount !== undefined ? { originalAmount: input.originalAmount } : {}),
        ...(input.priceBdt !== undefined ? { priceBdt: input.priceBdt } : {}),
        ...(input.clusterCount !== undefined ? { clusterCount: input.clusterCount } : {}),
        ...(input.isPopular !== undefined ? { isPopular: input.isPopular } : {}),
        ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
        ...(input.sortOrder !== undefined ? { sortOrder: input.sortOrder } : {}),
      },
    });

    const ordersCount = await this.prisma.topUpOrder.count({ where: { packageId } });
    return this.toTopUpPackageEntity(updated, ordersCount);
  }

  async deleteTopUpPackage(packageId: string): Promise<{ deleted: boolean; packageId: string }> {
    this.assertObjectId(packageId, 'packageId');

    const existing = await this.prisma.topUpPackage.findUnique({ where: { id: packageId } });
    if (!existing) {
      throw new NotFoundError('Top-up package not found');
    }

    await this.prisma.topUpPackage.delete({ where: { id: packageId } });
    return { deleted: true, packageId };
  }

  async listPaymentMethods(): Promise<AdminPaymentMethodConfigEntity[]> {
    const configs = await ensureDefaultPaymentConfigs(this.prisma);
    return configs.map(mapTopUpPaymentConfig);
  }

  async upsertPaymentMethod(
    input: UpsertAdminPaymentMethodInput,
  ): Promise<AdminPaymentMethodConfigEntity> {
    const updated = await this.prisma.topUpPaymentConfig.upsert({
      where: { method: input.method },
      create: {
        method: input.method,
        accountNumber: input.accountNumber.trim(),
        accountType: input.accountType?.trim() || 'Personal',
        instructions:
          input.instructions?.trim() ||
          `Send Money to this ${input.method} number and enter your Transaction ID (TrxID).`,
        isEnabled: input.isEnabled ?? true,
      },
      update: {
        accountNumber: input.accountNumber.trim(),
        ...(input.accountType !== undefined ? { accountType: input.accountType.trim() } : {}),
        ...(input.instructions !== undefined ? { instructions: input.instructions.trim() } : {}),
        ...(input.isEnabled !== undefined ? { isEnabled: input.isEnabled } : {}),
      },
    });
    return mapTopUpPaymentConfig(updated);
  }

  private mergeOrderWithUser(
    order: Parameters<typeof mapTopUpOrder>[0],
    user?: { id: string; name: string; displayId: string; email: string | null },
  ): AdminTopUpOrderEntity {
    const mapped = mapTopUpOrder(order);
    return {
      ...mapped,
      userId: order.userId,
      userName: user?.name ?? 'Tuki User',
      userDisplayId: user?.displayId ?? '',
      userEmail: user?.email ?? null,
    };
  }

  async listTopUpOrders(
    filter: ListAdminTopUpOrdersFilter = {},
  ): Promise<ListAdminTopUpOrdersResult> {
    const safePage = Math.max(1, filter.page ?? 1);
    const safeLimit = Math.min(100, Math.max(1, filter.limit ?? 40));
    const trimmedSearch = filter.search?.trim();

    const where = {
      ...(filter.status ? { status: filter.status } : {}),
      ...(trimmedSearch
        ? {
            OR: [
              { orderCode: { contains: trimmedSearch, mode: 'insensitive' as const } },
              { gatewayTxnId: { contains: trimmedSearch, mode: 'insensitive' as const } },
              { accountNumber: { contains: trimmedSearch, mode: 'insensitive' as const } },
            ],
          }
        : {}),
    };

    const [orders, totalCount, pendingCount, completedCount, failedCount] = await Promise.all([
      this.prisma.topUpOrder.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (safePage - 1) * safeLimit,
        take: safeLimit,
      }),
      this.prisma.topUpOrder.count({ where }),
      this.prisma.topUpOrder.count({ where: { status: TopUpStatus.processing } }),
      this.prisma.topUpOrder.count({ where: { status: TopUpStatus.completed } }),
      this.prisma.topUpOrder.count({ where: { status: TopUpStatus.failed } }),
    ]);

    const userIds = [...new Set(orders.map((o) => o.userId))];
    const users =
      userIds.length > 0
        ? await this.prisma.user.findMany({
            where: { id: { in: userIds } },
            select: { id: true, name: true, displayId: true, email: true },
          })
        : [];
    const usersById = new Map(users.map((u) => [u.id, u]));

    return {
      orders: orders.map((o) => this.mergeOrderWithUser(o, usersById.get(o.userId))),
      totalCount,
      pendingCount,
      completedCount,
      failedCount,
    };
  }

  async approveTopUpOrder(orderId: string): Promise<AdminTopUpOrderEntity> {
    this.assertObjectId(orderId, 'orderId');

    const result = await this.prisma.$transaction(async (tx) => {
      const order = await tx.topUpOrder.findUnique({ where: { id: orderId } });
      if (!order) throw new NotFoundError('Top-up order not found');
      if (order.status !== TopUpStatus.processing) {
        throw new BadRequestError(`Cannot approve order with status ${order.status}`);
      }

      const user = await tx.user.findUnique({
        where: { id: order.userId },
        select: {
          id: true,
          name: true,
          displayId: true,
          email: true,
          level: true,
          vipTier: true,
          historicalTopup: true,
          levelPoints: true,
          historicalConsumption: true,
        },
      });
      if (!user) throw new NotFoundError('User not found');

      const { order: updatedOrder } = await creditTopUpOrderInTx(tx, order, user, {
        statusMessage: 'Approved by Admin — Diamonds credited',
      });

      return this.mergeOrderWithUser(updatedOrder, user);
    });

    return result;
  }

  async rejectTopUpOrder(orderId: string, reason?: string): Promise<AdminTopUpOrderEntity> {
    this.assertObjectId(orderId, 'orderId');

    const order = await this.prisma.topUpOrder.findUnique({ where: { id: orderId } });
    if (!order) throw new NotFoundError('Top-up order not found');
    if (order.status !== TopUpStatus.processing) {
      throw new BadRequestError(`Cannot reject order with status ${order.status}`);
    }

    const updated = await this.prisma.topUpOrder.update({
      where: { id: orderId },
      data: {
        status: TopUpStatus.failed,
        currentStep: 3,
        statusMessage: reason?.trim() || 'Rejected by Admin — Transaction not verified',
        completedAt: new Date(),
      },
    });

    const user = await this.prisma.user.findUnique({
      where: { id: updated.userId },
      select: { id: true, name: true, displayId: true, email: true },
    });

    return this.mergeOrderWithUser(updated, user ?? undefined);
  }

  async getWithdrawConfig(): Promise<AdminWithdrawConfigEntity> {
    return loadWithdrawConfig(this.prisma);
  }

  async updateWithdrawConfig(
    input: UpdateAdminWithdrawConfigInput,
  ): Promise<AdminWithdrawConfigEntity> {
    const cleanPresets =
      input.presetAmounts && input.presetAmounts.length > 0
        ? input.presetAmounts
        : [...DEFAULT_WITHDRAW_PRESETS];

    const updated = await this.prisma.withdrawConfig.upsert({
      where: { key: 'default' },
      create: {
        key: 'default',
        beansPerUnit: input.beansPerUnit,
        bdtPerUnit: input.bdtPerUnit,
        minWithdrawBeans: input.minWithdrawBeans ?? 100,
        presetAmounts: cleanPresets,
      },
      update: {
        beansPerUnit: input.beansPerUnit,
        bdtPerUnit: input.bdtPerUnit,
        ...(input.minWithdrawBeans !== undefined
          ? { minWithdrawBeans: input.minWithdrawBeans }
          : {}),
        ...(input.presetAmounts !== undefined ? { presetAmounts: cleanPresets } : {}),
      },
    });

    return {
      id: updated.id,
      beansPerUnit: updated.beansPerUnit,
      bdtPerUnit: updated.bdtPerUnit,
      minWithdrawBeans: updated.minWithdrawBeans,
      presetAmounts:
        updated.presetAmounts.length > 0 ? updated.presetAmounts : [...DEFAULT_WITHDRAW_PRESETS],
      updatedAt: updated.updatedAt.toISOString(),
    };
  }

  private mergeWithdrawWithUser(
    row: {
      id: string;
      userId: string;
      beansAmount: number;
      bdtAmount: number;
      method: PaymentMethod;
      accountNumber: string;
      status: WithdrawStatus;
      adminNote: string | null;
      createdAt: Date;
      processedAt: Date | null;
    },
    user?: { id: string; name: string; displayId: string; email: string | null },
  ): AdminWithdrawRequestEntity {
    return {
      id: row.id,
      userId: row.userId,
      userName: user?.name ?? 'Tuki User',
      userDisplayId: user?.displayId ?? '',
      userEmail: user?.email ?? null,
      beansAmount: row.beansAmount,
      bdtAmount: row.bdtAmount,
      method: row.method,
      accountNumber: row.accountNumber,
      status: row.status,
      adminNote: row.adminNote,
      createdAt: row.createdAt.toISOString(),
      processedAt: row.processedAt?.toISOString() ?? null,
    };
  }

  async listWithdraws(filter: ListAdminWithdrawsFilter = {}): Promise<ListAdminWithdrawsResult> {
    const safePage = Math.max(1, filter.page ?? 1);
    const safeLimit = Math.min(100, Math.max(1, filter.limit ?? 50));
    const trimmedSearch = filter.search?.trim();

    const where = {
      ...(filter.status ? { status: filter.status } : {}),
      ...(trimmedSearch
        ? {
            OR: [
              { accountNumber: { contains: trimmedSearch, mode: 'insensitive' as const } },
              { adminNote: { contains: trimmedSearch, mode: 'insensitive' as const } },
            ],
          }
        : {}),
    };

    const [rows, totalCount, pendingCount, approvedCount, paidCount, rejectedCount] =
      await Promise.all([
        this.prisma.withdrawRequest.findMany({
          where,
          orderBy: { createdAt: 'desc' },
          skip: (safePage - 1) * safeLimit,
          take: safeLimit,
        }),
        this.prisma.withdrawRequest.count({ where }),
        this.prisma.withdrawRequest.count({ where: { status: WithdrawStatus.pending } }),
        this.prisma.withdrawRequest.count({ where: { status: WithdrawStatus.approved } }),
        this.prisma.withdrawRequest.count({ where: { status: WithdrawStatus.paid } }),
        this.prisma.withdrawRequest.count({ where: { status: WithdrawStatus.rejected } }),
      ]);

    const userIds = [...new Set(rows.map((r) => r.userId))];
    const users =
      userIds.length > 0
        ? await this.prisma.user.findMany({
            where: { id: { in: userIds } },
            select: { id: true, name: true, displayId: true, email: true },
          })
        : [];
    const usersById = new Map(users.map((u) => [u.id, u]));

    return {
      requests: rows.map((r) => this.mergeWithdrawWithUser(r, usersById.get(r.userId))),
      totalCount,
      pendingCount,
      approvedCount,
      paidCount,
      rejectedCount,
    };
  }

  async approveWithdraw(
    withdrawId: string,
    adminNote?: string,
  ): Promise<AdminWithdrawRequestEntity> {
    this.assertObjectId(withdrawId, 'withdrawId');
    const existing = await this.prisma.withdrawRequest.findUnique({ where: { id: withdrawId } });
    if (!existing) throw new NotFoundError('Withdraw request not found');
    if (existing.status !== WithdrawStatus.pending) {
      throw new BadRequestError(`Cannot approve request with status ${existing.status}`);
    }

    const updated = await this.prisma.withdrawRequest.update({
      where: { id: withdrawId },
      data: {
        status: WithdrawStatus.approved,
        ...(adminNote?.trim() ? { adminNote: adminNote.trim() } : {}),
        processedAt: new Date(),
      },
    });
    const user = await this.prisma.user.findUnique({
      where: { id: updated.userId },
      select: { id: true, name: true, displayId: true, email: true },
    });
    return this.mergeWithdrawWithUser(updated, user ?? undefined);
  }

  async payWithdraw(withdrawId: string, adminNote?: string): Promise<AdminWithdrawRequestEntity> {
    this.assertObjectId(withdrawId, 'withdrawId');
    const existing = await this.prisma.withdrawRequest.findUnique({ where: { id: withdrawId } });
    if (!existing) throw new NotFoundError('Withdraw request not found');
    if (existing.status !== WithdrawStatus.pending && existing.status !== WithdrawStatus.approved) {
      throw new BadRequestError(`Cannot mark paid for status ${existing.status}`);
    }

    const updated = await this.prisma.withdrawRequest.update({
      where: { id: withdrawId },
      data: {
        status: WithdrawStatus.paid,
        adminNote: adminNote?.trim() || existing.adminNote || 'Paid by Admin',
        processedAt: new Date(),
      },
    });
    const user = await this.prisma.user.findUnique({
      where: { id: updated.userId },
      select: { id: true, name: true, displayId: true, email: true },
    });
    return this.mergeWithdrawWithUser(updated, user ?? undefined);
  }

  async rejectWithdraw(
    withdrawId: string,
    adminNote?: string,
  ): Promise<AdminWithdrawRequestEntity> {
    this.assertObjectId(withdrawId, 'withdrawId');

    const result = await this.prisma.$transaction(async (tx) => {
      const existing = await tx.withdrawRequest.findUnique({ where: { id: withdrawId } });
      if (!existing) throw new NotFoundError('Withdraw request not found');
      if (
        existing.status !== WithdrawStatus.pending &&
        existing.status !== WithdrawStatus.approved
      ) {
        throw new BadRequestError(`Cannot reject request with status ${existing.status}`);
      }

      const updated = await tx.withdrawRequest.update({
        where: { id: withdrawId },
        data: {
          status: WithdrawStatus.rejected,
          adminNote: adminNote?.trim() || 'Rejected by Admin — Beans refunded',
          processedAt: new Date(),
        },
      });

      const refundedWallet = await tx.wallet.upsert({
        where: { userId: existing.userId },
        update: { beans: { increment: existing.beansAmount } },
        create: { userId: existing.userId, diamonds: 0, beans: existing.beansAmount },
      });

      await tx.walletTransaction.create({
        data: {
          userId: existing.userId,
          currency: 'BEANS',
          type: 'WITHDRAW_REFUND',
          amount: existing.beansAmount,
          balanceAfter: refundedWallet.beans,
          referenceId: existing.id,
          note: updated.adminNote ?? 'Withdraw rejected — beans refunded',
        },
      });

      const user = await tx.user.findUnique({
        where: { id: existing.userId },
        select: { id: true, name: true, displayId: true, email: true },
      });

      return this.mergeWithdrawWithUser(updated, user ?? undefined);
    });

    return result;
  }

  private mergeResellerWithUser(
    app: {
      id: string;
      userId: string;
      fullName: string;
      phone: string;
      gender: Gender;
      dateOfBirth: Date;
      selfieUrl: string;
      nidFrontUrl: string;
      nidBackUrl: string;
      status: ResellerStatus;
      adminNote: string | null;
      createdAt: Date;
      updatedAt: Date;
    },
    user?: { id: string; name: string; displayId: string; email: string | null; role: UserRole },
  ): AdminResellerApplicationEntity {
    return {
      id: app.id,
      userId: app.userId,
      userName: user?.name ?? 'Tuki User',
      userDisplayId: user?.displayId ?? '',
      userEmail: user?.email ?? null,
      userRole: user?.role ?? UserRole.USER,
      fullName: app.fullName,
      phone: app.phone,
      gender: app.gender,
      dateOfBirth: app.dateOfBirth.toISOString(),
      selfieUrl: app.selfieUrl,
      nidFrontUrl: app.nidFrontUrl,
      nidBackUrl: app.nidBackUrl,
      status: app.status,
      adminNote: app.adminNote,
      createdAt: app.createdAt.toISOString(),
      updatedAt: app.updatedAt.toISOString(),
    };
  }

  async listResellers(filter: ListAdminResellersFilter = {}): Promise<ListAdminResellersResult> {
    const safePage = Math.max(1, filter.page ?? 1);
    const safeLimit = Math.min(100, Math.max(1, filter.limit ?? 40));
    const trimmedSearch = filter.search?.trim();

    let matchedUserIds: string[] = [];
    if (trimmedSearch) {
      const matchedUsers = await this.prisma.user.findMany({
        where: {
          OR: [
            { name: { contains: trimmedSearch, mode: 'insensitive' } },
            { displayId: { contains: trimmedSearch, mode: 'insensitive' } },
            { email: { contains: trimmedSearch, mode: 'insensitive' } },
          ],
        },
        select: { id: true },
      });
      matchedUserIds = matchedUsers.map((u) => u.id);
    }

    const where = {
      ...(filter.status ? { status: filter.status } : {}),
      ...(trimmedSearch
        ? {
            OR: [
              { fullName: { contains: trimmedSearch, mode: 'insensitive' as const } },
              { phone: { contains: trimmedSearch, mode: 'insensitive' as const } },
              ...(matchedUserIds.length > 0 ? [{ userId: { in: matchedUserIds } }] : []),
            ],
          }
        : {}),
    };

    const [rows, totalCount, pendingCount, approvedCount, rejectedCount] = await Promise.all([
      this.prisma.resellerApplication.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (safePage - 1) * safeLimit,
        take: safeLimit,
      }),
      this.prisma.resellerApplication.count({ where }),
      this.prisma.resellerApplication.count({ where: { status: ResellerStatus.pending } }),
      this.prisma.resellerApplication.count({ where: { status: ResellerStatus.approved } }),
      this.prisma.resellerApplication.count({ where: { status: ResellerStatus.rejected } }),
    ]);

    const userIds = [...new Set(rows.map((r) => r.userId))];
    const users =
      userIds.length > 0
        ? await this.prisma.user.findMany({
            where: { id: { in: userIds } },
            select: { id: true, name: true, displayId: true, email: true, role: true },
          })
        : [];
    const usersById = new Map(users.map((u) => [u.id, u]));

    return {
      applications: rows.map((r) => this.mergeResellerWithUser(r, usersById.get(r.userId))),
      totalCount,
      pendingCount,
      approvedCount,
      rejectedCount,
    };
  }

  async approveReseller(
    applicationId: string,
    adminNote?: string,
  ): Promise<AdminResellerApplicationEntity> {
    this.assertObjectId(applicationId, 'applicationId');

    return this.prisma.$transaction(async (tx) => {
      const existing = await tx.resellerApplication.findUnique({ where: { id: applicationId } });
      if (!existing) throw new NotFoundError('Reseller application not found');
      if (existing.status === ResellerStatus.approved) {
        throw new BadRequestError('Reseller application is already approved');
      }

      const existingUser = await tx.user.findUnique({
        where: { id: existing.userId },
        select: { id: true, name: true, displayId: true, email: true, role: true },
      });
      if (!existingUser) throw new NotFoundError('Applicant user not found');

      const updatedApp = await tx.resellerApplication.update({
        where: { id: applicationId },
        data: {
          status: ResellerStatus.approved,
          adminNote: adminNote?.trim() || 'Approved by Admin',
        },
      });

      const updatedUser =
        existingUser.role === UserRole.ADMIN
          ? existingUser
          : await tx.user.update({
              where: { id: existing.userId },
              data: { role: UserRole.RESELLER },
              select: { id: true, name: true, displayId: true, email: true, role: true },
            });

      return this.mergeResellerWithUser(updatedApp, updatedUser);
    });
  }

  async rejectReseller(
    applicationId: string,
    adminNote?: string,
  ): Promise<AdminResellerApplicationEntity> {
    this.assertObjectId(applicationId, 'applicationId');

    return this.prisma.$transaction(async (tx) => {
      const existing = await tx.resellerApplication.findUnique({ where: { id: applicationId } });
      if (!existing) throw new NotFoundError('Reseller application not found');
      if (existing.status === ResellerStatus.rejected) {
        throw new BadRequestError('Reseller application is already rejected');
      }

      const existingUser = await tx.user.findUnique({
        where: { id: existing.userId },
        select: { id: true, name: true, displayId: true, email: true, role: true },
      });
      if (!existingUser) throw new NotFoundError('Applicant user not found');

      const updatedApp = await tx.resellerApplication.update({
        where: { id: applicationId },
        data: {
          status: ResellerStatus.rejected,
          adminNote: adminNote?.trim() || 'Cancelled by Admin',
        },
      });

      const updatedUser =
        existingUser.role === UserRole.RESELLER
          ? await tx.user.update({
              where: { id: existing.userId },
              data: { role: UserRole.USER },
              select: { id: true, name: true, displayId: true, email: true, role: true },
            })
          : existingUser;

      return this.mergeResellerWithUser(updatedApp, updatedUser);
    });
  }

  private toAdminUserEntity(user: {
    id: string;
    displayId: string;
    name: string;
    username: string;
    email: string | null;
    phone: string | null;
    avatarUrl: string | null;
    country: string;
    countryFlag: string;
    role: UserRole;
    level: number;
    isVip: boolean;
    vipTier: string | null;
    isVerified: boolean;
    isGuest: boolean;
    isBanned: boolean | null;
    suspendedUntil: Date | null;
    isOnline: boolean;
    lastSeenAt: Date | null;
    followersCount: number;
    followingCount: number;
    createdAt: Date;
    wallet?: { diamonds: number; beans: number } | null;
  }): AdminUserEntity {
    return {
      id: user.id,
      displayId: user.displayId,
      name: user.name,
      username: user.username,
      email: user.email,
      phone: user.phone,
      avatarUrl: user.avatarUrl,
      country: user.country,
      countryFlag: user.countryFlag,
      role: user.role,
      level: user.level,
      isVip: user.isVip,
      vipTier: user.vipTier,
      isVerified: user.isVerified,
      isGuest: user.isGuest,
      isBanned: user.isBanned === true,
      suspendedUntil: user.suspendedUntil ? user.suspendedUntil.toISOString() : null,
      isOnline: user.isOnline,
      lastSeenAt: user.lastSeenAt ? user.lastSeenAt.toISOString() : null,
      diamonds: user.wallet?.diamonds ?? 0,
      beans: user.wallet?.beans ?? 0,
      followersCount: user.followersCount,
      followingCount: user.followingCount,
      createdAt: user.createdAt.toISOString(),
    };
  }

  async listUsers(filter: ListAdminUsersFilter = {}): Promise<ListAdminUsersResult> {
    const safePage = Math.max(1, filter.page ?? 1);
    const safeLimit = Math.min(100, Math.max(1, filter.limit ?? 40));
    const trimmedSearch = filter.search?.trim();
    const now = new Date();

    const notBannedFilter = {
      OR: [{ isBanned: false }, { isBanned: null }, { isBanned: { isSet: false } }],
    };
    const notSuspendedFilter = {
      OR: [
        { suspendedUntil: null },
        { suspendedUntil: { isSet: false } },
        { suspendedUntil: { lte: now } },
      ],
    };

    const statusClause =
      filter.status === 'banned'
        ? [{ isBanned: true }]
        : filter.status === 'suspended'
          ? [notBannedFilter, { suspendedUntil: { gt: now } }]
          : filter.status === 'active'
            ? [notBannedFilter, notSuspendedFilter]
            : [];

    const searchClause = trimmedSearch
      ? [
          {
            OR: [
              ...(OBJECT_ID_REGEX.test(trimmedSearch) ? [{ id: trimmedSearch }] : []),
              { displayId: { contains: trimmedSearch, mode: 'insensitive' as const } },
              { name: { contains: trimmedSearch, mode: 'insensitive' as const } },
              { username: { contains: trimmedSearch, mode: 'insensitive' as const } },
              { email: { contains: trimmedSearch, mode: 'insensitive' as const } },
              { phone: { contains: trimmedSearch, mode: 'insensitive' as const } },
            ],
          },
        ]
      : [];

    const where = {
      ...(filter.role ? { role: filter.role } : {}),
      ...(statusClause.length > 0 || searchClause.length > 0
        ? { AND: [...statusClause, ...searchClause] }
        : {}),
    };

    const [rows, totalCount, activeCount, suspendedCount, bannedCount] = await Promise.all([
      this.prisma.user.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (safePage - 1) * safeLimit,
        take: safeLimit,
        include: { wallet: { select: { diamonds: true, beans: true } } },
      }),
      this.prisma.user.count({ where }),
      this.prisma.user.count({ where: { AND: [notBannedFilter, notSuspendedFilter] } }),
      this.prisma.user.count({
        where: { AND: [notBannedFilter, { suspendedUntil: { gt: now } }] },
      }),
      this.prisma.user.count({ where: { isBanned: true } }),
    ]);

    return {
      users: rows.map((u) => this.toAdminUserEntity(u)),
      totalCount,
      activeCount,
      suspendedCount,
      bannedCount,
    };
  }

  async getUserDetail(userId: string): Promise<AdminUserEntity> {
    this.assertObjectId(userId, 'userId');
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      include: { wallet: { select: { diamonds: true, beans: true } } },
    });
    if (!user) throw new NotFoundError('User not found');
    return this.toAdminUserEntity(user);
  }

  async banUser(
    targetUserId: string,
    actorUserId: string,
    input: BanAdminUserInput,
  ): Promise<AdminUserEntity> {
    this.assertObjectId(targetUserId, 'userId');
    if (targetUserId === actorUserId) {
      throw new BadRequestError('You cannot block your own admin account');
    }

    const existing = await this.prisma.user.findUnique({
      where: { id: targetUserId },
      select: { id: true, role: true },
    });
    if (!existing) throw new NotFoundError('User not found');

    const isTemporary =
      input.permanent !== true &&
      typeof input.durationHours === 'number' &&
      input.durationHours > 0;

    const suspendedUntil = isTemporary
      ? new Date(Date.now() + input.durationHours! * 60 * 60 * 1000)
      : null;

    const updated = await this.prisma.user.update({
      where: { id: targetUserId },
      data: {
        isBanned: !isTemporary,
        suspendedUntil,
        isOnline: false,
      },
      include: { wallet: { select: { diamonds: true, beans: true } } },
    });

    await this.prisma.refreshToken
      .updateMany({
        where: {
          userId: targetUserId,
          OR: [{ revokedAt: null }, { revokedAt: { isSet: false } }],
        },
        data: { revokedAt: new Date() },
      })
      .catch(() => {});

    return this.toAdminUserEntity(updated);
  }

  async unbanUser(targetUserId: string): Promise<AdminUserEntity> {
    this.assertObjectId(targetUserId, 'userId');
    const existing = await this.prisma.user.findUnique({
      where: { id: targetUserId },
      select: { id: true },
    });
    if (!existing) throw new NotFoundError('User not found');

    const updated = await this.prisma.user.update({
      where: { id: targetUserId },
      data: {
        isBanned: false,
        suspendedUntil: null,
      },
      include: { wallet: { select: { diamonds: true, beans: true } } },
    });
    return this.toAdminUserEntity(updated);
  }

  async updateUserRole(
    targetUserId: string,
    actorUserId: string,
    role: UserRole,
  ): Promise<AdminUserEntity> {
    this.assertObjectId(targetUserId, 'userId');
    if (targetUserId === actorUserId && role !== UserRole.ADMIN) {
      throw new BadRequestError('You cannot remove your own ADMIN role');
    }

    const existing = await this.prisma.user.findUnique({
      where: { id: targetUserId },
      select: { id: true },
    });
    if (!existing) throw new NotFoundError('User not found');

    const updated = await this.prisma.user.update({
      where: { id: targetUserId },
      data: { role },
      include: { wallet: { select: { diamonds: true, beans: true } } },
    });
    return this.toAdminUserEntity(updated);
  }

  async updateUserVip(
    targetUserId: string,
    input: UpdateAdminUserVipInput,
  ): Promise<AdminUserEntity> {
    this.assertObjectId(targetUserId, 'userId');
    const existing = await this.prisma.user.findUnique({
      where: { id: targetUserId },
      select: { id: true },
    });
    if (!existing) throw new NotFoundError('User not found');

    const updated = await this.prisma.user.update({
      where: { id: targetUserId },
      data: {
        isVip: input.isVip,
        vipTier: input.isVip ? input.vipTier?.trim() || 'Gold' : null,
      },
      include: { wallet: { select: { diamonds: true, beans: true } } },
    });
    return this.toAdminUserEntity(updated);
  }

  async updateUserWallet(
    targetUserId: string,
    actorUserId: string,
    input: UpdateAdminUserWalletInput,
  ): Promise<AdminUserEntity> {
    this.assertObjectId(targetUserId, 'userId');
    this.assertObjectId(actorUserId, 'actorUserId');

    const MAX_WALLET_BALANCE = 1_000_000_000;

    return runTxWithRetry(this.prisma, async (tx) => {
      const user = await tx.user.findUnique({
        where: { id: targetUserId },
        include: { wallet: { select: { diamonds: true, beans: true } } },
      });
      if (!user) throw new NotFoundError('User not found');

      if (input.bonusId) {
        const existingBonus = await tx.walletBonus.findUnique({ where: { id: input.bonusId } });
        if (existingBonus) {
          if (
            existingBonus.userId !== targetUserId ||
            existingBonus.adminId !== actorUserId ||
            existingBonus.diamonds !== input.diamondsDelta ||
            existingBonus.beans !== input.beansDelta
          ) {
            throw new ConflictError('This bonus ID was already used for another grant');
          }
          return this.toAdminUserEntity(user);
        }
      }

      const currentDiamonds = user.wallet?.diamonds ?? 0;
      const currentBeans = user.wallet?.beans ?? 0;

      const nextDiamonds =
        input.diamonds !== undefined
          ? input.diamonds
          : input.diamondsDelta !== undefined
            ? currentDiamonds + input.diamondsDelta
            : currentDiamonds;

      const nextBeans =
        input.beans !== undefined
          ? input.beans
          : input.beansDelta !== undefined
            ? currentBeans + input.beansDelta
            : currentBeans;

      if (nextDiamonds < 0 || nextBeans < 0) {
        throw new BadRequestError('Wallet balance cannot be negative');
      }
      if (nextDiamonds > MAX_WALLET_BALANCE || nextBeans > MAX_WALLET_BALANCE) {
        throw new BadRequestError('Wallet balance exceeds maximum allowed limit');
      }

      const updatedWallet = await tx.wallet.upsert({
        where: { userId: targetUserId },
        update: {
          diamonds: nextDiamonds,
          beans: nextBeans,
        },
        create: {
          userId: targetUserId,
          diamonds: nextDiamonds,
          beans: nextBeans,
        },
      });

      const diffDiamonds = updatedWallet.diamonds - currentDiamonds;
      const diffBeans = updatedWallet.beans - currentBeans;
      const cleanNote = input.bonusId ? 'Admin wallet bonus' : input.note?.trim();

      if (input.bonusId) {
        await tx.walletBonus.create({
          data: {
            id: input.bonusId,
            userId: targetUserId,
            adminId: actorUserId,
            diamonds: diffDiamonds,
            beans: diffBeans,
            readAt: null,
          },
        });
      }

      if (diffDiamonds !== 0) {
        await tx.walletTransaction.create({
          data: {
            userId: targetUserId,
            currency: WalletCurrency.DIAMONDS,
            type: WalletTxType.ADMIN_ADJUSTMENT,
            amount: diffDiamonds,
            balanceAfter: updatedWallet.diamonds,
            referenceId: actorUserId,
            note:
              cleanNote ||
              `Admin balance adjustment (${diffDiamonds > 0 ? '+' : ''}${diffDiamonds} Diamonds)`,
          },
        });
      }

      if (diffBeans !== 0) {
        await tx.walletTransaction.create({
          data: {
            userId: targetUserId,
            currency: WalletCurrency.BEANS,
            type: WalletTxType.ADMIN_ADJUSTMENT,
            amount: diffBeans,
            balanceAfter: updatedWallet.beans,
            referenceId: actorUserId,
            note:
              cleanNote ||
              `Admin balance adjustment (${diffBeans > 0 ? '+' : ''}${diffBeans} Beans)`,
          },
        });
      }

      return this.toAdminUserEntity({
        ...user,
        wallet: {
          diamonds: updatedWallet.diamonds,
          beans: updatedWallet.beans,
        },
      });
    });
  }

  listReports(filter?: ListAdminReportsFilter): Promise<ListAdminReportsResult> {
    return listAdminReports(this.prisma, filter);
  }

  updateReportStatus(reportId: string, status: AdminReportStatus): Promise<AdminReportEntity> {
    return updateAdminReportStatus(this.prisma, reportId, status);
  }

  async getLegalConfig(): Promise<LegalConfigEntity> {
    const record = await this.prisma.appLegalConfig.findUnique({
      where: { key: 'GLOBAL' },
    });
    if (!record) {
      return {
        termsContent: DEFAULT_TERMS_CONTENT,
        privacyContent: DEFAULT_PRIVACY_CONTENT,
        updatedAt: new Date().toISOString(),
      };
    }
    return {
      termsContent: record.termsContent,
      privacyContent: record.privacyContent,
      updatedAt: record.updatedAt.toISOString(),
    };
  }

  async updateLegalConfig(
    actorUserId: string,
    input: UpdateLegalConfigInput,
  ): Promise<LegalConfigEntity> {
    this.assertObjectId(actorUserId, 'actorUserId');
    const updated = await this.prisma.appLegalConfig.upsert({
      where: { key: 'GLOBAL' },
      create: {
        key: 'GLOBAL',
        termsContent: input.termsContent.trim(),
        privacyContent: input.privacyContent.trim(),
        updatedBy: actorUserId,
      },
      update: {
        termsContent: input.termsContent.trim(),
        privacyContent: input.privacyContent.trim(),
        updatedBy: actorUserId,
      },
    });
    return {
      termsContent: updated.termsContent,
      privacyContent: updated.privacyContent,
      updatedAt: updated.updatedAt.toISOString(),
    };
  }
}
