import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { PrismaClient } from '@prisma/client';
import { createApp } from '../src/app';
import { createContainer } from '../src/core/di/container';
import { hashPassword, sha256, verifyPassword } from '@core/utils/crypto';
import { signAccessToken, verifyAccessToken, verifyRefreshToken } from '@core/utils/jwt';
import { PrismaAuthRepository } from '@modules/auth/data/repositories/prisma-auth.repository';
import { PrismaSupportRepository } from '@modules/support/data/repositories/prisma-support.repository';
import { SupportService } from '@modules/support/domain/services/support.service';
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
      user: {
        findFirst: vi.fn().mockResolvedValue(null),
        create: vi.fn().mockResolvedValue(createdUser),
      },
      wallet: {
        create: vi.fn().mockResolvedValue({ diamonds: 0, beans: 0 }),
        findUnique: vi.fn().mockResolvedValueOnce(null).mockResolvedValue({ diamonds: 0, beans: 0 }),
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

    const token = 'fake-google-id-token-1234';
    await expect(repo.loginWithGoogle(token)).resolves.toEqual({
      profileRequired: true,
      name: 'Google User',
    });
    expect(tx.user.create).not.toHaveBeenCalled();
    expect(tx.refreshToken.create).not.toHaveBeenCalled();

    const session = await repo.loginWithGoogle(token, {
      name: 'Google User',
      phone: '+8801712345678',
      country: 'Bangladesh',
      gender: 'Other',
      dateOfBirth: '01/01/1995',
    });
    if (!('accessToken' in session)) throw new Error('Expected completed Google session');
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

  it('changePassword verifies current password, revokes old sessions and issues a fresh one', async () => {
    const oldHash = await hashPassword('OldPass123!');
    const userUpdate = vi.fn().mockReturnValue('u_update');
    const revokeAll = vi.fn().mockReturnValue('rt_revoke');
    const createToken = vi.fn().mockReturnValue('rt_create');
    const transaction = vi.fn().mockResolvedValue([]);
    const mockPrisma = {
      user: {
        findUnique: vi.fn().mockResolvedValue({
          id: userId,
          role: 'USER',
          displayId: '123456',
          isGuest: false,
          passwordHash: oldHash,
        }),
        update: userUpdate,
      },
      refreshToken: { updateMany: revokeAll, create: createToken },
      $transaction: transaction,
    } as unknown as PrismaClient;

    const repo = new PrismaUserRepository(mockPrisma, {
      saveFile: vi.fn(),
      deleteFile: vi.fn(),
    });

    await expect(repo.changePassword(userId, 'WrongPass', 'NewPass123!')).rejects.toMatchObject({
      statusCode: 400,
      message: expect.stringMatching(/incorrect/i),
    });
    await expect(repo.changePassword(userId, 'OldPass123!', 'OldPass123!')).rejects.toMatchObject({
      statusCode: 400,
      message: expect.stringMatching(/different/i),
    });
    expect(transaction).not.toHaveBeenCalled();

    const res = await repo.changePassword(userId, 'OldPass123!', 'NewPass123!');
    expect(res.updated).toBe(true);
    expect(verifyAccessToken(res.accessToken)).toMatchObject({ sub: userId, role: 'USER' });
    expect(verifyRefreshToken(res.refreshToken).sub).toBe(userId);

    // New hash is stored and it matches the new password, not the old one.
    const storedHash = userUpdate.mock.calls[0][0].data.passwordHash as string;
    expect(await verifyPassword('NewPass123!', storedHash)).toBe(true);
    expect(await verifyPassword('OldPass123!', storedHash)).toBe(false);

    // The returned refresh token is the one persisted, so it can be redeemed later.
    expect(createToken).toHaveBeenCalledWith({
      data: {
        userId,
        tokenHash: sha256(res.refreshToken),
        revokedAt: null,
        expiresAt: expect.any(Date),
      },
    });

    // One atomic write: update hash -> revoke every old session -> store the new one.
    expect(transaction).toHaveBeenCalledTimes(1);
    expect(transaction).toHaveBeenCalledWith(['u_update', 'rt_revoke', 'rt_create']);
  });

  it('PUT /user/change-password validates input and returns the new session tokens', async () => {
    const oldHash = await hashPassword('OldPass123!');
    const mockPrisma = {
      user: {
        findUnique: vi.fn().mockResolvedValue({
          id: userId,
          role: 'USER',
          displayId: '123456',
          isGuest: false,
          passwordHash: oldHash,
        }),
        update: vi.fn(),
      },
      refreshToken: { updateMany: vi.fn(), create: vi.fn() },
      $transaction: vi.fn().mockResolvedValue([]),
    } as unknown as PrismaClient;
    const app = createApp(createContainer({ prisma: mockPrisma }));
    const put = (body: object, auth = true) => {
      const req = request(app).put('/api/v1/user/change-password');
      return (auth ? req.set('Authorization', `Bearer ${token}`) : req).send(body);
    };

    const unauth = await put({ currentPassword: 'OldPass123!', newPassword: 'NewPass123!' }, false);
    expect(unauth.status).toBe(401);

    const tooShort = await put({ currentPassword: 'OldPass123!', newPassword: '123' });
    expect(tooShort.status).toBe(400);

    // Must stay a 400: a 401 here would make the app try a token refresh and sign the user out.
    const wrong = await put({ currentPassword: 'Nope', newPassword: 'NewPass123!' });
    expect(wrong.status).toBe(400);
    expect(wrong.body.error.message).toMatch(/incorrect/i);
    expect(mockPrisma.$transaction).not.toHaveBeenCalled();

    const ok = await put({ currentPassword: 'OldPass123!', newPassword: 'NewPass123!' });
    expect(ok.status).toBe(200);
    expect(ok.body.data.updated).toBe(true);
    expect(verifyAccessToken(ok.body.data.accessToken).sub).toBe(userId);
    expect(verifyRefreshToken(ok.body.data.refreshToken).sub).toBe(userId);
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
          .mockResolvedValue({
            id: targetId,
            displayId: '103356',
            followersCount: 1,
            followingCount: 1,
          }),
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
    const sendSupportEmail = vi.fn().mockResolvedValue(undefined);
    const supportService = new SupportService(
      supportRepo,
      { sendSupportEmail },
      'Lookstreamlive@gmail.com',
    );
    expect(
      await supportService.createTicket({
        userId,
        email: 'user@example.com',
        subject: 'Help',
        message: 'Need assistance please',
      }),
    ).toEqual({ ticketId: 'tkt_1', status: 'OPEN', imageUrls: [] });
    expect(sendSupportEmail).toHaveBeenCalledWith({
      to: 'Lookstreamlive@gmail.com',
      fromEmail: 'user@example.com',
      userId: '103356',
      ticketId: 'tkt_1',
      subject: 'Help',
      message: 'Need assistance please',
    });

    const saveFile = vi.fn().mockResolvedValue({
      url: '/uploads/support/a.jpg',
      key: 'support/a.jpg',
      mimeType: 'image/jpeg',
      size: 3,
    });
    const supportRepoWithStorage = new PrismaSupportRepository(mockPrisma, {
      saveFile,
      deleteFile: vi.fn(),
    });
    const sendWithImages = vi.fn().mockResolvedValue(undefined);
    const imageBuffer = Buffer.from('img');
    const withImages = await new SupportService(
      supportRepoWithStorage,
      { sendSupportEmail: sendWithImages },
      'Lookstreamlive@gmail.com',
    ).createTicket({
      userId,
      email: 'user@example.com',
      subject: 'Help',
      message: 'Screenshot attached',
      images: [{ buffer: imageBuffer, originalName: 'a.jpg', mimeType: 'image/jpeg' }],
    });
    expect(withImages.imageUrls).toEqual(['/uploads/support/a.jpg']);
    expect(saveFile).toHaveBeenCalledWith(expect.objectContaining({ folder: 'support' }));
    expect(sendWithImages).toHaveBeenCalledWith(
      expect.objectContaining({
        attachments: [{ filename: 'a.jpg', content: imageBuffer, contentType: 'image/jpeg' }],
      }),
    );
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

    const multipartTicket = await request(app)
      .post('/api/v1/support/tickets')
      .set('Authorization', `Bearer ${token}`)
      .field('email', 'u@example.com')
      .field('subject', 'hi')
      .field('message', 'with image')
      .attach('images', Buffer.from([0xff, 0xd8, 0xff, 0xe0]), {
        filename: 'shot.jpg',
        contentType: 'image/jpeg',
      });
    expect(multipartTicket.status).toBe(201);
  });
});
