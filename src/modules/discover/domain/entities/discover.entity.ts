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
}
