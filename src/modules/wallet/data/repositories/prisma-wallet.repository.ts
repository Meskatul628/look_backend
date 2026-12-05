import { PrismaClient } from '@prisma/client';
import { DEFAULT_LEVEL_RULES } from '@core/constants/economy-catalog';
import { NotFoundError } from '@core/errors/app-error';
import { IRealtimePublisher } from '@core/interfaces/realtime-publisher';
import {
  CreateTopUpOrderInput,
  CreateWithdrawInput,
  SendGiftInput,
  WalletBalanceEntity,
} from '../../domain/entities/wallet.entity';
import { IWalletRepository } from '../../domain/repositories/wallet.repository';
import {
  createWithdrawOrderRecord,
  executeSendGift,
  getGiftCatalogItems,
  listUserWithdrawRequests,
} from './prisma-wallet-economy.helper';
import {
  assertValidObjectId,
  createTopUpOrderRecord,
  getTopUpPackages,
  getUserTopUpOrderById,
  listUserTopUpOrders,
  verifyUserTopUpPurchase,
} from './prisma-wallet-topup.helper';

export class PrismaWalletRepository implements IWalletRepository {
  constructor(
    protected readonly prisma: PrismaClient,
    protected readonly realtimePublisher?: IRealtimePublisher,
  ) {}

  async getBalance(userId: string): Promise<WalletBalanceEntity> {
    const cleanUserId = assertValidObjectId(userId, 'userId');
    const user = await this.prisma.user.findUnique({
      where: { id: cleanUserId },
      select: { id: true, level: true, vipTier: true },
    });
    if (!user) throw new NotFoundError('User not found');

    const wallet = await this.prisma.wallet.upsert({
      where: { userId: cleanUserId },
      update: {},
      create: { userId: cleanUserId, diamonds: 0, beans: 0 },
    });

    return {
      diamonds: wallet.diamonds,
      beans: wallet.beans,
      level: user.level,
      vipTier: user.vipTier,
    };
  }

  async getPackages(category?: 'Gold' | 'Silver' | 'Diamond'): Promise<unknown[]> {
    return getTopUpPackages(this.prisma, category);
  }

  async createTopUpOrder(input: CreateTopUpOrderInput): Promise<unknown> {
    return createTopUpOrderRecord(this.prisma, input);
  }

  async listTopUpOrders(
    userId: string,
    status?: string,
    page?: number,
  ): Promise<{ currentProcesses: unknown[]; previousPurchases: unknown[] }> {
    return listUserTopUpOrders(this.prisma, userId, status, page);
  }

  async getTopUpOrderById(userId: string, orderId: string): Promise<unknown> {
    return getUserTopUpOrderById(this.prisma, userId, orderId);
  }

  async verifyTopUpPurchase(
    userId: string,
    orderId: string,
    gatewayTxnId?: string,
  ): Promise<unknown> {
    return verifyUserTopUpPurchase(this.prisma, userId, orderId, gatewayTxnId);
  }

  async getGiftCatalog(tab?: string): Promise<unknown[]> {
    return getGiftCatalogItems(this.prisma, tab);
  }

  async sendGift(input: SendGiftInput): Promise<unknown> {
    return executeSendGift(this.prisma, input, this.realtimePublisher);
  }

  async createWithdrawRequest(input: CreateWithdrawInput): Promise<unknown> {
    return createWithdrawOrderRecord(this.prisma, input);
  }

  async listWithdrawRequests(userId: string, page?: number, limit?: number): Promise<unknown[]> {
    return listUserWithdrawRequests(this.prisma, userId, page, limit);
  }

  async getMyLevelProgress(userId: string): Promise<unknown> {
    const trimmed = assertValidObjectId(userId, 'userId');

    const [user, dbRules] = await Promise.all([
      this.prisma.user.findUnique({
        where: { id: trimmed },
        select: {
          id: true,
          level: true,
          historicalTopup: true,
          historicalConsumption: true,
        },
      }),
      this.prisma.levelRule.findMany({ orderBy: { level: 'asc' } }),
    ]);

    if (!user) {
      throw new NotFoundError('User not found');
    }

    const rules =
      dbRules.length > 0
        ? dbRules.map((r) => ({ level: r.level, label: r.label, requiredPoints: r.requiredPoints }))
        : [...DEFAULT_LEVEL_RULES];

    const points = Math.max(user.historicalTopup, user.historicalConsumption);

    let currentIdx = 0;
    for (let i = 0; i < rules.length; i += 1) {
      if (points >= rules[i].requiredPoints) {
        currentIdx = i;
      }
    }

    const currentRule = rules[currentIdx];
    const isMax = currentIdx >= rules.length - 1;
    const nextRule = isMax ? currentRule : rules[currentIdx + 1];
    const remainingPoints = isMax ? 0 : Math.max(0, nextRule.requiredPoints - points);
    const span = nextRule.requiredPoints - currentRule.requiredPoints;
    const progress =
      isMax || span <= 0
        ? 1
        : Math.min(1, Math.max(0, (points - currentRule.requiredPoints) / span));

    if (user.level !== currentRule.level) {
      await this.prisma.user.update({
        where: { id: user.id },
        data: { level: currentRule.level },
      });
    }

    return {
      level: currentRule.level,
      label: currentRule.label,
      points,
      historicalTopup: user.historicalTopup,
      historicalConsumption: user.historicalConsumption,
      nextLevel: nextRule.level,
      nextLabel: nextRule.label,
      nextRequiredPoints: nextRule.requiredPoints,
      remainingPoints,
      isMax,
      progress,
      rules,
    };
  }
}
