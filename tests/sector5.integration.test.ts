import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { PrismaClient } from '@prisma/client';
import { createApp } from '../src/app';
import { createContainer } from '../src/core/di/container';
import { signAccessToken } from '@core/utils/jwt';
import { PrismaDiscoverRepository } from '@modules/discover/data/repositories/prisma-discover.repository';
import { PrismaInvitationRepository } from '@modules/invitation/data/repositories/prisma-invitation.repository';
import { PrismaRankingRepository } from '@modules/ranking/data/repositories/prisma-ranking.repository';
import { PrismaWalletRepository } from '@modules/wallet/data/repositories/prisma-wallet.repository';

describe('Sector 5 — Discover, Ranking, My Level & Invitation Tests', () => {
  const viewerId = '6b0bc4a172aae9e26c3700e1';
  const hostId = '6b0bc4a172aae9e26c3700e2';
  const roomId = '6b0bc4a172aae9e26c3700f1';
  const token = signAccessToken({ sub: viewerId, role: 'USER', isGuest: false });

  it('discoverHosts filters active rooms & standby hosts by region and search', async () => {
    const mockPrisma = {
      userBlock: { findMany: vi.fn().mockResolvedValue([]) },
      userFollow: { findMany: vi.fn().mockResolvedValue([]) },
      liveRoom: {
        findMany: vi.fn().mockResolvedValue([
          {
            id: roomId,
            hostId,
            title: 'Party Night',
            mode: 'party',
            status: 'LIVE',
            countryFlag: '🇧🇩',
            coinsPerMinute: 80,
            viewerCount: 45,
            isPkActive: true,
          },
        ]),
      },
      user: {
        findMany: vi
          .fn()
          .mockResolvedValueOnce([
            {
              id: hostId,
              displayId: '104821',
              name: 'Aria Live',
              avatarUrl: null,
              country: 'Bangladesh',
              countryFlag: '🇧🇩',
              level: 12,
              callCoinsPerMinute: 60,
            },
          ])
          .mockResolvedValueOnce([])
          .mockResolvedValue([]),
      },
    } as unknown as PrismaClient;

    const repo = new PrismaDiscoverRepository(mockPrisma);
    const list = await repo.discoverHosts({
      viewerId,
      tab: 'all',
      region: '🇧🇩',
      search: 'Aria',
      page: 1,
      limit: 20,
    });

    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({
      roomId,
      hostId,
      name: 'Aria Live',
      coinsPerMinute: 80,
      live: true,
      mode: 'party',
      isPkActive: true,
    });

    const emptyRegion = await repo.discoverHosts({
      viewerId,
      tab: 'all',
      region: '🇺🇸',
      page: 1,
      limit: 20,
    });
    expect(emptyRegion).toHaveLength(0);
  });

  it('getHostDetails returns live room & host metadata', async () => {
    const mockPrisma = {
      user: {
        findUnique: vi.fn().mockResolvedValue({
          id: hostId,
          displayId: '200100',
          name: 'Elena',
          avatarUrl: null,
          countryFlag: '🇺🇸',
          level: 8,
          callCoinsPerMinute: 60,
        }),
      },
      liveRoom: {
        findFirst: vi.fn().mockResolvedValue(null),
      },
    } as unknown as PrismaClient;

    const repo = new PrismaDiscoverRepository(mockPrisma);
    const details = await repo.getHostDetails(hostId);
    expect(details).toMatchObject({
      hostId,
      name: 'Elena',
      live: false,
      coinsPerMinute: 60,
    });
  });

  it('getTopRanking ranks gift receivers by beans earned inside the period window', async () => {
    const groupBy = vi.fn().mockResolvedValue([
      { recipientId: hostId, _sum: { beansEarned: 25_000 } },
      { recipientId: viewerId, _sum: { beansEarned: 5_000 } },
    ]);
    const findMany = vi.fn().mockResolvedValue([
      { id: viewerId, name: 'Runner Up', level: 4, avatarUrl: '/uploads/a.png' },
      { id: hostId, name: 'Top Star', level: 10, avatarUrl: null },
    ]);
    const mockPrisma = {
      giftTransaction: { groupBy },
      user: { findMany },
    } as unknown as PrismaClient;
    const repo = new PrismaRankingRepository(mockPrisma);

    const before = Date.now();
    const weekly = await repo.getTopRanking('weekly');
    expect(weekly).toEqual([
      { rank: 1, userId: hostId, name: 'Top Star', level: 10, score: '25,000', avatarUrl: null },
      {
        rank: 2,
        userId: viewerId,
        name: 'Runner Up',
        level: 4,
        score: '5,000',
        avatarUrl: '/uploads/a.png',
      },
    ]);

    const dayMs = 24 * 60 * 60 * 1000;
    const weeklyCutoff = groupBy.mock.calls[0][0].where.createdAt.gte.getTime();
    expect(before - weeklyCutoff).toBeGreaterThanOrEqual(7 * dayMs - 1000);
    expect(before - weeklyCutoff).toBeLessThanOrEqual(7 * dayMs + 1000);

    await repo.getTopRanking('monthly');
    const monthlyCutoff = groupBy.mock.calls[1][0].where.createdAt.gte.getTime();
    expect(before - monthlyCutoff).toBeGreaterThanOrEqual(30 * dayMs - 1000);
    expect(before - monthlyCutoff).toBeLessThanOrEqual(30 * dayMs + 1000);
  });

  it('getTopRanking returns an empty board when nobody received gifts in the period', async () => {
    const findMany = vi.fn();
    const mockPrisma = {
      giftTransaction: { groupBy: vi.fn().mockResolvedValue([]) },
      user: { findMany },
    } as unknown as PrismaClient;

    const ranking = await new PrismaRankingRepository(mockPrisma).getTopRanking('weekly');
    expect(ranking).toEqual([]);
    // No padding with unrelated users that have no score for the period.
    expect(findMany).not.toHaveBeenCalled();
  });

  it('getTopRanking skips banned receivers and still fills the top 15 from later pages', async () => {
    const oid = (n: number) => `6b0bc4a172aae9e26c37${String(n).padStart(4, '0')}`;
    const rows = Array.from({ length: 40 }, (_, i) => ({
      recipientId: oid(i),
      _sum: { beansEarned: (40 - i) * 100 },
    }));
    const bannedIds = new Set(Array.from({ length: 20 }, (_, i) => oid(i)));

    const groupBy = vi
      .fn()
      .mockImplementation(async ({ skip, take }: { skip: number; take: number }) =>
        rows.slice(skip, skip + take),
      );
    const findMany = vi
      .fn()
      .mockImplementation(async ({ where }: { where: { id: { in: string[] } } }) =>
        where.id.in
          .filter((id) => !bannedIds.has(id))
          .map((id) => ({ id, name: `User ${id.slice(-2)}`, level: 1, avatarUrl: null })),
      );
    const mockPrisma = {
      giftTransaction: { groupBy },
      user: { findMany },
    } as unknown as PrismaClient;

    const ranking = await new PrismaRankingRepository(mockPrisma).getTopRanking('monthly');

    expect(ranking).toHaveLength(15);
    expect(ranking.map((e) => e.rank)).toEqual(Array.from({ length: 15 }, (_, i) => i + 1));
    // First 20 receivers are banned, so #1 is the 21st row and scores keep descending.
    expect(ranking[0]).toMatchObject({ userId: oid(20), score: '2,000' });
    expect(ranking[14]).toMatchObject({ userId: oid(34), score: '600' });
    expect(groupBy).toHaveBeenCalledTimes(2);
  });

  it('getMyLevelProgress calculates level progress and rules accurately', async () => {
    const mockPrisma = {
      user: {
        findUnique: vi.fn().mockResolvedValue({
          id: viewerId,
          level: 0,
          historicalTopup: 15_000,
          historicalConsumption: 4_000,
        }),
        update: vi.fn().mockResolvedValue({}),
      },
      levelRule: { findMany: vi.fn().mockResolvedValue([]) },
    } as unknown as PrismaClient;

    const repo = new PrismaWalletRepository(mockPrisma);
    const progress = (await repo.getMyLevelProgress(viewerId)) as Record<string, unknown>;
    expect(progress.level).toBe(1);
    expect(progress.points).toBe(15_000);
    expect(progress.nextLevel).toBe(2);
    expect(progress.remainingPoints).toBe(15_000);
    expect(Array.isArray(progress.rules)).toBe(true);
  });

  it('GET /levels/me serves Lv0 for a new user and MAX for the top rule, using seeded DB rules', async () => {
    const dbRules = [
      { id: 'r0', level: 0, label: 'Lv0', requiredPoints: 0 },
      { id: 'r1', level: 1, label: 'Lv1', requiredPoints: 10_000 },
      { id: 'r20', level: 20, label: 'Lv20', requiredPoints: 1_000_000_000 },
    ];
    const findUnique = vi.fn();
    const userUpdate = vi.fn().mockResolvedValue({});
    const mockPrisma = {
      user: { findUnique, update: userUpdate },
      levelRule: { findMany: vi.fn().mockResolvedValue(dbRules) },
    } as unknown as PrismaClient;
    const app = createApp(createContainer({ prisma: mockPrisma }));

    const unauth = await request(app).get('/api/v1/levels/me');
    expect(unauth.status).toBe(401);

    findUnique.mockResolvedValueOnce({
      id: viewerId,
      level: 0,
      historicalTopup: 0,
      historicalConsumption: 0,
    });
    const fresh = await request(app)
      .get('/api/v1/levels/me')
      .set('Authorization', `Bearer ${token}`);
    expect(fresh.status).toBe(200);
    expect(fresh.body.data).toMatchObject({
      level: 0,
      label: 'Lv0',
      points: 0,
      nextLevel: 1,
      nextRequiredPoints: 10_000,
      remainingPoints: 10_000,
      isMax: false,
      progress: 0,
    });
    expect(fresh.body.data.rules).toEqual([
      { level: 0, label: 'Lv0', requiredPoints: 0 },
      { level: 1, label: 'Lv1', requiredPoints: 10_000 },
      { level: 20, label: 'Lv20', requiredPoints: 1_000_000_000 },
    ]);
    expect(userUpdate).not.toHaveBeenCalled();

    // Consumption above top-up decides the level; a stale stored level is repaired.
    findUnique.mockResolvedValueOnce({
      id: viewerId,
      level: 1,
      historicalTopup: 20_000,
      historicalConsumption: 1_500_000_000,
    });
    const maxed = await request(app)
      .get('/api/v1/levels/me')
      .set('Authorization', `Bearer ${token}`);
    expect(maxed.status).toBe(200);
    expect(maxed.body.data).toMatchObject({
      level: 20,
      points: 1_500_000_000,
      remainingPoints: 0,
      isMax: true,
      progress: 1,
    });
    expect(userUpdate).toHaveBeenCalledWith({ where: { id: viewerId }, data: { level: 20 } });
  });

  it('getMyInvitation aggregates referral code and earned bonus diamonds', async () => {
    const mockPrisma = {
      user: {
        findUnique: vi.fn().mockResolvedValue({ id: viewerId, referralCode: 'TUKI9999' }),
      },
      referralLog: {
        findMany: vi.fn().mockResolvedValue([{ bonusDiamonds: 500 }, { bonusDiamonds: 500 }]),
      },
    } as unknown as PrismaClient;

    const repo = new PrismaInvitationRepository(mockPrisma);
    const summary = await repo.getMyInvitation(viewerId);
    expect(summary).toEqual({
      referralCode: 'TUKI9999',
      bonusDiamonds: 500,
      invitedCount: 2,
      totalEarnedDiamonds: 1000,
    });
  });

  it('validates Sector 5 HTTP routes via Supertest and createApp(container)', async () => {
    const container = createContainer({ checkDatabaseHealth: async () => true });
    container.controllers.ranking = {
      ...container.controllers.ranking,
      getTopRanking: async (_req, res) => {
        res.json({
          success: true,
          data: [
            { rank: 1, userId: hostId, name: 'Star', level: 5, score: '1,000', avatarUrl: null },
          ],
        });
      },
    };
    const app = createApp(container);

    const badDiscover = await request(app)
      .get('/api/v1/hosts/discover?tab=invalid')
      .set('Authorization', `Bearer ${token}`);
    expect(badDiscover.status).toBe(400);

    const badRanking = await request(app)
      .get('/api/v1/ranking?period=yearly')
      .set('Authorization', `Bearer ${token}`);
    expect(badRanking.status).toBe(400);

    const okRanking = await request(app)
      .get('/api/v1/ranking?period=weekly')
      .set('Authorization', `Bearer ${token}`);
    expect(okRanking.status).toBe(200);
    expect(okRanking.body.data[0].name).toBe('Star');
  });
});
