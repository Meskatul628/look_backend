import { DiscoverHostsPage, DiscoverQueryInput } from '../entities/discover.entity';
import { IDiscoverRepository } from '../repositories/discover.repository';

export class DiscoverService {
  constructor(private readonly discoverRepo: IDiscoverRepository) {}

  discoverHosts(input: DiscoverQueryInput) {
    return this.discoverRepo.discoverHosts(input);
  }

  /** A page of Home plus paging info (total, hasMore). */
  async discoverHostsPage(input: DiscoverQueryInput): Promise<DiscoverHostsPage> {
    if (this.discoverRepo.discoverHostsPage) {
      return this.discoverRepo.discoverHostsPage(input);
    }
    const items = await this.discoverRepo.discoverHosts(input);
    return {
      items,
      page: input.page,
      limit: input.limit,
      total: (input.page - 1) * input.limit + items.length,
      hasMore: items.length >= input.limit,
    };
  }

  getHostDetails(hostId: string) {
    return this.discoverRepo.getHostDetails(hostId);
  }

  async listRegions() {
    return this.discoverRepo.listRegions ? this.discoverRepo.listRegions() : [];
  }
}
