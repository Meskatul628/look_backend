import {
  DiscoverHostEntity,
  DiscoverHostsPage,
  DiscoverQueryInput,
} from '../entities/discover.entity';

export interface IDiscoverRepository {
  discoverHosts(input: DiscoverQueryInput): Promise<DiscoverHostEntity[]>;
  discoverHostsPage?(input: DiscoverQueryInput): Promise<DiscoverHostsPage>;
  getHostDetails(hostId: string): Promise<DiscoverHostEntity>;
  /** Countries people signed up from (for Home's region filter). */
  listRegions?(): Promise<{ name: string; flag: string; users: number }[]>;
}
