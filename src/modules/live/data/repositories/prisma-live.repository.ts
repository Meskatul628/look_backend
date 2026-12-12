import crypto from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import { ForbiddenError, NotFoundError } from '@core/errors/app-error';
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
        // Hosts in a private call are busy: keep them off the list.
        OR: [{ privateCallUserId: null }, { privateCallUserId: { isSet: false } }],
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
        avatarUrl: true,
        countryFlag: true,
        callCoinsPerMinute: true,
      },
    });
    if (!host) throw new NotFoundError('Host user not found');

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
    if (
      existing.privateCallUserId &&
      existing.privateCallUserId !== cleanUserId &&
      existing.hostId !== cleanUserId
    ) {
      throw new ForbiddenError('The host is in a private call right now');
    }

    // One row per person watching, so opening the live twice (REST and
    // socket) never counts someone twice. The host is not a viewer.
    if (existing.hostId !== cleanUserId) {
      await this.prisma.liveViewer.upsert({
        where: { roomId_userId: { roomId: cleanRoomId, userId: cleanUserId } },
        update: {},
        create: { roomId: cleanRoomId, userId: cleanUserId },
      });
    }
    const viewerCount = await this.prisma.liveViewer.count({ where: { roomId: cleanRoomId } });
    const updated = await this.prisma.liveRoom.update({
      where: { id: cleanRoomId },
      data: { viewerCount },
    });

    const [host, follow, pkBattle] = await Promise.all([
      this.prisma.user.findUnique({
        where: { id: updated.hostId },
        select: { id: true, name: true, avatarUrl: true },
      }),
      this.prisma.userFollow.findFirst({
        where: { followerId: cleanUserId, followingId: updated.hostId },
        select: { id: true },
      }),
      updated.activePkId
        ? this.prisma.pkBattle.findUnique({ where: { id: updated.activePkId } })
        : Promise.resolve(null),
    ]);

    return mapLiveRoom(updated, {
      hostName: host?.name,
      hostAvatar: host?.avatarUrl ?? null,
      isFollowing: Boolean(follow),
      pkBattle,
    });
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

  async endRoom(hostId: string, roomId: string): Promise<{ ended: boolean }> {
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

    return { ended: true };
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
      select: { id: true, displayId: true, name: true, avatarUrl: true, level: true },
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
              level: u.level,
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
      select: { id: true, name: true, level: true, vipTier: true, avatarUrl: true },
    });
    if (!user) throw new NotFoundError('User not found');
    return {
      userId: user.id,
      userName: user.name,
      userAvatar: user.avatarUrl ?? null,
      userLevel: user.level,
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
