import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { PaymentMethod, PrismaClient, UserRole, WithdrawStatus } from '@prisma/client';
import { signAccessToken } from '@core/utils/jwt';
import { createApp } from '../src/app';
import { createContainer } from '../src/core/di/container';

describe('Admin Withdraw Config (Points->BDT Rate) & Approval/Refund Integration', () => {
  const adminId = '6b0bc4a172aae9e26c3700a1';
  const userId = '6b0bc4a172aae9e26c3700b2';
  const withdrawId = '6b0bc4a172aae9e26c3700f5';

  const adminToken = signAccessToken({ sub: adminId, role: 'ADMIN', isGuest: false });
  const userToken = signAccessToken({ sub: userId, role: 'USER', isGuest: false });

  function buildTestApp() {
    const now = new Date('2026-12-07T09:30:00.000Z');
    const cfgRecord = {
      id: '6b0bc4a172aae9e26c3700w1',
      key: 'default',
      beansPerUnit: 1000,
      bdtPerUnit: 85,
      minWithdrawBeans: 500,
      presetAmounts: [1000, 5000, 10000, 50000],
      updatedAt: now,
    };

    let currentStatus: WithdrawStatus = WithdrawStatus.pending;
    const reqRecord = {
      id: withdrawId,
      userId,
      beansAmount: 10000,
      bdtAmount: 850,
      method: PaymentMethod.bKash,
      accountNumber: '01712345678',
      status: currentStatus,
      adminNote: null as string | null,
      createdAt: now,
      processedAt: null as Date | null,
    };

    const walletUpsert = vi.fn().mockResolvedValue({ userId, diamonds: 0, beans: 12000 });
    const walletTxCreate = vi.fn().mockResolvedValue({});

    const tx = {
      withdrawRequest: {
        findUnique: vi.fn().mockImplementation(async () => ({
          ...reqRecord,
          status: currentStatus,
        })),
        update: vi.fn().mockImplementation(async ({ data }: { data: Partial<typeof reqRecord> }) => {
          currentStatus = data.status ?? currentStatus;
          return { ...reqRecord, ...data, status: currentStatus };
        }),
      },
      wallet: { upsert: walletUpsert },
      walletTransaction: { create: walletTxCreate },
      user: {
        findUnique: vi.fn().mockResolvedValue({
          id: userId,
          name: 'Host Shakil',
          displayId: '103356',
          email: 'shakil@tuki.test',
        }),
      },
    };

    const mockPrisma = {
      withdrawConfig: {
        findUnique: vi.fn().mockResolvedValue(cfgRecord),
        upsert: vi.fn().mockResolvedValue(cfgRecord),
        create: vi.fn().mockResolvedValue(cfgRecord),
      },
      withdrawRequest: {
        findMany: vi.fn().mockResolvedValue([{ ...reqRecord, status: currentStatus }]),
        findUnique: vi.fn().mockImplementation(async () => ({
          ...reqRecord,
          status: currentStatus,
        })),
        count: vi.fn().mockResolvedValue(1),
        update: vi.fn().mockImplementation(async ({ data }: { data: Partial<typeof reqRecord> }) => {
          currentStatus = data.status ?? currentStatus;
          return { ...reqRecord, ...data, status: currentStatus };
        }),
      },
      user: {
        findMany: vi.fn().mockResolvedValue([
          { id: userId, name: 'Host Shakil', displayId: '103356', email: 'shakil@tuki.test' },
        ]),
        findUnique: vi.fn().mockResolvedValue({
          id: userId,
          name: 'Host Shakil',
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

    return { app: createApp(container), broadcast, emitToUser, walletUpsert, walletTxCreate };
  }

  it('serves withdraw config to user and restricts admin config updates to ADMIN', async () => {
    const { app } = buildTestApp();

    const userCfg = await request(app)
      .get('/api/v1/withdraw/config')
      .set('Authorization', `Bearer ${userToken}`);
    expect(userCfg.status).toBe(200);
    expect(userCfg.body.data.beansPerUnit).toBe(1000);
    expect(userCfg.body.data.bdtPerUnit).toBe(85);

    const forbidden = await request(app)
      .put('/api/v1/admin/withdraws/config')
      .set('Authorization', `Bearer ${userToken}`)
      .send({ beansPerUnit: 100, bdtPerUnit: 10 });
    expect(forbidden.status).toBe(403);
  });

  it('updates conversion rate with broadcast, approves, and rejects with atomic bean refund', async () => {
    const { app, broadcast, emitToUser, walletUpsert, walletTxCreate } = buildTestApp();

    const cfgRes = await request(app)
      .put('/api/v1/admin/withdraws/config')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ beansPerUnit: 1000, bdtPerUnit: 85, minWithdrawBeans: 500 });
    expect(cfgRes.status).toBe(200);
    expect(broadcast).toHaveBeenCalledWith(
      'withdraw:config_updated',
      expect.objectContaining({ beansPerUnit: 1000, bdtPerUnit: 85 }),
    );

    const listRes = await request(app)
      .get('/api/v1/admin/withdraws')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(listRes.status).toBe(200);
    expect(listRes.body.data.requests[0].accountNumber).toBe('01712345678');

    const approveRes = await request(app)
      .post(`/api/v1/admin/withdraws/${withdrawId}/approve`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(approveRes.status).toBe(200);
    expect(approveRes.body.data.status).toBe('approved');
    expect(emitToUser).toHaveBeenCalledWith(
      userId,
      'withdraw:request_updated',
      expect.objectContaining({ action: 'approved' }),
    );

    const rejectRes = await request(app)
      .post(`/api/v1/admin/withdraws/${withdrawId}/reject`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ adminNote: 'Wrong account number' });
    expect(rejectRes.status).toBe(200);
    expect(rejectRes.body.data.status).toBe('rejected');
    expect(walletUpsert).toHaveBeenCalledTimes(1);
    expect(walletTxCreate).toHaveBeenCalledTimes(1);
    expect(emitToUser).toHaveBeenCalledWith(
      userId,
      'withdraw:request_updated',
      expect.objectContaining({ action: 'rejected' }),
    );
  });
});
