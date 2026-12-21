import { IStorageProvider } from '@core/interfaces/storage-provider';
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { PrismaClient } from '@prisma/client';
import { createApp } from '../src/app';
import { createContainer } from '../src/core/di/container';
import { signAccessToken } from '@core/utils/jwt';
import { advanceLevelFromTopup, computeLevelStageProgress } from '@core/utils/level-progress';
import { DEFAULT_LEVEL_RULES } from '@core/constants/economy-catalog';
import { PrismaDiscoverRepository } from '@modules/discover/data/repositories/prisma-discover.repository';
import { PrismaInvitationRepository } from '@modules/invitation/data/repositories/prisma-invitation.repository';
import { PrismaRankingRepository } from '@modules/ranking/data/repositories/prisma-ranking.repository';
import { PrismaUserRepository } from '@modules/user/data/repositories/prisma-user.repository';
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
      multiGuestRequest: { findMany: vi.fn().mockResolvedValue([]) },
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
        count: vi.fn().mockResolvedValue(0),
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
      { id: viewerId, name: 'Runner Up', level: 4, wallet: { diamonds: 2000 }, avatarUrl: '/uploads/a.png' },
      { id: hostId, name: 'Top Star', level: 10, wallet: { diamonds: 2001 }, avatarUrl: null },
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
        level: 0,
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

  it('masks public profile level at 2000 diamonds and restores the earned level above it', async () => {
    const user = {
      id: hostId,
      level: 2,
      levelPoints: 0,
      historicalTopup: 40_000,
      wallet: { diamonds: 100_000, beans: 0 },
    };
    const mockPrisma = {
      user: { findUnique: vi.fn(async () => user) },
      userBlock: { findFirst: vi.fn().mockResolvedValue(null) },
      userFollow: { findUnique: vi.fn().mockResolvedValue(null) },
      mediaPost: { count: vi.fn().mockResolvedValue(0) },
      levelRule: { findMany: vi.fn().mockResolvedValue([]) },
    } as unknown as PrismaClient;
    const profile = new PrismaUserRepository(mockPrisma, {} as IStorageProvider);
    const wallet = new PrismaWalletRepository(mockPrisma);

    await expect(profile.getPublicProfile(viewerId, hostId)).resolves.toMatchObject({ level: 2 });
    user.wallet.diamonds = 2_000;
    await expect(profile.getPublicProfile(viewerId, hostId)).resolves.toMatchObject({ level: 0 });
    await expect(wallet.getMyLevelProgress(hostId)).resolves.toMatchObject({ level: 2, points: 0 });
    user.wallet.diamonds = 2_001;
    await expect(profile.getPublicProfile(viewerId, hostId)).resolves.toMatchObject({ level: 2 });
  });

  it('getMyLevelProgress calculates per-stage recharge progress starting from 0 at each level', async () => {
    const mockPrisma = {
      user: {
        findUnique: vi.fn().mockResolvedValue({
          id: viewerId,
          level: 2,
          historicalTopup: 30_000,
          levelPoints: 0,
          historicalConsumption: 30_000,
        }),
        update: vi.fn().mockResolvedValue({}),
      },
      levelRule: { findMany: vi.fn().mockResolvedValue([]) },
    } as unknown as PrismaClient;

    const repo = new PrismaWalletRepository(mockPrisma);
    const progress = (await repo.getMyLevelProgress(viewerId)) as Record<string, unknown>;
    expect(progress.level).toBe(2);
    expect(progress.points).toBe(0);
    expect(progress.nextLevel).toBe(3);
    expect(progress.nextRequiredPoints).toBe(100_000);
    expect(progress.remainingPoints).toBe(100_000);
    expect(progress.progress).toBe(0);
    expect(Array.isArray(progress.rules)).toBe(true);
  });

  it('GET /levels/me serves Lv0 for a new user, keeps Lv2 when coins are 0, and stays top-up-only', async () => {
    const dbRules = [
      { id: 'r0', level: 0, label: 'Lv0', requiredPoints: 0 },
      { id: 'r1', level: 1, label: 'Lv1', requiredPoints: 10_000 },
      { id: 'r2', level: 2, label: 'Lv2', requiredPoints: 30_000 },
      { id: 'r3', level: 3, label: 'Lv3', requiredPoints: 100_000 },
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
      levelPoints: 0,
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
      { level: 2, label: 'Lv2', requiredPoints: 30_000 },
      { level: 3, label: 'Lv3', requiredPoints: 100_000 },
      { level: 20, label: 'Lv20', requiredPoints: 1_000_000_000 },
    ]);
    expect(userUpdate).not.toHaveBeenCalled();

    // High consumption never promotes or downgrades level; stored level + stage recharge decide progress.
    findUnique.mockResolvedValueOnce({
      id: viewerId,
      level: 2,
      historicalTopup: 30_000,
      levelPoints: 25_000,
      historicalConsumption: 2_000_000_000,
    });
    const stageProgress = await request(app)
      .get('/api/v1/levels/me')
      .set('Authorization', `Bearer ${token}`);
    expect(stageProgress.status).toBe(200);
    expect(stageProgress.body.data).toMatchObject({
      level: 2,
      points: 25_000,
      nextLevel: 3,
      nextRequiredPoints: 100_000,
      remainingPoints: 75_000,
      isMax: false,
      progress: 0.25,
    });
    expect(userUpdate).not.toHaveBeenCalled();
  });

  it('advanceLevelFromTopup resets stage progress to 0 upon level-up and never downgrades', () => {
    const lv1 = advanceLevelFromTopup(0, 0, 10_000, DEFAULT_LEVEL_RULES);
    expect(lv1).toEqual({ level: 1, levelPoints: 0 });

    const lv2 = advanceLevelFromTopup(lv1.level, lv1.levelPoints, 30_000, DEFAULT_LEVEL_RULES);
    expect(lv2).toEqual({ level: 2, levelPoints: 0 });

    const progressAfterLv2 = computeLevelStageProgress(
      lv2.level,
      lv2.levelPoints,
      DEFAULT_LEVEL_RULES,
    );
    expect(progressAfterLv2).toMatchObject({
      level: 2,
      points: 0,
      nextLevel: 3,
      nextRequiredPoints: 100_000,
      remainingPoints: 100_000,
      progress: 0,
    });

    const multi = advanceLevelFromTopup(0, 0, 50_000, DEFAULT_LEVEL_RULES);
    expect(multi).toEqual({ level: 2, levelPoints: 10_000 });
  });

  it('getMyInvitation aggregates referral code and earned bonus diamonds', async () => {
    const mockPrisma = {
      user: {
        findUnique: vi.fn().mockResolvedValue({ id: viewerId, referralCode: 'TUKI9999' }),
      },
      referralLog: {
        findMany: vi.fn().mockResolvedValue([{ bonusDiamonds: 500 }, { bonusDiamonds: 10_000 }]),
      },
    } as unknown as PrismaClient;

    const repo = new PrismaInvitationRepository(mockPrisma);
    const summary = await repo.getMyInvitation(viewerId);
    expect(summary).toEqual({
      referralCode: 'LOOK9999',
      bonusDiamonds: 10_000,
      newUserBonusDiamonds: 5_000,
      invitedCount: 2,
      totalEarnedDiamonds: 10_500,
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

describe('Home pagination', () => {
  const viewerId = '6b0bc4a172aae9e26c3700e1';

  function room(i: number) {
    return {
      id: `6b0bc4a172aae9e26c37${String(1000 + i).padStart(4, '0')}`,
      hostId: `6b0bc4a172aae9e26c38${String(1000 + i).padStart(4, '0')}`,
      title: null,
      mode: 'live',
      status: 'LIVE',
      countryFlag: '🇧🇩',
      coinsPerMinute: 60,
      viewerCount: 100 - i,
      isPkActive: false,
    };
  }

  function host(id: string, i: number) {
    return {
      id,
      displayId: `${100000 + i}`,
      name: `Host ${i}`,
      avatarUrl: null,
      country: 'Bangladesh',
      countryFlag: '🇧🇩',
      level: 1,
      callCoinsPerMinute: 60,
    };
  }

  it('shows only live hosts, page by page', async () => {
    const rooms = Array.from({ length: 5 }, (_, i) => room(i));
    const prisma = {
      userBlock: { findMany: vi.fn().mockResolvedValue([]) },
      userFollow: { findMany: vi.fn().mockResolvedValue([]) },
      liveRoom: { findMany: vi.fn().mockResolvedValue(rooms) },
      multiGuestRequest: { findMany: vi.fn().mockResolvedValue([]) },
      user: {
        findMany: vi.fn().mockResolvedValue(rooms.map((r, i) => host(r.hostId, i))),
        count: vi.fn().mockResolvedValue(99),
      },
    } as unknown as PrismaClient;
    const repo = new PrismaDiscoverRepository(prisma);

    const p1 = await repo.discoverHostsPage({ viewerId, tab: 'all', page: 1, limit: 2 });
    expect(p1.items.map((h) => h.name)).toEqual(['Host 0', 'Host 1']);
    expect(p1).toMatchObject({ total: 5, hasMore: true });

    const p3 = await repo.discoverHostsPage({ viewerId, tab: 'all', page: 3, limit: 2 });
    expect(p3.items.map((h) => h.name)).toEqual(['Host 4']);
    expect(p3.hasMore).toBe(false);
    expect(p3.items.every((h) => h.live)).toBe(true);
  });

  it('adds a card for a Live Now guest that opens the same live', async () => {
    const rooms = [room(0)];
    const guestId = '6b0bc4a172aae9e26c3900aa';
    const userFindMany = vi
      .fn()
      .mockResolvedValueOnce([host(rooms[0].hostId, 0)])
      .mockResolvedValueOnce([host(guestId, 7)]);
    const prisma = {
      userBlock: { findMany: vi.fn().mockResolvedValue([]) },
      userFollow: { findMany: vi.fn().mockResolvedValue([]) },
      liveRoom: { findMany: vi.fn().mockResolvedValue(rooms) },
      multiGuestRequest: {
        findMany: vi.fn().mockResolvedValue([{ roomId: rooms[0].id, userId: guestId }]),
      },
      user: { findMany: userFindMany },
    } as unknown as PrismaClient;
    const repo = new PrismaDiscoverRepository(prisma);

    const page = await repo.discoverHostsPage({ viewerId, tab: 'all', page: 1, limit: 20 });
    expect(page.items.map((h) => h.name)).toEqual(['Host 0', 'Host 7']);
    expect(page.items[1]).toMatchObject({ hostId: guestId, roomId: rooms[0].id, live: true });
  });
});
