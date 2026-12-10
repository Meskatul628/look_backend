import crypto from 'node:crypto';
import {
  PaymentMethod,
  Prisma,
  PrismaClient,
  TopUpCategory,
  TopUpOrder,
  TopUpPackage,
  TopUpPaymentConfig,
  TopUpStatus,
} from '@prisma/client';
import { DEFAULT_TOPUP_PACKAGES } from '@core/constants/economy-catalog';
import { BadRequestError, NotFoundError } from '@core/errors/app-error';
import { advanceLevelFromTopup, loadLevelRules } from '@core/utils/level-progress';
import { OBJECT_ID_REGEX } from '@core/validators/common.validator';
import { CreateTopUpOrderInput } from '../../domain/entities/wallet.entity';

export function assertValidObjectId(id: string, label: string): string {
  const trimmed = id.trim();
  if (!OBJECT_ID_REGEX.test(trimmed)) {
    throw new BadRequestError(`Invalid ${label}`);
  }
  return trimmed;
}

export function maskAccountNumber(account: string): string {
  const trimmed = account.trim();
  if (trimmed.length < 7) return trimmed;
  return `${trimmed.slice(0, 3)}****${trimmed.slice(-4)}`;
}

function formatNumber(val: number): string {
  return val.toLocaleString('en-US');
}

function formatPriceBdt(price: number): string {
  return `BDT ${price.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export function mapTopUpPackage(pkg: TopUpPackage) {
  return {
    id: pkg.id,
    category: pkg.category,
    amount: pkg.amount,
    formattedAmount: formatNumber(pkg.amount),
    originalAmount: pkg.originalAmount ? formatNumber(pkg.originalAmount) : null,
    originalAmountValue: pkg.originalAmount,
    priceBdt: pkg.priceBdt,
    formattedPriceBdt: formatPriceBdt(pkg.priceBdt),
    clusterCount: pkg.clusterCount,
    isPopular: pkg.isPopular,
    sortOrder: pkg.sortOrder,
  };
}

export function mapTopUpOrder(order: TopUpOrder) {
  return {
    id: order.id,
    orderCode: order.orderCode,
    packageId: order.packageId,
    categoryName: order.categoryName,
    amount: order.amount,
    formattedAmount: formatNumber(order.amount),
    priceBdt: order.priceBdt,
    formattedPriceBdt: formatPriceBdt(order.priceBdt),
    method: order.method,
    accountNumber: order.accountNumber,
    gatewayTxnId: order.gatewayTxnId,
    status: order.status,
    currentStep: order.currentStep,
    statusMessage: order.statusMessage,
    createdAt: order.createdAt.toISOString(),
    completedAt: order.completedAt?.toISOString() ?? null,
  };
}

export function mapTopUpPaymentConfig(cfg: TopUpPaymentConfig) {
  return {
    id: cfg.id,
    method: cfg.method,
    accountNumber: cfg.accountNumber,
    accountType: cfg.accountType,
    instructions: cfg.instructions,
    isEnabled: cfg.isEnabled,
    updatedAt: cfg.updatedAt.toISOString(),
  };
}

export const DEFAULT_PAYMENT_CONFIGS = [
  {
    method: PaymentMethod.bKash,
    accountNumber: '',
    accountType: 'Personal',
    instructions: 'Send Money to this bKash number and enter your Transaction ID (TrxID).',
    isEnabled: true,
  },
  {
    method: PaymentMethod.Nagad,
    accountNumber: '',
    accountType: 'Personal',
    instructions: 'Send Money to this Nagad number and enter your Transaction ID (TrxID).',
    isEnabled: true,
  },
] as const;

export async function ensureDefaultPaymentConfigs(prisma: PrismaClient) {
  const existing = await prisma.topUpPaymentConfig.findMany();
  const existingMethods = new Set(existing.map((c) => c.method));
  const missing = DEFAULT_PAYMENT_CONFIGS.filter((c) => !existingMethods.has(c.method));
  if (missing.length > 0) {
    for (const entry of missing) {
      await prisma.topUpPaymentConfig.create({ data: entry }).catch(() => undefined);
    }
    return prisma.topUpPaymentConfig.findMany({ orderBy: { method: 'asc' } });
  }
  return existing.sort((a, b) => a.method.localeCompare(b.method));
}

export async function getTopUpPaymentMethods(prisma: PrismaClient) {
  const configs = await ensureDefaultPaymentConfigs(prisma);
  return configs.map(mapTopUpPaymentConfig);
}

export async function getTopUpPackages(prisma: PrismaClient, category?: TopUpCategory) {
  const existingCount = await prisma.topUpPackage.count();
  if (existingCount === 0) {
    await prisma.topUpPackage.createMany({ data: DEFAULT_TOPUP_PACKAGES }).catch(() => undefined);
  }

  const packages = await prisma.topUpPackage.findMany({
    where: {
      isActive: true,
      ...(category ? { category } : {}),
    },
    orderBy: [{ category: 'asc' }, { sortOrder: 'asc' }],
  });

  return packages.map(mapTopUpPackage);
}

export async function createTopUpOrderRecord(prisma: PrismaClient, input: CreateTopUpOrderInput) {
  const userId = assertValidObjectId(input.userId, 'userId');
  const packageId = assertValidObjectId(input.packageId, 'packageId');

  const [user, pkg] = await Promise.all([
    prisma.user.findUnique({ where: { id: userId }, select: { id: true } }),
    prisma.topUpPackage.findUnique({ where: { id: packageId } }),
  ]);

  if (!user) throw new NotFoundError('User not found');
  if (!pkg || !pkg.isActive) throw new NotFoundError('Top-up package not found');

  const now = new Date();
  const yyyymmdd = `${now.getUTCFullYear()}${String(now.getUTCMonth() + 1).padStart(2, '0')}${String(now.getUTCDate()).padStart(2, '0')}`;
  const orderCode = `TK-${yyyymmdd}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;

  const trimmedTxn = input.gatewayTxnId?.trim() || null;

  const order = await prisma.topUpOrder.create({
    data: {
      orderCode,
      userId,
      packageId: pkg.id,
      categoryName: pkg.category,
      amount: pkg.amount,
      priceBdt: pkg.priceBdt,
      method: input.method,
      accountNumber: input.accountNumber.trim(),
      gatewayTxnId: trimmedTxn,
      status: TopUpStatus.processing,
      currentStep: 2,
      statusMessage: trimmedTxn
        ? `Waiting for Admin approval (TrxID: ${trimmedTxn})`
        : `Waiting for Admin approval (${input.method})`,
    },
  });

  return mapTopUpOrder(order);
}

export async function listUserTopUpOrders(
  prisma: PrismaClient,
  userId: string,
  status?: string,
  page = 1,
) {
  const cleanUserId = assertValidObjectId(userId, 'userId');
  const safePage = Math.max(1, Number.isFinite(page) ? page : 1);
  const limit = 20;

  const validStatus =
    status === 'processing' || status === 'completed' || status === 'failed'
      ? (status as TopUpStatus)
      : undefined;

  const orders = await prisma.topUpOrder.findMany({
    where: {
      userId: cleanUserId,
      ...(validStatus ? { status: validStatus } : {}),
    },
    orderBy: { createdAt: 'desc' },
    skip: (safePage - 1) * limit,
    take: limit,
  });

  const mapped = orders.map(mapTopUpOrder);
  return {
    currentProcesses: mapped.filter((o) => o.status === 'processing'),
    previousPurchases: mapped.filter((o) => o.status !== 'processing'),
  };
}

export async function getUserTopUpOrderById(prisma: PrismaClient, userId: string, orderId: string) {
  const cleanUserId = assertValidObjectId(userId, 'userId');
  const cleanOrderId = assertValidObjectId(orderId, 'orderId');

  const order = await prisma.topUpOrder.findFirst({
    where: { id: cleanOrderId, userId: cleanUserId },
  });
  if (!order) throw new NotFoundError('Top-up order not found');

  return mapTopUpOrder(order);
}

export async function creditTopUpOrderInTx(
  tx: Prisma.TransactionClient,
  order: TopUpOrder,
  user: {
    id: string;
    level: number;
    vipTier: string | null;
    historicalTopup: number;
    levelPoints?: number | null;
    historicalConsumption: number;
  },
  options: { statusMessage: string; gatewayTxnId?: string | null },
) {
  const wallet = await tx.wallet.upsert({
    where: { userId: user.id },
    update: { diamonds: { increment: order.amount } },
    create: { userId: user.id, diamonds: order.amount, beans: 0 },
  });

  const rules = await loadLevelRules(tx);
  const { level: nextLevel, levelPoints: nextLevelPoints } = advanceLevelFromTopup(
    user.level,
    user.levelPoints ?? 0,
    order.amount,
    rules,
  );

  await tx.user.update({
    where: { id: user.id },
    data: {
      historicalTopup: { increment: order.amount },
      level: nextLevel,
      levelPoints: nextLevelPoints,
    },
  });

  const updatedOrder = await tx.topUpOrder.update({
    where: { id: order.id },
    data: {
      status: TopUpStatus.completed,
      currentStep: 3,
      statusMessage: options.statusMessage,
      gatewayTxnId: options.gatewayTxnId?.trim() || order.gatewayTxnId || `TXN-${order.orderCode}`,
      completedAt: new Date(),
    },
  });

  await tx.walletTransaction.create({
    data: {
      userId: user.id,
      currency: 'DIAMONDS',
      type: 'TOPUP_CREDIT',
      amount: order.amount,
      balanceAfter: wallet.diamonds,
      referenceId: order.id,
      note: `Top-up ${order.orderCode}`,
    },
  });

  return {
    order: updatedOrder,
    wallet,
    nextLevel,
  };
}

export async function verifyUserTopUpPurchase(
  prisma: PrismaClient,
  userId: string,
  orderId: string,
  gatewayTxnId?: string,
) {
  const cleanUserId = assertValidObjectId(userId, 'userId');
  const trimmedOrderId = orderId.trim();
  const isObjId = OBJECT_ID_REGEX.test(trimmedOrderId);

  return prisma.$transaction(async (tx) => {
    const order = await tx.topUpOrder.findFirst({
      where: {
        userId: cleanUserId,
        ...(isObjId ? { id: trimmedOrderId } : { orderCode: trimmedOrderId }),
      },
    });
    if (!order) throw new NotFoundError('Top-up order not found');

    const user = await tx.user.findUnique({
      where: { id: cleanUserId },
      select: {
        id: true,
        level: true,
        vipTier: true,
        historicalTopup: true,
        levelPoints: true,
        historicalConsumption: true,
      },
    });
    if (!user) throw new NotFoundError('User not found');

    if (order.status === TopUpStatus.completed) {
      const wallet = await tx.wallet.upsert({
        where: { userId: cleanUserId },
        update: {},
        create: { userId: cleanUserId, diamonds: 0, beans: 0 },
      });
      return {
        verified: true,
        alreadyVerified: true,
        order: mapTopUpOrder(order),
        balance: {
          diamonds: wallet.diamonds,
          beans: wallet.beans,
          level: user.level,
          vipTier: user.vipTier,
        },
      };
    }

    if (order.status === TopUpStatus.failed) {
      throw new BadRequestError('Failed order cannot be verified');
    }

    const {
      order: updatedOrder,
      wallet,
      nextLevel,
    } = await creditTopUpOrderInTx(tx, order, user, {
      statusMessage: 'Diamonds credited to your wallet',
      gatewayTxnId,
    });

    return {
      verified: true,
      alreadyVerified: false,
      order: mapTopUpOrder(updatedOrder),
      balance: {
        diamonds: wallet.diamonds,
        beans: wallet.beans,
        level: nextLevel,
        vipTier: user.vipTier,
      },
    };
  });
}
