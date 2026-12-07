import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { PrismaClient, TopUpCategory, UserRole } from '@prisma/client';
import { signAccessToken } from '@core/utils/jwt';
import { createApp } from '../src/app';
import { createContainer } from '../src/core/di/container';

describe('Admin Top-Up / Diamond Packages CRUD, RBAC & Socket Broadcast', () => {
  const adminId = '6b0bc4a172aae9e26c3700a1';
  const userId = '6b0bc4a172aae9e26c3700b2';
  const packageId = '6b0bc4a172aae9e26c3700d1';

  const adminToken = signAccessToken({ sub: adminId, role: 'ADMIN', isGuest: false });
  const userToken = signAccessToken({ sub: userId, role: 'USER', isGuest: false });

  function buildTestApp(roleForLookup: UserRole) {
    const pkgRecord = {
      id: packageId,
      category: TopUpCategory.Gold,
      amount: 4000,
      originalAmount: null as number | null,
      priceBdt: 150,
      clusterCount: 2,
      isPopular: false,
      isActive: true,
      sortOrder: 1,
    };

    const mockPrisma = {
      topUpPackage: {
        count: vi.fn().mockResolvedValue(1),
        createMany: vi.fn().mockResolvedValue({ count: 0 }),
        findMany: vi.fn().mockResolvedValue([pkgRecord]),
        findUnique: vi.fn().mockImplementation(async ({ where }: { where: { id?: string } }) =>
          where.id === packageId ? pkgRecord : null,
        ),
        create: vi.fn().mockImplementation(async ({ data }: { data: typeof pkgRecord }) => ({
          ...pkgRecord,
          ...data,
          id: '6b0bc4a172aae9e26c3700d9',
        })),
        update: vi.fn().mockImplementation(async ({ data }: { data: Partial<typeof pkgRecord> }) => ({
          ...pkgRecord,
          ...data,
        })),
        delete: vi.fn().mockResolvedValue(pkgRecord),
      },
      topUpOrder: {
        findMany: vi.fn().mockResolvedValue([{ packageId }, { packageId }]),
        count: vi.fn().mockResolvedValue(2),
      },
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

    const unauth = await request(app).get('/api/v1/admin/topup/packages');
    expect(unauth.status).toBe(401);

    const nonAdmin = await request(app)
      .get('/api/v1/admin/topup/packages')
      .set('Authorization', `Bearer ${userToken}`);
    expect(nonAdmin.status).toBe(403);
  });

  it('lists, creates, updates pricing/category, and deletes packages with Socket broadcast', async () => {
    const { app, broadcast } = buildTestApp(UserRole.ADMIN);

    const listRes = await request(app)
      .get('/api/v1/admin/topup/packages')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(listRes.status).toBe(200);
    expect(listRes.body.data.categories).toEqual(['Gold', 'Silver', 'Diamond']);
    expect(listRes.body.data.packages).toHaveLength(1);
    expect(listRes.body.data.packages[0].ordersCount).toBe(2);

    const createRes = await request(app)
      .post('/api/v1/admin/topup/packages')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        category: 'Diamond',
        amount: 25000,
        originalAmount: 20000,
        priceBdt: 790,
        clusterCount: 3,
        isPopular: true,
        isActive: true,
        sortOrder: 4,
      });
    expect(createRes.status).toBe(201);
    expect(createRes.body.data.category).toBe('Diamond');
    expect(createRes.body.data.priceBdt).toBe(790);
    expect(broadcast).toHaveBeenCalledWith(
      'topup:packages_updated',
      expect.objectContaining({ action: 'created' }),
    );

    const patchRes = await request(app)
      .patch(`/api/v1/admin/topup/packages/${packageId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ priceBdt: 175, isPopular: true, originalAmount: null });
    expect(patchRes.status).toBe(200);
    expect(patchRes.body.data.priceBdt).toBe(175);
    expect(patchRes.body.data.originalAmount).toBeNull();
    expect(broadcast).toHaveBeenCalledWith(
      'topup:packages_updated',
      expect.objectContaining({ action: 'updated' }),
    );

    const deleteRes = await request(app)
      .delete(`/api/v1/admin/topup/packages/${packageId}`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(deleteRes.status).toBe(200);
    expect(deleteRes.body.data.deleted).toBe(true);
    expect(broadcast).toHaveBeenCalledWith(
      'topup:packages_updated',
      expect.objectContaining({ action: 'deleted', packageId }),
    );
  });

  it('rejects invalid price or cluster count with 400', async () => {
    const { app } = buildTestApp(UserRole.ADMIN);

    const badRes = await request(app)
      .post('/api/v1/admin/topup/packages')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        category: 'Gold',
        amount: 0,
        priceBdt: -5,
        clusterCount: 9,
      });
    expect(badRes.status).toBe(400);
  });
});
