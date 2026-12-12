import { ErrorCodes } from '@core/constants/error-codes';
import { AppError, ForbiddenError } from '@core/errors/app-error';
import { ILiveTokenProvider, LiveRole } from '@core/interfaces/live-token-provider';
import { IRealtimePublisher } from '@core/interfaces/realtime-publisher';
import { SocketEvents } from '@core/socket/socket-events';
import { agoraUidFromUserId } from '../../data/repositories/prisma-live-interactions.helper';
import type { GuestChargeResult } from '../../data/repositories/prisma-live-billing.helper';
import { LiveGuestsState } from '../entities/live.entity';
import { ILiveRepository } from '../repositories/live.repository';

/** A leave from a PK opponent this soon after the PK started is ignored. */
const PK_JOIN_GRACE_MS = 15_000;

export class LiveService {
  constructor(
    private readonly liveRepo: ILiveRepository,
    private readonly liveTokenProvider: ILiveTokenProvider,
    private readonly realtimePublisher?: IRealtimePublisher,
  ) {}

  listRooms(mode?: 'live' | 'party', page = 1, limit = 20) {
    return this.liveRepo.listRooms(mode, page, limit);
  }

  async createRoom(
    hostId: string,
    mode: 'live' | 'party',
    title?: string,
    callRate?: number,
    maxSeats?: number,
  ) {
    const room = await this.liveRepo.createRoom(hostId, mode, title, callRate, maxSeats);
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
    const recentComments = this.liveRepo.listComments
      ? await this.liveRepo.listComments(room.id, 30).catch(() => [])
      : [];
    return { room, token, agoraUid, ...guests, recentComments };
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
      const seat = [...current.requests, ...current.activeGuests].find((g) => g.userId === userId);
      if (!seat) return;
      // A PK opponent who just joined: this "leave" comes from the screen they
      // closed to join (it arrives late) and must not end the PK they started.
      if (seat.kind === 'PK') {
        const room = await this.liveRepo.getRoomById(roomId).catch(() => null);
        const started = room?.pkBattle?.startedAt ? Date.parse(room.pkBattle.startedAt) : 0;
        const status = room?.pkBattle?.status;
        if (
          (status === 'ACTIVE' || status === 'READY') &&
          Date.now() - started < PK_JOIN_GRACE_MS
        ) {
          return;
        }
      }
      const guests = await this.liveRepo.removeMultiGuest(userId, roomId, userId);
      this.emitPrivateCall(roomId, guests);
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

  /** Ends all lives hosted by [hostId] (their app went away). */
  async endRoomsOfHost(hostId: string): Promise<{ ended: number }> {
    if (!this.liveRepo.listLiveRoomHosts) return { ended: 0 };
    const rooms = (await this.liveRepo.listLiveRoomHosts()).filter((r) => r.hostId === hostId);
    let ended = 0;
    for (const { roomId } of rooms) {
      try {
        await this.endRoom(hostId, roomId);
        ended += 1;
      } catch {
        // Already ended.
      }
    }
    return { ended };
  }

  /** When each live's host was first seen without a connection. */
  private readonly hostOfflineSince = new Map<string, number>();

  /**
   * Ends lives whose host has been gone (no app connection) for [graceMs]:
   * an app that crashed, was killed or lost its network never ends its
   * live itself, and such a live must not stay on Home.
   */
  async endAbandonedRooms(
    isHostOnline: (hostId: string) => boolean,
    graceMs = 45_000,
    now = Date.now(),
  ): Promise<{ ended: number }> {
    if (!this.liveRepo.listLiveRoomHosts) return { ended: 0 };
    const rooms = await this.liveRepo.listLiveRoomHosts();
    const live = new Set(rooms.map((r) => r.roomId));
    for (const id of this.hostOfflineSince.keys()) {
      if (!live.has(id)) this.hostOfflineSince.delete(id);
    }
    let ended = 0;
    for (const { roomId, hostId } of rooms) {
      if (isHostOnline(hostId)) {
        this.hostOfflineSince.delete(roomId);
        continue;
      }
      const since = this.hostOfflineSince.get(roomId);
      if (since === undefined) {
        this.hostOfflineSince.set(roomId, now);
        continue;
      }
      if (now - since < graceMs) continue;
      try {
        await this.endRoom(hostId, roomId);
        ended += 1;
      } catch {
        // Already ended elsewhere; it drops out of the list next time.
      }
      this.hostOfflineSince.delete(roomId);
    }
    return { ended };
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
    // Home's PK tab changes with it.
    this.realtimePublisher?.broadcast(SocketEvents.LIVE_ROOMS_UPDATED, {
      roomId,
      status: 'LIVE',
      isPkActive: res.isPkActive,
    });
    return res;
  }

  async requestMultiGuest(
    userId: string,
    roomId: string,
    kind: 'MULTI' | 'SINGLE' = 'MULTI',
    callRate?: number,
  ) {
    const res = await this.liveRepo.requestMultiGuest(userId, roomId, kind);
    // A Live Now guest sets their own private-call price while joining.
    if (kind === 'MULTI' && callRate !== undefined && this.liveRepo.setUserCallRate) {
      await this.liveRepo.setUserCallRate(userId, callRate);
    }
    const guests = this.liveRepo.listGuests
      ? await this.liveRepo.listGuests(roomId)
      : { requests: [], activeGuests: [] };
    this.realtimePublisher?.emitToRoom?.(`live:${roomId}`, SocketEvents.LIVE_MULTI_GUEST_UPDATE, {
      roomId,
      userId,
      requestId: res.requestId,
      status: res.status,
      kind,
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

  /** Saves a chat message and returns it ready to broadcast. */
  async addComment(userId: string, roomId: string, message: string) {
    const sender = await this.liveRepo.getSenderSummary(userId);
    if (this.liveRepo.saveComment) {
      return this.liveRepo.saveComment(roomId, sender, message);
    }
    return {
      id: '',
      roomId,
      userId: sender.userId,
      userName: sender.userName,
      userAvatar: sender.userAvatar ?? null,
      userLevel: sender.userLevel,
      isVip: sender.isVip,
      message,
      createdAt: new Date().toISOString(),
    };
  }

  listComments(roomId: string, limit = 30) {
    return this.liveRepo.listComments
      ? this.liveRepo.listComments(roomId, limit)
      : Promise.resolve([]);
  }

  listViewers(roomId: string) {
    return this.liveRepo.listViewers ? this.liveRepo.listViewers(roomId) : Promise.resolve([]);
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
    let result: Awaited<ReturnType<NonNullable<ILiveRepository['approveMultiGuest']>>>;
    try {
      result = await this.liveRepo.approveMultiGuest(hostId, roomId, targetUserId);
    } catch (err) {
      if (err instanceof AppError && err.code === ErrorCodes.INSUFFICIENT_BALANCE) {
        // The request was dropped: tell the caller to top up.
        await this.emitGuestUpdate(roomId, targetUserId, 'REJECTED', 'rejected', {
          reason: 'insufficient_diamonds',
        });
      }
      throw err;
    }
    const { charge, ...guests } = result;
    this.realtimePublisher?.emitToRoom?.(`live:${roomId}`, SocketEvents.LIVE_MULTI_GUEST_UPDATE, {
      roomId,
      userId: targetUserId,
      status: 'APPROVED',
      action: 'approved',
      ...guests,
    });
    if (charge) this.emitBilling(charge);
    this.emitPrivateCall(roomId, guests);
    return guests;
  }

  /**
   * Tells the room a private call started (everyone except the host and the
   * caller must leave) or ended, and refreshes Home lists.
   */
  private emitPrivateCall(roomId: string, guests: LiveGuestsState) {
    const change = guests.privateCall;
    if (!change) return;
    this.realtimePublisher?.emitToRoom?.(`live:${roomId}`, SocketEvents.LIVE_PRIVATE_CALL, {
      roomId,
      active: change.active,
      userId: change.userId,
    });
    this.realtimePublisher?.broadcast(SocketEvents.LIVE_ROOMS_UPDATED, {
      roomId,
      status: change.active ? 'PRIVATE_CALL' : 'LIVE',
    });
  }

  /**
   * Charges every seated guest whose paid minute has ended. Guests who cannot
   * pay for another minute are taken off their seat. Runs on a timer.
   */
  async billDueGuests(now: Date = new Date()): Promise<{ charged: number; removed: number }> {
    if (!this.liveRepo.findDueGuestSeats || !this.liveRepo.chargeGuestMinute) {
      return { charged: 0, removed: 0 };
    }
    const due = await this.liveRepo.findDueGuestSeats(now);
    let charged = 0;
    let removed = 0;
    for (const seat of due) {
      try {
        const res = await this.liveRepo.chargeGuestMinute(seat.roomId, seat.userId, now);
        if (res.status === 'charged' || res.status === 'free') {
          charged++;
          this.emitBilling(res);
        } else if (res.status === 'insufficient') {
          removed++;
          await this.removeForNoBalance(res.hostId, seat.roomId, seat.userId);
        } else {
          const room = await this.liveRepo.getRoomById(seat.roomId).catch(() => null);
          if (!room || room.status !== 'LIVE') {
            // Seat left over from a live that already ended.
            const left = await this.liveRepo.removeMultiGuest?.(
              seat.userId,
              seat.roomId,
              seat.userId,
            );
            if (left) this.emitPrivateCall(seat.roomId, left);
          }
        }
      } catch {
        // One guest failing must not stop billing for the others.
      }
    }
    return { charged, removed };
  }

  private async removeForNoBalance(hostId: string, roomId: string, guestId: string) {
    if (!this.liveRepo.removeMultiGuest) return;
    const guests = await this.liveRepo.removeMultiGuest(hostId, roomId, guestId);
    this.realtimePublisher?.emitToRoom?.(`live:${roomId}`, SocketEvents.LIVE_MULTI_GUEST_UPDATE, {
      roomId,
      userId: guestId,
      status: 'REMOVED',
      action: 'removed',
      reason: 'insufficient_diamonds',
      ...guests,
    });
    this.emitPrivateCall(roomId, guests);
  }

  private async emitGuestUpdate(
    roomId: string,
    userId: string,
    status: string,
    action: string,
    extra: Record<string, unknown> = {},
  ) {
    const guests = this.liveRepo.listGuests
      ? await this.liveRepo.listGuests(roomId)
      : { requests: [], activeGuests: [] };
    this.realtimePublisher?.emitToRoom?.(`live:${roomId}`, SocketEvents.LIVE_MULTI_GUEST_UPDATE, {
      roomId,
      userId,
      status,
      action,
      ...extra,
      ...guests,
    });
  }

  /** Tells the guest (diamonds left) and the host (beans earned). */
  private emitBilling(charge: GuestChargeResult) {
    if (charge.status === 'charged') {
      this.realtimePublisher?.emitToUser(charge.guestId, SocketEvents.LIVE_GUEST_BILLING, {
        roomId: charge.roomId,
        role: 'guest',
        ratePerMinute: charge.ratePerMinute,
        charged: charge.ratePerMinute,
        remainingDiamonds: charge.remainingDiamonds,
        paidUntil: charge.paidUntil,
        lowBalance: charge.lowBalance,
      });
      this.realtimePublisher?.emitToUser(charge.hostId, SocketEvents.LIVE_GUEST_BILLING, {
        roomId: charge.roomId,
        role: 'host',
        guestId: charge.guestId,
        beansEarned: charge.beansEarned,
        hostBeans: charge.hostBeans,
      });
    } else if (charge.status === 'free') {
      this.realtimePublisher?.emitToUser(charge.guestId, SocketEvents.LIVE_GUEST_BILLING, {
        roomId: charge.roomId,
        role: 'guest',
        ratePerMinute: 0,
        charged: 0,
        paidUntil: charge.paidUntil,
        lowBalance: false,
      });
    }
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
    this.emitPrivateCall(roomId, guests);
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
