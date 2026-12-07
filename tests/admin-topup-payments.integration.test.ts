import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { PaymentMethod, PrismaClient, TopUpCategory, TopUpStatus, UserRole } from '@prisma/client';
import { signAccessToken } from '@core/utils/jwt';
import { createApp } from '../src/app';
import { createContainer } from '../src/core/di/container';

describe('Admin Top-Up Payment Methods & Order Approve/Reject Integration', () => {
  const adminId = '6b0bc4a172aae9e26c3700a1';
  const userId = '6b0bc4a172aae9e26c3700b2';
  const orderId = '6b0bc4a172aae9e26c3700f1';
  const pkgId = '6b0bc4a172aae9e26c3700d1';

  const adminToken = signAccessToken({ sub: adminId, role: 'ADMIN', isGuest: false });
  const userToken = signAccessToken({ sub: userId, role: 'USER', isGuest: false });

  function buildTestApp() {
    const now = new Date('2026-12-07T07:00:00.000Z');
    const cfgRecord = {
      id: '6b0bc4a172aae9e26c3700e8',
      method: PaymentMethod.bKash,
      accountNumber: '01712345678',
      accountType: 'Personal',
      instructions: 'Send Money and enter TrxID.',
      isEnabled: true,
      updatedAt: now,
    };

    const orderRecord = {
      id: orderId,
      orderCode: 'TK-20261207-AABBCC',
      userId,
      packageId: pkgId,
      categoryName: TopUpCategory.Gold,
      amount: 4000,
      priceBdt: 150,
      method: PaymentMethod.bKash,
      accountNumber: '01799998888',
      gatewayTxnId: 'TRX998877',
      status: TopUpStatus.processing,
      currentStep: 2,
      statusMessage: 'Waiting for Admin approval (TrxID: TRX998877)',
      createdAt: now,
      completedAt: null as Date | null,
    };

    const tx = {
      topUpOrder: {
        findUnique: vi.fn().mockResolvedValue(orderRecord),
        update: vi.fn().mockImplementation(async ({ data }: { data: Partial<typeof orderRecord> }) => ({
          ...orderRecord,
          ...data,
        })),
      },
      user: {
        findUnique: vi.fn().mockResolvedValue({
          id: userId,
          name: 'Shakil',
          displayId: '103356',
          email: 'shakil@tuki.test',
          level: 0,
          vipTier: null,
          historicalTopup: 0,
          historicalConsumption: 0,
        }),
        update: vi.fn().mockResolvedValue({}),
      },
      wallet: {
        upsert: vi.fn().mockResolvedValue({ userId, diamonds: 4000, beans: 0 }),
      },
      walletTransaction: {
        create: vi.fn().mockResolvedValue({}),
      },
      levelRule: {
        findMany: vi.fn().mockResolvedValue([]),
      },
    };

    const mockPrisma = {
      topUpPaymentConfig: {
        findMany: vi.fn().mockResolvedValue([
          cfgRecord,
          { ...cfgRecord, id: '6b0bc4a172aae9e26c3700e9', method: PaymentMethod.Nagad },
        ]),
        upsert: vi.fn().mockResolvedValue(cfgRecord),
      },
      topUpOrder: {
        findMany: vi.fn().mockResolvedValue([orderRecord]),
        findUnique: vi.fn().mockResolvedValue(orderRecord),
        count: vi.fn().mockResolvedValue(1),
        update: vi.fn().mockImplementation(async ({ data }: { data: Partial<typeof orderRecord> }) => ({
          ...orderRecord,
          ...data,
        })),
      },
      user: {
        findMany: vi.fn().mockResolvedValue([
          { id: userId, name: 'Shakil', displayId: '103356', email: 'shakil@tuki.test' },
        ]),
        findUnique: vi.fn().mockResolvedValue({
          id: userId,
          name: 'Shakil',
          displayId: '103356',
          email: 'shakil@tuki.test',
        }),
      },
      $transaction: vi.fn((cb: (client: typeof tx) => Promise<unknown>) => cb(tx)),
    } as unknown as PrismaClient;

    const broadcast = vi.fn();
    const emitToUser = vi.fn();
    const container = createContainer({
      prisma: mockPrisma,
      checkDatabaseHealth: async () => true,
      loadAccountStatus: async (id) => ({
        isVerified: true,
        isGuest: false,
        isBanned: false,
        suspendedUntil: null,
        role: id === adminId ? UserRole.ADMIN : UserRole.USER,
      }),
    });
    container.realtimePublisher.broadcast = broadcast;
    container.realtimePublisher.emitToUser = emitToUser;

    return { app: createApp(container), broadcast, emitToUser };
  }

  it('allows authenticated user to read admin payment numbers and rejects admin mutation for USER', async () => {
    const { app } = buildTestApp();

    const userRead = await request(app)
      .get('/api/v1/topup/payment-methods')
      .set('Authorization', `Bearer ${userToken}`);
    expect(userRead.status).toBe(200);
    expect(userRead.body.data).toHaveLength(2);

    const forbidden = await request(app)
      .put('/api/v1/admin/topup/payment-methods')
      .set('Authorization', `Bearer ${userToken}`)
      .send({ method: 'bKash', accountNumber: '01712345678' });
    expect(forbidden.status).toBe(403);
  });

  it('updates payment number with Socket broadcast and approves/rejects top-up orders', async () => {
    const { app, broadcast, emitToUser } = buildTestApp();

    const upsertRes = await request(app)
      .put('/api/v1/admin/topup/payment-methods')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        method: 'bKash',
        accountNumber: '01712345678',
        accountType: 'Personal',
        isEnabled: true,
      });
    expect(upsertRes.status).toBe(200);
    expect(broadcast).toHaveBeenCalledWith(
      'topup:config_updated',
      expect.objectContaining({ method: 'bKash' }),
    );

    const listRes = await request(app)
      .get('/api/v1/admin/topup/orders')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(listRes.status).toBe(200);
    expect(listRes.body.data.pendingCount).toBe(1);
    expect(listRes.body.data.orders[0].gatewayTxnId).toBe('TRX998877');

    const approveRes = await request(app)
      .post(`/api/v1/admin/topup/orders/${orderId}/approve`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(approveRes.status).toBe(200);
    expect(approveRes.body.data.status).toBe('completed');
    expect(emitToUser).toHaveBeenCalledWith(
      userId,
      'topup:order_updated',
      expect.objectContaining({ action: 'approved' }),
    );

    const rejectRes = await request(app)
      .post(`/api/v1/admin/topup/orders/${orderId}/reject`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ reason: 'Invalid TrxID' });
    expect(rejectRes.status).toBe(200);
    expect(rejectRes.body.data.status).toBe('failed');
    expect(emitToUser).toHaveBeenCalledWith(
      userId,
      'topup:order_updated',
      expect.objectContaining({ action: 'rejected' }),
    );
  });
});
