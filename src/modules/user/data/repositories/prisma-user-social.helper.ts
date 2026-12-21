import { publicLevelWalletSelect, publicUserLevel } from '@core/utils/public-user-level';
import { PrismaClient } from '@prisma/client';
import { BadRequestError, ForbiddenError, NotFoundError } from '@core/errors/app-error';
import { OBJECT_ID_REGEX } from '@core/validators/common.validator';
import { BlockedUserEntity, FollowUserListItem } from '../../domain/entities/user.entity';

export function assertUserObjectId(id: string, label: string): string {
  const trimmed = id.trim();
  if (!OBJECT_ID_REGEX.test(trimmed)) {
    throw new BadRequestError(`Invalid ${label}`);
  }
  return trimmed;
}

export class PrismaUserSocialHelper {
  constructor(private readonly prisma: PrismaClient) {}

  async toggleFollow(
    followerId: string,
    targetUserId: string,
  ): Promise<{ isFollowing: boolean; followersCount: number; followingCount: number }> {
    assertUserObjectId(followerId, 'followerId');
    assertUserObjectId(targetUserId, 'targetUserId');

    if (followerId === targetUserId) {
      throw new BadRequestError('You cannot follow yourself');
    }

    const [follower, target, block] = await Promise.all([
      this.prisma.user.findUnique({
        where: { id: followerId },
        select: { id: true, followingCount: true },
      }),
      this.prisma.user.findUnique({
        where: { id: targetUserId },
        select: { id: true, followersCount: true },
      }),
      this.prisma.userBlock.findFirst({
        where: {
          OR: [
            { blockerId: followerId, blockedUserId: targetUserId },
            { blockerId: targetUserId, blockedUserId: followerId },
          ],
        },
      }),
    ]);
    if (!follower || !target) throw new NotFoundError('User not found');
    if (block) throw new ForbiddenError('Cannot follow a blocked user');

    const existing = await this.prisma.userFollow.findUnique({
      where: { followerId_followingId: { followerId, followingId: targetUserId } },
    });

    if (existing) {
      const nextFollowers = Math.max(0, target.followersCount - 1);
      const nextFollowing = Math.max(0, follower.followingCount - 1);
      await this.prisma.$transaction([
        this.prisma.userFollow.delete({ where: { id: existing.id } }),
        this.prisma.user.update({
          where: { id: targetUserId },
          data: { followersCount: nextFollowers },
        }),
        this.prisma.user.update({
          where: { id: followerId },
          data: { followingCount: nextFollowing },
        }),
      ]);
      return {
        isFollowing: false,
        followersCount: nextFollowers,
        followingCount: nextFollowing,
      };
    }

    const [updatedTarget, updatedFollower] = await this.prisma.$transaction(async (tx) => {
      await tx.userFollow.create({ data: { followerId, followingId: targetUserId } });
      const t = await tx.user.update({
        where: { id: targetUserId },
        data: { followersCount: { increment: 1 } },
        select: { followersCount: true },
      });
      const f = await tx.user.update({
        where: { id: followerId },
        data: { followingCount: { increment: 1 } },
        select: { followingCount: true },
      });
      return [t, f];
    });

    return {
      isFollowing: true,
      followersCount: updatedTarget.followersCount,
      followingCount: updatedFollower.followingCount,
    };
  }

  async listFollowGraph(
    direction: 'following' | 'followers',
    viewerId: string,
    targetUserId: string,
    search: string,
    page: number,
    limit: number,
  ): Promise<FollowUserListItem[]> {
    assertUserObjectId(viewerId, 'viewerId');
    const resolvedTargetId =
      targetUserId === 'me' ? viewerId : assertUserObjectId(targetUserId, 'targetUserId');

    const edges = await this.prisma.userFollow.findMany({
      where:
        direction === 'following'
          ? { followerId: resolvedTargetId }
          : { followingId: resolvedTargetId },
      orderBy: { createdAt: 'desc' },
      select:
        direction === 'following'
          ? { followingId: true, followerId: true }
          : { followerId: true, followingId: true },
    });

    const relatedIds = edges.map((e) => (direction === 'following' ? e.followingId : e.followerId));
    if (relatedIds.length === 0) return [];

    const trimmedSearch = search.trim();
    const safePage = Math.max(page, 1);
    const safeLimit = Math.min(Math.max(limit, 1), 100);
    const skip = (safePage - 1) * safeLimit;

    const users = await this.prisma.user.findMany({
      where: {
        id: { in: relatedIds },
        ...(trimmedSearch
          ? {
              OR: [
                { name: { contains: trimmedSearch, mode: 'insensitive' } },
                { displayId: { contains: trimmedSearch, mode: 'insensitive' } },
              ],
            }
          : {}),
      },
      skip,
      take: safeLimit,
      select: {
        id: true,
        displayId: true,
        name: true,
        avatarUrl: true,
        countryFlag: true,
        level: true,
        wallet: publicLevelWalletSelect,
        isVip: true,
      },
    });

    if (users.length === 0) return [];

    const viewerFollowing = await this.prisma.userFollow.findMany({
      where: {
        followerId: viewerId,
        followingId: { in: users.map((u) => u.id) },
      },
      select: { followingId: true },
    });
    const viewerFollowingSet = new Set(viewerFollowing.map((f) => f.followingId));

    return users.map((u) => ({
      id: u.id,
      displayId: u.displayId,
      name: u.name,
      avatarUrl: u.avatarUrl,
      countryFlag: u.countryFlag,
      level: publicUserLevel(u),
      isVip: u.isVip,
      isFollowing: viewerFollowingSet.has(u.id),
    }));
  }

  async getBlockedUsers(userId: string): Promise<BlockedUserEntity[]> {
    assertUserObjectId(userId, 'userId');
    const blocks = await this.prisma.userBlock.findMany({
      where: { blockerId: userId },
      orderBy: { createdAt: 'desc' },
      select: { blockedUserId: true },
    });
    if (blocks.length === 0) return [];

    const blockedIds = blocks.map((b) => b.blockedUserId);
    const users = await this.prisma.user.findMany({
      where: { id: { in: blockedIds } },
      select: {
        id: true,
        displayId: true,
        name: true,
        username: true,
        avatarUrl: true,
      },
    });
    const byId = new Map(users.map((u) => [u.id, u]));
    return blockedIds.map((id) => byId.get(id)).filter((u): u is BlockedUserEntity => Boolean(u));
  }

  async blockUser(blockerId: string, targetUserId: string): Promise<{ blocked: boolean }> {
    assertUserObjectId(blockerId, 'blockerId');
    assertUserObjectId(targetUserId, 'targetUserId');
    if (blockerId === targetUserId) {
      throw new BadRequestError('You cannot block yourself');
    }

    const [blocker, target] = await Promise.all([
      this.prisma.user.findUnique({
        where: { id: blockerId },
        select: { id: true, followersCount: true, followingCount: true },
      }),
      this.prisma.user.findUnique({
        where: { id: targetUserId },
        select: { id: true, followersCount: true, followingCount: true },
      }),
    ]);
    if (!blocker || !target) throw new NotFoundError('User not found');

    await this.prisma.$transaction(async (tx) => {
      await tx.userBlock.upsert({
        where: { blockerId_blockedUserId: { blockerId, blockedUserId: targetUserId } },
        create: { blockerId, blockedUserId: targetUserId },
        update: {},
      });

      const [ab, ba] = await Promise.all([
        tx.userFollow.findUnique({
          where: { followerId_followingId: { followerId: blockerId, followingId: targetUserId } },
        }),
        tx.userFollow.findUnique({
          where: { followerId_followingId: { followerId: targetUserId, followingId: blockerId } },
        }),
      ]);

      if (ab) {
        await tx.userFollow.delete({ where: { id: ab.id } });
        await Promise.all([
          tx.user.update({
            where: { id: blockerId },
            data: { followingCount: Math.max(0, blocker.followingCount - 1) },
          }),
          tx.user.update({
            where: { id: targetUserId },
            data: { followersCount: Math.max(0, target.followersCount - 1) },
          }),
        ]);
      }

      if (ba) {
        await tx.userFollow.delete({ where: { id: ba.id } });
        await Promise.all([
          tx.user.update({
            where: { id: targetUserId },
            data: { followingCount: Math.max(0, target.followingCount - 1) },
          }),
          tx.user.update({
            where: { id: blockerId },
            data: { followersCount: Math.max(0, blocker.followersCount - 1) },
          }),
        ]);
      }
    });

    return { blocked: true };
  }

  async unblockUser(blockerId: string, targetUserId: string): Promise<{ unblocked: boolean }> {
    assertUserObjectId(blockerId, 'blockerId');
    assertUserObjectId(targetUserId, 'targetUserId');

    await this.prisma.userBlock.deleteMany({
      where: { blockerId, blockedUserId: targetUserId },
    });
    return { unblocked: true };
  }

  async reportUser(
    reporterId: string,
    targetUserId: string,
    reason: string,
    details?: string,
  ): Promise<{ reportId: string; status: string }> {
    assertUserObjectId(reporterId, 'reporterId');
    assertUserObjectId(targetUserId, 'targetUserId');
    if (reporterId === targetUserId) {
      throw new BadRequestError('You cannot report yourself');
    }

    const target = await this.prisma.user.findUnique({
      where: { id: targetUserId },
      select: { id: true },
    });
    if (!target) throw new NotFoundError('User not found');

    const report = await this.prisma.userReport.create({
      data: {
        reporterId,
        reportedUserId: targetUserId,
        reason: reason.trim(),
        details: details?.trim() || null,
        status: 'OPEN',
      },
    });

    return { reportId: report.id, status: report.status };
  }
}
