import { Gender, ResellerStatus, UserRole } from '@prisma/client';

export interface AdminResellerApplicationEntity {
  id: string;
  userId: string;
  userName: string;
  userDisplayId: string;
  userEmail: string | null;
  userRole: UserRole;
  fullName: string;
  phone: string;
  gender: Gender;
  dateOfBirth: string;
  selfieUrl: string;
  nidFrontUrl: string;
  nidBackUrl: string;
  status: ResellerStatus;
  adminNote: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ListAdminResellersFilter {
  status?: ResellerStatus;
  search?: string;
  page?: number;
  limit?: number;
}

export interface ListAdminResellersResult {
  applications: AdminResellerApplicationEntity[];
  totalCount: number;
  pendingCount: number;
  approvedCount: number;
  rejectedCount: number;
}
