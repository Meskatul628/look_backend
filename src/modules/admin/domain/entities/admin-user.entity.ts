import { UserRole } from '@prisma/client';

export type AdminUserStandingFilter = 'all' | 'active' | 'suspended' | 'banned';

export interface AdminUserEntity {
  id: string;
  displayId: string;
  name: string;
  username: string;
  email: string | null;
  phone: string | null;
  avatarUrl: string | null;
  country: string;
  countryFlag: string;
  role: UserRole;
  level: number;
  isVip: boolean;
  vipTier: string | null;
  isVerified: boolean;
  isGuest: boolean;
  isBanned: boolean;
  suspendedUntil: string | null;
  isOnline: boolean;
  lastSeenAt: string | null;
  diamonds: number;
  beans: number;
  followersCount: number;
  followingCount: number;
  createdAt: string;
}

export interface ListAdminUsersFilter {
  search?: string;
  status?: AdminUserStandingFilter;
  role?: UserRole;
  page?: number;
  limit?: number;
}

export interface ListAdminUsersResult {
  users: AdminUserEntity[];
  totalCount: number;
  activeCount: number;
  suspendedCount: number;
  bannedCount: number;
}

export interface BanAdminUserInput {
  permanent?: boolean;
  durationHours?: number;
  reason?: string;
}

export interface UpdateAdminUserVipInput {
  isVip: boolean;
  vipTier?: string | null;
}

export interface UpdateAdminUserWalletInput {
  bonusId?: string;
  diamonds?: number;
  beans?: number;
  diamondsDelta?: number;
  beansDelta?: number;
  note?: string;
}
