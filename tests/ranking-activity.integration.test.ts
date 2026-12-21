import { describe, expect, it, vi } from 'vitest';
import { PrismaClient } from '@prisma/client';
import { PrismaRankingRepository } from '@modules/ranking/data/repositories/prisma-ranking.repository';

describe('Ranking combines gifts, completed top-ups, and approved/paid withdrawals', () => {
  it('sums gift beans, completed top-up diamonds, paid/approved withdraws, and call/offer rewards', async () => {
    const u1 = '6b0bc4a172aae9e26c3700e1';
    const u2 = '6b0bc4a172aae9e26c3700e2';
    const uBanned = '6b0bc4a172aae9e26c3700e3';

    const mockPrisma = {
      giftTransaction: {
        groupBy: vi.fn().mockResolvedValue([{ recipientId: u2, _sum: { beansEarned: 6000 } }]),
      },
      topUpOrder: {
        groupBy: vi.fn().mockResolvedValue([
          { userId: u1, _sum: { amount: 4000 } },
          { userId: uBanned, _sum: { amount: 99000 } },
        ]),
      },
      withdrawRequest: {
        groupBy: vi.fn().mockResolvedValue([{ userId: u1, _sum: { beansAmount: 7000 } }]),
      },
      walletTransaction: {
        groupBy: vi.fn().mockResolvedValue([{ userId: u2, _sum: { amount: 1500 } }]),
      },
      user: {
        findMany: vi.fn().mockResolvedValue([
          { id: u1, name: 'Shakil', level: 2, wallet: { diamonds: 2_001 }, avatarUrl: null },
          { id: u2, name: 'Mrs', level: 4, wallet: { diamonds: 0 }, avatarUrl: '/uploads/mrs.jpg' },
        ]),
      },
    } as unknown as PrismaClient;

    const repo = new PrismaRankingRepository(mockPrisma);
    const ranking = await repo.getTopRanking('weekly');

    expect(ranking).toEqual([
      {
        rank: 1,
        userId: u1,
        name: 'Shakil',
        level: 2,
        score: '11,000',
        avatarUrl: null,
      },
      {
        rank: 2,
        userId: u2,
        name: 'Mrs',
        level: 0,
        score: '7,500',
        avatarUrl: '/uploads/mrs.jpg',
      },
    ]);
  });
});
