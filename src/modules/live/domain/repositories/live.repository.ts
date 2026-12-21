import {
  LiveCommentEntity,
  LiveGuestsState,
  LiveRoomEntity,
  LiveSenderSummary,
  LiveViewerEntity,
} from '../entities/live.entity';
import type { GuestChargeResult } from '../../data/repositories/prisma-live-billing.helper';

export interface StartPrivateCallRecord {
  room: LiveRoomEntity;
  callId: string;
  callChannelName: string;
  coinsPerMinute: number;
  remainingDiamonds: number;
  level: number;
  levelUp: boolean;
}

export interface ILiveRepository {
  listRooms(mode?: 'live' | 'party', page?: number, limit?: number): Promise<LiveRoomEntity[]>;
  createRoom(
    hostId: string,
    mode: 'live' | 'party',
    title?: string,
    callRate?: number,
    maxSeats?: number,
  ): Promise<LiveRoomEntity>;
  joinRoom(userId: string, roomId: string): Promise<LiveRoomEntity>;
  leaveRoom(userId: string, roomId: string): Promise<{ left: boolean; viewerCount: number }>;
  endRoom(hostId: string, roomId: string): Promise<{ ended: boolean; resumedPublicRoomId?: string | null }>;
  getRoomById(roomId: string): Promise<LiveRoomEntity>;
  togglePk(
    hostId: string,
    roomId: string,
    opponentHostId?: string,
  ): Promise<{ isPkActive: boolean; pkBattle: LiveRoomEntity['pkBattle'] }>;
  requestMultiGuest(
    userId: string,
    roomId: string,
    kind?: 'MULTI' | 'SINGLE',
  ): Promise<{ requestId: string; status: string }>;
  cancelMultiGuest(userId: string, roomId: string): Promise<{ cancelled: boolean }>;
  listGuests?(roomId: string): Promise<LiveGuestsState>;
  approveMultiGuest?(
    hostId: string,
    roomId: string,
    targetUserId: string,
  ): Promise<LiveGuestsState & { charge?: GuestChargeResult }>;
  /** Seated guests whose paid minute has run out. */
  findDueGuestSeats?(now?: Date): Promise<{ roomId: string; userId: string }[]>;
  /** Charges one more minute for a seated guest. */
  chargeGuestMinute?(roomId: string, guestId: string, now?: Date): Promise<GuestChargeResult>;
  rejectMultiGuest?(hostId: string, roomId: string, targetUserId: string): Promise<LiveGuestsState>;
  removeMultiGuest?(
    actorUserId: string,
    roomId: string,
    targetUserId: string,
  ): Promise<LiveGuestsState>;
  startPrivateCall(userId: string, roomId: string): Promise<StartPrivateCallRecord>;
  incrementHearts(roomId: string, count?: number): Promise<{ totalHearts: number }>;
  getSenderSummary(userId: string): Promise<LiveSenderSummary>;
  /** Saves a chat message in a live room. */
  saveComment?(
    roomId: string,
    sender: LiveSenderSummary,
    message: string,
  ): Promise<LiveCommentEntity>;
  /** Latest [limit] messages of a room, oldest first. */
  listComments?(roomId: string, limit?: number): Promise<LiveCommentEntity[]>;
  /** Every room that is LIVE right now, with its host (for the sweeper). */
  listLiveRoomHosts?(): Promise<{ roomId: string; hostId: string }[]>;
  /** The user's private-call price (diamonds per minute). */
  setUserCallRate?(userId: string, callRate: number): Promise<void>;
  /** People watching a live now. */
  listViewers?(roomId: string, limit?: number): Promise<LiveViewerEntity[]>;
  /** Moves an active private call into its own room so the remaining group stays live. */
  detachPrivateCallToNewRoom?(roomId: string): Promise<{
    oldHostId: string;
    newHostId: string;
    newHostName?: string;
    newHostAvatar?: string | null;
    newHostLevel?: number;
    callerId: string;
    newRoomId: string;
    newChannelName: string;
    groupState: LiveGuestsState;
    privateState: LiveGuestsState;
  } | null>;
  /** Checks whether a co-host in [roomId] can receive a private call from [callerId]. */
  getCohostCallCandidate?(
    roomId: string,
    callerId: string,
    targetUserId: string,
  ): Promise<{
    isRoomHost: boolean;
    callerName: string;
    callerAvatar: string | null;
    targetName: string;
    callRate: number;
  }>;
  /** Removes [cohostId] from [roomId] and starts a 1-on-1 private call room with [callerId]. */
  createCohostPrivateCall?(
    roomId: string,
    cohostId: string,
    callerId: string,
  ): Promise<{
    oldRoomId: string;
    newRoomId: string;
    newChannelName: string;
    cohostId: string;
    cohostName: string;
    cohostAvatar: string | null;
    callerId: string;
    callerName: string;
    callerAvatar: string | null;
    callRate: number;
    keepStage: boolean;
    charge?: GuestChargeResult;
    oldRoomGuests: LiveGuestsState;
    privateGuests: LiveGuestsState;
  }>;
  /** Top diamond gifter for a host (displayed as Top Fan in the live room). */
  getTopFanForHost?(hostId: string): Promise<{
    userId: string;
    name: string;
    avatarUrl: string | null;
    totalDiamonds: number;
  } | null>;
  /** Lists online opposite-gender candidates eligible for a random call. */
  findRandomCallCandidates?(callerId: string): Promise<{
    caller: { id: string; name: string; avatarUrl: string | null; diamonds: number };
    candidates: { id: string; name: string; avatarUrl: string | null; callRate: number; isOnline: boolean }[];
  }>;
  /** Creates a 1-on-1 private call room for an accepted random call and bills minute 1. */
  createRandomCallRoom?(
    receiverId: string,
    callerId: string,
  ): Promise<{
    roomId: string;
    channelName: string;
    receiverId: string;
    receiverName: string;
    receiverAvatar: string | null;
    callerId: string;
    callerName: string;
    callerAvatar: string | null;
    callRate: number;
    charge: GuestChargeResult;
    guests: LiveGuestsState;
    pausedPublicRoomId?: string | null;
  }>;
}
