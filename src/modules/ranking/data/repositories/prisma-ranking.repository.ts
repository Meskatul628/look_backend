import { publicLevelWalletSelect, publicUserLevel } from '@core/utils/public-user-level';
import { PrismaClient, TopUpStatus, WalletTxType, WithdrawStatus } from '@prisma/client';
import { RankingEntryEntity } from '../../domain/entities/ranking.entity';
import { IRankingRepository } from '../../domain/repositories/ranking.repository';

const TOP_LIMIT = 15;
const PAGE_SIZE = 30;
const PERIOD_DAYS = { weekly: 7, monthly: 30 } as const;

export class PrismaRankingRepository implements IRankingRepository {
  constructor(protected readonly prisma: PrismaClient) {}

  private async getGiftOnlyRanking(cutoff: Date): Promise<RankingEntryEntity[]> {
    const entries: RankingEntryEntity[] = [];

    // Banned or deleted receivers are dropped after grouping, so keep paging
    // until the board is full instead of returning a short top 15.
    for (let skip = 0; entries.length < TOP_LIMIT; skip += PAGE_SIZE) {
      const grouped = await this.prisma.giftTransaction.groupBy({
        by: ['recipientId'],
        where: { createdAt: { gte: cutoff } },
        _sum: { beansEarned: true },
        orderBy: [{ _sum: { beansEarned: 'desc' } }, { recipientId: 'asc' }],
        skip,
        take: PAGE_SIZE,
      });
      if (grouped.length === 0) break;

      const users = await this.prisma.user.findMany({
        where: {
          id: { in: grouped.map((g) => g.recipientId) },
          OR: [{ isBanned: false }, { isBanned: null }, { isBanned: { isSet: false } }],
        },
        select: { id: true, name: true, level: true, wallet: publicLevelWalletSelect, avatarUrl: true },
      });
      const userMap = new Map(users.map((u) => [u.id, u]));

      for (const row of grouped) {
        if (entries.length >= TOP_LIMIT) break;
        const score = row._sum.beansEarned ?? 0;
        const user = userMap.get(row.recipientId);
        if (!user || score <= 0) continue;
        entries.push({
          rank: entries.length + 1,
          userId: user.id,
          name: user.name,
          level: publicUserLevel(user),
          score: score.toLocaleString('en-US'),
          avatarUrl: user.avatarUrl,
        });
      }

      if (grouped.length < PAGE_SIZE) break;
    }

    return entries;
  }

  /**
   * Top 15 active users/hosts of the period, ranked by combined period score:
   * gifts earned (beans) + completed top-up diamonds + approved/paid withdrawals +
   * call/offer earnings. Returns [] when no real activity exists in the window.
   */
  async getTopRanking(period: 'weekly' | 'monthly'): Promise<RankingEntryEntity[]> {
    const cutoff = new Date(Date.now() - PERIOD_DAYS[period] * 24 * 60 * 60 * 1000);

    const hasActivitySources =
      typeof (this.prisma as { topUpOrder?: { groupBy?: unknown } }).topUpOrder?.groupBy ===
        'function' ||
      typeof (this.prisma as { withdrawRequest?: { groupBy?: unknown } }).withdrawRequest
        ?.groupBy === 'function';

    if (!hasActivitySources) {
      return this.getGiftOnlyRanking(cutoff);
    }

    const [giftRows, topUpRows, withdrawRows, bonusRows] = await Promise.all([
      this.prisma.giftTransaction.groupBy({
        by: ['recipientId'],
        where: { createdAt: { gte: cutoff } },
        _sum: { beansEarned: true },
        orderBy: [{ _sum: { beansEarned: 'desc' } }, { recipientId: 'asc' }],
        take: 100,
      }),
      typeof this.prisma.topUpOrder?.groupBy === 'function'
        ? this.prisma.topUpOrder.groupBy({
            by: ['userId'],
            where: {
              status: TopUpStatus.completed,
              createdAt: { gte: cutoff },
            },
            _sum: { amount: true },
            orderBy: [{ _sum: { amount: 'desc' } }, { userId: 'asc' }],
            take: 100,
          })
        : Promise.resolve([]),
      typeof this.prisma.withdrawRequest?.groupBy === 'function'
        ? this.prisma.withdrawRequest.groupBy({
            by: ['userId'],
            where: {
              status: { in: [WithdrawStatus.approved, WithdrawStatus.paid] },
              createdAt: { gte: cutoff },
            },
            _sum: { beansAmount: true },
            orderBy: [{ _sum: { beansAmount: 'desc' } }, { userId: 'asc' }],
            take: 100,
          })
        : Promise.resolve([]),
      typeof this.prisma.walletTransaction?.groupBy === 'function'
        ? this.prisma.walletTransaction.groupBy({
            by: ['userId'],
            where: {
              type: { in: [WalletTxType.CALL_EARNED, WalletTxType.OFFER_REWARD] },
              createdAt: { gte: cutoff },
            },
            _sum: { amount: true },
            orderBy: [{ _sum: { amount: 'desc' } }, { userId: 'asc' }],
            take: 100,
          })
        : Promise.resolve([]),
    ]);

    const scoreByUserId = new Map<string, number>();
    const addScore = (userId: string, delta: number | null | undefined) => {
      if (!delta || delta <= 0) return;
      scoreByUserId.set(userId, (scoreByUserId.get(userId) ?? 0) + delta);
    };

    for (const row of giftRows) addScore(row.recipientId, row._sum.beansEarned);
    for (const row of topUpRows) addScore(row.userId, row._sum.amount);
    for (const row of withdrawRows) addScore(row.userId, row._sum.beansAmount);
    for (const row of bonusRows) addScore(row.userId, row._sum.amount);

    if (scoreByUserId.size === 0) return [];

    const rankedIds = [...scoreByUserId.entries()]
      .sort((a, b) => (b[1] !== a[1] ? b[1] - a[1] : a[0].localeCompare(b[0])))
      .map(([id]) => id);

    const users = await this.prisma.user.findMany({
      where: {
        id: { in: rankedIds },
        OR: [{ isBanned: false }, { isBanned: null }, { isBanned: { isSet: false } }],
      },
      select: { id: true, name: true, level: true, wallet: publicLevelWalletSelect, avatarUrl: true },
    });
    const userMap = new Map(users.map((u) => [u.id, u]));

    const entries: RankingEntryEntity[] = [];
    for (const userId of rankedIds) {
      if (entries.length >= TOP_LIMIT) break;
      const user = userMap.get(userId);
      const score = scoreByUserId.get(userId) ?? 0;
      if (!user || score <= 0) continue;
      entries.push({
        rank: entries.length + 1,
        userId: user.id,
        name: user.name,
        level: publicUserLevel(user),
        score: score.toLocaleString('en-US'),
        avatarUrl: user.avatarUrl,
      });
    }

    return entries;
  }
}
