import { PrismaClient } from '@prisma/client';
import { RankingEntryEntity } from '../../domain/entities/ranking.entity';
import { IRankingRepository } from '../../domain/repositories/ranking.repository';

export class PrismaRankingRepository implements IRankingRepository {
  constructor(protected readonly prisma: PrismaClient) {}

  async getTopRanking(period: 'weekly' | 'monthly'): Promise<RankingEntryEntity[]> {
    const days = period === 'monthly' ? 30 : 7;
    const cutoff = new Date(Date.now() - days * 24 * 60 * 60 * 1000);

    const grouped = await this.prisma.giftTransaction.groupBy({
      by: ['recipientId'],
      where: { createdAt: { gte: cutoff } },
      _sum: { beansEarned: true, totalCoins: true },
      orderBy: { _sum: { beansEarned: 'desc' } },
      take: 15,
    });

    const recipientIds = grouped.map((g) => g.recipientId);
    const rankedUsers =
      recipientIds.length > 0
        ? await this.prisma.user.findMany({
            where: {
              id: { in: recipientIds },
              OR: [{ isBanned: false }, { isBanned: null }, { isBanned: { isSet: false } }],
            },
            select: { id: true, name: true, level: true, avatarUrl: true },
          })
        : [];
    const userMap = new Map(rankedUsers.map((u) => [u.id, u]));

    const entries: RankingEntryEntity[] = [];
    for (const row of grouped) {
      const user = userMap.get(row.recipientId);
      if (!user) continue;
      const numericScore = row._sum.beansEarned ?? row._sum.totalCoins ?? 0;
      entries.push({
        rank: entries.length + 1,
        userId: user.id,
        name: user.name,
        level: user.level,
        score: numericScore.toLocaleString('en-US'),
        avatarUrl: user.avatarUrl,
      });
    }

    if (entries.length < 15) {
      const usedIds = new Set(entries.map((e) => e.userId));
      const remaining = 15 - entries.length;
      const fallbackUsers = await this.prisma.user.findMany({
        where: {
          id: { notIn: Array.from(usedIds) },
          isVerified: true,
          OR: [{ isBanned: false }, { isBanned: null }, { isBanned: { isSet: false } }],
        },
        orderBy: [
          { historicalTopup: 'desc' },
          { historicalConsumption: 'desc' },
          { level: 'desc' },
        ],
        take: remaining,
        select: {
          id: true,
          name: true,
          level: true,
          avatarUrl: true,
          historicalTopup: true,
          historicalConsumption: true,
        },
      });

      for (const u of fallbackUsers) {
        const numericScore = Math.max(u.historicalTopup, u.historicalConsumption);
        entries.push({
          rank: entries.length + 1,
          userId: u.id,
          name: u.name,
          level: u.level,
          score: numericScore.toLocaleString('en-US'),
          avatarUrl: u.avatarUrl,
        });
      }
    }

    return entries;
  }
}
