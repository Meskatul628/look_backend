import {
  AdminOfferEntity,
  CreateAdminOfferInput,
  ListAdminOffersFilter,
  UpdateAdminOfferInput,
} from '../entities/admin-offer.entity';
import {
  AdminTopUpPackageEntity,
  CreateAdminTopUpPackageInput,
  ListAdminTopUpPackagesFilter,
  UpdateAdminTopUpPackageInput,
} from '../entities/admin-topup-package.entity';

export interface IAdminRepository {
  listOffers(filter?: ListAdminOffersFilter): Promise<AdminOfferEntity[]>;
  createOffer(input: CreateAdminOfferInput): Promise<AdminOfferEntity>;
  updateOffer(offerId: string, input: UpdateAdminOfferInput): Promise<AdminOfferEntity>;
  deleteOffer(offerId: string): Promise<{ deleted: boolean; offerId: string }>;

  listTopUpPackages(filter?: ListAdminTopUpPackagesFilter): Promise<AdminTopUpPackageEntity[]>;
  createTopUpPackage(input: CreateAdminTopUpPackageInput): Promise<AdminTopUpPackageEntity>;
  updateTopUpPackage(
    packageId: string,
    input: UpdateAdminTopUpPackageInput,
  ): Promise<AdminTopUpPackageEntity>;
  deleteTopUpPackage(packageId: string): Promise<{ deleted: boolean; packageId: string }>;
}
