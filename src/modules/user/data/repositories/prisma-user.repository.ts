import { publicUserLevel } from '@core/utils/public-user-level';
import { PrismaClient } from '@prisma/client';
import { BadRequestError, ForbiddenError, NotFoundError } from '@core/errors/app-error';
import { IStorageProvider } from '@core/interfaces/storage-provider';
import { logger } from '@core/logger/logger';
import { recordSecurityAudit } from '@core/security/security-audit';
import { createSessionTokens } from '@core/security/session-tokens';
import { hashPassword, verifyPassword } from '@core/utils/crypto';
import { parseAdultDob } from '@core/utils/date';
import { isBlockedBetween } from '@core/utils/user-block';
import {
  BlockedUserEntity,
  ChangePasswordResult,
  FollowUserListItem,
  UpdateProfileInput,
  UserProfileEntity,
} from '../../domain/entities/user.entity';
import { IUserRepository } from '../../domain/repositories/user.repository';
import { assertUserObjectId, PrismaUserSocialHelper } from './prisma-user-social.helper';

export class PrismaUserRepository implements IUserRepository {
  private readonly social: PrismaUserSocialHelper;

  constructor(
    protected readonly prisma: PrismaClient,
    protected readonly storage: IStorageProvider,
  ) {
    this.social = new PrismaUserSocialHelper(prisma);
  }

  private toProfileEntity(user: {
    id: string;
    displayId: string;
    name: string;
    username: string;
    avatarUrl: string | null;
    coverUrl: string | null;
    bio: string;
    phone: string | null;
    gender: string | null;
    dateOfBirth: Date | null;
    country: string;
    countryFlag: string;
    level: number;
    isVip: boolean;
    vipTier: string | null;
    followersCount: number;
    followingCount: number;
    likesCount: number;
    referralCode: string;
    role?: string;
    callCoinsPerMinute?: number;
    wallet: { diamonds: number; beans: number } | null;
  }): UserProfileEntity {
    return {
      id: user.id,
      displayId: user.displayId,
      name: user.name,
      username: user.username,
      avatarUrl: user.avatarUrl,
      coverUrl: user.coverUrl,
      bio: user.bio,
      phone: user.phone,
      gender: user.gender,
      dateOfBirth: user.dateOfBirth ? user.dateOfBirth.toISOString() : null,
      country: user.country,
      countryFlag: user.countryFlag,
      level: user.level,
      isVip: user.isVip,
      vipTier: user.vipTier,
      followersCount: user.followersCount,
      followingCount: user.followingCount,
      likesCount: user.likesCount,
      referralCode: user.referralCode,
      role: user.role ?? 'USER',
      callCoinsPerMinute: user.callCoinsPerMinute ?? 60,
      diamonds: user.wallet?.diamonds ?? 0,
      beans: user.wallet?.beans ?? 0,
    };
  }

  async getMyProfile(userId: string): Promise<UserProfileEntity> {
    assertUserObjectId(userId, 'userId');
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      include: { wallet: { select: { diamonds: true, beans: true } } },
    });
    if (!user) throw new NotFoundError('User not found');
    if (user.isBanned === true) {
      throw new ForbiddenError('Your account has been permanently suspended.');
    }
    if (user.suspendedUntil && user.suspendedUntil > new Date()) {
      throw new ForbiddenError(
        `Your account is suspended until ${user.suspendedUntil.toISOString()}.`,
      );
    }
    return this.toProfileEntity(user);
  }

  async updateMyProfile(userId: string, input: UpdateProfileInput): Promise<UserProfileEntity> {
    assertUserObjectId(userId, 'userId');
    const existing = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, avatarUrl: true, coverUrl: true },
    });
    if (!existing) throw new NotFoundError('User not found');

    let nextAvatarUrl = input.avatarUrl;
    if (input.avatarFile) {
      const saved = await this.storage.saveFile({
        buffer: input.avatarFile.buffer,
        originalName: input.avatarFile.originalName,
        mimeType: input.avatarFile.mimeType,
        folder: 'avatars',
      });
      nextAvatarUrl = saved.url;
    }

    let nextCoverUrl = input.coverUrl;
    if (input.coverFile) {
      const saved = await this.storage.saveFile({
        buffer: input.coverFile.buffer,
        originalName: input.coverFile.originalName,
        mimeType: input.coverFile.mimeType,
        folder: 'covers',
      });
      nextCoverUrl = saved.url;
    }

    const parsedDob =
      input.dateOfBirth && input.dateOfBirth.trim().length > 0
        ? parseAdultDob(input.dateOfBirth)
        : undefined;

    const updated = await this.prisma.user.update({
      where: { id: userId },
      data: {
        ...(input.name !== undefined ? { name: input.name.trim() } : {}),
        ...(input.bio !== undefined ? { bio: input.bio.trim() } : {}),
        ...(input.phone !== undefined ? { phone: input.phone.trim() || null } : {}),
        ...(parsedDob !== undefined ? { dateOfBirth: parsedDob } : {}),
        ...(input.country !== undefined && input.country.trim()
          ? { country: input.country.trim() }
          : {}),
        ...(input.countryFlag !== undefined && input.countryFlag.trim()
          ? { countryFlag: input.countryFlag.trim() }
          : {}),
        ...(nextAvatarUrl !== undefined ? { avatarUrl: nextAvatarUrl } : {}),
        ...(nextCoverUrl !== undefined ? { coverUrl: nextCoverUrl } : {}),
      },
      include: { wallet: { select: { diamonds: true, beans: true } } },
    });

    if (nextAvatarUrl && existing.avatarUrl && existing.avatarUrl !== nextAvatarUrl) {
      void this.storage.deleteFile(existing.avatarUrl).catch((err) => {
        logger.warn({ err, userId }, 'Failed to remove old avatar image');
      });
    }
    if (nextCoverUrl && existing.coverUrl && existing.coverUrl !== nextCoverUrl) {
      void this.storage.deleteFile(existing.coverUrl).catch((err) => {
        logger.warn({ err, userId }, 'Failed to remove old cover image');
      });
    }

    return this.toProfileEntity(updated);
  }

  async getPublicProfile(
    viewerId: string,
    targetUserId: string,
  ): Promise<UserProfileEntity & { isFollowing: boolean; postsCount: number }> {
    assertUserObjectId(viewerId, 'viewerId');
    const resolvedTargetId =
      targetUserId === 'me' ? viewerId : assertUserObjectId(targetUserId, 'targetUserId');

    const [user, isBlocked, follow, postsCount] = await Promise.all([
      this.prisma.user.findUnique({
        where: { id: resolvedTargetId },
        include: { wallet: { select: { diamonds: true, beans: true } } },
      }),
      isBlockedBetween(this.prisma, viewerId, resolvedTargetId),
      viewerId === resolvedTargetId
        ? Promise.resolve(null)
        : this.prisma.userFollow.findUnique({
            where: {
              followerId_followingId: {
                followerId: viewerId,
                followingId: resolvedTargetId,
              },
            },
          }),
      this.prisma.mediaPost.count({ where: { authorId: resolvedTargetId } }),
    ]);

    if (!user) throw new NotFoundError('User not found');
    if (isBlocked) throw new ForbiddenError('This profile is unavailable.');

    return {
      ...this.toProfileEntity(user),
      level: publicUserLevel(user),
      isFollowing: Boolean(follow),
      postsCount,
    };
  }

  toggleFollow(
    followerId: string,
    targetUserId: string,
  ): Promise<{ isFollowing: boolean; followersCount: number; followingCount: number }> {
    return this.social.toggleFollow(followerId, targetUserId);
  }

  getFollowing(
    viewerId: string,
    targetUserId: string,
    search = '',
    page = 1,
    limit = 20,
  ): Promise<FollowUserListItem[]> {
    return this.social.listFollowGraph('following', viewerId, targetUserId, search, page, limit);
  }

  getFollowers(
    viewerId: string,
    targetUserId: string,
    search = '',
    page = 1,
    limit = 20,
  ): Promise<FollowUserListItem[]> {
    return this.social.listFollowGraph('followers', viewerId, targetUserId, search, page, limit);
  }

  async changePassword(
    userId: string,
    currentPassword: string,
    newPassword: string,
  ): Promise<ChangePasswordResult> {
    assertUserObjectId(userId, 'userId');
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user) throw new NotFoundError('User not found');
    if (!user.passwordHash) {
      throw new BadRequestError('Password login is not configured for this account.');
    }

    const isMatch = await verifyPassword(currentPassword, user.passwordHash);
    if (!isMatch) {
      throw new BadRequestError('Current password is incorrect.');
    }
    if (await verifyPassword(newPassword, user.passwordHash)) {
      throw new BadRequestError('New password must be different from your current password.');
    }

    const nextHash = await hashPassword(newPassword);
    // Every existing session is revoked, so the device that made the change
    // gets a fresh one here; otherwise it would be signed out on next refresh.
    const session = createSessionTokens(user);
    await this.prisma.$transaction([
      this.prisma.user.update({
        where: { id: userId },
        data: { passwordHash: nextHash },
      }),
      this.prisma.refreshToken.updateMany({
        where: {
          userId,
          OR: [{ revokedAt: null }, { revokedAt: { isSet: false } }],
        },
        data: { revokedAt: new Date() },
      }),
      this.prisma.refreshToken.create({ data: session.refreshTokenRecord }),
    ]);

    recordSecurityAudit('PASSWORD_CHANGED', { userId });

    return {
      updated: true,
      accessToken: session.accessToken,
      refreshToken: session.refreshToken,
    };
  }

  getBlockedUsers(userId: string): Promise<BlockedUserEntity[]> {
    return this.social.getBlockedUsers(userId);
  }

  blockUser(blockerId: string, targetUserId: string): Promise<{ blocked: boolean }> {
    return this.social.blockUser(blockerId, targetUserId);
  }

  unblockUser(blockerId: string, targetUserId: string): Promise<{ unblocked: boolean }> {
    return this.social.unblockUser(blockerId, targetUserId);
  }

  reportUser(
    reporterId: string,
    targetUserId: string,
    reason: string,
    details?: string,
  ): Promise<{ reportId: string; status: string }> {
    return this.social.reportUser(reporterId, targetUserId, reason, details);
  }

  async updateCallRate(
    userId: string,
    callCoinsPerMinute: number,
  ): Promise<{ callCoinsPerMinute: number }> {
    assertUserObjectId(userId, 'userId');
    const safeRate = Math.min(100_000, Math.max(1, Math.round(callCoinsPerMinute)));
    const updated = await this.prisma.user.update({
      where: { id: userId },
      data: { callCoinsPerMinute: safeRate },
      select: { callCoinsPerMinute: true },
    });
    return { callCoinsPerMinute: updated.callCoinsPerMinute };
  }
}
