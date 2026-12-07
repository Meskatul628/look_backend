import { PaymentMethod, WithdrawStatus } from '@prisma/client';

export interface AdminWithdrawConfigEntity {
  id: string;
  beansPerUnit: number;
  bdtPerUnit: number;
  minWithdrawBeans: number;
  presetAmounts: number[];
  updatedAt: string;
}

export interface UpdateAdminWithdrawConfigInput {
  beansPerUnit: number;
  bdtPerUnit: number;
  minWithdrawBeans?: number;
  presetAmounts?: number[];
}

export interface AdminWithdrawRequestEntity {
  id: string;
  userId: string;
  userName: string;
  userDisplayId: string;
  userEmail: string | null;
  beansAmount: number;
  bdtAmount: number;
  method: PaymentMethod;
  accountNumber: string;
  status: WithdrawStatus;
  adminNote: string | null;
  createdAt: string;
  processedAt: string | null;
}

export interface ListAdminWithdrawsFilter {
  status?: WithdrawStatus;
  search?: string;
  page?: number;
  limit?: number;
}

export interface ListAdminWithdrawsResult {
  requests: AdminWithdrawRequestEntity[];
  totalCount: number;
  pendingCount: number;
  approvedCount: number;
  paidCount: number;
  rejectedCount: number;
}
