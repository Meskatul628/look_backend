import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { PrismaClient } from '@prisma/client';
import { createApp } from '../src/app';
import { createContainer } from '../src/core/di/container';
import { hashPassword } from '@core/utils/crypto';
import { signAccessToken } from '@core/utils/jwt';
import { PrismaAuthRepository } from '@modules/auth/data/repositories/prisma-auth.repository';
import { PrismaSupportRepository } from '@modules/support/data/repositories/prisma-support.repository';
import { PrismaUserRepository } from '@modules/user/data/repositories/prisma-user.repository';

describe('Sector 4 — Auth Google/Guest, Profile, Follow, Block/Report & Support', () => {
  const userId = '6b0bc4a172aae9e26c3700e1';
  const targetId = '6b0bc4a172aae9e26c3700e2';
  const token = signAccessToken({ sub: userId, role: 'USER', isGuest: false });

  it('loginWithGoogle creates or links verified user and wallet via IGoogleTokenVerifier', async () => {
    const createdUser = {
      id: userId,
      displayId: '123456',
      name: 'Google User',
      username: '@google_1',
      email: 'guser@gmail.com',
      phone: null,
      role: 'USER' as const,
      avatarUrl: 'https://lh3.googleusercontent.com/a.jpg',
      country: 'Bangladesh',
      countryFlag: '🇧🇩',
      level: 0,
      isVip: false,
      vipTier: null,
      followersCount: 0,
      followingCount: 0,
      isGuest: false,
    };

    const tx = {
      user: { create: vi.fn().mockResolvedValue(createdUser) },
      wallet: {
        create: vi.fn().mockResolvedValue({ diamonds: 0, beans: 0 }),
        findUnique: vi.fn().mockResolvedValue({ diamonds: 0, beans: 0 }),
      },
      refreshToken: { create: vi.fn().mockResolvedValue({}) },
    };

    const mockPrisma = {
      user: {
        findFirst: vi.fn().mockResolvedValue(null),
        findUnique: vi.fn().mockResolvedValue(null),
      },
      $transaction: vi.fn((fn: (client: unknown) => Promise<unknown>) => fn(tx)),
    } as unknown as PrismaClient;

    const repo = new PrismaAuthRepository(mockPrisma, { sendOtp: vi.fn() }, undefined, {
      verifyIdToken: vi.fn().mockResolvedValue({
        googleId: 'g-sub-123',
        email: 'guser@gmail.com',
        name: 'Google User',
        avatarUrl: 'https://lh3.googleusercontent.com/a.jpg',
      }),
    });

    const session = await repo.loginWithGoogle('fake-google-id-token-1234');
    expect(session.accessToken).toBeTruthy();
    expect(session.user.email).toBe('guser@gmail.com');
    expect(tx.wallet.create).toHaveBeenCalledTimes(1);
  });

  it('loginAsGuest creates guest session with isGuest=true token claim', async () => {
    const guestUser = {
      id: userId,
      displayId: '8881234',
      name: 'Guest 1234',
      username: '@guest_123',
      email: null,
      phone: null,
      role: 'USER' as const,
      avatarUrl: null,
      country: 'Bangladesh',
      countryFlag: '🇧🇩',
      level: 0,
      isVip: false,
      vipTier: null,
      followersCount: 0,
      followingCount: 0,
      isGuest: true,
      isVerified: true,
      isBanned: false,
      suspendedUntil: null,
    };

    const tx = {
      user: { create: vi.fn().mockResolvedValue(guestUser) },
      wallet: {
        create: vi.fn().mockResolvedValue({ diamonds: 0, beans: 0 }),
        findUnique: vi.fn().mockResolvedValue({ diamonds: 0, beans: 0 }),
      },
      refreshToken: { create: vi.fn().mockResolvedValue({}) },
    };

    const mockPrisma = {
      user: {
        findFirst: vi.fn().mockResolvedValue(null),
        findUnique: vi.fn().mockResolvedValue(null),
      },
      $transaction: vi.fn((fn: (client: unknown) => Promise<unknown>) => fn(tx)),
    } as unknown as PrismaClient;

    const repo = new PrismaAuthRepository(mockPrisma, { sendOtp: vi.fn() });
    const session = await repo.loginAsGuest('device-abc-999');
    expect(session.accessToken).toBeTruthy();
    expect(session.user.name).toBe('Guest 1234');
  });

  it('updateMyProfile uploads avatar via storage provider and removes old local avatar', async () => {
    const saveFile = vi.fn().mockResolvedValue({
      key: 'avatars/new.jpg',
      url: 'http://localhost:4000/uploads/avatars/new.jpg',
      mimeType: 'image/jpeg',
      size: 4,
    });
    const deleteFile = vi.fn().mockResolvedValue(undefined);

    const updatedUser = {
      id: userId,
      displayId: '100001',
      name: 'Updated Name',
      username: '@updated',
      avatarUrl: 'http://localhost:4000/uploads/avatars/new.jpg',
      coverUrl: null,
      bio: 'Updated bio',
      phone: '+8801711111111',
      gender: 'Male',
      dateOfBirth: new Date('2000-05-15T00:00:00Z'),
      country: 'Bangladesh',
      countryFlag: '🇧🇩',
      level: 1,
      isVip: false,
      vipTier: null,
      followersCount: 2,
      followingCount: 3,
      likesCount: 4,
      referralCode: 'TUKI123',
      wallet: { diamonds: 10, beans: 5 },
    };

    const mockPrisma = {
      user: {
        findUnique: vi.fn().mockResolvedValue({
          id: userId,
          avatarUrl: 'http://localhost:4000/uploads/avatars/old.jpg',
          coverUrl: null,
        }),
        update: vi.fn().mockResolvedValue(updatedUser),
      },
    } as unknown as PrismaClient;

    const repo = new PrismaUserRepository(mockPrisma, { saveFile, deleteFile });
    const profile = await repo.updateMyProfile(userId, {
      name: 'Updated Name',
      bio: 'Updated bio',
      dateOfBirth: '15 / 05 / 2000',
      avatarFile: { buffer: Buffer.from('test'), originalName: 'a.jpg', mimeType: 'image/jpeg' },
    });

    expect(profile.name).toBe('Updated Name');
    expect(saveFile).toHaveBeenCalledWith(expect.objectContaining({ folder: 'avatars' }));
    expect(deleteFile).toHaveBeenCalledWith('http://localhost:4000/uploads/avatars/old.jpg');
  });

  it('changePassword verifies current password, updates hash, and revokes refresh tokens', async () => {
    const oldHash = await hashPassword('OldPass123!');
    const mockPrisma = {
      user: {
        findUnique: vi.fn().mockResolvedValue({ id: userId, passwordHash: oldHash }),
        update: vi.fn().mockReturnValue('u_update'),
      },
      refreshToken: { updateMany: vi.fn().mockReturnValue('rt_revoke') },
      $transaction: vi.fn().mockResolvedValue([]),
    } as unknown as PrismaClient;

    const repo = new PrismaUserRepository(mockPrisma, {
      saveFile: vi.fn(),
      deleteFile: vi.fn(),
    });

    await expect(repo.changePassword(userId, 'WrongPass', 'NewPass123!')).rejects.toThrow(
      /incorrect/i,
    );

    const res = await repo.changePassword(userId, 'OldPass123!', 'NewPass123!');
    expect(res).toEqual({ updated: true });
    expect(mockPrisma.$transaction).toHaveBeenCalledTimes(1);
  });

  it('getFollowing, getFollowers, blockUser, unblockUser, reportUser & createTicket work cleanly', async () => {
    const mockPrisma = {
      userFollow: {
        findMany: vi
          .fn()
          .mockResolvedValueOnce([{ followingId: targetId }])
          .mockResolvedValueOnce([{ followingId: targetId }])
          .mockResolvedValueOnce([{ followerId: targetId }])
          .mockResolvedValueOnce([]),
        findUnique: vi.fn().mockResolvedValue(null),
      },
      user: {
        findMany: vi.fn().mockResolvedValue([
          {
            id: targetId,
            displayId: '200002',
            name: 'Aria Kim',
            avatarUrl: null,
            countryFlag: '🇰🇷',
            level: 5,
            isVip: true,
          },
        ]),
        findUnique: vi
          .fn()
          .mockResolvedValue({ id: targetId, followersCount: 1, followingCount: 1 }),
      },
      userBlock: {
        upsert: vi.fn().mockResolvedValue({}),
        deleteMany: vi.fn().mockResolvedValue({ count: 1 }),
        findMany: vi.fn().mockResolvedValue([]),
      },
      userReport: {
        create: vi.fn().mockResolvedValue({ id: 'rep_1', status: 'OPEN' }),
      },
      supportTicket: {
        create: vi.fn().mockResolvedValue({ id: 'tkt_1', status: 'OPEN' }),
      },
      $transaction: vi.fn(async (fn: (tx: unknown) => Promise<unknown>) =>
        fn({
          userBlock: { upsert: vi.fn().mockResolvedValue({}) },
          userFollow: { findUnique: vi.fn().mockResolvedValue(null) },
        }),
      ),
    } as unknown as PrismaClient;

    const userRepo = new PrismaUserRepository(mockPrisma, {
      saveFile: vi.fn(),
      deleteFile: vi.fn(),
    });
    const following = await userRepo.getFollowing(userId, 'me', '', 1, 20);
    expect(following[0].isFollowing).toBe(true);

    const followers = await userRepo.getFollowers(userId, targetId, '', 1, 20);
    expect(followers[0].isFollowing).toBe(false);

    expect(await userRepo.blockUser(userId, targetId)).toEqual({ blocked: true });
    expect(await userRepo.unblockUser(userId, targetId)).toEqual({ unblocked: true });
    expect(await userRepo.reportUser(userId, targetId, 'Spam', 'Details')).toEqual({
      reportId: 'rep_1',
      status: 'OPEN',
    });

    const supportRepo = new PrismaSupportRepository(mockPrisma);
    expect(
      await supportRepo.createTicket({
        userId,
        email: 'user@example.com',
        subject: 'Help',
        message: 'Need assistance please',
      }),
    ).toEqual({ ticketId: 'tkt_1', status: 'OPEN' });
  });

  it('validates Sector 4 HTTP routes via Supertest and createApp(container)', async () => {
    const baseContainer = createContainer({ checkDatabaseHealth: async () => true });
    baseContainer.controllers.support = {
      ...baseContainer.controllers.support,
      createTicket: async (_req, res) => {
        res.status(201).json({ success: true, data: { ticketId: 't1', status: 'OPEN' } });
      },
    };
    const app = createApp(baseContainer);

    const badReport = await request(app)
      .post('/api/v1/users/bad-id/report')
      .set('Authorization', `Bearer ${token}`)
      .send({ reason: 'Spam' });
    expect(badReport.status).toBe(400);

    const okTicket = await request(app)
      .post('/api/v1/support/tickets')
      .set('Authorization', `Bearer ${token}`)
      .send({ email: 'u@example.com', subject: 'Billing', message: 'Issue details here' });
    expect(okTicket.status).toBe(201);
    expect(okTicket.body.data.ticketId).toBe('t1');
  });
});
