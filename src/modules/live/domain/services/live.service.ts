import { ILiveTokenProvider, LiveRole } from '@core/interfaces/live-token-provider';
import { IRealtimePublisher } from '@core/interfaces/realtime-publisher';
import { SocketEvents } from '@core/socket/socket-events';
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
    const token = await this.liveTokenProvider.generateRtcToken({
      channelName: room.channelName,
      uid: 0,
      role: 'publisher',
    });
    return { room, token };
  }

  async joinRoom(userId: string, roomId: string) {
    const room = await this.liveRepo.joinRoom(userId, roomId);
    const token = await this.liveTokenProvider.generateRtcToken({
      channelName: room.channelName,
      uid: 0,
      role: 'subscriber',
    });
    this.realtimePublisher?.emitToRoom?.(`live:${room.id}`, SocketEvents.LIVE_VIEWER_COUNT, {
      roomId: room.id,
      viewerCount: room.viewerCount,
    });
    return { room, token };
  }

  async leaveRoom(userId: string, roomId: string) {
    const res = await this.liveRepo.leaveRoom(userId, roomId);
    this.realtimePublisher?.emitToRoom?.(`live:${roomId}`, SocketEvents.LIVE_VIEWER_COUNT, {
      roomId,
      viewerCount: res.viewerCount,
    });
    return res;
  }

  async endRoom(hostId: string, roomId: string) {
    const res = await this.liveRepo.endRoom(hostId, roomId);
    this.realtimePublisher?.emitToRoom?.(`live:${roomId}`, SocketEvents.LIVE_VIEWER_COUNT, {
      roomId,
      viewerCount: 0,
      ended: true,
    });
    return res;
  }

  async getToken(roomId: string, role: LiveRole) {
    const room = await this.liveRepo.getRoomById(roomId);
    return this.liveTokenProvider.generateRtcToken({
      channelName: room.channelName,
      uid: 0,
      role,
    });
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
    this.realtimePublisher?.emitToRoom?.(`live:${roomId}`, SocketEvents.LIVE_MULTI_GUEST_UPDATE, {
      roomId,
      userId,
      requestId: res.requestId,
      status: res.status,
      action: 'requested',
    });
    return res;
  }

  async cancelMultiGuest(userId: string, roomId: string) {
    const res = await this.liveRepo.cancelMultiGuest(userId, roomId);
    this.realtimePublisher?.emitToRoom?.(`live:${roomId}`, SocketEvents.LIVE_MULTI_GUEST_UPDATE, {
      roomId,
      userId,
      status: 'CANCELLED',
      action: 'cancelled',
    });
    return res;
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
