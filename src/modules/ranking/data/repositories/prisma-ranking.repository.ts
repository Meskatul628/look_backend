import { PrismaClient } from '@prisma/client';
import { RankingEntryEntity } from '../../domain/entities/ranking.entity';
import { IRankingRepository } from '../../domain/repositories/ranking.repository';

const TOP_LIMIT = 15;
const PAGE_SIZE = 30;
const PERIOD_DAYS = { weekly: 7, monthly: 30 } as const;

export class PrismaRankingRepository implements IRankingRepository {
  constructor(protected readonly prisma: PrismaClient) {}

  /**
   * Top gift receivers of the period, ranked by beans earned from gifts inside
   * that window. Only users with a real score are ranked: an empty period
   * returns an empty list rather than placeholder rows.
   */
  async getTopRanking(period: 'weekly' | 'monthly'): Promise<RankingEntryEntity[]> {
    const cutoff = new Date(Date.now() - PERIOD_DAYS[period] * 24 * 60 * 60 * 1000);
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
        select: { id: true, name: true, level: true, avatarUrl: true },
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
          level: user.level,
          score: score.toLocaleString('en-US'),
          avatarUrl: user.avatarUrl,
        });
      }

      if (grouped.length < PAGE_SIZE) break;
    }

    return entries;
  }
}
