import { TopUpCategory } from '@prisma/client';

export interface AdminTopUpPackageEntity {
  id: string;
  category: TopUpCategory;
  amount: number;
  originalAmount: number | null;
  priceBdt: number;
  clusterCount: number;
  isPopular: boolean;
  isActive: boolean;
  sortOrder: number;
  ordersCount: number;
}

export interface ListAdminTopUpPackagesFilter {
  category?: TopUpCategory;
  isActive?: boolean;
}

export interface CreateAdminTopUpPackageInput {
  category: TopUpCategory;
  amount: number;
  originalAmount?: number | null;
  priceBdt: number;
  clusterCount?: number;
  isPopular?: boolean;
  isActive?: boolean;
  sortOrder?: number;
}

export interface UpdateAdminTopUpPackageInput {
  category?: TopUpCategory;
  amount?: number;
  originalAmount?: number | null;
  priceBdt?: number;
  clusterCount?: number;
  isPopular?: boolean;
  isActive?: boolean;
  sortOrder?: number;
}
