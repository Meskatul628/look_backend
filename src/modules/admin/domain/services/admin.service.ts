import { IRealtimePublisher } from '@core/interfaces/realtime-publisher';
import { SocketEvents } from '@core/socket/socket-events';
import {
  AdminOfferEntity,
  CreateAdminOfferInput,
  ListAdminOffersFilter,
  UpdateAdminOfferInput,
} from '../entities/admin-offer.entity';
import { IAdminRepository } from '../repositories/admin.repository';

export class AdminService {
  constructor(
    private readonly repo: IAdminRepository,
    private readonly realtime: IRealtimePublisher,
  ) {}

  listOffers(filter?: ListAdminOffersFilter): Promise<AdminOfferEntity[]> {
    return this.repo.listOffers(filter);
  }

  async createOffer(input: CreateAdminOfferInput): Promise<AdminOfferEntity> {
    const created = await this.repo.createOffer(input);
    this.realtime.broadcast(SocketEvents.OFFER_NEW, {
      action: 'created',
      offer: created,
    });
    return created;
  }

  async updateOffer(offerId: string, input: UpdateAdminOfferInput): Promise<AdminOfferEntity> {
    const updated = await this.repo.updateOffer(offerId, input);
    this.realtime.broadcast(SocketEvents.OFFER_NEW, {
      action: 'updated',
      offer: updated,
    });
    return updated;
  }

  async deleteOffer(offerId: string): Promise<{ deleted: boolean; offerId: string }> {
    const result = await this.repo.deleteOffer(offerId);
    this.realtime.broadcast(SocketEvents.OFFER_NEW, {
      action: 'deleted',
      offerId,
    });
    return result;
  }
}
