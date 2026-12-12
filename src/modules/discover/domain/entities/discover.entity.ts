export interface DiscoverHostEntity {
  roomId: string;
  hostId: string;
  displayId: string;
  name: string;
  flag: string;
  coinsPerMinute: number;
  level: number;
  live: boolean;
  mode: 'live' | 'party';
  isPkActive: boolean;
  viewerCount: number;
  image: string | null;
}

export interface DiscoverQueryInput {
  viewerId: string;
  tab: 'all' | 'party' | 'pk' | 'following';
  region?: string;
  search?: string;
  page: number;
  limit: number;
  /** Shuffles the list (same seed = same order, so paging stays stable). */
  seed?: number;
}

export interface DiscoverHostsPage {
  items: DiscoverHostEntity[];
  page: number;
  limit: number;
  /** Live plus idle hosts matching the filters. */
  total: number;
  hasMore: boolean;
}
