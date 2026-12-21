import crypto from 'node:crypto';
import { ErrorCodes } from '@core/constants/error-codes';
import { AppError, BadRequestError, ForbiddenError, NotFoundError } from '@core/errors/app-error';
import { ILiveTokenProvider, LiveRole } from '@core/interfaces/live-token-provider';
import { IRealtimePublisher } from '@core/interfaces/realtime-publisher';
import { SocketEvents } from '@core/socket/socket-events';
import { agoraUidFromUserId } from '../../data/repositories/prisma-live-interactions.helper';
import type { GuestChargeResult } from '../../data/repositories/prisma-live-billing.helper';
import { LiveGuestsState } from '../entities/live.entity';
import { ILiveRepository } from '../repositories/live.repository';

/** A leave from a PK opponent this soon after the PK started is ignored. */
const PK_JOIN_GRACE_MS = 15_000;
const RANDOM_CALL_RING_MS = 20_000;

interface RandomCallCandidate {
  id: string;
  name: string;
  avatarUrl: string | null;
  callRate: number;
}

interface RandomCallSession {
  sessionId: string;
  callerId: string;
  callerName: string;
  callerAvatar: string | null;
  candidates: RandomCallCandidate[];
  index: number;
  status: 'RINGING' | 'CANCELLED' | 'ACCEPTED' | 'NO_ANSWER';
  timer?: NodeJS.Timeout;
}

interface PendingCohostCall {
  roomId: string;
  callerId: string;
  callerName: string;
  callerAvatar: string | null;
  targetUserId: string;
  callRate: number;
}

export class LiveService {
  private readonly pendingCohostCalls = new Map<string, PendingCohostCall>();
  private readonly cohostPrivateRooms = new Map<
    string,
    { oldRoomId: string; cohostId: string }
  >();
  private readonly randomCallSessions = new Map<string, RandomCallSession>();
  constructor(
    private readonly liveRepo: ILiveRepository,
    private readonly liveTokenProvider: ILiveTokenProvider,
    private readonly realtimePublisher?: IRealtimePublisher,
    private readonly isUserOnline?: (userId: string) => boolean,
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
    const [token, topFan] = await Promise.all([
      this.liveTokenProvider.generateRtcToken({
        channelName: room.channelName,
        uid: agoraUid,
        role: 'publisher',
      }),
      this.liveRepo.getTopFanForHost
        ? this.liveRepo.getTopFanForHost(hostId).catch(() => null)
        : Promise.resolve(null),
    ]);
    return { room, token, agoraUid, topFan };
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
    const sender =
      room.hostId !== userId && room.newlyJoined !== false
        ? await this.liveRepo.getSenderSummary(userId).catch(() => null)
        : null;
    const joinedUser = sender
      ? {
          userId: sender.userId,
          name: sender.userName,
          avatarUrl: sender.userAvatar ?? null,
          level: sender.userLevel,
        }
      : undefined;
    this.realtimePublisher?.emitToRoom?.(`live:${room.id}`, SocketEvents.LIVE_VIEWER_COUNT, {
      roomId: room.id,
      viewerCount: room.viewerCount,
      ...(joinedUser ? { joinedUser } : {}),
    });
    const [recentComments, topFan] = await Promise.all([
      this.liveRepo.listComments
        ? this.liveRepo.listComments(room.id, 30).catch(() => [])
        : Promise.resolve([]),
      this.liveRepo.getTopFanForHost
        ? this.liveRepo.getTopFanForHost(room.hostId).catch(() => null)
        : Promise.resolve(null),
    ]);
    return {
      room,
      token,
      agoraUid,
      ...(joinedUser ? { joinedUser } : {}),
      ...guests,
      recentComments,
      topFan,
    };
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
    const tracked = this.cohostPrivateRooms.get(roomId);
    if (tracked) {
      this.cohostPrivateRooms.delete(roomId);
      this.realtimePublisher?.emitToRoom?.(
        `live:${tracked.oldRoomId}`,
        SocketEvents.LIVE_COHOST_COMING_SOON,
        {
          roomId: tracked.oldRoomId,
          userId: tracked.cohostId,
          active: false,
        },
      );
    }
    if (res.resumedPublicRoomId) {
      this.realtimePublisher?.emitToRoom?.(
        `live:${res.resumedPublicRoomId}`,
        SocketEvents.LIVE_PRIVATE_CALL,
        { roomId: res.resumedPublicRoomId, active: false, userId: null },
      );
    }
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
    targetUserId?: string,
  ) {
    if (
      kind === 'SINGLE' &&
      targetUserId &&
      this.liveRepo.getCohostCallCandidate
    ) {
      const cand = await this.liveRepo.getCohostCallCandidate(
        roomId,
        userId,
        targetUserId,
      );
      if (!cand.isRoomHost) {
        const key = `${roomId}:${userId}`;
        this.pendingCohostCalls.set(key, {
          roomId,
          callerId: userId,
          callerName: cand.callerName,
          callerAvatar: cand.callerAvatar,
          targetUserId,
          callRate: cand.callRate,
        });
        this.realtimePublisher?.emitToUsers(
          [targetUserId, userId],
          SocketEvents.LIVE_COHOST_CALL_UPDATE,
          {
            roomId,
            callerId: userId,
            callerName: cand.callerName,
            callerAvatar: cand.callerAvatar,
            targetUserId,
            callRate: cand.callRate,
            action: 'requested',
          },
        );
        const guests = this.liveRepo.listGuests
          ? await this.liveRepo.listGuests(roomId)
          : { requests: [], activeGuests: [] };
        return {
          requestId: `cohost_${userId}`,
          status: 'PENDING',
          targetUserId,
          ...guests,
        };
      }
    }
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
    const key = `${roomId}:${userId}`;
    const pending = this.pendingCohostCalls.get(key);
    if (pending) {
      this.pendingCohostCalls.delete(key);
      this.realtimePublisher?.emitToUsers(
        [pending.targetUserId, userId],
        SocketEvents.LIVE_COHOST_CALL_UPDATE,
        {
          roomId,
          callerId: userId,
          targetUserId: pending.targetUserId,
          action: 'cancelled',
        },
      );
      const guests = this.liveRepo.listGuests
        ? await this.liveRepo.listGuests(roomId)
        : { requests: [], activeGuests: [] };
      return { cancelled: true, ...guests };
    }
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
    const key = `${roomId}:${targetUserId}`;
    const pending = this.pendingCohostCalls.get(key);
    if (pending && pending.targetUserId === hostId && this.liveRepo.createCohostPrivateCall) {
      this.pendingCohostCalls.delete(key);
      let res: Awaited<ReturnType<NonNullable<ILiveRepository['createCohostPrivateCall']>>>;
      try {
        res = await this.liveRepo.createCohostPrivateCall(roomId, hostId, targetUserId);
      } catch (err) {
        if (err instanceof AppError && err.code === ErrorCodes.INSUFFICIENT_BALANCE) {
          this.realtimePublisher?.emitToUsers(
            [hostId, targetUserId],
            SocketEvents.LIVE_COHOST_CALL_UPDATE,
            {
              roomId,
              callerId: targetUserId,
              targetUserId: hostId,
              action: 'rejected',
              reason: 'insufficient_diamonds',
            },
          );
        }
        throw err;
      }

      const cohostUid = agoraUidFromUserId(res.cohostId);
      const callerUid = agoraUidFromUserId(res.callerId);
      const [cohostToken, callerToken] = await Promise.all([
        this.liveTokenProvider.generateRtcToken({
          channelName: res.newChannelName,
          uid: cohostUid,
          role: 'publisher',
        }),
        this.liveTokenProvider.generateRtcToken({
          channelName: res.newChannelName,
          uid: callerUid,
          role: 'publisher',
        }),
      ]);

      this.realtimePublisher?.emitToRoom?.(`live:${roomId}`, SocketEvents.LIVE_MULTI_GUEST_UPDATE, {
        roomId,
        userId: res.cohostId,
        status: 'REMOVED',
        action: 'removed',
        ...res.oldRoomGuests,
      });
      this.realtimePublisher?.emitToRoom?.(`live:${roomId}`, SocketEvents.LIVE_PK_UPDATE, {
        roomId,
        isPkActive: false,
        pkMode: false,
        pkBattle: null,
      });

      this.realtimePublisher?.emitToUsers([res.cohostId], SocketEvents.LIVE_COHOST_CALL_ACCEPTED, {
        oldRoomId: res.oldRoomId,
        newRoomId: res.newRoomId,
        newChannelName: res.newChannelName,
        keepStage: res.keepStage,
        role: 'host',
        peerId: res.callerId,
        peerName: res.callerName,
        peerAvatar: res.callerAvatar,
        peerAgoraUid: callerUid,
        token: cohostToken.token,
        agoraUid: cohostUid,
        callRate: res.callRate,
        initialEarnedBeans:
          res.charge?.status === 'charged' ? res.charge.beansEarned : 0,
        guests: res.privateGuests,
      });
      this.realtimePublisher?.emitToUsers([res.callerId], SocketEvents.LIVE_COHOST_CALL_ACCEPTED, {
        oldRoomId: res.oldRoomId,
        newRoomId: res.newRoomId,
        newChannelName: res.newChannelName,
        keepStage: res.keepStage,
        role: 'caller',
        peerId: res.cohostId,
        peerName: res.cohostName,
        peerAvatar: res.cohostAvatar,
        peerAgoraUid: cohostUid,
        token: callerToken.token,
        agoraUid: callerUid,
        callRate: res.callRate,
        guests: res.privateGuests,
      });
      if (res.charge) this.emitBilling(res.charge);
      return res.privateGuests;
    }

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
      isPk: false,
      keepStage: false,
    });
    if (change.active) {
      this.realtimePublisher?.emitToRoom?.(`live:${roomId}`, SocketEvents.LIVE_PK_UPDATE, {
        roomId,
        isPkActive: false,
        pkMode: false,
        pkBattle: null,
      });
    }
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
    const key = `${roomId}:${targetUserId}`;
    const pending = this.pendingCohostCalls.get(key);
    if (pending && pending.targetUserId === hostId) {
      this.pendingCohostCalls.delete(key);
      this.realtimePublisher?.emitToUsers(
        [hostId, targetUserId],
        SocketEvents.LIVE_COHOST_CALL_UPDATE,
        {
          roomId,
          callerId: targetUserId,
          targetUserId: hostId,
          action: 'rejected',
        },
      );
      return this.listGuests(roomId);
    }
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

  async startRandomCall(callerId: string) {
    if (!this.liveRepo.findRandomCallCandidates) {
      throw new Error('Random call not supported');
    }
    // Cancel any previous session by this caller.
    for (const s of this.randomCallSessions.values()) {
      if (s.callerId === callerId && s.status === 'RINGING') {
        await this.cancelRandomCall(callerId, s.sessionId).catch(() => undefined);
      }
    }

    const { caller, candidates } = await this.liveRepo.findRandomCallCandidates(callerId);
    if (caller.diamonds <= 0) {
      throw new BadRequestError(
        'You need diamonds to make a random call',
        ErrorCodes.INSUFFICIENT_BALANCE,
        { required: 1, balance: 0 },
      );
    }

    // Filter to users who are currently online (live socket presence or DB online flag)
    // and not currently being rung by another random call session.
    const activeTargetIds = new Set<string>();
    for (const s of this.randomCallSessions.values()) {
      if (s.status === 'RINGING') {
        const cur = s.candidates[s.index];
        if (cur) activeTargetIds.add(cur.id);
      }
    }

    const onlineOpposite = candidates.filter(
      (c) =>
        !activeTargetIds.has(c.id) &&
        (this.isUserOnline ? this.isUserOnline(c.id) : c.isOnline),
    );
    if (onlineOpposite.length === 0) {
      throw new NotFoundError('No matching users are online right now');
    }

    const affordable = onlineOpposite.filter((c) => caller.diamonds >= c.callRate);
    if (affordable.length === 0) {
      const minRate = Math.min(...onlineOpposite.map((c) => c.callRate));
      throw new BadRequestError(
        `You need at least ${minRate} diamonds for a random call`,
        ErrorCodes.INSUFFICIENT_BALANCE,
        { required: minRate, balance: caller.diamonds },
      );
    }

    // Shuffle candidates randomly (Fisher-Yates).
    for (let i = affordable.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [affordable[i], affordable[j]] = [affordable[j], affordable[i]];
    }

    const sessionId = crypto.randomUUID();
    const session: RandomCallSession = {
      sessionId,
      callerId: caller.id,
      callerName: caller.name,
      callerAvatar: caller.avatarUrl,
      candidates: affordable,
      index: 0,
      status: 'RINGING',
    };
    this.randomCallSessions.set(sessionId, session);
    this.ringCurrentRandomCandidate(session);

    const first = session.candidates[0];
    return {
      sessionId,
      status: session.status,
      totalCandidates: session.candidates.length,
      currentTarget: first
        ? { id: first.id, name: first.name, avatarUrl: first.avatarUrl, callRate: first.callRate }
        : null,
    };
  }

  private ringCurrentRandomCandidate(session: RandomCallSession) {
    if (session.timer) {
      clearTimeout(session.timer);
      session.timer = undefined;
    }
    if (session.status !== 'RINGING') return;
    const target = session.candidates[session.index];
    if (!target) {
      session.status = 'NO_ANSWER';
      this.randomCallSessions.delete(session.sessionId);
      this.realtimePublisher?.emitToUsers([session.callerId], SocketEvents.LIVE_RANDOM_CALL_STATUS, {
        sessionId: session.sessionId,
        status: 'NO_ANSWER',
      });
      return;
    }

    const expiresAt = new Date(Date.now() + RANDOM_CALL_RING_MS).toISOString();
    this.realtimePublisher?.emitToUsers([target.id], SocketEvents.LIVE_RANDOM_CALL_INCOMING, {
      sessionId: session.sessionId,
      callerId: session.callerId,
      callerName: session.callerName,
      callerAvatar: session.callerAvatar,
      callRate: target.callRate,
      expiresAt,
    });
    this.realtimePublisher?.emitToUsers([session.callerId], SocketEvents.LIVE_RANDOM_CALL_STATUS, {
      sessionId: session.sessionId,
      status: 'RINGING',
      target: {
        id: target.id,
        name: target.name,
        avatarUrl: target.avatarUrl,
        callRate: target.callRate,
      },
      attempt: session.index + 1,
      total: session.candidates.length,
    });

    session.timer = setTimeout(() => {
      if (session.status !== 'RINGING') return;
      this.realtimePublisher?.emitToUsers([target.id], SocketEvents.LIVE_RANDOM_CALL_ENDED, {
        sessionId: session.sessionId,
        reason: 'timeout',
      });
      session.index += 1;
      this.ringCurrentRandomCandidate(session);
    }, RANDOM_CALL_RING_MS);
  }

  async cancelRandomCall(callerId: string, sessionId: string) {
    const session = this.randomCallSessions.get(sessionId);
    if (!session || session.callerId !== callerId) {
      return { cancelled: true };
    }
    if (session.timer) clearTimeout(session.timer);
    const target = session.candidates[session.index];
    session.status = 'CANCELLED';
    this.randomCallSessions.delete(sessionId);
    if (target) {
      this.realtimePublisher?.emitToUsers([target.id], SocketEvents.LIVE_RANDOM_CALL_ENDED, {
        sessionId,
        reason: 'cancelled',
      });
    }
    return { cancelled: true };
  }

  async declineRandomCall(userId: string, sessionId: string) {
    const session = this.randomCallSessions.get(sessionId);
    if (!session || session.status !== 'RINGING') {
      return { declined: true };
    }
    const current = session.candidates[session.index];
    if (!current || current.id !== userId) {
      return { declined: true };
    }
    if (session.timer) {
      clearTimeout(session.timer);
      session.timer = undefined;
    }
    session.index += 1;
    this.ringCurrentRandomCandidate(session);
    return { declined: true };
  }

  async acceptRandomCall(userId: string, sessionId: string) {
    if (!this.liveRepo.createRandomCallRoom) {
      throw new Error('Random call not supported');
    }
    const session = this.randomCallSessions.get(sessionId);
    if (!session || session.status !== 'RINGING') {
      throw new NotFoundError('This random call has already ended');
    }
    const current = session.candidates[session.index];
    if (!current || current.id !== userId) {
      throw new ForbiddenError('This random call is no longer ringing you');
    }
    if (session.timer) {
      clearTimeout(session.timer);
      session.timer = undefined;
    }
    session.status = 'ACCEPTED';
    this.randomCallSessions.delete(sessionId);

    const res = await this.liveRepo.createRandomCallRoom(userId, session.callerId);
    const receiverUid = agoraUidFromUserId(res.receiverId);
    const callerUid = agoraUidFromUserId(res.callerId);

    const [receiverToken, callerToken] = await Promise.all([
      this.liveTokenProvider.generateRtcToken({
        channelName: res.channelName,
        uid: receiverUid,
        role: 'publisher',
      }),
      this.liveTokenProvider.generateRtcToken({
        channelName: res.channelName,
        uid: callerUid,
        role: 'publisher',
      }),
    ]);

    const initialEarnedBeans =
      res.charge.status === 'charged' ? res.charge.beansEarned : 0;

    const receiverPayload = {
      sessionId,
      roomId: res.roomId,
      channelName: res.channelName,
      role: 'host',
      peerId: res.callerId,
      peerName: res.callerName,
      peerAvatar: res.callerAvatar,
      peerAgoraUid: callerUid,
      token: receiverToken.token,
      agoraUid: receiverUid,
      callRate: res.callRate,
      initialEarnedBeans,
      guests: res.guests,
    };

    const callerPayload = {
      sessionId,
      roomId: res.roomId,
      channelName: res.channelName,
      role: 'caller',
      peerId: res.receiverId,
      peerName: res.receiverName,
      peerAvatar: res.receiverAvatar,
      peerAgoraUid: receiverUid,
      token: callerToken.token,
      agoraUid: callerUid,
      callRate: res.callRate,
      initialEarnedBeans: 0,
      guests: res.guests,
    };

    this.realtimePublisher?.emitToUsers(
      [res.callerId],
      SocketEvents.LIVE_RANDOM_CALL_ACCEPTED,
      callerPayload,
    );
    this.realtimePublisher?.emitToUsers(
      [res.receiverId],
      SocketEvents.LIVE_RANDOM_CALL_ACCEPTED,
      receiverPayload,
    );
    if (res.pausedPublicRoomId) {
      this.realtimePublisher?.emitToRoom?.(
        `live:${res.pausedPublicRoomId}`,
        SocketEvents.LIVE_PRIVATE_CALL,
        { roomId: res.pausedPublicRoomId, active: true, userId: res.callerId },
      );
    }
    this.emitBilling(res.charge);
    return receiverPayload;
  }
}
