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

  it('getTopRanking ranks gift recipients first and fills remaining top 15 cleanly', async () => {
    const mockPrisma = {
      giftTransaction: {
        groupBy: vi
          .fn()
          .mockResolvedValue([
            { recipientId: hostId, _sum: { beansEarned: 25000, totalCoins: 25000 } },
          ]),
      },
      user: {
        findMany: vi
          .fn()
          .mockResolvedValueOnce([{ id: hostId, name: 'Top Star', level: 10, avatarUrl: null }])
          .mockResolvedValueOnce([
            {
              id: viewerId,
              name: 'Runner Up',
              level: 4,
              avatarUrl: null,
              historicalTopup: 5000,
              historicalConsumption: 1000,
            },
          ]),
      },
    } as unknown as PrismaClient;

    const repo = new PrismaRankingRepository(mockPrisma);
    const ranking = await repo.getTopRanking('weekly');
    expect(ranking).toHaveLength(2);
    expect(ranking[0]).toMatchObject({ rank: 1, name: 'Top Star', score: '25,000' });
    expect(ranking[1]).toMatchObject({ rank: 2, name: 'Runner Up', score: '5,000' });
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
