import { PaymentMethod, TopUpCategory, TopUpStatus } from '@prisma/client';

export interface AdminPaymentMethodConfigEntity {
  id: string;
  method: PaymentMethod;
  accountNumber: string;
  accountType: string;
  instructions: string;
  isEnabled: boolean;
  updatedAt: string;
}

export interface UpsertAdminPaymentMethodInput {
  method: PaymentMethod;
  accountNumber: string;
  accountType?: string;
  instructions?: string;
  isEnabled?: boolean;
}

export interface AdminTopUpOrderEntity {
  id: string;
  orderCode: string;
  userId: string;
  userName: string;
  userDisplayId: string;
  userEmail: string | null;
  packageId: string;
  categoryName: TopUpCategory;
  amount: number;
  formattedAmount: string;
  priceBdt: number;
  formattedPriceBdt: string;
  method: PaymentMethod;
  accountNumber: string;
  gatewayTxnId: string | null;
  status: TopUpStatus;
  currentStep: number;
  statusMessage: string;
  createdAt: string;
  completedAt: string | null;
}

export interface ListAdminTopUpOrdersFilter {
  status?: TopUpStatus;
  search?: string;
  page?: number;
  limit?: number;
}

export interface ListAdminTopUpOrdersResult {
  orders: AdminTopUpOrderEntity[];
  totalCount: number;
  pendingCount: number;
  completedCount: number;
  failedCount: number;
}
