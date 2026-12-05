import { DiscoverQueryInput } from '../entities/discover.entity';
import { IDiscoverRepository } from '../repositories/discover.repository';

export class DiscoverService {
  constructor(private readonly discoverRepo: IDiscoverRepository) {}

  discoverHosts(input: DiscoverQueryInput) {
    return this.discoverRepo.discoverHosts(input);
  }

  getHostDetails(hostId: string) {
    return this.discoverRepo.getHostDetails(hostId);
  }
}
