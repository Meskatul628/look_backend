import { UserRole } from '@prisma/client';

export type AdminReportStatus = 'OPEN' | 'REVIEWED' | 'DISMISSED';

export interface AdminReportParty {
  id: string;
  displayId: string;
  name: string;
  username: string;
  email: string | null;
  avatarUrl: string | null;
  role: UserRole;
  isBanned: boolean;
  suspendedUntil: string | null;
}

export interface AdminReportEntity {
  id: string;
  reason: string;
  details: string | null;
  status: AdminReportStatus;
  createdAt: string;
  reporter: AdminReportParty;
  reportedUser: AdminReportParty;
}

export interface ListAdminReportsFilter {
  status?: AdminReportStatus | 'ALL';
  search?: string;
  page?: number;
  limit?: number;
}

export interface ListAdminReportsResult {
  reports: AdminReportEntity[];
  totalCount: number;
  openCount: number;
  reviewedCount: number;
  dismissedCount: number;
}
