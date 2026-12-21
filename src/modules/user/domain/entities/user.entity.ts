export interface UserProfileEntity {
  id: string;
  displayId: string;
  name: string;
  username: string;
  avatarUrl: string | null;
  coverUrl: string | null;
  bio: string;
  phone: string | null;
  gender: string | null;
  dateOfBirth: string | null;
  country: string;
  countryFlag: string;
  level: number;
  isVip: boolean;
  vipTier: string | null;
  followersCount: number;
  followingCount: number;
  likesCount: number;
  referralCode: string;
  role: string;
  callCoinsPerMinute: number;
  diamonds: number;
  beans: number;
}

export interface FollowUserListItem {
  id: string;
  displayId: string;
  name: string;
  avatarUrl: string | null;
  countryFlag: string;
  level: number;
  isVip: boolean;
  isFollowing: boolean;
}

/**
 * Changing the password revokes every existing session, so the response
 * carries a fresh token pair for the device that made the change.
 */
export interface ChangePasswordResult {
  updated: boolean;
  accessToken: string;
  refreshToken: string;
}

export interface BlockedUserEntity {
  id: string;
  displayId: string;
  name: string;
  username: string;
  avatarUrl: string | null;
}

export interface UploadedUserMediaFile {
  buffer: Buffer;
  originalName: string;
  mimeType: string;
}

export interface UpdateProfileInput {
  name?: string;
  bio?: string;
  phone?: string;
  dateOfBirth?: string;
  country?: string;
  countryFlag?: string;
  avatarUrl?: string;
  coverUrl?: string;
  avatarFile?: UploadedUserMediaFile;
  coverFile?: UploadedUserMediaFile;
}
