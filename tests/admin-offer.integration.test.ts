import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { PrismaClient, UserRole } from '@prisma/client';
import { signAccessToken } from '@core/utils/jwt';
import { createApp } from '../src/app';
import { createContainer } from '../src/core/di/container';

describe('Admin Offers CRUD, RBAC & Socket Broadcast Integration', () => {
  const adminId = '6b0bc4a172aae9e26c3700a1';
  const userId = '6b0bc4a172aae9e26c3700b2';
  const offerId = '6b0bc4a172aae9e26c3700c3';

  const adminToken = signAccessToken({ sub: adminId, role: 'ADMIN', isGuest: false });
  const userToken = signAccessToken({ sub: userId, role: 'USER', isGuest: false });

  function buildTestApp(roleForLookup: UserRole) {
    const now = new Date('2026-12-07T06:00:00.000Z');
    const offerRecord = {
      id: offerId,
      title: 'Weekend Diamond Bonus',
      description: 'Top up and get +25% bonus diamonds.',
      tag: 'Top-Up Bonus',
      rewardText: '+25% Bonus Diamonds',
      validUntil: 'Ends in 2 days',
      accentColor: '#FF1F6D',
      isActive: true,
      createdAt: now,
    };

    const fakeTx = {
      userOffer: {
        deleteMany: vi.fn().mockResolvedValue({ count: 1 }),
      },
      offer: {
        delete: vi.fn().mockResolvedValue(offerRecord),
      },
    };

    const mockPrisma = {
      offer: {
        findMany: vi.fn().mockResolvedValue([offerRecord]),
        findUnique: vi.fn().mockImplementation(async ({ where }: { where: { id?: string; title?: string } }) => {
          if (where.id === offerId) return offerRecord;
          if (where.title === offerRecord.title) return offerRecord;
          return null;
        }),
        create: vi.fn().mockImplementation(async ({ data }: { data: typeof offerRecord }) => ({
          ...offerRecord,
          ...data,
          id: '6b0bc4a172aae9e26c3700c9',
        })),
        update: vi.fn().mockImplementation(async ({ data }: { data: Partial<typeof offerRecord> }) => ({
          ...offerRecord,
          ...data,
        })),
      },
      userOffer: {
        findMany: vi.fn().mockResolvedValue([
          { offerId, isNew: false, isClaimed: true },
          { offerId, isNew: false, isClaimed: false },
        ]),
      },
      $transaction: vi.fn().mockImplementation(async (cb: (tx: typeof fakeTx) => Promise<unknown>) =>
        cb(fakeTx),
      ),
    } as unknown as PrismaClient;

    const broadcast = vi.fn();
    const container = createContainer({
      prisma: mockPrisma,
      checkDatabaseHealth: async () => true,
      loadAccountStatus: async (id) => ({
        isVerified: true,
        isGuest: false,
        isBanned: false,
        suspendedUntil: null,
        role: id === adminId ? roleForLookup : UserRole.USER,
      }),
    });
    container.realtimePublisher.broadcast = broadcast;

    return { app: createApp(container), broadcast };
  }

  it('rejects unauthenticated and non-ADMIN requests with 401 / 403', async () => {
    const { app } = buildTestApp(UserRole.USER);

    const unauth = await request(app).get('/api/v1/admin/offers');
    expect(unauth.status).toBe(401);

    const forbidden = await request(app)
      .get('/api/v1/admin/offers')
      .set('Authorization', `Bearer ${userToken}`);
    expect(forbidden.status).toBe(403);
  });

  it('lists offers with claim/read metrics for ADMIN', async () => {
    const { app } = buildTestApp(UserRole.ADMIN);

    const res = await request(app)
      .get('/api/v1/admin/offers')
      .set('Authorization', `Bearer ${adminToken}`);

    expect(res.status).toBe(200);
    expect(res.body.data.totalCount).toBe(1);
    expect(res.body.data.offers[0].claimedCount).toBe(1);
    expect(res.body.data.offers[0].readCount).toBe(2);
  });

  it('creates an offer, broadcasts Socket offer:new, updates, and deletes', async () => {
    const { app, broadcast } = buildTestApp(UserRole.ADMIN);

    const created = await request(app)
      .post('/api/v1/admin/offers')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        title: 'Flash VIP Deal',
        description: 'Unlock 40% OFF VIP membership today.',
        tag: 'VIP Deal',
        rewardText: '40% OFF VIP',
        validUntil: 'Valid today',
        accentColor: '#8017E9',
      });

    expect(created.status).toBe(201);
    expect(created.body.data.title).toBe('Flash VIP Deal');
    expect(broadcast).toHaveBeenCalledWith(
      'offer:new',
      expect.objectContaining({ action: 'created' }),
    );

    const updated = await request(app)
      .patch(`/api/v1/admin/offers/${offerId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ isActive: false });
    expect(updated.status).toBe(200);
    expect(updated.body.data.isActive).toBe(false);

    const deleted = await request(app)
      .delete(`/api/v1/admin/offers/${offerId}`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(deleted.status).toBe(200);
    expect(deleted.body.data.deleted).toBe(true);
  });
});
