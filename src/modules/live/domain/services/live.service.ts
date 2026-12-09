import { ForbiddenError } from '@core/errors/app-error';
import { ILiveTokenProvider, LiveRole } from '@core/interfaces/live-token-provider';
import { IRealtimePublisher } from '@core/interfaces/realtime-publisher';
import { SocketEvents } from '@core/socket/socket-events';
import { agoraUidFromUserId } from '../../data/repositories/prisma-live-interactions.helper';
import { ILiveRepository } from '../repositories/live.repository';

export class LiveService {
  constructor(
    private readonly liveRepo: ILiveRepository,
    private readonly liveTokenProvider: ILiveTokenProvider,
    private readonly realtimePublisher?: IRealtimePublisher,
  ) {}

  listRooms(mode?: 'live' | 'party', page = 1, limit = 20) {
    return this.liveRepo.listRooms(mode, page, limit);
  }

  async createRoom(hostId: string, mode: 'live' | 'party', title?: string) {
    const room = await this.liveRepo.createRoom(hostId, mode, title);
    // Lets every home screen show the new live without a manual refresh.
    this.realtimePublisher?.broadcast(SocketEvents.LIVE_ROOMS_UPDATED, {
      roomId: room.id,
      hostId,
      status: 'LIVE',
    });
    const agoraUid = agoraUidFromUserId(hostId);
    const token = await this.liveTokenProvider.generateRtcToken({
      channelName: room.channelName,
      uid: agoraUid,
      role: 'publisher',
    });
    return { room, token, agoraUid };
  }

  async joinRoom(userId: string, roomId: string) {
    const room = await this.liveRepo.joinRoom(userId, roomId);
    const agoraUid = agoraUidFromUserId(userId);
    const token = await this.liveTokenProvider.generateRtcToken({
      channelName: room.channelName,
      uid: agoraUid,
      role: 'subscriber',
    });
    const guests = this.liveRepo.listGuests
      ? await this.liveRepo.listGuests(room.id)
      : { requests: [], activeGuests: [] };
    this.realtimePublisher?.emitToRoom?.(`live:${room.id}`, SocketEvents.LIVE_VIEWER_COUNT, {
      roomId: room.id,
      viewerCount: room.viewerCount,
    });
    return { room, token, agoraUid, ...guests };
  }

  async leaveRoom(userId: string, roomId: string) {
    const res = await this.liveRepo.leaveRoom(userId, roomId);
    this.realtimePublisher?.emitToRoom?.(`live:${roomId}`, SocketEvents.LIVE_VIEWER_COUNT, {
      roomId,
      viewerCount: res.viewerCount,
    });
    await this.releaseGuestSeat(userId, roomId);
    return res;
  }

  /**
   * Frees a guest's seat (or pending request) when they leave the room, so a
   * closed app never keeps one of the 4 Live Now seats occupied.
   */
  private async releaseGuestSeat(userId: string, roomId: string): Promise<void> {
    if (!this.liveRepo.listGuests || !this.liveRepo.removeMultiGuest) return;
    try {
      const current = await this.liveRepo.listGuests(roomId);
      const hadSeat = [...current.requests, ...current.activeGuests].some(
        (g) => g.userId === userId,
      );
      if (!hadSeat) return;
      const guests = await this.liveRepo.removeMultiGuest(userId, roomId, userId);
      this.realtimePublisher?.emitToRoom?.(`live:${roomId}`, SocketEvents.LIVE_MULTI_GUEST_UPDATE, {
        roomId,
        userId,
        status: 'REMOVED',
        action: 'left',
        ...guests,
      });
    } catch {
      // Best effort: leaving the room must not fail because of seat cleanup.
    }
  }

  async endRoom(hostId: string, roomId: string) {
    const res = await this.liveRepo.endRoom(hostId, roomId);
    this.realtimePublisher?.emitToRoom?.(`live:${roomId}`, SocketEvents.LIVE_VIEWER_COUNT, {
      roomId,
      viewerCount: 0,
      ended: true,
    });
    this.realtimePublisher?.broadcast(SocketEvents.LIVE_ROOMS_UPDATED, {
      roomId,
      hostId,
      status: 'ENDED',
    });
    return res;
  }

  async getToken(roomId: string, role: LiveRole, userId?: string) {
    const room = await this.liveRepo.getRoomById(roomId);
    if (role === 'publisher') {
      // Only the host and guests the host approved may publish audio/video.
      const isHost = !!userId && room.hostId === userId;
      let isApprovedGuest = false;
      if (!isHost && userId && this.liveRepo.listGuests) {
        const guests = await this.liveRepo.listGuests(roomId);
        isApprovedGuest = guests.activeGuests.some((g) => g.userId === userId);
      }
      if (!isHost && !isApprovedGuest) {
        throw new ForbiddenError('Only the host or an approved guest can publish in this live');
      }
    }
    const agoraUid = userId ? agoraUidFromUserId(userId) : 0;
    const token = await this.liveTokenProvider.generateRtcToken({
      channelName: room.channelName,
      uid: agoraUid,
      role,
    });
    return { ...token, agoraUid };
  }

  async togglePk(hostId: string, roomId: string, opponentHostId?: string) {
    const res = await this.liveRepo.togglePk(hostId, roomId, opponentHostId);
    this.realtimePublisher?.emitToRoom?.(`live:${roomId}`, SocketEvents.LIVE_PK_UPDATE, {
      roomId,
      isPkActive: res.isPkActive,
      pkBattle: res.pkBattle,
    });
    return res;
  }

  async requestMultiGuest(userId: string, roomId: string) {
    const res = await this.liveRepo.requestMultiGuest(userId, roomId);
    const guests = this.liveRepo.listGuests
      ? await this.liveRepo.listGuests(roomId)
      : { requests: [], activeGuests: [] };
    this.realtimePublisher?.emitToRoom?.(`live:${roomId}`, SocketEvents.LIVE_MULTI_GUEST_UPDATE, {
      roomId,
      userId,
      requestId: res.requestId,
      status: res.status,
      action: 'requested',
      ...guests,
    });
    return { ...res, ...guests };
  }

  async cancelMultiGuest(userId: string, roomId: string) {
    const res = await this.liveRepo.cancelMultiGuest(userId, roomId);
    const guests = this.liveRepo.listGuests
      ? await this.liveRepo.listGuests(roomId)
      : { requests: [], activeGuests: [] };
    this.realtimePublisher?.emitToRoom?.(`live:${roomId}`, SocketEvents.LIVE_MULTI_GUEST_UPDATE, {
      roomId,
      userId,
      status: 'CANCELLED',
      action: 'cancelled',
      ...guests,
    });
    return { ...res, ...guests };
  }

  listGuests(roomId: string) {
    if (!this.liveRepo.listGuests) {
      return Promise.resolve({ requests: [], activeGuests: [] });
    }
    return this.liveRepo.listGuests(roomId);
  }

  async approveMultiGuest(hostId: string, roomId: string, targetUserId: string) {
    if (!this.liveRepo.approveMultiGuest) {
      throw new Error('Guest approval not supported');
    }
    const guests = await this.liveRepo.approveMultiGuest(hostId, roomId, targetUserId);
    this.realtimePublisher?.emitToRoom?.(`live:${roomId}`, SocketEvents.LIVE_MULTI_GUEST_UPDATE, {
      roomId,
      userId: targetUserId,
      status: 'APPROVED',
      action: 'approved',
      ...guests,
    });
    return guests;
  }

  async rejectMultiGuest(hostId: string, roomId: string, targetUserId: string) {
    if (!this.liveRepo.rejectMultiGuest) {
      throw new Error('Guest rejection not supported');
    }
    const guests = await this.liveRepo.rejectMultiGuest(hostId, roomId, targetUserId);
    this.realtimePublisher?.emitToRoom?.(`live:${roomId}`, SocketEvents.LIVE_MULTI_GUEST_UPDATE, {
      roomId,
      userId: targetUserId,
      status: 'REJECTED',
      action: 'rejected',
      ...guests,
    });
    return guests;
  }

  async removeMultiGuest(actorUserId: string, roomId: string, targetUserId: string) {
    if (!this.liveRepo.removeMultiGuest) {
      throw new Error('Guest removal not supported');
    }
    const guests = await this.liveRepo.removeMultiGuest(actorUserId, roomId, targetUserId);
    this.realtimePublisher?.emitToRoom?.(`live:${roomId}`, SocketEvents.LIVE_MULTI_GUEST_UPDATE, {
      roomId,
      userId: targetUserId,
      status: 'REMOVED',
      action: 'removed',
      ...guests,
    });
    return guests;
  }

  async startPrivateCall(userId: string, roomId: string) {
    const callRecord = await this.liveRepo.startPrivateCall(userId, roomId);
    const token = await this.liveTokenProvider.generateRtcToken({
      channelName: callRecord.callChannelName,
      uid: 0,
      role: 'publisher',
    });
    return {
      room: callRecord.room,
      callId: callRecord.callId,
      coinsPerMinute: callRecord.coinsPerMinute,
      remainingDiamonds: callRecord.remainingDiamonds,
      level: callRecord.level,
      levelUp: callRecord.levelUp,
      token,
      role: 'publisher' as const,
    };
  }

  getRoomById(roomId: string) {
    return this.liveRepo.getRoomById(roomId);
  }

  incrementHearts(roomId: string, count = 1) {
    return this.liveRepo.incrementHearts(roomId, count);
  }

  getSenderSummary(userId: string) {
    return this.liveRepo.getSenderSummary(userId);
  }
}
