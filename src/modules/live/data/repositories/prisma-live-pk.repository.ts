import { publicLevelWalletSelect, publicUserLevel } from '@core/utils/public-user-level';
import { PkBattle, PrismaClient } from '@prisma/client';
import { BadRequestError, ForbiddenError, NotFoundError } from '@core/errors/app-error';
import { assertLiveObjectId } from './prisma-live-interactions.helper';

/** Default PK length when the host does not pick one. */
export const PK_DURATION_MS = 5 * 60 * 1000;
/** "Ready 3 2 1" before the clock starts. */
export const PK_COUNTDOWN_MS = 5_000;
/** Lengths the host can pick, in minutes. */
export const PK_MIN_MINUTES = 1;
export const PK_MAX_MINUTES = 30;
/** How long an invite waits for an answer. */
export const PK_INVITE_TTL_MS = 30 * 1000;
/** Extra time after the popup closes for the accept to arrive. */
const PK_ACCEPT_SLACK_MS = 15 * 1000;

export interface PkUserSummary {
  id: string;
  name: string;
  avatarUrl: string | null;
  level: number;
}

export interface PkEndResult {
  pk: PkBattle;
  roomId: string;
  winnerId: string | null;
  /** False when the PK ended before the clock started (no result to show). */
  started: boolean;
  /** time, host_ended, opponent_ended, opponent_left, live_ended, replaced. */
  reason: string;
}

const userSelect = { id: true, name: true, avatarUrl: true, level: true, wallet: publicLevelWalletSelect } as const;

function toSummary(u: {
  id: string;
  name: string;
  avatarUrl: string | null;
  level: number;
  wallet?: { diamonds: number } | null;
}): PkUserSummary {
  return { id: u.id, name: u.name, avatarUrl: u.avatarUrl ?? null, level: publicUserLevel(u) };
}

/**
 * PK battle between a live's host and one of their followers. The invited
 * follower joins the host's live on camera (a guest seat of kind "PK"), so
 * the video, tokens and Home cards work like Live Now guests.
 */
export class PrismaLivePkRepository {
  constructor(private readonly prisma: PrismaClient) {}

  /** People who follow [hostId] (candidates for a PK invite). */
  async listFollowers(hostId: string, limit = 300): Promise<PkUserSummary[]> {
    const cleanHostId = assertLiveObjectId(hostId, 'hostId');
    const rows = await this.prisma.userFollow.findMany({
      where: { followingId: cleanHostId },
      select: { followerId: true },
      orderBy: { createdAt: 'desc' },
      take: limit,
    });
    if (rows.length === 0) return [];
    const users = await this.prisma.user.findMany({
      where: {
        id: { in: rows.map((r) => r.followerId) },
        OR: [{ isBanned: false }, { isBanned: null }, { isBanned: { isSet: false } }],
      },
      select: userSelect,
    });
    return users.map(toSummary);
  }

  /** Users who are hosting a live right now (busy, can't be invited). */
  async listLiveHostIds(userIds: string[]): Promise<Set<string>> {
    if (userIds.length === 0) return new Set();
    const rooms = await this.prisma.liveRoom.findMany({
      where: { status: 'LIVE', hostId: { in: userIds } },
      select: { hostId: true },
    });
    return new Set(rooms.map((r) => r.hostId));
  }

  async invite(
    hostId: string,
    roomId: string,
    targetId: string,
  ): Promise<{ pk: PkBattle; host: PkUserSummary; target: PkUserSummary }> {
    const cleanHostId = assertLiveObjectId(hostId, 'hostId');
    const cleanRoomId = assertLiveObjectId(roomId, 'roomId');
    const cleanTargetId = assertLiveObjectId(targetId, 'userId');
    if (cleanHostId === cleanTargetId) throw new BadRequestError('You cannot invite yourself');

    const room = await this.prisma.liveRoom.findUnique({ where: { id: cleanRoomId } });
    if (!room) throw new NotFoundError('Live room not found');
    if (room.hostId !== cleanHostId) throw new ForbiddenError('Only the host can start a PK');
    if (room.status !== 'LIVE') throw new BadRequestError('Go live first to start a PK');
    if (room.privateCallUserId) {
      throw new BadRequestError('End the private call before starting a PK');
    }
    if (room.isPkActive) throw new BadRequestError('A PK battle is already running');

    const [host, target, follows, targetLive] = await Promise.all([
      this.prisma.user.findUnique({ where: { id: cleanHostId }, select: userSelect }),
      this.prisma.user.findUnique({ where: { id: cleanTargetId }, select: userSelect }),
      this.prisma.userFollow.findFirst({
        where: { followerId: cleanTargetId, followingId: cleanHostId },
        select: { id: true },
      }),
      this.prisma.liveRoom.findFirst({
        where: { status: 'LIVE', hostId: cleanTargetId },
        select: { id: true },
      }),
    ]);
    if (!host || !target) throw new NotFoundError('User not found');
    if (!follows) throw new BadRequestError('You can invite only your followers');
    if (targetLive) throw new BadRequestError(`${target.name} is live right now`);

    // Inviting turns the PK screen on for everyone.
    await this.prisma.liveRoom.update({ where: { id: cleanRoomId }, data: { pkMode: true } });
    // One open invite per live: a new one replaces the old.
    await this.prisma.pkBattle.updateMany({
      where: { roomId: cleanRoomId, status: 'INVITED' },
      data: { status: 'EXPIRED', endedAt: new Date() },
    });
    const pk = await this.prisma.pkBattle.create({
      data: {
        roomId: cleanRoomId,
        hostAId: cleanHostId,
        hostBId: cleanTargetId,
        status: 'INVITED',
        endsAt: new Date(Date.now() + PK_INVITE_TTL_MS),
      },
    });
    return { pk, host: toSummary(host), target: toSummary(target) };
  }

  async accept(
    userId: string,
    pkId: string,
    callRate?: number,
  ): Promise<{ pk: PkBattle; removedGuestIds: string[] }> {
    const cleanUserId = assertLiveObjectId(userId, 'userId');
    const cleanPkId = assertLiveObjectId(pkId, 'pkId');
    const pk = await this.prisma.pkBattle.findUnique({ where: { id: cleanPkId } });
    if (!pk || pk.hostBId !== cleanUserId) throw new NotFoundError('PK invite not found');
    // A little slack: the app closes the screen it was on before accepting.
    if (pk.status !== 'INVITED' || pk.endsAt.getTime() + PK_ACCEPT_SLACK_MS < Date.now()) {
      throw new BadRequestError('This PK invite has expired');
    }
    const room = await this.prisma.liveRoom.findUnique({ where: { id: pk.roomId } });
    if (!room || room.status !== 'LIVE') throw new BadRequestError('This live has ended');
    if (room.isPkActive) throw new BadRequestError('The host is already in a PK battle');
    if (room.privateCallUserId) throw new BadRequestError('The host is in a private call');

    // The PK takes the stage: other guests leave their seats.
    const others = await this.prisma.multiGuestRequest.findMany({
      where: { roomId: room.id, userId: { not: cleanUserId } },
      select: { userId: true, status: true },
    });
    await this.prisma.multiGuestRequest.deleteMany({
      where: { roomId: room.id, userId: { not: cleanUserId } },
    });
    await this.prisma.multiGuestRequest.upsert({
      where: { roomId_userId: { roomId: room.id, userId: cleanUserId } },
      update: { status: 'APPROVED', kind: 'PK', seatIndex: 0, paidUntil: null },
      create: {
        roomId: room.id,
        userId: cleanUserId,
        status: 'APPROVED',
        kind: 'PK',
        seatIndex: 0,
      },
    });

    // The room points at this PK before the PK turns READY, so the sweep
    // never sees a READY PK that its room does not know yet.
    await this.prisma.liveRoom.update({
      where: { id: room.id },
      data: { isPkActive: true, activePkId: pk.id },
    });
    // On stage, but the clock waits for the host to pick the PK length.
    const now = new Date();
    const started = await this.prisma.pkBattle.update({
      where: { id: pk.id },
      data: {
        status: 'READY',
        startedAt: now,
        endsAt: now,
        hostAPoints: 0,
        hostBPoints: 0,
      },
    });

    // On camera means host (same rule as Live Now guests). Their price for
    // private calls is what they picked when accepting.
    const rate =
      typeof callRate === 'number' && Number.isFinite(callRate)
        ? Math.min(100_000, Math.max(1, Math.round(callRate)))
        : undefined;
    const me = await this.prisma.user.findUnique({
      where: { id: cleanUserId },
      select: { role: true },
    });
    await this.prisma.user.update({
      where: { id: cleanUserId },
      data: {
        ...(me?.role === 'USER' ? { role: 'HOST' as const } : {}),
        ...(rate !== undefined ? { callCoinsPerMinute: rate } : {}),
      },
    });

    return {
      pk: started,
      removedGuestIds: others.filter((o) => o.status === 'APPROVED').map((o) => o.userId),
    };
  }

  /**
   * The host picks the PK length: after a short "Ready 3 2 1" the clock runs
   * for [minutes]. Points count from the moment it starts.
   */
  async start(hostId: string, roomId: string, minutes: number): Promise<PkBattle> {
    const cleanHostId = assertLiveObjectId(hostId, 'hostId');
    const cleanRoomId = assertLiveObjectId(roomId, 'roomId');
    const room = await this.prisma.liveRoom.findUnique({ where: { id: cleanRoomId } });
    if (!room) throw new NotFoundError('Live room not found');
    if (room.hostId !== cleanHostId) throw new ForbiddenError('Only the host can start the PK');
    const pk = room.activePkId
      ? await this.prisma.pkBattle.findUnique({ where: { id: room.activePkId } })
      : null;
    if (!pk || pk.status !== 'READY') {
      throw new BadRequestError('Wait for your opponent to join first');
    }
    const mins = Math.min(PK_MAX_MINUTES, Math.max(PK_MIN_MINUTES, Math.round(minutes)));
    const startAt = new Date(Date.now() + PK_COUNTDOWN_MS);
    const res = await this.prisma.pkBattle.updateMany({
      where: { id: pk.id, status: 'READY' },
      data: {
        status: 'ACTIVE',
        startedAt: startAt,
        endsAt: new Date(startAt.getTime() + mins * 60_000),
        hostAPoints: 0,
        hostBPoints: 0,
      },
    });
    if (res.count === 0) throw new BadRequestError('The PK has already started');
    const updated = await this.prisma.pkBattle.findUnique({ where: { id: pk.id } });
    return updated ?? pk;
  }

  /** Host turns the PK screen on (waiting for an opponent) or off. */
  async setMode(hostId: string, roomId: string, on: boolean): Promise<void> {
    const cleanHostId = assertLiveObjectId(hostId, 'hostId');
    const cleanRoomId = assertLiveObjectId(roomId, 'roomId');
    const room = await this.prisma.liveRoom.findUnique({ where: { id: cleanRoomId } });
    if (!room) throw new NotFoundError('Live room not found');
    if (room.hostId !== cleanHostId) throw new ForbiddenError('Only the host can do this');
    if (room.status !== 'LIVE') throw new BadRequestError('This live has ended');
    await this.prisma.liveRoom.update({ where: { id: cleanRoomId }, data: { pkMode: on } });
    if (!on) {
      // Off: open PK requests go away.
      await this.prisma.multiGuestRequest.deleteMany({
        where: { roomId: cleanRoomId, status: 'PENDING', kind: 'PK' },
      });
    }
  }

  /** A viewer asks to join the host's PK (the host accepts or declines). */
  async requestJoin(userId: string, roomId: string, callRate?: number): Promise<void> {
    const cleanUserId = assertLiveObjectId(userId, 'userId');
    const cleanRoomId = assertLiveObjectId(roomId, 'roomId');
    const room = await this.prisma.liveRoom.findUnique({ where: { id: cleanRoomId } });
    if (!room || room.status !== 'LIVE') throw new BadRequestError('This live has ended');
    if (room.hostId === cleanUserId) throw new BadRequestError('You are the host');
    // Any Live Now host can be asked for a PK (not a party room).
    if (room.mode !== 'live') throw new BadRequestError('PK is only in Live Now');
    if (room.isPkActive) throw new BadRequestError('A PK battle is already running');
    if (room.privateCallUserId) throw new BadRequestError('The host is in a private call');
    await this.prisma.multiGuestRequest.upsert({
      where: { roomId_userId: { roomId: cleanRoomId, userId: cleanUserId } },
      update: { status: 'PENDING', kind: 'PK', seatIndex: null },
      create: { roomId: cleanRoomId, userId: cleanUserId, status: 'PENDING', kind: 'PK' },
    });
    const rate =
      typeof callRate === 'number' && Number.isFinite(callRate)
        ? Math.min(100_000, Math.max(1, Math.round(callRate)))
        : undefined;
    if (rate !== undefined) {
      await this.prisma.user.update({
        where: { id: cleanUserId },
        data: { callCoinsPerMinute: rate },
      });
    }
  }

  /** Host accepts a viewer's PK request: they go on stage (READY). */
  async approveRequest(
    hostId: string,
    roomId: string,
    userId: string,
  ): Promise<{ pk: PkBattle; removedGuestIds: string[] }> {
    const cleanHostId = assertLiveObjectId(hostId, 'hostId');
    const cleanRoomId = assertLiveObjectId(roomId, 'roomId');
    const cleanUserId = assertLiveObjectId(userId, 'userId');
    const room = await this.prisma.liveRoom.findUnique({ where: { id: cleanRoomId } });
    if (!room) throw new NotFoundError('Live room not found');
    if (room.hostId !== cleanHostId) throw new ForbiddenError('Only the host can accept');
    const req = await this.prisma.multiGuestRequest.findUnique({
      where: { roomId_userId: { roomId: cleanRoomId, userId: cleanUserId } },
    });
    if (!req || req.status !== 'PENDING' || req.kind !== 'PK') {
      throw new NotFoundError('This PK request is gone');
    }
    await this.prisma.pkBattle.updateMany({
      where: { roomId: cleanRoomId, status: 'INVITED' },
      data: { status: 'EXPIRED', endedAt: new Date() },
    });
    const pk = await this.prisma.pkBattle.create({
      data: {
        roomId: cleanRoomId,
        hostAId: cleanHostId,
        hostBId: cleanUserId,
        status: 'INVITED',
        endsAt: new Date(Date.now() + PK_INVITE_TTL_MS),
      },
    });
    // Accepting a PK request turns PK mode on.
    await this.prisma.liveRoom.update({ where: { id: cleanRoomId }, data: { pkMode: true } });
    // Same path as an accepted invite (the request already set their price).
    return this.accept(cleanUserId, pk.id);
  }

  async decline(userId: string, pkId: string): Promise<PkBattle> {
    const cleanUserId = assertLiveObjectId(userId, 'userId');
    const cleanPkId = assertLiveObjectId(pkId, 'pkId');
    const pk = await this.prisma.pkBattle.findUnique({ where: { id: cleanPkId } });
    if (!pk || pk.hostBId !== cleanUserId) throw new NotFoundError('PK invite not found');
    if (pk.status !== 'INVITED') return pk;
    return this.prisma.pkBattle.update({
      where: { id: pk.id },
      data: { status: 'DECLINED', endedAt: new Date() },
    });
  }

  /** The host or the PK opponent ends the PK early. */
  async endByUser(userId: string, roomId: string): Promise<PkEndResult | null> {
    const cleanUserId = assertLiveObjectId(userId, 'userId');
    const cleanRoomId = assertLiveObjectId(roomId, 'roomId');
    const room = await this.prisma.liveRoom.findUnique({ where: { id: cleanRoomId } });
    if (!room) throw new NotFoundError('Live room not found');
    const pk = room.activePkId
      ? await this.prisma.pkBattle.findUnique({ where: { id: room.activePkId } })
      : null;
    // The host ending PK also turns the PK screen off.
    if (room.hostId === cleanUserId) {
      await this.prisma.liveRoom.update({ where: { id: cleanRoomId }, data: { pkMode: false } });
      await this.prisma.multiGuestRequest.deleteMany({
        where: { roomId: cleanRoomId, status: 'PENDING', kind: 'PK' },
      });
    }
    if (!pk || (pk.status !== 'ACTIVE' && pk.status !== 'READY')) return null;
    if (pk.hostAId !== cleanUserId && pk.hostBId !== cleanUserId) {
      throw new ForbiddenError('Only the PK hosts can end it');
    }
    return this.finish(
      pk,
      new Date(),
      pk.hostAId === cleanUserId ? 'host_ended' : 'opponent_ended',
    );
  }

  /**
   * Ends PKs that are over: time is up, the live ended, or the opponent is
   * no longer on camera. Also expires unanswered invites.
   */
  async reconcile(now = new Date()): Promise<{
    ended: PkEndResult[];
    /** Rounds whose time ran out: both stay on stage, back to READY. */
    rounds: PkEndResult[];
    expiredInvites: PkBattle[];
  }> {
    const rounds: PkEndResult[] = [];
    const expiredInvites: PkBattle[] = [];
    const stale = await this.prisma.pkBattle.findMany({
      where: { status: 'INVITED', endsAt: { lt: new Date(now.getTime() - PK_ACCEPT_SLACK_MS) } },
      take: 100,
    });
    for (const pk of stale) {
      const res = await this.prisma.pkBattle.updateMany({
        where: { id: pk.id, status: 'INVITED' },
        data: { status: 'EXPIRED', endedAt: now },
      });
      if (res.count > 0) expiredInvites.push(pk);
    }

    const ended: PkEndResult[] = [];
    const active = await this.prisma.pkBattle.findMany({
      where: { status: { in: ['ACTIVE', 'READY'] } },
      take: 200,
    });
    for (const pk of active) {
      // READY waits for the host to pick the length: no clock yet.
      let reason: string | null =
        pk.status === 'ACTIVE' && pk.endsAt.getTime() <= now.getTime() ? 'time' : null;
      if (!reason) {
        const [room, seat] = await Promise.all([
          this.prisma.liveRoom.findUnique({
            where: { id: pk.roomId },
            select: { status: true, activePkId: true },
          }),
          this.prisma.multiGuestRequest.findUnique({
            where: { roomId_userId: { roomId: pk.roomId, userId: pk.hostBId } },
            select: { status: true },
          }),
        ]);
        reason =
          !room || room.status !== 'LIVE'
            ? 'live_ended'
            : room.activePkId !== pk.id
              ? 'replaced'
              : seat?.status !== 'APPROVED'
                ? 'opponent_left'
                : null;
      }
      if (!reason) continue;
      if (reason === 'time') {
        // Time is up: show the winner, but the two stay on stage and can
        // talk and start another PK.
        const round = await this.endRound(pk, now);
        if (round) rounds.push(round);
        continue;
      }
      const res = await this.finish(pk, now, reason);
      if (res) ended.push(res);
    }
    return { ended, rounds, expiredInvites };
  }

  private async endRound(pk: PkBattle, now: Date): Promise<PkEndResult | null> {
    const winnerId =
      pk.hostAPoints === pk.hostBPoints
        ? null
        : pk.hostAPoints > pk.hostBPoints
          ? pk.hostAId
          : pk.hostBId;
    const res = await this.prisma.pkBattle.updateMany({
      where: { id: pk.id, status: 'ACTIVE' },
      data: { status: 'READY', winnerId, endedAt: now, endReason: 'time' },
    });
    if (res.count === 0) return null;
    const done = await this.prisma.pkBattle.findUnique({ where: { id: pk.id } });
    return { pk: done ?? pk, roomId: pk.roomId, winnerId, started: true, reason: 'time' };
  }

  private async finish(
    pk: PkBattle,
    now = new Date(),
    reason = 'ended',
  ): Promise<PkEndResult | null> {
    const winnerId =
      pk.hostAPoints === pk.hostBPoints
        ? null
        : pk.hostAPoints > pk.hostBPoints
          ? pk.hostAId
          : pk.hostBId;
    const res = await this.prisma.pkBattle.updateMany({
      where: { id: pk.id, status: pk.status },
      data: {
        status: 'ENDED',
        endedAt: now,
        endReason: reason,
        winnerId: pk.status === 'ACTIVE' ? winnerId : null,
      },
    });
    if (res.count === 0) return null; // someone else ended it
    await this.prisma.liveRoom.updateMany({
      where: { id: pk.roomId, activePkId: pk.id },
      data: { isPkActive: false, activePkId: null },
    });
    // The opponent leaves the stage.
    await this.prisma.multiGuestRequest.deleteMany({
      where: { roomId: pk.roomId, userId: pk.hostBId, kind: 'PK' },
    });
    const done = await this.prisma.pkBattle.findUnique({ where: { id: pk.id } });
    return {
      pk: done ?? pk,
      roomId: pk.roomId,
      winnerId: pk.status === 'ACTIVE' ? winnerId : null,
      started: pk.status === 'ACTIVE',
      reason,
    };
  }

  async isRoomHost(roomId: string, userId: string): Promise<boolean> {
    const room = await this.prisma.liveRoom.findUnique({
      where: { id: assertLiveObjectId(roomId, 'roomId') },
      select: { hostId: true },
    });
    return room?.hostId === userId;
  }

  async getPk(pkId: string): Promise<PkBattle | null> {
    return this.prisma.pkBattle.findUnique({ where: { id: pkId } });
  }

  async getUsers(ids: string[]): Promise<Map<string, PkUserSummary>> {
    const users = await this.prisma.user.findMany({
      where: { id: { in: ids } },
      select: userSelect,
    });
    return new Map(users.map((u) => [u.id, toSummary(u)]));
  }
}
