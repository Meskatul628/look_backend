import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { PrismaClient, UserRole, WalletBonus } from '@prisma/client';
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
      .mockImplementation(async ({ update }: { update: { diamonds: number; beans: number } }) => {
        state.wallet = {
          diamonds: update.diamonds,
          beans: update.beans,
        };
        return { userId: targetId, ...state.wallet };
      });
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
      update: vi.fn().mockImplementation(async ({ data }: { data: Partial<typeof state> }) => {
        if (data.isBanned !== undefined) state.isBanned = data.isBanned;
        if (data.suspendedUntil !== undefined) state.suspendedUntil = data.suspendedUntil;
        if (data.role !== undefined) state.role = data.role;
        if (data.isVip !== undefined) state.isVip = data.isVip;
        if (data.vipTier !== undefined) state.vipTier = data.vipTier;
        if (data.isOnline !== undefined) state.isOnline = data.isOnline;
        return { ...state };
      }),
    };

    const bonuses = new Map<string, WalletBonus>();
    const walletBonus = {
      findUnique: vi.fn(
        async ({ where }: { where: { id: string } }) => bonuses.get(where.id) ?? null,
      ),
      create: vi.fn(async ({ data }: { data: Omit<WalletBonus, 'createdAt'> }) => {
        const bonus = { ...data, createdAt: now };
        bonuses.set(bonus.id, bonus);
        return bonus;
      }),
      findMany: vi.fn(async ({ where }: { where: { userId: string } }) =>
        [...bonuses.values()]
          .filter((item) => item.userId === where.userId)
          .map(({ id, diamonds, beans, readAt, createdAt }) => ({
            id,
            diamonds,
            beans,
            readAt,
            createdAt,
          })),
      ),
      count: vi.fn(
        async ({ where }: { where: { userId: string } }) =>
          [...bonuses.values()].filter((item) => item.userId === where.userId && !item.readAt)
            .length,
      ),
      updateMany: vi.fn(
        async ({
          where,
          data,
        }: {
          where: { userId: string; id?: string };
          data: { readAt: Date };
        }) => {
          const unread = [...bonuses.values()].filter(
            (item) =>
              item.userId === where.userId &&
              !item.readAt &&
              (where.id === undefined || item.id === where.id),
          );
          for (const item of unread) item.readAt = data.readAt;
          return { count: unread.length };
        },
      ),
    };

    const txClient = {
      user: userDelegate,
      wallet: { upsert: walletUpsert },
      walletTransaction: { create: walletTxCreate },
      walletBonus,
    };

    const mockPrisma = {
      user: userDelegate,
      wallet: { upsert: walletUpsert },
      walletTransaction: { create: walletTxCreate },
      walletBonus,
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

  it('adds an admin bonus once and keeps the notification private and readable', async () => {
    const { app, state, walletTxCreate, emitToUser } = buildTestApp();
    const bonusId = 'f08642dd-6f34-4cef-9502-9ed479245b0d';
    const grantUrl = `/api/v1/admin/users/${targetId}/wallet/bonuses`;
    const inboxUrl = '/api/v1/wallet/bonuses';
    const grant = { bonusId, diamondsDelta: 500, beansDelta: 200 };
    const auth = (token: string) => `Bearer ${token}`;

    await request(app).post(grantUrl).set('Authorization', auth(userToken)).send(grant).expect(403);
    await request(app)
      .post(grantUrl)
      .set('Authorization', auth(adminToken))
      .send({ ...grant, diamondsDelta: -1 })
      .expect(400);

    const result = await request(app)
      .post(grantUrl)
      .set('Authorization', auth(adminToken))
      .send(grant)
      .expect(200);
    expect(result.body.data).toMatchObject({ diamonds: 4500, beans: 7200 });
    await request(app)
      .post(grantUrl)
      .set('Authorization', auth(adminToken))
      .send(grant)
      .expect(200);
    expect(state.wallet).toEqual({ diamonds: 4500, beans: 7200 });
    expect(walletTxCreate).toHaveBeenCalledTimes(2);
    expect(emitToUser).toHaveBeenCalledWith(targetId, 'wallet:balance_updated', {
      bonusId,
      diamonds: 4500,
      beans: 7200,
    });

    const before = await request(app)
      .get(inboxUrl)
      .set('Authorization', auth(userToken))
      .expect(200);
    expect(before.body.data).toMatchObject({
      unread: 1,
      items: [{ id: bonusId, diamonds: 500, beans: 200, readAt: null }],
    });
    const other = await request(app)
      .get(inboxUrl)
      .set('Authorization', auth(adminToken))
      .expect(200);
    expect(other.body.data).toMatchObject({ unread: 0, items: [] });
    await request(app)
      .patch(`${inboxUrl}/${bonusId}/read`)
      .set('Authorization', auth(adminToken))
      .expect(204);
    const stillUnread = await request(app)
      .get(inboxUrl)
      .set('Authorization', auth(userToken))
      .expect(200);
    expect(stillUnread.body.data.unread).toBe(1);
    await request(app)
      .patch(`${inboxUrl}/${bonusId}/read`)
      .set('Authorization', auth(userToken))
      .expect(204);
    const after = await request(app)
      .get(inboxUrl)
      .set('Authorization', auth(userToken))
      .expect(200);
    expect(after.body.data.unread).toBe(0);
    expect(after.body.data.items[0].readAt).toBeTruthy();
  });

  it('marks every unread bonus for the signed-in recipient', async () => {
    const { app } = buildTestApp();
    const inboxUrl = '/api/v1/wallet/bonuses';
    const grantUrl = `/api/v1/admin/users/${targetId}/wallet/bonuses`;
    const adminAuth = `Bearer ${adminToken}`;
    const userAuth = `Bearer ${userToken}`;
    const grant = (bonusId: string) =>
      request(app)
        .post(grantUrl)
        .set('Authorization', adminAuth)
        .send({ bonusId, diamondsDelta: 50, beansDelta: 0 })
        .expect(200);
    const inbox = (token: string) =>
      request(app).get(inboxUrl).set('Authorization', token).expect(200);
    const markAll = (token: string) =>
      request(app).patch(`${inboxUrl}/read`).set('Authorization', token).expect(204);

    await grant('b1a530a3-2d89-4292-a19b-e5034eeb8b01');
    await grant('b1a530a3-2d89-4292-a19b-e5034eeb8b02');
    await request(app).patch(`${inboxUrl}/read`).expect(401);
    await markAll(adminAuth);
    expect((await inbox(userAuth)).body.data.unread).toBe(2);

    await markAll(userAuth);
    await markAll(userAuth);
    const read = (await inbox(userAuth)).body.data;
    expect(read.unread).toBe(0);
    expect(read.items).toHaveLength(2);
    expect(read.items.every((item: WalletBonus) => item.readAt)).toBe(true);

    await grant('b1a530a3-2d89-4292-a19b-e5034eeb8b03');
    expect((await inbox(userAuth)).body.data.unread).toBe(1);
  });
});
