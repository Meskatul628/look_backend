import { LiveRole, LiveTokenResult } from '@core/interfaces/live-token-provider';

export interface LiveRoomEntity {
  id: string;
  hostId: string;
  hostAgoraUid?: number;
  hostName?: string;
  hostAvatar?: string | null;
  channelName: string;
  title: string | null;
  mode: 'live' | 'party';
  status: 'PREVIEW' | 'LIVE' | 'ENDED';
  countryFlag: string;
  coinsPerMinute: number;
  viewerCount: number;
  heartCount: number;
  isPkActive: boolean;
  isFollowing?: boolean;
  pkBattle?: {
    id: string;
    hostAId: string;
    hostBId: string;
    hostAPoints: number;
    hostBPoints: number;
    status: string;
    endsAt: string;
  } | null;
}

export interface LiveGuestEntity {
  requestId: string;
  roomId: string;
  userId: string;
  agoraUid: number;
  name: string;
  avatarUrl: string | null;
  level: number;
  status: string;
  seatIndex: number | null;
}

export interface LiveGuestsState {
  requests: LiveGuestEntity[];
  activeGuests: LiveGuestEntity[];
}

export interface LiveJoinResult {
  room: LiveRoomEntity;
  token: LiveTokenResult;
  role: LiveRole;
}

export interface LiveSenderSummary {
  userId: string;
  userName: string;
  userAvatar?: string | null;
  userLevel: number;
  isVip: boolean;
}

export interface LiveCommentEntity {
  id: string;
  roomId: string;
  userId: string;
  userName: string;
  userAvatar: string | null;
  userLevel: number;
  isVip: boolean;
  message: string;
  createdAt: string;
}
