export interface AdminOfferEntity {
  id: string;
  title: string;
  description: string;
  tag: string;
  rewardText: string;
  validUntil: string;
  accentColor: string;
  isActive: boolean;
  claimedCount: number;
  readCount: number;
  createdAt: string;
}

export interface ListAdminOffersFilter {
  isActive?: boolean;
  search?: string;
}

export interface CreateAdminOfferInput {
  title: string;
  description: string;
  tag: string;
  rewardText: string;
  validUntil: string;
  accentColor?: string;
  isActive?: boolean;
}

export interface UpdateAdminOfferInput {
  title?: string;
  description?: string;
  tag?: string;
  rewardText?: string;
  validUntil?: string;
  accentColor?: string;
  isActive?: boolean;
}
