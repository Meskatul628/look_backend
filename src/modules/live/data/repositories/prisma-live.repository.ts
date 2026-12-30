import { publicLevelWalletSelect, publicUserLevel } from '@core/utils/public-user-level';
import crypto from 'node:crypto';
import { Prisma, PrismaClient } from '@prisma/client';
import { ErrorCodes } from '@core/constants/error-codes';
import { BadRequestError, ForbiddenError, NotFoundError } from '@core/errors/app-error';
import {
  LiveCommentEntity,
  LiveGuestsState,
  LiveRoomEntity,
  LiveSenderSummary,
  LiveViewerEntity,
} from '../../domain/entities/live.entity';
import { ILiveRepository, StartPrivateCallRecord } from '../../domain/repositories/live.repository';
import {
  GuestChargeResult,
  chargeGuestMinute,
  findDueGuestSeats,
} from './prisma-live-billing.helper';
import {
  approveRoomGuest,
  assertLiveObjectId,
  DEFAULT_GUEST_SEATS,
  MAX_PARTY_SEATS,
  cancelRoomMultiGuest,
  listRoomGuests,
  mapLiveRoom,
  rejectRoomGuest,
  removeRoomGuest,
  requestRoomMultiGuest,
  startRoomPrivateCall,
  toggleRoomPkBattle,
} from './prisma-live-interactions.helper';

export class PrismaLiveRepository implements ILiveRepository {
  constructor(protected readonly prisma: PrismaClient) {}

  async listRooms(mode?: 'live' | 'party', page = 1, limit = 20): Promise<LiveRoomEntity[]> {
    const safePage = Math.max(1, page);
    const safeLimit = Math.min(50, Math.max(1, limit));

    const rooms = await this.prisma.liveRoom.findMany({
      where: {
        status: 'LIVE',
        // Standalone private-only calls stay off the list; public live hosts remain visible.
        OR: [
          { privateCallUserId: null },
          { privateCallUserId: { isSet: false } },
          { channelName: { startsWith: 'tuki_live_' } },
          { channelName: { startsWith: 'tuki_party_' } },
        ],
        ...(mode ? { mode } : {}),
      },
      orderBy: [{ viewerCount: 'desc' }, { startedAt: 'desc' }],
      skip: (safePage - 1) * safeLimit,
      take: safeLimit,
    });

    if (rooms.length === 0) return [];

    const hostIds = Array.from(new Set(rooms.map((r) => r.hostId)));
    const hosts = await this.prisma.user.findMany({
      where: { id: { in: hostIds } },
      select: { id: true, name: true, avatarUrl: true },
    });
    const hostMap = new Map(hosts.map((h) => [h.id, h]));

    return rooms.map((room) => {
      const host = hostMap.get(room.hostId);
      return mapLiveRoom(room, {
        hostName: host?.name,
        hostAvatar: host?.avatarUrl ?? null,
      });
    });
  }

  async createRoom(
    hostId: string,
    mode: 'live' | 'party',
    title?: string,
    callRate?: number,
    maxSeats?: number,
  ): Promise<LiveRoomEntity> {
    const cleanHostId = assertLiveObjectId(hostId, 'hostId');
    // Live Now has 4 guest seats; a party host picks 1-15.
    const seats =
      mode === 'party' && typeof maxSeats === 'number' && Number.isFinite(maxSeats)
        ? Math.min(MAX_PARTY_SEATS, Math.max(1, Math.round(maxSeats)))
        : mode === 'party'
          ? 8
          : DEFAULT_GUEST_SEATS;
    const host = await this.prisma.user.findUnique({
      where: { id: cleanHostId },
      select: {
        id: true,
        name: true,
        role: true,
        level: true,
        avatarUrl: true,
        countryFlag: true,
        callCoinsPerMinute: true,
      },
    });
    if (!host) throw new NotFoundError('Host user not found');
    if (mode === 'party' && (host.level ?? 0) < 6) {
      throw new BadRequestError('Level 6 or above is required to start a Multi-Guest Party');
    }

    // Automatically promote regular USER to HOST when starting Live Now or Party.
    // A rate chosen for this live also becomes the host's default.
    const rate =
      typeof callRate === 'number' && Number.isFinite(callRate)
        ? Math.max(0, Math.round(callRate))
        : host.callCoinsPerMinute;
    if (host.role === 'USER' || rate !== host.callCoinsPerMinute) {
      await this.prisma.user.update({
        where: { id: cleanHostId },
        data: {
          ...(host.role === 'USER' ? { role: 'HOST' as const } : {}),
          ...(rate !== host.callCoinsPerMinute ? { callCoinsPerMinute: rate } : {}),
        },
      });
    }

    await this.prisma.liveRoom.updateMany({
      where: { hostId: cleanHostId, status: 'LIVE' },
      data: { status: 'ENDED', endedAt: new Date(), isPkActive: false, viewerCount: 0 },
    });

    const channelName = `tuki_${mode}_${cleanHostId.slice(-6)}_${crypto.randomBytes(3).toString('hex')}`;
    const room = await this.prisma.liveRoom.create({
      data: {
        hostId: cleanHostId,
        channelName,
        title: title?.trim() || `${host.name}'s ${mode === 'party' ? 'Party' : 'Live'}`,
        mode,
        status: 'LIVE',
        countryFlag: host.countryFlag,
        coinsPerMinute: rate,
        viewerCount: 0,
        maxSeats: seats,
      },
    });

    return mapLiveRoom(room, {
      hostName: host.name,
      hostAvatar: host.avatarUrl,
    });
  }

  async joinRoom(userId: string, roomId: string): Promise<LiveRoomEntity> {
    const cleanUserId = assertLiveObjectId(userId, 'userId');
    const cleanRoomId = assertLiveObjectId(roomId, 'roomId');

    const existing = await this.prisma.liveRoom.findUnique({ where: { id: cleanRoomId } });
    if (!existing) throw new NotFoundError('Live room not found');
    if (existing.status !== 'LIVE') throw new NotFoundError('Live room has ended');
    const isPublicLiveRoom =
      existing.channelName.startsWith('tuki_live_') ||
      existing.channelName.startsWith('tuki_party_');
    if (
      !isPublicLiveRoom &&
      existing.privateCallUserId &&
      existing.privateCallUserId !== cleanUserId &&
      existing.hostId !== cleanUserId
    ) {
      throw new ForbiddenError('The host is in a private call right now');
    }

    // The unique viewer row decides which request announces the join.
    // REST and Socket.IO may both arrive before either has created it.
    let newlyJoined = false;
    if (existing.hostId !== cleanUserId) {
      const alreadyWatching = await this.prisma.liveViewer.findUnique({
        where: { roomId_userId: { roomId: cleanRoomId, userId: cleanUserId } },
        select: { id: true },
      });
      if (!alreadyWatching) {
        try {
          await this.prisma.liveViewer.create({
            data: { roomId: cleanRoomId, userId: cleanUserId },
          });
          newlyJoined = true;
        } catch (error) {
          if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== 'P2002') {
            throw error;
          }
        }
      }
    }
    const viewerCount = await this.prisma.liveViewer.count({ where: { roomId: cleanRoomId } });
    const updated = await this.prisma.liveRoom.update({
      where: { id: cleanRoomId },
      data: { viewerCount },
    });

    const [host, hostWallet, follow, pkBattle] = await Promise.all([
      this.prisma.user.findUnique({
        where: { id: updated.hostId },
        select: { id: true, name: true, avatarUrl: true, level: true },
      }),
      this.prisma.wallet.findUnique({
        where: { userId: updated.hostId },
        select: { beans: true, diamonds: true },
      }),
      this.prisma.userFollow.findFirst({
        where: { followerId: cleanUserId, followingId: updated.hostId },
        select: { id: true },
      }),
      updated.activePkId
        ? this.prisma.pkBattle.findUnique({ where: { id: updated.activePkId } })
        : Promise.resolve(null),
    ]);

    return {
      ...mapLiveRoom(updated, {
        hostName: host?.name,
        hostAvatar: host?.avatarUrl ?? null,
        hostLevel: host ? publicUserLevel({ level: host.level, wallet: hostWallet }) : 0,
        hostBeans: hostWallet?.beans ?? 0,
        isFollowing: Boolean(follow),
        pkBattle,
      }),
      newlyJoined,
    };
  }

  async leaveRoom(userId: string, roomId: string): Promise<{ left: boolean; viewerCount: number }> {
    const cleanUserId = assertLiveObjectId(userId, 'userId');
    const cleanRoomId = assertLiveObjectId(roomId, 'roomId');

    const existing = await this.prisma.liveRoom.findUnique({ where: { id: cleanRoomId } });
    if (!existing) throw new NotFoundError('Live room not found');

    await this.prisma.liveViewer.deleteMany({
      where: { roomId: cleanRoomId, userId: cleanUserId },
    });
    const nextViewerCount = await this.prisma.liveViewer.count({ where: { roomId: cleanRoomId } });
    await this.prisma.liveRoom.update({
      where: { id: cleanRoomId },
      data: { viewerCount: nextViewerCount },
    });

    return { left: true, viewerCount: nextViewerCount };
  }

  async endRoom(
    hostId: string,
    roomId: string,
  ): Promise<{ ended: boolean; resumedPublicRoomId?: string | null }> {
    const cleanHostId = assertLiveObjectId(hostId, 'hostId');
    const cleanRoomId = assertLiveObjectId(roomId, 'roomId');

    const room = await this.prisma.liveRoom.findUnique({ where: { id: cleanRoomId } });
    if (!room) throw new NotFoundError('Live room not found');
    if (room.hostId !== cleanHostId) {
      throw new ForbiddenError('Only the host can end this live room');
    }

    if (room.activePkId) {
      await this.prisma.pkBattle.update({
        where: { id: room.activePkId },
        data: { status: 'ENDED' },
      });
    }

    await this.prisma.liveRoom.update({
      where: { id: cleanRoomId },
      data: {
        status: 'ENDED',
        endedAt: new Date(),
        isPkActive: false,
        activePkId: null,
        privateCallUserId: null,
        viewerCount: 0,
      },
    });
    // Guests stop paying the moment the live ends.
    await this.prisma.multiGuestRequest.deleteMany({ where: { roomId: cleanRoomId } });
    await this.prisma.liveViewer.deleteMany({ where: { roomId: cleanRoomId } });

    let resumedPublicRoomId: string | null = null;
    if (room.channelName.startsWith('tuki_rc_')) {
      const paused = await this.prisma.liveRoom.findFirst({
        where: {
          hostId: cleanHostId,
          status: 'LIVE',
          privateCallUserId: { not: null },
          OR: [
            { channelName: { startsWith: 'tuki_live_' } },
            { channelName: { startsWith: 'tuki_party_' } },
          ],
        },
        select: { id: true },
      });
      if (paused) {
        await this.prisma.liveRoom.update({
          where: { id: paused.id },
          data: { privateCallUserId: null },
        });
        resumedPublicRoomId = paused.id;
      }
    }

    return { ended: true, resumedPublicRoomId };
  }

  async setUserCallRate(userId: string, callRate: number): Promise<void> {
    const cleanUserId = assertLiveObjectId(userId, 'userId');
    await this.prisma.user.update({
      where: { id: cleanUserId },
      data: { callCoinsPerMinute: Math.max(1, Math.round(callRate)) },
    });
  }

  /** People watching the live now, newest first (for the viewers list). */
  async listViewers(roomId: string, limit = 100): Promise<LiveViewerEntity[]> {
    const cleanRoomId = assertLiveObjectId(roomId, 'roomId');
    const rows = await this.prisma.liveViewer.findMany({
      where: { roomId: cleanRoomId },
      orderBy: { joinedAt: 'desc' },
      take: Math.min(Math.max(limit, 1), 200),
      select: { userId: true, joinedAt: true },
    });
    if (rows.length === 0) return [];
    const users = await this.prisma.user.findMany({
      where: { id: { in: rows.map((r) => r.userId) } },
      select: { id: true, displayId: true, name: true, avatarUrl: true, level: true, wallet: publicLevelWalletSelect },
    });
    const byId = new Map(users.map((u) => [u.id, u]));
    return rows.flatMap((r) => {
      const u = byId.get(r.userId);
      return u
        ? [
            {
              userId: u.id,
              displayId: u.displayId,
              name: u.name,
              avatarUrl: u.avatarUrl ?? null,
              level: publicUserLevel(u),
              joinedAt: r.joinedAt.toISOString(),
            },
          ]
        : [];
    });
  }

  async getRoomById(roomId: string): Promise<LiveRoomEntity> {
    const cleanRoomId = assertLiveObjectId(roomId, 'roomId');
    const room = await this.prisma.liveRoom.findUnique({ where: { id: cleanRoomId } });
    if (!room) throw new NotFoundError('Live room not found');

    const [host, pkBattle] = await Promise.all([
      this.prisma.user.findUnique({
        where: { id: room.hostId },
        select: { name: true, avatarUrl: true },
      }),
      room.activePkId
        ? this.prisma.pkBattle.findUnique({ where: { id: room.activePkId } })
        : Promise.resolve(null),
    ]);

    return mapLiveRoom(room, {
      hostName: host?.name,
      hostAvatar: host?.avatarUrl ?? null,
      pkBattle,
    });
  }

  async togglePk(
    hostId: string,
    roomId: string,
    opponentHostId?: string,
  ): Promise<{ isPkActive: boolean; pkBattle: LiveRoomEntity['pkBattle'] }> {
    return toggleRoomPkBattle(this.prisma, hostId, roomId, opponentHostId);
  }

  async requestMultiGuest(
    userId: string,
    roomId: string,
    kind: 'MULTI' | 'SINGLE' = 'MULTI',
  ): Promise<{ requestId: string; status: string }> {
    return requestRoomMultiGuest(this.prisma, userId, roomId, kind);
  }

  async cancelMultiGuest(userId: string, roomId: string): Promise<{ cancelled: boolean }> {
    return cancelRoomMultiGuest(this.prisma, userId, roomId);
  }

  listGuests(roomId: string): Promise<LiveGuestsState> {
    return listRoomGuests(this.prisma, roomId);
  }

  approveMultiGuest(
    hostId: string,
    roomId: string,
    targetUserId: string,
  ): Promise<LiveGuestsState & { charge?: GuestChargeResult }> {
    return approveRoomGuest(this.prisma, hostId, roomId, targetUserId);
  }

  findDueGuestSeats(now?: Date): Promise<{ roomId: string; userId: string }[]> {
    return findDueGuestSeats(this.prisma, now);
  }

  chargeGuestMinute(roomId: string, guestId: string, now?: Date): Promise<GuestChargeResult> {
    return chargeGuestMinute(this.prisma, roomId, guestId, now);
  }

  rejectMultiGuest(hostId: string, roomId: string, targetUserId: string): Promise<LiveGuestsState> {
    return rejectRoomGuest(this.prisma, hostId, roomId, targetUserId);
  }

  removeMultiGuest(
    actorUserId: string,
    roomId: string,
    targetUserId: string,
  ): Promise<LiveGuestsState> {
    return removeRoomGuest(this.prisma, actorUserId, roomId, targetUserId);
  }

  async startPrivateCall(userId: string, roomId: string): Promise<StartPrivateCallRecord> {
    return startRoomPrivateCall(this.prisma, userId, roomId);
  }

  async incrementHearts(roomId: string, count = 1): Promise<{ totalHearts: number }> {
    const cleanRoomId = assertLiveObjectId(roomId, 'roomId');
    const safeCount = Math.min(50, Math.max(1, count));
    const room = await this.prisma.liveRoom.findUnique({ where: { id: cleanRoomId } });
    if (!room) throw new NotFoundError('Live room not found');

    const updated = await this.prisma.liveRoom.update({
      where: { id: cleanRoomId },
      data: { heartCount: { increment: safeCount } },
      select: { heartCount: true },
    });
    return { totalHearts: updated.heartCount };
  }

  async getSenderSummary(userId: string): Promise<LiveSenderSummary> {
    const cleanUserId = assertLiveObjectId(userId, 'userId');
    const user = await this.prisma.user.findUnique({
      where: { id: cleanUserId },
      select: { id: true, name: true, level: true, wallet: publicLevelWalletSelect, vipTier: true, avatarUrl: true },
    });
    if (!user) throw new NotFoundError('User not found');
    return {
      userId: user.id,
      userName: user.name,
      userAvatar: user.avatarUrl ?? null,
      userLevel: publicUserLevel(user),
      isVip: !!user.vipTier && user.vipTier !== 'NONE',
    };
  }

  async saveComment(
    roomId: string,
    sender: LiveSenderSummary,
    message: string,
  ): Promise<LiveCommentEntity> {
    const cleanRoomId = assertLiveObjectId(roomId, 'roomId');
    const room = await this.prisma.liveRoom.findUnique({
      where: { id: cleanRoomId },
      select: { hostId: true, privateCallUserId: true },
    });
    // During a private call the chat belongs to the host and the caller only.
    const privateCaller = room?.privateCallUserId ?? null;
    const visibleTo = privateCaller && room ? [room.hostId, privateCaller] : null;
    if (visibleTo && !visibleTo.includes(sender.userId)) {
      throw new ForbiddenError('The host is in a private call right now');
    }
    const row = await this.prisma.liveComment.create({
      data: {
        roomId: cleanRoomId,
        userId: sender.userId,
        userName: sender.userName,
        userAvatar: sender.userAvatar ?? null,
        userLevel: sender.userLevel,
        isVip: sender.isVip,
        message,
        isPrivate: !!visibleTo,
      },
    });
    const comment = mapLiveComment(row);
    return visibleTo ? { ...comment, isPrivate: true, visibleTo } : comment;
  }

  async listLiveRoomHosts(): Promise<{ roomId: string; hostId: string }[]> {
    const rows = await this.prisma.liveRoom.findMany({
      where: { status: 'LIVE' },
      select: { id: true, hostId: true },
      take: 1000,
    });
    return rows.map((r) => ({ roomId: r.id, hostId: r.hostId }));
  }

  async listComments(roomId: string, limit = 30): Promise<LiveCommentEntity[]> {
    const cleanRoomId = assertLiveObjectId(roomId, 'roomId');
    const take = Math.min(Math.max(limit, 1), 100);
    const rows = await this.prisma.liveComment.findMany({
      // Private-call chat never appears in the public history.
      where: {
        roomId: cleanRoomId,
        OR: [{ isPrivate: false }, { isPrivate: null }, { isPrivate: { isSet: false } }],
      },
      orderBy: { createdAt: 'desc' },
      take,
    });
    return rows.reverse().map(mapLiveComment);
  }

  async detachPrivateCallToNewRoom(roomId: string) {
    const cleanRoomId = assertLiveObjectId(roomId, 'roomId');
    const room = await this.prisma.liveRoom.findUnique({ where: { id: cleanRoomId } });
    if (!room || room.status !== 'LIVE' || !room.privateCallUserId) return null;

    const oldHostId = room.hostId;
    const callerId = room.privateCallUserId;
    const stageGuests = await this.prisma.multiGuestRequest.findMany({
      where: {
        roomId: cleanRoomId,
        status: 'APPROVED',
        kind: { in: ['MULTI', 'PK'] },
        userId: { notIn: [oldHostId, callerId] },
      },
      orderBy: [{ seatIndex: 'asc' }, { createdAt: 'asc' }],
    });
    if (stageGuests.length === 0) return null;

    const newHost = stageGuests[0];
    const now = new Date();
    const newChannelName = `tuki_${oldHostId.slice(-6)}_${Date.now()}`;

    const [callerReq, newHostUser] = await Promise.all([
      this.prisma.multiGuestRequest.findUnique({
        where: { roomId_userId: { roomId: cleanRoomId, userId: callerId } },
      }),
      this.prisma.user.findUnique({
        where: { id: newHost.userId },
        select: { name: true, avatarUrl: true, level: true, wallet: publicLevelWalletSelect },
      }),
    ]);

    const privateRoom = await this.prisma.$transaction(async (tx) => {
      await tx.pkBattle.updateMany({
        where: { roomId: cleanRoomId, status: { in: ['ACTIVE', 'INVITED'] } },
        data: { status: 'ENDED', endReason: 'host_left', endedAt: now },
      });
      await tx.multiGuestRequest.deleteMany({
        where: { roomId: cleanRoomId, userId: newHost.userId },
      });
      await tx.multiGuestRequest.updateMany({
        where: { roomId: cleanRoomId, status: 'APPROVED', kind: 'PK' },
        data: { kind: 'MULTI' },
      });
      if (callerReq) {
        await tx.multiGuestRequest.deleteMany({
          where: { roomId: cleanRoomId, userId: callerId },
        });
      }
      await tx.liveRoom.update({
        where: { id: cleanRoomId },
        data: {
          hostId: newHost.userId,
          privateCallUserId: null,
          isPkActive: false,
          pkMode: false,
          activePkId: null,
        },
      });
      const createdPrivate = await tx.liveRoom.create({
        data: {
          hostId: oldHostId,
          channelName: newChannelName,
          mode: 'live',
          status: 'LIVE',
          countryFlag: room.countryFlag,
          coinsPerMinute: room.coinsPerMinute,
          privateCallUserId: callerId,
          viewerCount: 1,
        },
      });
      await tx.multiGuestRequest.create({
        data: {
          roomId: createdPrivate.id,
          userId: callerId,
          status: 'APPROVED',
          kind: 'SINGLE',
          paidUntil: callerReq?.paidUntil ?? null,
          totalCharged: callerReq?.totalCharged ?? 0,
        },
      });
      return createdPrivate;
    });

    const [groupState, privateState] = await Promise.all([
      this.listGuests(cleanRoomId),
      this.listGuests(privateRoom.id),
    ]);

    return {
      oldHostId,
      newHostId: newHost.userId,
      newHostName: newHostUser?.name,
      newHostAvatar: newHostUser?.avatarUrl ?? null,
      newHostLevel: publicUserLevel(newHostUser),
      callerId,
      newRoomId: privateRoom.id,
      newChannelName: privateRoom.channelName,
      groupState,
      privateState,
    };
  }

  async getCohostCallCandidate(roomId: string, callerId: string, targetUserId: string) {
    const cleanRoomId = assertLiveObjectId(roomId, 'roomId');
    const cleanCallerId = assertLiveObjectId(callerId, 'userId');
    const cleanTargetId = assertLiveObjectId(targetUserId, 'targetUserId');

    const room = await this.prisma.liveRoom.findUnique({ where: { id: cleanRoomId } });
    if (!room || room.status !== 'LIVE') throw new NotFoundError('Live room not found');
    if (room.hostId === cleanTargetId) {
      return {
        isRoomHost: true,
        callerName: '',
        callerAvatar: null,
        targetName: '',
        callRate: room.coinsPerMinute,
      };
    }
    if (cleanCallerId === cleanTargetId) {
      throw new BadRequestError('You cannot call yourself');
    }

    const [seat, caller, target, wallet] = await Promise.all([
      this.prisma.multiGuestRequest.findUnique({
        where: { roomId_userId: { roomId: cleanRoomId, userId: cleanTargetId } },
      }),
      this.prisma.user.findUnique({
        where: { id: cleanCallerId },
        select: { name: true, avatarUrl: true },
      }),
      this.prisma.user.findUnique({
        where: { id: cleanTargetId },
        select: { name: true, callCoinsPerMinute: true },
      }),
      this.prisma.wallet.findUnique({
        where: { userId: cleanCallerId },
        select: { diamonds: true },
      }),
    ]);

    if (!seat || seat.status !== 'APPROVED') {
      throw new BadRequestError('This user is no longer on stage');
    }
    const callRate =
      (target?.callCoinsPerMinute ?? 0) > 0
        ? target!.callCoinsPerMinute!
        : Math.max(0, room.coinsPerMinute);
    const balance = wallet?.diamonds ?? 0;
    if (callRate > 0 && balance < callRate) {
      throw new BadRequestError(
        `You need at least ${callRate} diamonds for a private call`,
        ErrorCodes.INSUFFICIENT_BALANCE,
        { required: callRate, balance },
      );
    }

    return {
      isRoomHost: false,
      callerName: caller?.name ?? 'Caller',
      callerAvatar: caller?.avatarUrl ?? null,
      targetName: target?.name ?? 'Host',
      callRate,
    };
  }

  async createCohostPrivateCall(roomId: string, cohostId: string, callerId: string) {
    const cleanRoomId = assertLiveObjectId(roomId, 'roomId');
    const cleanCohostId = assertLiveObjectId(cohostId, 'cohostId');
    const cleanCallerId = assertLiveObjectId(callerId, 'callerId');

    const room = await this.prisma.liveRoom.findUnique({ where: { id: cleanRoomId } });
    if (!room || room.status !== 'LIVE') throw new NotFoundError('Live room has ended');

    const [cohost, caller] = await Promise.all([
      this.prisma.user.findUnique({
        where: { id: cleanCohostId },
        select: { id: true, name: true, avatarUrl: true, callCoinsPerMinute: true },
      }),
      this.prisma.user.findUnique({
        where: { id: cleanCallerId },
        select: { id: true, name: true, avatarUrl: true },
      }),
    ]);
    if (!cohost || !caller) throw new NotFoundError('User not found');

    const callRate =
      (cohost.callCoinsPerMinute ?? 0) > 0
        ? cohost.callCoinsPerMinute!
        : Math.max(0, room.coinsPerMinute);
    const keepStage = false;
    const newChannelName = `tuki_${cleanCohostId.slice(-6)}_${Date.now()}`;

    const privateRoom = await this.prisma.$transaction(async (tx) => {
      const cohostSeat = await tx.multiGuestRequest.findUnique({
        where: { roomId_userId: { roomId: cleanRoomId, userId: cleanCohostId } },
        select: { kind: true },
      });
      if (cohostSeat?.kind === 'PK') {
        await tx.pkBattle.updateMany({
          where: { roomId: cleanRoomId, status: { in: ['ACTIVE', 'INVITED'] } },
          data: { status: 'ENDED', endReason: 'opponent_left', endedAt: new Date() },
        });
        await tx.liveRoom.update({
          where: { id: cleanRoomId },
          data: { isPkActive: false, pkMode: false, activePkId: null },
        });
      }
      await tx.multiGuestRequest.deleteMany({
        where: { roomId: cleanRoomId, userId: cleanCohostId },
      });
      await tx.multiGuestRequest.deleteMany({
        where: { roomId: cleanRoomId, userId: cleanCallerId },
      });
      const created = await tx.liveRoom.create({
        data: {
          hostId: cleanCohostId,
          channelName: newChannelName,
          mode: 'live',
          status: 'LIVE',
          countryFlag: room.countryFlag,
          coinsPerMinute: callRate,
          privateCallUserId: cleanCallerId,
          viewerCount: 1,
        },
      });
      await tx.multiGuestRequest.create({
        data: {
          roomId: created.id,
          userId: cleanCallerId,
          status: 'APPROVED',
          kind: 'SINGLE',
          seatIndex: 0,
          paidUntil: null,
        },
      });
      return created;
    });

    const charge = await chargeGuestMinute(this.prisma, privateRoom.id, cleanCallerId);
    if (charge.status === 'insufficient') {
      await this.prisma.multiGuestRequest.deleteMany({ where: { roomId: privateRoom.id } });
      await this.prisma.liveRoom.delete({ where: { id: privateRoom.id } }).catch(() => undefined);
      throw new BadRequestError(
        'This user does not have enough diamonds to join',
        ErrorCodes.INSUFFICIENT_BALANCE,
        { required: charge.ratePerMinute, balance: charge.balance, userId: cleanCallerId },
      );
    }

    await this.prisma.user.updateMany({
      where: { id: cleanCallerId, role: 'USER' },
      data: { role: 'HOST' },
    });

    const [oldRoomGuests, privateGuests] = await Promise.all([
      this.listGuests(cleanRoomId),
      this.listGuests(privateRoom.id),
    ]);

    return {
      oldRoomId: cleanRoomId,
      newRoomId: privateRoom.id,
      newChannelName: privateRoom.channelName,
      cohostId: cleanCohostId,
      cohostName: cohost.name,
      cohostAvatar: cohost.avatarUrl ?? null,
      callerId: cleanCallerId,
      callerName: caller.name,
      callerAvatar: caller.avatarUrl ?? null,
      callRate,
      keepStage,
      charge,
      oldRoomGuests,
      privateGuests,
    };
  }

  async findRandomCallCandidates(callerId: string) {
    const cleanCallerId = assertLiveObjectId(callerId, 'userId');
    const [caller, wallet, privateCallRooms] = await Promise.all([
      this.prisma.user.findUnique({
        where: { id: cleanCallerId },
        select: { id: true, name: true, avatarUrl: true, gender: true },
      }),
      this.prisma.wallet.findUnique({
        where: { userId: cleanCallerId },
        select: { diamonds: true },
      }),
      this.prisma.liveRoom.findMany({
        where: { status: 'LIVE', privateCallUserId: { not: null } },
        select: { hostId: true, privateCallUserId: true },
      }),
    ]);
    if (!caller) throw new NotFoundError('User not found');

    const busyIds = new Set<string>([cleanCallerId]);
    for (const r of privateCallRooms) {
      busyIds.add(r.hostId);
      if (r.privateCallUserId) busyIds.add(r.privateCallUserId);
    }

    const g = (caller.gender ?? '').trim().toLowerCase();
    const targetGender = g === 'male' ? 'Female' : g === 'female' ? 'Male' : null;

    const users = await this.prisma.user.findMany({
      where: {
        id: { notIn: Array.from(busyIds) },
        ...(targetGender ? { gender: targetGender } : {}),
      },
      select: {
        id: true,
        name: true,
        avatarUrl: true,
        callCoinsPerMinute: true,
        isOnline: true,
      },
      take: 100,
    });

    return {
      caller: {
        id: caller.id,
        name: caller.name,
        avatarUrl: caller.avatarUrl ?? null,
        diamonds: wallet?.diamonds ?? 0,
      },
      candidates: users.map((u) => ({
        id: u.id,
        name: u.name,
        avatarUrl: u.avatarUrl ?? null,
        callRate: (u.callCoinsPerMinute ?? 0) > 0 ? u.callCoinsPerMinute! : 60,
        isOnline: u.isOnline,
      })),
    };
  }

  async createRandomCallRoom(receiverId: string, callerId: string) {
    const cleanReceiverId = assertLiveObjectId(receiverId, 'receiverId');
    const cleanCallerId = assertLiveObjectId(callerId, 'callerId');

    const [receiver, caller] = await Promise.all([
      this.prisma.user.findUnique({
        where: { id: cleanReceiverId },
        select: {
          id: true,
          name: true,
          avatarUrl: true,
          countryFlag: true,
          callCoinsPerMinute: true,
        },
      }),
      this.prisma.user.findUnique({
        where: { id: cleanCallerId },
        select: { id: true, name: true, avatarUrl: true },
      }),
    ]);
    if (!receiver || !caller) throw new NotFoundError('User not found');

    const callRate =
      (receiver.callCoinsPerMinute ?? 0) > 0 ? receiver.callCoinsPerMinute! : 60;
    const channelName = `tuki_rc_${cleanReceiverId.slice(-6)}_${Date.now()}`;

    const created = await this.prisma.$transaction(async (tx) => {
      // Remove receiver/caller from any stage seats they currently occupy.
      const seats = await tx.multiGuestRequest.findMany({
        where: { userId: { in: [cleanReceiverId, cleanCallerId] }, status: 'APPROVED' },
        select: { roomId: true, kind: true, userId: true },
      });
      for (const s of seats) {
        if (s.kind === 'PK') {
          await tx.pkBattle.updateMany({
            where: { roomId: s.roomId, status: { in: ['ACTIVE', 'INVITED'] } },
            data: { status: 'ENDED', endReason: 'opponent_left', endedAt: new Date() },
          });
          await tx.liveRoom.updateMany({
            where: { id: s.roomId },
            data: { isPkActive: false, pkMode: false, activePkId: null },
          });
        }
      }
      await tx.multiGuestRequest.deleteMany({
        where: { userId: { in: [cleanReceiverId, cleanCallerId] } },
      });
      // Keep any active public live room visible (showing story loop) while in the random call.
      const existingPublic = await tx.liveRoom.findFirst({
        where: {
          hostId: cleanReceiverId,
          status: 'LIVE',
          privateCallUserId: null,
          OR: [
            { channelName: { startsWith: 'tuki_live_' } },
            { channelName: { startsWith: 'tuki_party_' } },
          ],
        },
        select: { id: true },
      });
      if (existingPublic) {
        await tx.liveRoom.update({
          where: { id: existingPublic.id },
          data: { privateCallUserId: cleanCallerId },
        });
      }

      const room = await tx.liveRoom.create({
        data: {
          hostId: cleanReceiverId,
          channelName,
          mode: 'live',
          status: 'LIVE',
          countryFlag: receiver.countryFlag || '🇧🇩',
          coinsPerMinute: callRate,
          privateCallUserId: cleanCallerId,
          viewerCount: 1,
        },
      });
      await tx.multiGuestRequest.create({
        data: {
          roomId: room.id,
          userId: cleanCallerId,
          status: 'APPROVED',
          kind: 'SINGLE',
          seatIndex: 0,
          paidUntil: null,
        },
      });
      return { room, pausedPublicRoomId: existingPublic?.id ?? null };
    });

    const charge = await chargeGuestMinute(this.prisma, created.room.id, cleanCallerId);
    if (charge.status === 'insufficient') {
      await this.prisma.multiGuestRequest.deleteMany({ where: { roomId: created.room.id } });
      await this.prisma.liveRoom.delete({ where: { id: created.room.id } }).catch(() => undefined);
      if (created.pausedPublicRoomId) {
        await this.prisma.liveRoom
          .update({ where: { id: created.pausedPublicRoomId }, data: { privateCallUserId: null } })
          .catch(() => undefined);
      }
      throw new BadRequestError(
        'Insufficient diamonds for this call',
        ErrorCodes.INSUFFICIENT_BALANCE,
        { required: charge.ratePerMinute, balance: charge.balance, userId: cleanCallerId },
      );
    }

    await this.prisma.user.updateMany({
      where: { id: cleanCallerId, role: 'USER' },
      data: { role: 'HOST' },
    });

    const guests = await this.listGuests(created.room.id);

    return {
      roomId: created.room.id,
      channelName: created.room.channelName,
      receiverId: cleanReceiverId,
      receiverName: receiver.name,
      receiverAvatar: receiver.avatarUrl ?? null,
      callerId: cleanCallerId,
      callerName: caller.name,
      callerAvatar: caller.avatarUrl ?? null,
      callRate,
      charge,
      guests,
      pausedPublicRoomId: created.pausedPublicRoomId,
    };
  }

  async getTopFanForHost(hostId: string) {
    const cleanHostId = assertLiveObjectId(hostId, 'hostId');
    const grouped = await this.prisma.giftTransaction.groupBy({
      by: ['senderId'],
      where: { recipientId: cleanHostId },
      _sum: { totalCoins: true },
      orderBy: { _sum: { totalCoins: 'desc' } },
      take: 1,
    });
    const top = grouped[0];
    const totalDiamonds = top?._sum.totalCoins ?? 0;
    if (!top || totalDiamonds <= 0) return null;
    const user = await this.prisma.user.findUnique({
      where: { id: top.senderId },
      select: { id: true, name: true, avatarUrl: true },
    });
    if (!user) return null;
    return {
      userId: user.id,
      name: user.name,
      avatarUrl: user.avatarUrl ?? null,
      totalDiamonds,
    };
  }
}

function mapLiveComment(row: {
  id: string;
  roomId: string;
  userId: string;
  userName: string;
  userAvatar: string | null;
  userLevel: number;
  isVip: boolean;
  message: string;
  createdAt: Date;
}): LiveCommentEntity {
  return {
    id: row.id,
    roomId: row.roomId,
    userId: row.userId,
    userName: row.userName,
    userAvatar: row.userAvatar,
    userLevel: row.userLevel,
    isVip: row.isVip,
    message: row.message,
    createdAt: row.createdAt.toISOString(),
  };
}
