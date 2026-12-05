import crypto from 'node:crypto';
import { PrismaClient, TopUpCategory, TopUpOrder, TopUpPackage, TopUpStatus } from '@prisma/client';
import {
  DEFAULT_LEVEL_RULES,
  DEFAULT_TOPUP_PACKAGES,
  resolveLevelFromPoints,
} from '@core/constants/economy-catalog';
import { BadRequestError, NotFoundError } from '@core/errors/app-error';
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

  const order = await prisma.topUpOrder.create({
    data: {
      orderCode,
      userId,
      packageId: pkg.id,
      categoryName: pkg.category,
      amount: pkg.amount,
      priceBdt: pkg.priceBdt,
      method: input.method,
      accountNumber: maskAccountNumber(input.accountNumber),
      gatewayTxnId: input.gatewayTxnId?.trim() || null,
      status: TopUpStatus.processing,
      currentStep: 2,
      statusMessage: `Verifying ${input.method} payment confirmation...`,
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

    const wallet = await tx.wallet.upsert({
      where: { userId: cleanUserId },
      update: { diamonds: { increment: order.amount } },
      create: { userId: cleanUserId, diamonds: order.amount, beans: 0 },
    });

    const dbRules = await tx.levelRule.findMany({ orderBy: { level: 'asc' } });
    const rules =
      dbRules.length > 0
        ? dbRules.map((r) => ({ level: r.level, label: r.label, requiredPoints: r.requiredPoints }))
        : DEFAULT_LEVEL_RULES;

    const newHistoricalTopup = user.historicalTopup + order.amount;
    const points = Math.max(newHistoricalTopup, user.historicalConsumption);
    const nextLevel = resolveLevelFromPoints(points, rules);

    await tx.user.update({
      where: { id: cleanUserId },
      data: {
        historicalTopup: { increment: order.amount },
        level: nextLevel,
      },
    });

    const updatedOrder = await tx.topUpOrder.update({
      where: { id: order.id },
      data: {
        status: TopUpStatus.completed,
        currentStep: 3,
        statusMessage: 'Diamonds credited to your wallet',
        gatewayTxnId: gatewayTxnId?.trim() || order.gatewayTxnId || `TXN-${order.orderCode}`,
        completedAt: new Date(),
      },
    });

    await tx.walletTransaction.create({
      data: {
        userId: cleanUserId,
        currency: 'DIAMONDS',
        type: 'TOPUP_CREDIT',
        amount: order.amount,
        balanceAfter: wallet.diamonds,
        referenceId: order.id,
        note: `Top-up ${order.orderCode}`,
      },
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
