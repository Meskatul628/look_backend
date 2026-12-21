import { LiveRole, LiveTokenResult } from '@core/interfaces/live-token-provider';

export interface LiveRoomEntity {
  id: string;
  hostId: string;
  hostAgoraUid?: number;
  hostName?: string;
  hostAvatar?: string | null;
  hostLevel?: number;
  hostBeans?: number;
  channelName: string;
  title: string | null;
  mode: 'live' | 'party';
  status: 'PREVIEW' | 'LIVE' | 'ENDED';
  countryFlag: string;
  coinsPerMinute: number;
  viewerCount: number;
  heartCount: number;
  isPkActive: boolean;
  /** PK screen is on (waiting for an opponent, or a PK is running). */
  pkMode?: boolean;
  /** Guest seats besides the host (4 in Live Now, up to 15 in a party). */
  maxSeats?: number;
  /** A viewer is in a private (single) call with the host. */
  isPrivateCall?: boolean;
  privateCallUserId?: string | null;
  isFollowing?: boolean;
  /** True when this user was not already counted as watching the room. */
  newlyJoined?: boolean;
  pkBattle?: {
    id: string;
    hostAId: string;
    hostBId: string;
    hostAPoints: number;
    hostBPoints: number;
    status: string;
    startedAt?: string;
    endsAt: string;
    serverNow?: string;
  } | null;
}

export interface LiveGuestEntity {
  requestId: string;
  roomId: string;
  userId: string;
  agoraUid: number;
  name: string;
  avatarUrl: string | null;
  countryFlag?: string | null;
  level: number;
  status: string;
  /** "MULTI" (join the live) or "SINGLE" (private call). */
  kind: string;
  seatIndex: number | null;
  /** The person's private-call price (diamonds per minute). */
  callRate?: number | null;
}

export interface LiveGuestsState {
  requests: LiveGuestEntity[];
  activeGuests: LiveGuestEntity[];
  /** Set when this change started or ended a private call. */
  privateCall?: { active: boolean; userId: string; isPk?: boolean; keepStage?: boolean };
  /** Beans each person on camera (host + guests) got from gifts in this live. */
  beans?: Record<string, number>;
  /** Guest seats in this room. */
  maxSeats?: number;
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
  /** Sent during a private call; never shown to anyone else. */
  isPrivate?: boolean;
  /** Private comments go only to these users (host and caller). */
  visibleTo?: string[];
}

/** Someone watching a live. */
export interface LiveViewerEntity {
  userId: string;
  displayId: string;
  name: string;
  avatarUrl: string | null;
  level: number;
  joinedAt: string;
}
