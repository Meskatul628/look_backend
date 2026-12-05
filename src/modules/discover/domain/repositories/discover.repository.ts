import { DiscoverHostEntity, DiscoverQueryInput } from '../entities/discover.entity';

export interface IDiscoverRepository {
  discoverHosts(input: DiscoverQueryInput): Promise<DiscoverHostEntity[]>;
  getHostDetails(hostId: string): Promise<DiscoverHostEntity>;
}
