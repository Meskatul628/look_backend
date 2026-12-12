import { PkBattle } from '@prisma/client';
import { BadRequestError } from '@core/errors/app-error';
import { IRealtimePublisher } from '@core/interfaces/realtime-publisher';
import { SocketEvents } from '@core/socket/socket-events';
import {
  PkEndResult,
  PkUserSummary,
  PrismaLivePkRepository,
} from '../../data/repositories/prisma-live-pk.repository';
import { ILiveRepository } from '../repositories/live.repository';

export type IsUserOnline = (userId: string) => boolean;

/** PK battles: invites to followers, accept / decline, end and results. */
export class LivePkService {
  constructor(
    private readonly pkRepo: PrismaLivePkRepository,
    private readonly liveRepo: ILiveRepository,
    private readonly isUserOnline: IsUserOnline,
    private readonly realtime?: IRealtimePublisher,
  ) {}

  /** My followers who are online now and not hosting their own live. */
  async listCandidates(hostId: string): Promise<(PkUserSummary & { online: boolean })[]> {
    const followers = await this.pkRepo.listFollowers(hostId);
    const online = followers.filter((f) => this.isUserOnline(f.id));
    const busy = await this.pkRepo.listLiveHostIds(online.map((f) => f.id));
    return online.filter((f) => !busy.has(f.id)).map((f) => ({ ...f, online: true }));
  }

  async invite(hostId: string, roomId: string, targetId: string) {
    if (!this.isUserOnline(targetId)) {
      throw new BadRequestError('This user is not online right now');
    }
    const { pk, host, target } = await this.pkRepo.invite(hostId, roomId, targetId);
    this.realtime?.emitToRoom?.(`live:${roomId}`, SocketEvents.LIVE_PK_UPDATE, {
      roomId,
      isPkActive: false,
      pkMode: true,
      pkBattle: null,
    });
    this.realtime?.emitToUser(targetId, SocketEvents.LIVE_PK_INVITE, {
      pkId: pk.id,
      roomId,
      host,
      expiresAt: pk.endsAt.toISOString(),
    });
    return { pkId: pk.id, target, expiresAt: pk.endsAt.toISOString() };
  }

  async accept(userId: string, pkId: string, callRate?: number) {
    const { pk, removedGuestIds } = await this.pkRepo.accept(userId, pkId, callRate);
    const payload = await this.pkPayload(pk);
    await this.emitGuests(pk.roomId, userId, 'pk_started');
    this.realtime?.emitToRoom?.(`live:${pk.roomId}`, SocketEvents.LIVE_PK_UPDATE, {
      roomId: pk.roomId,
      isPkActive: true,
      pkBattle: payload,
      removedGuestIds,
    });
    this.realtime?.emitToUser(pk.hostAId, SocketEvents.LIVE_PK_INVITE_RESULT, {
      pkId: pk.id,
      roomId: pk.roomId,
      status: 'ACCEPTED',
      user: payload.hostB,
    });
    this.realtime?.broadcast(SocketEvents.LIVE_ROOMS_UPDATED, {
      roomId: pk.roomId,
      status: 'LIVE',
      isPkActive: true,
    });
    return { roomId: pk.roomId, pkBattle: payload };
  }

  /** The host picks the length; everyone sees "Ready 3 2 1", then the clock. */
  async start(hostId: string, roomId: string, minutes: number) {
    const pk = await this.pkRepo.start(hostId, roomId, minutes);
    const payload = await this.pkPayload(pk);
    this.realtime?.emitToRoom?.(`live:${roomId}`, SocketEvents.LIVE_PK_UPDATE, {
      roomId,
      isPkActive: true,
      pkBattle: payload,
      countdownMs: Math.max(0, pk.startedAt.getTime() - Date.now()),
    });
    return { pkBattle: payload };
  }

  /** Host: PK screen on (waiting for an opponent) for everyone. */
  async setMode(hostId: string, roomId: string, on: boolean) {
    await this.pkRepo.setMode(hostId, roomId, on);
    this.realtime?.emitToRoom?.(`live:${roomId}`, SocketEvents.LIVE_PK_UPDATE, {
      roomId,
      isPkActive: false,
      pkMode: on,
      pkBattle: null,
    });
    if (!on) await this.emitGuests(roomId, hostId, 'pk_mode_off');
    this.realtime?.broadcast(SocketEvents.LIVE_ROOMS_UPDATED, { roomId, status: 'LIVE' });
    return { pkMode: on };
  }

  /** Viewer: ask to join the host's PK. */
  async requestJoin(userId: string, roomId: string, callRate?: number) {
    await this.pkRepo.requestJoin(userId, roomId, callRate);
    await this.emitGuests(roomId, userId, 'requested');
    return { requested: true };
  }

  /** Host: accept a viewer's PK request. */
  async approveRequest(hostId: string, roomId: string, userId: string) {
    const { pk, removedGuestIds } = await this.pkRepo.approveRequest(hostId, roomId, userId);
    const payload = await this.pkPayload(pk);
    await this.emitGuests(pk.roomId, userId, 'pk_started');
    this.realtime?.emitToRoom?.(`live:${pk.roomId}`, SocketEvents.LIVE_PK_UPDATE, {
      roomId: pk.roomId,
      isPkActive: true,
      pkMode: true,
      pkBattle: payload,
      removedGuestIds,
    });
    this.realtime?.broadcast(SocketEvents.LIVE_ROOMS_UPDATED, {
      roomId: pk.roomId,
      status: 'LIVE',
      isPkActive: true,
    });
    return { pkBattle: payload };
  }

  async decline(userId: string, pkId: string) {
    const pk = await this.pkRepo.decline(userId, pkId);
    const users = await this.pkRepo.getUsers([userId]);
    this.realtime?.emitToUser(pk.hostAId, SocketEvents.LIVE_PK_INVITE_RESULT, {
      pkId: pk.id,
      roomId: pk.roomId,
      status: 'DECLINED',
      user: users.get(userId) ?? null,
    });
    return { declined: true };
  }

  async end(userId: string, roomId: string) {
    const hostEnded = await this.pkRepo.isRoomHost(roomId, userId);
    const res = await this.pkRepo.endByUser(userId, roomId);
    if (res) await this.announceEnd(res);
    if (hostEnded) {
      // The host's "End PK" also closes the PK screen for everyone.
      this.realtime?.emitToRoom?.(`live:${roomId}`, SocketEvents.LIVE_PK_UPDATE, {
        roomId,
        isPkActive: false,
        pkMode: false,
        pkBattle: null,
      });
      await this.emitGuests(roomId, userId, 'pk_mode_off');
    }
    return { ended: Boolean(res) };
  }

  /** Time-outs, left opponents, ended lives, unanswered invites. */
  async sweep(now = new Date()): Promise<{ ended: number }> {
    const { ended, rounds, expiredInvites } = await this.pkRepo.reconcile(now);
    for (const res of rounds) {
      // Round over: winner popup, the PK stays (READY) for a rematch.
      const payload = await this.pkPayload(res.pk);
      this.realtime?.emitToRoom?.(`live:${res.roomId}`, SocketEvents.LIVE_PK_UPDATE, {
        roomId: res.roomId,
        isPkActive: true,
        pkBattle: payload,
        result: { ...payload, winnerId: res.winnerId, reason: 'time' },
      });
    }
    for (const res of ended) {
      await this.announceEnd(res);
    }
    for (const pk of expiredInvites) {
      this.realtime?.emitToUser(pk.hostAId, SocketEvents.LIVE_PK_INVITE_RESULT, {
        pkId: pk.id,
        roomId: pk.roomId,
        status: 'EXPIRED',
      });
      this.realtime?.emitToUser(pk.hostBId, SocketEvents.LIVE_PK_INVITE_RESULT, {
        pkId: pk.id,
        roomId: pk.roomId,
        status: 'EXPIRED',
      });
    }
    return { ended: ended.length + rounds.length };
  }

  private async announceEnd(res: PkEndResult) {
    const reason = res.reason;
    const payload = await this.pkPayload(res.pk);
    this.realtime?.emitToRoom?.(`live:${res.roomId}`, SocketEvents.LIVE_PK_UPDATE, {
      roomId: res.roomId,
      isPkActive: false,
      pkBattle: null,
      endReason: reason,
      // Before the clock started there is no winner to show.
      result: res.started ? { ...payload, winnerId: res.winnerId, reason } : null,
    });
    await this.emitGuests(res.roomId, res.pk.hostBId, 'pk_ended');
    this.realtime?.broadcast(SocketEvents.LIVE_ROOMS_UPDATED, {
      roomId: res.roomId,
      status: 'LIVE',
      isPkActive: false,
    });
  }

  private async emitGuests(roomId: string, userId: string, action: string) {
    if (!this.liveRepo.listGuests) return;
    try {
      const guests = await this.liveRepo.listGuests(roomId);
      this.realtime?.emitToRoom?.(`live:${roomId}`, SocketEvents.LIVE_MULTI_GUEST_UPDATE, {
        roomId,
        userId,
        action,
        ...guests,
      });
    } catch {
      // Best effort.
    }
  }

  private async pkPayload(pk: PkBattle) {
    const users = await this.pkRepo.getUsers([pk.hostAId, pk.hostBId]);
    return {
      id: pk.id,
      roomId: pk.roomId,
      hostAId: pk.hostAId,
      hostBId: pk.hostBId,
      hostAPoints: pk.hostAPoints,
      hostBPoints: pk.hostBPoints,
      status: pk.status,
      startedAt: pk.startedAt.toISOString(),
      endsAt: pk.endsAt.toISOString(),
      // Lets phones with a wrong clock still show the right time left.
      serverNow: new Date().toISOString(),
      hostA: users.get(pk.hostAId) ?? null,
      hostB: users.get(pk.hostBId) ?? null,
    };
  }
}
