import { PrismaClient } from '@prisma/client';
import { NotFoundError } from '@core/errors/app-error';
import { IRealtimePublisher } from '@core/interfaces/realtime-publisher';
import { computeLevelStageProgress, loadLevelRules } from '@core/utils/level-progress';
import {
  CreateTopUpOrderInput,
  CreateWithdrawInput,
  SendGiftInput,
  WalletBalanceEntity,
  WalletBonusInbox,
} from '../../domain/entities/wallet.entity';
import { IWalletRepository } from '../../domain/repositories/wallet.repository';
import {
  createWithdrawOrderRecord,
  executeSendGift,
  getGiftCatalogItems,
  getWithdrawConfig as loadWithdrawConfig,
  listUserWithdrawRequests,
} from './prisma-wallet-economy.helper';
import {
  assertValidObjectId,
  createTopUpOrderRecord,
  getTopUpPackages,
  getTopUpPaymentMethods,
  getUserTopUpOrderById,
  listUserTopUpOrders,
  verifyUserTopUpPurchase,
} from './prisma-wallet-topup.helper';

export class PrismaWalletRepository implements IWalletRepository {
  constructor(
    protected readonly prisma: PrismaClient,
    protected readonly realtimePublisher?: IRealtimePublisher,
  ) {}

  async listBonuses(userId: string, cursor?: string): Promise<WalletBonusInbox> {
    const pageSize = 30;
    const filter = { userId };
    if (cursor) {
      const owned = await this.prisma.walletBonus.findFirst({
        where: { ...filter, id: cursor },
        select: { id: true },
      });
      if (!owned) throw new NotFoundError('Wallet bonus not found');
    }

    const [rows, unread] = await Promise.all([
      this.prisma.walletBonus.findMany({
        where: filter,
        ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: pageSize + 1,
        select: { id: true, diamonds: true, beans: true, createdAt: true, readAt: true },
      }),
      this.prisma.walletBonus.count({ where: { ...filter, readAt: null } }),
    ]);
    const items = rows.slice(0, pageSize);
    return { items, unread, nextCursor: rows.length > pageSize ? items[pageSize - 1].id : null };
  }

  async markBonusRead(userId: string, bonusId?: string): Promise<void> {
    await this.prisma.walletBonus.updateMany({
      where: { userId, readAt: null, ...(bonusId ? { id: bonusId } : {}) },
      data: { readAt: new Date() },
    });
  }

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

  async getPaymentMethods(): Promise<unknown[]> {
    return getTopUpPaymentMethods(this.prisma);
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

  async getWithdrawConfig(): Promise<unknown> {
    return loadWithdrawConfig(this.prisma);
  }

  async getMyLevelProgress(userId: string): Promise<unknown> {
    const trimmed = assertValidObjectId(userId, 'userId');

    const [user, rules] = await Promise.all([
      this.prisma.user.findUnique({
        where: { id: trimmed },
        select: {
          id: true,
          level: true,
          historicalTopup: true,
          levelPoints: true,
          historicalConsumption: true,
        },
      }),
      loadLevelRules(this.prisma),
    ]);

    if (!user) {
      throw new NotFoundError('User not found');
    }

    const storedPoints = Math.max(0, user.levelPoints ?? 0);
    const current = computeLevelStageProgress(user.level, storedPoints, rules);

    if (current.level > user.level || current.points !== storedPoints) {
      await this.prisma.user.update({
        where: { id: user.id },
        data: {
          level: Math.max(user.level, current.level),
          levelPoints: current.points,
        },
      });
    }

    return {
      level: current.level,
      label: current.label,
      points: current.points,
      historicalTopup: user.historicalTopup,
      historicalConsumption: user.historicalConsumption,
      nextLevel: current.nextLevel,
      nextLabel: current.nextLabel,
      nextRequiredPoints: current.nextRequiredPoints,
      remainingPoints: current.remainingPoints,
      isMax: current.isMax,
      progress: current.progress,
      rules,
    };
  }
}
