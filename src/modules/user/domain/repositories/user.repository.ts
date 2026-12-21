import {
  ChangePasswordResult,
  FollowUserListItem,
  UpdateProfileInput,
  UserProfileEntity,
} from '../entities/user.entity';

export interface IUserRepository {
  getMyProfile(userId: string): Promise<UserProfileEntity>;
  updateMyProfile(userId: string, input: UpdateProfileInput): Promise<UserProfileEntity>;
  getPublicProfile(
    viewerId: string,
    targetUserId: string,
  ): Promise<UserProfileEntity & { isFollowing: boolean; postsCount: number }>;
  toggleFollow(
    followerId: string,
    targetUserId: string,
  ): Promise<{ isFollowing: boolean; followersCount: number; followingCount: number }>;
  getFollowing(
    viewerId: string,
    targetUserId: string,
    search: string,
    page: number,
    limit: number,
  ): Promise<FollowUserListItem[]>;
  getFollowers(
    viewerId: string,
    targetUserId: string,
    search: string,
    page: number,
    limit: number,
  ): Promise<FollowUserListItem[]>;
  changePassword(
    userId: string,
    currentPassword: string,
    newPassword: string,
  ): Promise<ChangePasswordResult>;
  getBlockedUsers(userId: string): Promise<
    Array<{
      id: string;
      displayId: string;
      name: string;
      username: string;
      avatarUrl: string | null;
    }>
  >;
  blockUser(blockerId: string, targetUserId: string): Promise<{ blocked: boolean }>;
  unblockUser(blockerId: string, targetUserId: string): Promise<{ unblocked: boolean }>;
  reportUser(
    reporterId: string,
    targetUserId: string,
    reason: string,
    details?: string,
  ): Promise<{ reportId: string; status: string }>;
  updateCallRate?(userId: string, callCoinsPerMinute: number): Promise<{ callCoinsPerMinute: number }>;
}
