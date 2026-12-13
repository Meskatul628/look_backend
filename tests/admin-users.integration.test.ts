import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { PrismaClient, UserRole } from '@prisma/client';
import { signAccessToken } from '@core/utils/jwt';
import { createApp } from '../src/app';
import { createContainer } from '../src/core/di/container';

describe('Admin Users Management, Search, Timed Suspend & Permanent Ban Integration', () => {
  const adminId = '6b0bc4a172aae9e26c3700a1';
  const targetId = '6b0bc4a172aae9e26c3700b2';

  const adminToken = signAccessToken({ sub: adminId, role: 'ADMIN', isGuest: false });
  const userToken = signAccessToken({ sub: targetId, role: 'USER', isGuest: false });

  function buildTestApp() {
    const now = new Date('2026-12-07T11:00:00.000Z');
    const state = {
      id: targetId,
      displayId: '103356',
      name: 'Shakil User',
      username: '@shakil_1',
      email: 'shakil@tuki.test',
      phone: '+8801711223344',
      avatarUrl: null as string | null,
      coverUrl: null as string | null,
      bio: '',
      gender: null,
      dateOfBirth: null,
      country: 'Bangladesh',
      countryFlag: '🇧🇩',
      role: UserRole.USER as UserRole,
      level: 3,
      isVip: false,
      vipTier: null as string | null,
      isVerified: true,
      isGuest: false,
      isBanned: false,
      suspendedUntil: null as Date | null,
      isOnline: true,
      lastSeenAt: now,
      followersCount: 5,
      followingCount: 2,
      likesCount: 0,
      referralCode: 'TUKI1033',
      createdAt: now,
      wallet: { diamonds: 4000, beans: 7000 },
    };

    const revokeMany = vi.fn().mockResolvedValue({ count: 1 });
    const walletUpsert = vi
      .fn()
      .mockImplementation(
        async ({
          update,
        }: {
          update: { diamonds: number; beans: number };
        }) => {
          state.wallet = {
            diamonds: update.diamonds,
            beans: update.beans,
          };
          return { userId: targetId, ...state.wallet };
        },
      );
    const walletTxCreate = vi.fn().mockResolvedValue({});

    const userDelegate = {
      findMany: vi.fn().mockImplementation(async () => [{ ...state }]),
      count: vi.fn().mockResolvedValue(1),
      findUnique: vi.fn().mockImplementation(async ({ where }: { where: { id: string } }) => {
        if (where.id === adminId) {
          return {
            ...state,
            id: adminId,
            role: UserRole.ADMIN,
            isBanned: false,
            suspendedUntil: null,
          };
        }
        if (where.id === targetId) return { ...state };
        return null;
      }),
      update: vi
        .fn()
        .mockImplementation(
          async ({
            data,
          }: {
            data: Partial<typeof state>;
          }) => {
            if (data.isBanned !== undefined) state.isBanned = data.isBanned;
            if (data.suspendedUntil !== undefined) state.suspendedUntil = data.suspendedUntil;
            if (data.role !== undefined) state.role = data.role;
            if (data.isVip !== undefined) state.isVip = data.isVip;
            if (data.vipTier !== undefined) state.vipTier = data.vipTier;
            if (data.isOnline !== undefined) state.isOnline = data.isOnline;
            return { ...state };
          },
        ),
    };

    const txClient = {
      user: userDelegate,
      wallet: { upsert: walletUpsert },
      walletTransaction: { create: walletTxCreate },
    };

    const mockPrisma = {
      user: userDelegate,
      wallet: { upsert: walletUpsert },
      walletTransaction: { create: walletTxCreate },
      refreshToken: {
        updateMany: revokeMany,
      },
      $transaction: vi.fn().mockImplementation(async (fn: (tx: typeof txClient) => unknown) => {
        return fn(txClient);
      }),
    } as unknown as PrismaClient;

    const emitToUser = vi.fn();
    const container = createContainer({
      prisma: mockPrisma,
      checkDatabaseHealth: async () => true,
      loadAccountStatus: async (id) => ({
        isVerified: true,
        isGuest: false,
        isBanned: id === adminId ? false : state.isBanned,
        suspendedUntil: id === adminId ? null : state.suspendedUntil,
        role: id === adminId ? UserRole.ADMIN : state.role,
      }),
    });
    container.realtimePublisher.emitToUser = emitToUser;

    return {
      app: createApp(container),
      emitToUser,
      revokeMany,
      walletUpsert,
      walletTxCreate,
      mockPrisma,
      state,
    };
  }

  it('denies non-ADMIN users on /api/v1/admin/users', async () => {
    const { app } = buildTestApp();
    const res = await request(app)
      .get('/api/v1/admin/users')
      .set('Authorization', `Bearer ${userToken}`);
    expect(res.status).toBe(403);
  });

  it('searches users and handles temporary hour-based block, permanent ban, unban, role & VIP updates', async () => {
    const { app, emitToUser, revokeMany, mockPrisma, state } = buildTestApp();

    const searchRes = await request(app)
      .get('/api/v1/admin/users?search=shakil@tuki.test')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(searchRes.status).toBe(200);
    expect(searchRes.body.data.users).toHaveLength(1);
    expect(searchRes.body.data.users[0].displayId).toBe('103356');
    expect(mockPrisma.user.findMany).toHaveBeenCalled();

    const beforeSuspend = Date.now();
    const tempBan = await request(app)
      .post(`/api/v1/admin/users/${targetId}/ban`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ durationHours: 6, reason: 'Spam behavior' });
    expect(tempBan.status).toBe(200);
    expect(tempBan.body.data.isBanned).toBe(false);
    expect(tempBan.body.data.suspendedUntil).toBeTruthy();
    const diffHours =
      (new Date(tempBan.body.data.suspendedUntil).getTime() - beforeSuspend) / 3600_000;
    expect(diffHours).toBeGreaterThan(5.9);
    expect(diffHours).toBeLessThan(6.1);
    expect(revokeMany).toHaveBeenCalledTimes(1);
    expect(emitToUser).toHaveBeenCalledWith(
      targetId,
      'user:account_updated',
      expect.objectContaining({ action: 'suspended' }),
    );

    const suspendedProfile = await request(app)
      .get('/api/v1/user/profile')
      .set('Authorization', `Bearer ${userToken}`);
    expect(suspendedProfile.status).toBe(403);

    const permBan = await request(app)
      .post(`/api/v1/admin/users/${targetId}/ban`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ permanent: true, reason: 'Repeated violation' });
    expect(permBan.status).toBe(200);
    expect(permBan.body.data.isBanned).toBe(true);
    expect(permBan.body.data.suspendedUntil).toBeNull();

    const unban = await request(app)
      .post(`/api/v1/admin/users/${targetId}/unban`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(unban.status).toBe(200);
    expect(unban.body.data.isBanned).toBe(false);
    expect(unban.body.data.suspendedUntil).toBeNull();

    const roleRes = await request(app)
      .patch(`/api/v1/admin/users/${targetId}/role`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ role: 'HOST' });
    expect(roleRes.status).toBe(200);
    expect(state.role).toBe(UserRole.HOST);

    const vipRes = await request(app)
      .patch(`/api/v1/admin/users/${targetId}/vip`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ isVip: true, vipTier: 'Gold' });
    expect(vipRes.status).toBe(200);
    expect(vipRes.body.data.isVip).toBe(true);
    expect(vipRes.body.data.vipTier).toBe('Gold');
  });

  it('updates user Diamonds and Beans (exact set and +/- delta), writes ledger entries, and rejects negative balances', async () => {
    const { app, emitToUser, walletUpsert, walletTxCreate } = buildTestApp();

    // 1. Exact balance set (4000 -> 150000 diamonds, 7000 -> 2500 beans)
    const setRes = await request(app)
      .patch(`/api/v1/admin/users/${targetId}/wallet`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ diamonds: 150000, beans: 2500, note: 'Admin manual correction' });

    expect(setRes.status).toBe(200);
    expect(setRes.body.data.diamonds).toBe(150000);
    expect(setRes.body.data.beans).toBe(2500);
    expect(walletUpsert).toHaveBeenCalledTimes(1);
    expect(walletTxCreate).toHaveBeenCalledTimes(2);
    expect(emitToUser).toHaveBeenCalledWith(targetId, 'wallet:balance_updated', {
      diamonds: 150000,
      beans: 2500,
    });

    // 2. Delta adjustment (+5000 diamonds, -500 beans)
    const deltaRes = await request(app)
      .patch(`/api/v1/admin/users/${targetId}/wallet`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ diamondsDelta: 5000, beansDelta: -500, note: 'Promo reward' });

    expect(deltaRes.status).toBe(200);
    expect(deltaRes.body.data.diamonds).toBe(155000);
    expect(deltaRes.body.data.beans).toBe(2000);

    // 3. Reject negative resulting balance
    const negRes = await request(app)
      .patch(`/api/v1/admin/users/${targetId}/wallet`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ beansDelta: -999999 });
    expect(negRes.status).toBe(400);

    // 4. Reject conflicting exact + delta payload
    const conflictRes = await request(app)
      .patch(`/api/v1/admin/users/${targetId}/wallet`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ diamonds: 100, diamondsDelta: 50 });
    expect(conflictRes.status).toBe(400);
  });
});
