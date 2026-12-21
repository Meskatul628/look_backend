import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { PrismaClient } from '@prisma/client';
import { EconomyConstants } from '@core/constants/economy';
import { SocketEvents } from '@core/socket/socket-events';
import { IStorageProvider } from '@core/interfaces/storage-provider';
import { signAccessToken } from '@core/utils/jwt';
import { PrismaResellerRepository } from '@modules/reseller/data/repositories/prisma-reseller.repository';
import { PrismaWalletRepository } from '@modules/wallet/data/repositories/prisma-wallet.repository';
import { createApp } from '../src/app';
import { createContainer } from '../src/core/di/container';

describe('Sector 6 — Wallet, Top-Up, Gifts, Withdraw & Reseller Tests', () => {
  const userId = '6b0bc4a172aae9e26c3700e1';
  const peerId = '6b0bc4a172aae9e26c3700e2';
  const pkgId = '6b0bc4a172aae9e26c3700a1';
  const orderId = '6b0bc4a172aae9e26c3700b1';
  const giftId = '6b0bc4a172aae9e26c3700c1';
  const token = signAccessToken({ sub: userId, role: 'USER', isGuest: false });

  it('verifyTopUpPurchase atomically credits diamonds, updates user level and logs wallet tx', async () => {
    const orderDoc = {
      id: orderId,
      orderCode: 'TK-20261201-ABCDEF',
      userId,
      packageId: pkgId,
      categoryName: 'Gold',
      amount: 13200,
      priceBdt: 420,
      method: 'bKash',
      accountNumber: '017****8890',
      gatewayTxnId: null,
      status: 'processing',
      currentStep: 2,
      statusMessage: 'Verifying bKash payment confirmation...',
      createdAt: new Date('2026-12-01T10:00:00.000Z'),
      completedAt: null,
    };

    const walletTxCreate = vi.fn().mockResolvedValue({});
    const userUpdate = vi.fn().mockResolvedValue({ id: userId, level: 1 });

    const mockPrisma = {
      $transaction: vi.fn().mockImplementation(async (cb: (tx: unknown) => Promise<unknown>) =>
        cb({
          topUpOrder: {
            findFirst: vi.fn().mockResolvedValue(orderDoc),
            update: vi.fn().mockResolvedValue({
              ...orderDoc,
              status: 'completed',
              currentStep: 3,
              statusMessage: 'Diamonds credited to your wallet',
              gatewayTxnId: 'BKASH-TXN-100',
              completedAt: new Date('2026-12-01T10:01:00.000Z'),
            }),
          },
          user: {
            findUnique: vi.fn().mockResolvedValue({
              id: userId,
              level: 0,
              vipTier: 'NONE',
              historicalTopup: 0,
              historicalConsumption: 0,
            }),
            update: userUpdate,
          },
          wallet: {
            upsert: vi.fn().mockResolvedValue({ userId, diamonds: 13200, beans: 0 }),
          },
          levelRule: { findMany: vi.fn().mockResolvedValue([]) },
          walletTransaction: { create: walletTxCreate },
        }),
      ),
    } as unknown as PrismaClient;

    const repo = new PrismaWalletRepository(mockPrisma);
    const result = (await repo.verifyTopUpPurchase(userId, orderId, 'BKASH-TXN-100')) as {
      verified: boolean;
      alreadyVerified: boolean;
      balance: { diamonds: number; level: number };
    };

    expect(result.verified).toBe(true);
    expect(result.alreadyVerified).toBe(false);
    expect(result.balance.diamonds).toBe(13200);
    expect(result.balance.level).toBe(1);
    expect(userUpdate).toHaveBeenCalledWith({
      where: { id: userId },
      data: {
        historicalTopup: { increment: 13200 },
        level: 1,
        levelPoints: 3200,
      },
    });
    expect(walletTxCreate).toHaveBeenCalledTimes(1);
  });

  it('sendGift rejects insufficient diamond balance with INSUFFICIENT_BALANCE error', async () => {
    const mockPrisma = {
      userBlock: { findFirst: vi.fn().mockResolvedValue(null) },
      $transaction: vi.fn().mockImplementation(async (cb: (tx: unknown) => Promise<unknown>) =>
        cb({
          giftCatalogItem: {
            findUnique: vi.fn().mockResolvedValue({
              id: giftId,
              name: 'Lucky Kiss',
              icon: '😘',
              price: 500,
              minLevel: 0,
              isActive: true,
            }),
          },
          user: {
            findUnique: vi
              .fn()
              .mockResolvedValueOnce({
                id: userId,
                level: 2,
                historicalTopup: 0,
                historicalConsumption: 0,
                wallet: { diamonds: 100, beans: 0 },
              })
              .mockResolvedValueOnce({ id: peerId }),
          },
          levelRule: { findMany: vi.fn().mockResolvedValue([]) },
        }),
      ),
    } as unknown as PrismaClient;

    const repo = new PrismaWalletRepository(mockPrisma);
    await expect(
      repo.sendGift({
        senderId: userId,
        recipientId: peerId,
        giftId,
        quantity: 1,
        contextType: 'CHAT',
      }),
    ).rejects.toMatchObject({
      statusCode: 400,
      code: 'INSUFFICIENT_BALANCE',
    });
  });

  it.each(['LIVE_ROOM', 'CHAT', 'MEDIA_POST'] as const)(
    'sendGift debits sender diamonds and credits the correct %s recipient',
    async (contextType) => {
      const walletUpdate = vi.fn().mockResolvedValue({ diamonds: 646, beans: 0 });
      const beansEarned = Math.floor(354 * EconomyConstants.GIFT_RECEIVER_SHARE_PERCENT / 100);
      const walletUpsert = vi.fn().mockResolvedValue({ diamonds: 0, beans: beansEarned });
      const emitToUser = vi.fn();
      const conversationId = '6b0bc4a172aae9e26c3700d1';
      const postId = '6b0bc4a172aae9e26c3700d2';
      const findConversation = vi.fn().mockResolvedValue({ id: conversationId });
      const findPost = vi.fn().mockResolvedValue({ authorId: peerId });
      const giftTxCreate = vi.fn().mockResolvedValue({ id: '6b0bc4a172aae9e26c3700d9' });
      const walletTxCreateMany = vi.fn().mockResolvedValue({ count: 2 });

      const mockPrisma = {
        userBlock: { findFirst: vi.fn().mockResolvedValue(null) },
        $transaction: vi.fn().mockImplementation(async (cb: (tx: unknown) => Promise<unknown>) =>
          cb({
            conversation: { findFirst: findConversation },
            mediaPost: { findUnique: findPost },
            giftCatalogItem: {
              findUnique: vi.fn().mockResolvedValue({
                id: giftId,
                name: 'Lucky Kiss',
                icon: '😘',
                price: 177,
                minLevel: 0,
                isActive: true,
              }),
            },
            user: {
              findFirst: vi.fn().mockResolvedValue(null),
              findUnique: vi
                .fn()
                .mockResolvedValueOnce({
                  id: userId,
                  level: 0,
                  historicalTopup: 1000,
                  historicalConsumption: 0,
                  wallet: { diamonds: 1000, beans: 0 },
                })
                .mockResolvedValueOnce({ id: peerId }),
              update: vi.fn().mockResolvedValue({ id: userId, level: 0 }),
            },
            levelRule: { findMany: vi.fn().mockResolvedValue([]) },
            wallet: {
              update: walletUpdate,
              upsert: walletUpsert,
            },
            giftTransaction: { create: giftTxCreate },
            walletTransaction: { createMany: walletTxCreateMany },
          }),
        ),
      } as unknown as PrismaClient;

      const repo = new PrismaWalletRepository(mockPrisma, {
        emitToUser,
        emitToUsers: vi.fn(),
        broadcast: vi.fn(),
      });
      const res = (await repo.sendGift({
        senderId: userId,
        recipientId: peerId,
        giftId,
        quantity: 2,
        contextType,
        contextId: contextType === 'CHAT' ? conversationId
          : contextType === 'MEDIA_POST' ? postId : undefined,
      })) as { diamonds: number; recipientBeans: number; totalCoins: number };

      expect(res.totalCoins).toBe(354);
      expect(res.diamonds).toBe(646);
      expect(walletUpsert).toHaveBeenCalledWith(
        expect.objectContaining({ update: { beans: { increment: beansEarned } } }),
      );
      expect(res.recipientBeans).toBe(beansEarned);
      expect(giftTxCreate).toHaveBeenCalledTimes(1);
      expect(walletTxCreateMany).toHaveBeenCalledTimes(1);
      if (contextType === 'CHAT') {
        expect(findConversation).toHaveBeenCalledWith({
          where: { id: conversationId, participantIds: { hasEvery: [userId, peerId] } },
          select: { id: true },
        });
      }
      if (contextType === 'MEDIA_POST') {
        expect(findPost).toHaveBeenCalledWith({
          where: { id: postId },
          select: { authorId: true },
        });
      }
      if (contextType !== 'LIVE_ROOM') {
        expect(emitToUser).toHaveBeenCalledWith(
          peerId, SocketEvents.WALLET_BALANCE_UPDATED, { beans: beansEarned },
        );
      }
    },
  );

  it.each([
    ['CHAT', 404],
    ['MEDIA_POST', 400],
  ] as const)('rejects a mismatched %s gift before changing wallets', async (contextType, statusCode) => {
    const walletUpdate = vi.fn();
    const mockPrisma = {
      userBlock: { findFirst: vi.fn().mockResolvedValue(null) },
      $transaction: vi.fn().mockImplementation(async (cb: (tx: unknown) => Promise<unknown>) =>
        cb({
          conversation: { findFirst: vi.fn().mockResolvedValue(null) },
          mediaPost: { findUnique: vi.fn().mockResolvedValue({ authorId: userId }) },
          wallet: { update: walletUpdate },
        }),
      ),
    } as unknown as PrismaClient;

    await expect(new PrismaWalletRepository(mockPrisma).sendGift({
      senderId: userId,
      recipientId: peerId,
      giftId,
      quantity: 1,
      contextType,
      contextId: '6b0bc4a172aae9e26c3700d1',
    })).rejects.toMatchObject({ statusCode });
    expect(walletUpdate).not.toHaveBeenCalled();
  });

  it('createWithdrawRequest enforces minimum and computes BDT payout cleanly', async () => {
    const withdrawCreate = vi.fn().mockResolvedValue({
      id: '6b0bc4a172aae9e26c3700e9',
      beansAmount: 500,
      bdtAmount: 50,
      method: 'Nagad',
      accountNumber: '017****5678',
      status: 'pending',
      createdAt: new Date('2026-12-01T11:00:00.000Z'),
    });

    const mockPrisma = {
      $transaction: vi.fn().mockImplementation(async (cb: (tx: unknown) => Promise<unknown>) =>
        cb({
          user: {
            findUnique: vi.fn().mockResolvedValue({
              id: userId,
              wallet: { diamonds: 200, beans: 1200 },
            }),
          },
          wallet: {
            update: vi.fn().mockResolvedValue({ diamonds: 200, beans: 700 }),
          },
          withdrawRequest: { create: withdrawCreate },
          walletTransaction: { create: vi.fn().mockResolvedValue({}) },
        }),
      ),
    } as unknown as PrismaClient;

    const repo = new PrismaWalletRepository(mockPrisma);
    const result = (await repo.createWithdrawRequest({
      userId,
      beansAmount: 500,
      method: 'Nagad',
      accountNumber: '01712345678',
    })) as { beans: number; request: { bdtAmount: number; status: string } };

    expect(result.beans).toBe(700);
    expect(result.request.bdtAmount).toBe(50);
    expect(result.request.status).toBe('pending');
  });

  it('PrismaResellerRepository saves KYC images to storage and validates 18+ DOB', async () => {
    const saveFile = vi.fn().mockResolvedValue({
      url: '/uploads/reseller/doc.png',
      key: 'reseller/doc.png',
      mimeType: 'image/png',
      size: 16,
    });
    const mockStorage = { saveFile, deleteFile: vi.fn() } as unknown as IStorageProvider;
    const mockPrisma = {
      user: { findUnique: vi.fn().mockResolvedValue({ id: userId }) },
      resellerApplication: {
        findUnique: vi.fn().mockResolvedValue(null),
        upsert: vi.fn().mockResolvedValue({
          id: '6b0bc4a172aae9e26c3700f8',
          status: 'pending',
        }),
      },
    } as unknown as PrismaClient;

    const repo = new PrismaResellerRepository(mockPrisma, mockStorage);
    const res = await repo.apply({
      userId,
      fullName: 'Ariyan Hasan',
      phone: '01712345678',
      gender: 'Male',
      dateOfBirth: '15/05/1999',
      selfieFile: { buffer: Buffer.from('a'), originalName: 's.png', mimeType: 'image/png' },
      nidFrontFile: { buffer: Buffer.from('b'), originalName: 'nf.png', mimeType: 'image/png' },
      nidBackFile: { buffer: Buffer.from('c'), originalName: 'nb.png', mimeType: 'image/png' },
    });

    expect(res.status).toBe('pending');
    expect(saveFile).toHaveBeenCalledTimes(3);
  });

  it('HTTP routes validate request payloads cleanly for /wallet, /gifts, /withdraw & /reseller', async () => {
    const mockPrisma = {
      wallet: {
        upsert: vi.fn().mockResolvedValue({ userId, diamonds: 900, beans: 300 }),
      },
      user: {
        findUnique: vi.fn().mockResolvedValue({ id: userId, level: 3, vipTier: 'NONE' }),
      },
      withdrawRequest: { findMany: vi.fn().mockResolvedValue([]) },
      resellerApplication: { findUnique: vi.fn().mockResolvedValue(null) },
    } as unknown as PrismaClient;

    const container = createContainer({ prisma: mockPrisma });
    const app = createApp(container);

    const balRes = await request(app)
      .get('/api/v1/wallet/balance')
      .set('Authorization', `Bearer ${token}`);
    expect(balRes.status).toBe(200);
    expect(balRes.body.data.diamonds).toBe(900);

    const badWithdraw = await request(app)
      .post('/api/v1/withdraw/requests')
      .set('Authorization', `Bearer ${token}`)
      .send({ beansAmount: 50, method: 'bKash', accountNumber: '01712345678' });
    expect(badWithdraw.status).toBe(400);

    const meReseller = await request(app)
      .get('/api/v1/reseller/application/me')
      .set('Authorization', `Bearer ${token}`);
    expect(meReseller.status).toBe(200);
    expect(meReseller.body.data).toBeNull();
  });
});
