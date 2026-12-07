import {
  AdminOfferEntity,
  CreateAdminOfferInput,
  ListAdminOffersFilter,
  UpdateAdminOfferInput,
} from '../entities/admin-offer.entity';

export interface IAdminRepository {
  listOffers(filter?: ListAdminOffersFilter): Promise<AdminOfferEntity[]>;
  createOffer(input: CreateAdminOfferInput): Promise<AdminOfferEntity>;
  updateOffer(offerId: string, input: UpdateAdminOfferInput): Promise<AdminOfferEntity>;
  deleteOffer(offerId: string): Promise<{ deleted: boolean; offerId: string }>;
}
