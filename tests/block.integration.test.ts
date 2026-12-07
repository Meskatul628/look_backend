import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { PrismaClient } from '@prisma/client';
import { signAccessToken } from '@core/utils/jwt';
import { PrismaMediaRepository } from '@modules/media/data/repositories/prisma-media.repository';
import { PrismaUserRepository } from '@modules/user/data/repositories/prisma-user.repository';
import { PrismaWalletRepository } from '@modules/wallet/data/repositories/prisma-wallet.repository';
import { createApp } from '../src/app';
import { createContainer } from '../src/core/di/container';

describe('Block list — listing, block/unblock and enforcement', () => {
  const meId = '6b0bc4a172aae9e26c3700e1';
  const otherId = '6b0bc4a172aae9e26c3700e2';
  const thirdId = '6b0bc4a172aae9e26c3700e3';
  const postId = '6b0bc4a172aae9e26c3700f1';
  const giftId = '6b0bc4a172aae9e26c3700c1';
  const token = signAccessToken({ sub: meId, role: 'USER', isGuest: false });
  const storage = { saveFile: vi.fn(), deleteFile: vi.fn() };

  /** `userBlock.findFirst` answering as if `blocker` has blocked `blocked` (or nobody). */
  const blockLookup = (blocker?: string, blocked?: string) =>
    vi.fn().mockImplementation(async ({ where }: { where: { OR: Array<Record<string, string>> } }) =>
      where.OR.some((c) => c.blockerId === blocker && c.blockedUserId === blocked)
        ? { id: 'blk_1' }
        : null,
    );

  const profileRow = (id: string) => ({
    id,
    displayId: '200002',
    name: 'Aria Kim',
    username: '@aria',
    avatarUrl: null,
    coverUrl: null,
    bio: '',
    phone: null,
    gender: null,
    dateOfBirth: null,
    country: 'Bangladesh',
    countryFlag: '🇧🇩',
    level: 2,
    isVip: false,
    vipTier: null,
    followersCount: 0,
    followingCount: 0,
    likesCount: 0,
    referralCode: 'TUKI1',
    wallet: { diamonds: 0, beans: 0 },
  });

  it('getBlockedUsers lists who I blocked, newest first, skipping deleted accounts', async () => {
    const findBlocks = vi
      .fn()
      .mockResolvedValue([
        { blockedUserId: thirdId },
        { blockedUserId: 'deleted-user' },
        { blockedUserId: otherId },
      ]);
    const mockPrisma = {
      userBlock: { findMany: findBlocks },
      user: {
        // Returned in a different order than the block rows on purpose.
        findMany: vi.fn().mockResolvedValue([
          { id: otherId, displayId: '200002', name: 'Aria', username: '@aria', avatarUrl: null },
          { id: thirdId, displayId: '200003', name: 'Ben', username: '@ben', avatarUrl: '/a.png' },
        ]),
      },
    } as unknown as PrismaClient;

    const list = await new PrismaUserRepository(mockPrisma, storage).getBlockedUsers(meId);

    expect(findBlocks).toHaveBeenCalledWith(
      expect.objectContaining({ where: { blockerId: meId }, orderBy: { createdAt: 'desc' } }),
    );
    expect(list.map((u) => u.id)).toEqual([thirdId, otherId]);
    expect(list[0]).toEqual({
      id: thirdId,
      displayId: '200003',
      name: 'Ben',
      username: '@ben',
      avatarUrl: '/a.png',
    });
  });

  it('blockUser stores the block and removes follows in both directions', async () => {
    const upsert = vi.fn().mockResolvedValue({});
    const deleteFollow = vi.fn().mockResolvedValue({});
    const userUpdate = vi.fn().mockResolvedValue({});
    const mockPrisma = {
      user: {
        findUnique: vi
          .fn()
          .mockImplementation(async ({ where }: { where: { id: string } }) =>
            where.id === meId
              ? { id: meId, followersCount: 4, followingCount: 1 }
              : { id: otherId, followersCount: 1, followingCount: 7 },
          ),
      },
      $transaction: vi.fn(async (fn: (tx: unknown) => Promise<unknown>) =>
        fn({
          userBlock: { upsert },
          userFollow: {
            findUnique: vi
              .fn()
              .mockResolvedValueOnce({ id: 'me_follows_other' })
              .mockResolvedValueOnce({ id: 'other_follows_me' }),
            delete: deleteFollow,
          },
          user: { update: userUpdate },
        }),
      ),
    } as unknown as PrismaClient;
    const repo = new PrismaUserRepository(mockPrisma, storage);

    await expect(repo.blockUser(meId, meId)).rejects.toMatchObject({ statusCode: 400 });
    expect(await repo.blockUser(meId, otherId)).toEqual({ blocked: true });

    // Upsert keeps a repeated block from failing on the unique (blocker, blocked) pair.
    expect(upsert).toHaveBeenCalledWith({
      where: { blockerId_blockedUserId: { blockerId: meId, blockedUserId: otherId } },
      create: { blockerId: meId, blockedUserId: otherId },
      update: {},
    });
    expect(deleteFollow.mock.calls.map((c) => c[0].where.id)).toEqual([
      'me_follows_other',
      'other_follows_me',
    ]);
    expect(userUpdate).toHaveBeenCalledWith({ where: { id: meId }, data: { followingCount: 0 } });
    expect(userUpdate).toHaveBeenCalledWith({ where: { id: otherId }, data: { followersCount: 0 } });
    expect(userUpdate).toHaveBeenCalledWith({ where: { id: otherId }, data: { followingCount: 6 } });
    expect(userUpdate).toHaveBeenCalledWith({ where: { id: meId }, data: { followersCount: 3 } });
  });

  it('getPublicProfile is unavailable in both directions once either side blocks', async () => {
    const build = (findFirst: ReturnType<typeof vi.fn>) => {
      const mockPrisma = {
        user: {
          findUnique: vi
            .fn()
            .mockImplementation(async ({ where }: { where: { id: string } }) =>
              profileRow(where.id),
            ),
        },
        userBlock: { findFirst },
        userFollow: { findUnique: vi.fn().mockResolvedValue(null) },
        mediaPost: { count: vi.fn().mockResolvedValue(3) },
      } as unknown as PrismaClient;
      return new PrismaUserRepository(mockPrisma, storage);
    };

    // I blocked them.
    await expect(
      build(blockLookup(meId, otherId)).getPublicProfile(meId, otherId),
    ).rejects.toMatchObject({ statusCode: 403, message: 'This profile is unavailable.' });
    // They blocked me.
    await expect(
      build(blockLookup(otherId, meId)).getPublicProfile(meId, otherId),
    ).rejects.toMatchObject({ statusCode: 403 });

    // A block with someone else does not hide this profile.
    const unrelated = blockLookup(meId, thirdId);
    const profile = await build(unrelated).getPublicProfile(meId, otherId);
    expect(profile).toMatchObject({ id: otherId, postsCount: 3, isFollowing: false });

    // My own profile never needs a block lookup.
    const own = blockLookup(meId, otherId);
    expect((await build(own).getPublicProfile(meId, 'me')).id).toBe(meId);
    expect(own).not.toHaveBeenCalled();
  });

  it('media: a blocked pair cannot read each other’s profile posts, like or comment', async () => {
    const findPosts = vi.fn().mockResolvedValue([]);
    const likeCreate = vi.fn();
    const commentCreate = vi.fn();
    const transaction = vi.fn(async (fn: (tx: unknown) => Promise<unknown>) =>
      fn({
        mediaPostLike: { create: likeCreate },
        mediaComment: { create: commentCreate },
        mediaPost: { update: vi.fn().mockResolvedValue({ likesCount: 1 }) },
      }),
    );
    const build = (findFirst: ReturnType<typeof vi.fn>) => {
      const mockPrisma = {
        userBlock: { findFirst, findMany: vi.fn().mockResolvedValue([]) },
        mediaPost: {
          findMany: findPosts,
          findUnique: vi.fn().mockResolvedValue({ id: postId, authorId: otherId, likesCount: 0 }),
        },
        mediaPostLike: { findUnique: vi.fn().mockResolvedValue(null) },
        user: {
          findUnique: vi.fn().mockResolvedValue({ id: meId, name: 'Me', avatarUrl: null }),
        },
        $transaction: transaction,
      } as unknown as PrismaClient;
      return new PrismaMediaRepository(mockPrisma, storage);
    };

    for (const lookup of [blockLookup(meId, otherId), blockLookup(otherId, meId)]) {
      const repo = build(lookup);
      expect(await repo.listPosts(meId, otherId)).toEqual([]);
      await expect(repo.toggleLike(meId, postId)).rejects.toMatchObject({ statusCode: 403 });
      await expect(repo.addComment(meId, postId, 'hi')).rejects.toMatchObject({
        statusCode: 403,
        message: 'You cannot interact with this user.',
      });
    }
    expect(findPosts).not.toHaveBeenCalled();
    expect(transaction).not.toHaveBeenCalled();

    // Without a block the same calls go through.
    const open = build(blockLookup());
    await open.listPosts(meId, otherId);
    expect(findPosts).toHaveBeenCalledWith(
      expect.objectContaining({ where: { authorId: otherId } }),
    );
    expect(await open.toggleLike(meId, postId)).toEqual({ isLiked: true, likesCount: 1 });
    expect(likeCreate).toHaveBeenCalledTimes(1);
  });

  it('sendGift is refused between a blocked pair before any diamonds move', async () => {
    const transaction = vi.fn();
    const mockPrisma = {
      userBlock: { findFirst: blockLookup(otherId, meId) },
      $transaction: transaction,
    } as unknown as PrismaClient;

    await expect(
      new PrismaWalletRepository(mockPrisma).sendGift({
        senderId: meId,
        recipientId: otherId,
        giftId,
        quantity: 1,
        contextType: 'CHAT',
      }),
    ).rejects.toMatchObject({ statusCode: 403, message: 'You cannot send gifts to this user.' });
    expect(transaction).not.toHaveBeenCalled();
  });

  it('HTTP: /user/blocks and /users/:userId/block serve the Block List screen', async () => {
    const deleteMany = vi.fn().mockResolvedValue({ count: 1 });
    const mockPrisma = {
      userBlock: {
        findMany: vi.fn().mockResolvedValue([{ blockedUserId: otherId }]),
        deleteMany,
      },
      user: {
        findMany: vi
          .fn()
          .mockResolvedValue([
            { id: otherId, displayId: '200002', name: 'Aria', username: '@aria', avatarUrl: null },
          ]),
      },
    } as unknown as PrismaClient;
    const app = createApp(createContainer({ prisma: mockPrisma }));
    const auth = { Authorization: `Bearer ${token}` };

    expect((await request(app).get('/api/v1/user/blocks')).status).toBe(401);

    const list = await request(app).get('/api/v1/user/blocks').set(auth);
    expect(list.status).toBe(200);
    expect(list.body.data).toEqual([
      { id: otherId, displayId: '200002', name: 'Aria', username: '@aria', avatarUrl: null },
    ]);

    const badId = await request(app).post('/api/v1/users/not-an-id/block').set(auth);
    expect(badId.status).toBe(400);

    const self = await request(app).post(`/api/v1/users/${meId}/block`).set(auth);
    expect(self.status).toBe(400);
    expect(self.body.error.message).toMatch(/yourself/i);

    const unblock = await request(app).delete(`/api/v1/users/${otherId}/block`).set(auth);
    expect(unblock.status).toBe(200);
    expect(unblock.body.data).toEqual({ unblocked: true });
    // Only my own block row is removed, never the other user's block on me.
    expect(deleteMany).toHaveBeenCalledWith({
      where: { blockerId: meId, blockedUserId: otherId },
    });
  });
});
