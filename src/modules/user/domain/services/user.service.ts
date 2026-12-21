import { UpdateProfileInput } from '../entities/user.entity';
import { IUserRepository } from '../repositories/user.repository';

export class UserService {
  constructor(private readonly userRepo: IUserRepository) {}

  getMyProfile(userId: string) {
    return this.userRepo.getMyProfile(userId);
  }

  updateMyProfile(userId: string, input: UpdateProfileInput) {
    return this.userRepo.updateMyProfile(userId, input);
  }

  getPublicProfile(viewerId: string, targetUserId: string) {
    return this.userRepo.getPublicProfile(viewerId, targetUserId);
  }

  toggleFollow(followerId: string, targetUserId: string) {
    return this.userRepo.toggleFollow(followerId, targetUserId);
  }

  getFollowing(viewerId: string, targetUserId: string, search = '', page = 1, limit = 20) {
    return this.userRepo.getFollowing(viewerId, targetUserId, search, page, limit);
  }

  getFollowers(viewerId: string, targetUserId: string, search = '', page = 1, limit = 20) {
    return this.userRepo.getFollowers(viewerId, targetUserId, search, page, limit);
  }

  changePassword(userId: string, currentPassword: string, newPassword: string) {
    return this.userRepo.changePassword(userId, currentPassword, newPassword);
  }

  getBlockedUsers(userId: string) {
    return this.userRepo.getBlockedUsers(userId);
  }

  blockUser(blockerId: string, targetUserId: string) {
    return this.userRepo.blockUser(blockerId, targetUserId);
  }

  unblockUser(blockerId: string, targetUserId: string) {
    return this.userRepo.unblockUser(blockerId, targetUserId);
  }

  reportUser(reporterId: string, targetUserId: string, reason: string, details?: string) {
    return this.userRepo.reportUser(reporterId, targetUserId, reason, details);
  }

  updateCallRate(userId: string, callCoinsPerMinute: number) {
    if (!this.userRepo.updateCallRate) {
      throw new Error('Call rate update not supported');
    }
    return this.userRepo.updateCallRate(userId, callCoinsPerMinute);
  }
}
