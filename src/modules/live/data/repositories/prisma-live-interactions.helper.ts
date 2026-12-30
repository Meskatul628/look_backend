import { publicUserLevel } from '@core/utils/public-user-level';
import crypto from 'node:crypto';
import { LiveRoom, PkBattle, PrismaClient } from '@prisma/client';
import { EconomyConstants, splitHostAndAdminShare } from '@core/constants/economy';
import { ErrorCodes } from '@core/constants/error-codes';
import { BadRequestError, ForbiddenError, NotFoundError } from '@core/errors/app-error';
import { OBJECT_ID_REGEX } from '@core/validators/common.validator';
import { creditAdminShare } from '../../../wallet/data/repositories/admin-commission.helper';
import { LiveGuestsState, LiveRoomEntity } from '../../domain/entities/live.entity';
import { StartPrivateCallRecord } from '../../domain/repositories/live.repository';
import { GuestChargeResult, chargeGuestMinute } from './prisma-live-billing.helper';

/** Live Now guest seats (a party can have up to 15). */
export const DEFAULT_GUEST_SEATS = 4;
export const MAX_PARTY_SEATS = 15;

export function agoraUidFromUserId(userId: string): number {
  const hex = userId.replace(/[^a-fA-F0-9]/g, '').slice(-7);
  const parsed = Number.parseInt(hex || '1', 16);
  return (parsed % 2000000000) + 1;
}

export function assertLiveObjectId(id: string, label: string): string {
  const trimmed = id.trim();
  if (!OBJECT_ID_REGEX.test(trimmed)) {
    throw new BadRequestError(`Invalid ${label}`);
  }
  return trimmed;
}

export function mapLiveRoom(
  room: LiveRoom,
  options?: {
    hostName?: string;
    hostAvatar?: string | null;
    hostLevel?: number;
    hostBeans?: number;
    isFollowing?: boolean;
    pkBattle?: PkBattle | null;
  },
): LiveRoomEntity {
  return {
    id: room.id,
    hostId: room.hostId,
    hostAgoraUid: agoraUidFromUserId(room.hostId),
    hostName: options?.hostName,
    hostAvatar: options?.hostAvatar ?? null,
    hostLevel: options?.hostLevel,
    hostBeans: options?.hostBeans,
    channelName: room.channelName,
    title: room.title,
    mode: room.mode,
    status: room.status,
    countryFlag: room.countryFlag,
    coinsPerMinute: room.coinsPerMinute,
    viewerCount: room.viewerCount,
    heartCount: room.heartCount,
    isPkActive: room.isPkActive,
    pkMode: room.pkMode === true || room.isPkActive,
    maxSeats: room.maxSeats ?? DEFAULT_GUEST_SEATS,
    isPrivateCall: !!room.privateCallUserId,
    privateCallUserId: room.privateCallUserId ?? null,
    isFollowing: options?.isFollowing,
    pkBattle: options?.pkBattle
      ? {
          id: options.pkBattle.id,
          hostAId: options.pkBattle.hostAId,
          hostBId: options.pkBattle.hostBId,
          hostAPoints: options.pkBattle.hostAPoints,
          hostBPoints: options.pkBattle.hostBPoints,
          status: options.pkBattle.status,
          startedAt: options.pkBattle.startedAt.toISOString(),
          endsAt: options.pkBattle.endsAt.toISOString(),
          serverNow: new Date().toISOString(),
        }
      : null,
  };
}

export async function toggleRoomPkBattle(
  prisma: PrismaClient,
  hostId: string,
  roomId: string,
  opponentHostId?: string,
) {
  const cleanHostId = assertLiveObjectId(hostId, 'hostId');
  const cleanRoomId = assertLiveObjectId(roomId, 'roomId');

  const room = await prisma.liveRoom.findUnique({ where: { id: cleanRoomId } });
  if (!room) throw new NotFoundError('Live room not found');
  if (room.hostId !== cleanHostId) {
    throw new ForbiddenError('Only the room host can control PK battle');
  }
  if (room.status !== 'LIVE') {
    throw new BadRequestError('Live room is not active');
  }

  if (room.isPkActive) {
    if (room.activePkId) {
      await prisma.pkBattle.update({
        where: { id: room.activePkId },
        data: { status: 'ENDED' },
      });
    }
    await prisma.liveRoom.update({
      where: { id: room.id },
      data: { isPkActive: false, activePkId: null },
    });
    return { isPkActive: false, pkBattle: null };
  }

  let resolvedOpponentId = opponentHostId?.trim();
  if (resolvedOpponentId) {
    assertLiveObjectId(resolvedOpponentId, 'opponentHostId');
    const opp = await prisma.user.findUnique({
      where: { id: resolvedOpponentId },
      select: { id: true },
    });
    if (!opp) throw new NotFoundError('Opponent host not found');
  } else {
    const candidate = await prisma.user.findFirst({
      where: { id: { not: cleanHostId } },
      select: { id: true },
    });
    resolvedOpponentId = candidate?.id ?? cleanHostId;
  }

  const pkBattle = await prisma.pkBattle.create({
    data: {
      roomId: room.id,
      hostAId: cleanHostId,
      hostBId: resolvedOpponentId,
      hostAPoints: 0,
      hostBPoints: 0,
      status: 'ACTIVE',
      endsAt: new Date(Date.now() + 5 * 60 * 1000),
    },
  });

  await prisma.liveRoom.update({
    where: { id: room.id },
    data: { isPkActive: true, activePkId: pkBattle.id },
  });

  return {
    isPkActive: true,
    pkBattle: {
      id: pkBattle.id,
      hostAId: pkBattle.hostAId,
      hostBId: pkBattle.hostBId,
      hostAPoints: pkBattle.hostAPoints,
      hostBPoints: pkBattle.hostBPoints,
      status: pkBattle.status,
      endsAt: pkBattle.endsAt.toISOString(),
    },
  };
}

export async function requestRoomMultiGuest(
  prisma: PrismaClient,
  userId: string,
  roomId: string,
  kind: 'MULTI' | 'SINGLE' = 'MULTI',
) {
  const cleanUserId = assertLiveObjectId(userId, 'userId');
  const cleanRoomId = assertLiveObjectId(roomId, 'roomId');

  const room = await prisma.liveRoom.findUnique({ where: { id: cleanRoomId } });
  if (!room) throw new NotFoundError('Live room not found');
  if (room.status !== 'LIVE') throw new BadRequestError('Live room has ended');
  if (room.hostId === cleanUserId) {
    throw new BadRequestError('You are the host of this live');
  }
  if (room.privateCallUserId) {
    throw new BadRequestError('The host is in a private call right now');
  }
  if (kind === 'MULTI') {
    if (room.isPkActive || room.pkMode === true) {
      throw new BadRequestError('A PK battle is running. Try again after it ends.');
    }
    const requester = await prisma.user.findUnique({
      where: { id: cleanUserId },
      select: { level: true },
    });
    if ((requester?.level ?? 0) < 6) {
      throw new BadRequestError('Level 6 or above is required to join or request Multi Call / Party.');
    }
  }
  // Only a private call is paid; joining Live Now as a guest is free.
  const rate = kind === 'SINGLE' ? Math.max(0, room.coinsPerMinute) : 0;
  if (rate > 0) {
    const wallet = await prisma.wallet.findUnique({ where: { userId: cleanUserId } });
    const balance = wallet?.diamonds ?? 0;
    if (balance < rate) {
      throw new BadRequestError(
        `You need at least ${rate} diamonds for a private call`,
        ErrorCodes.INSUFFICIENT_BALANCE,
        { required: rate, balance },
      );
    }
  }

  const reqRow = await prisma.multiGuestRequest.upsert({
    where: { roomId_userId: { roomId: cleanRoomId, userId: cleanUserId } },
    update: { status: 'PENDING', seatIndex: null, kind },
    create: { roomId: cleanRoomId, userId: cleanUserId, status: 'PENDING', kind },
  });

  return {
    requestId: reqRow.id,
    status: reqRow.status,
  };
}

export async function cancelRoomMultiGuest(prisma: PrismaClient, userId: string, roomId: string) {
  const cleanUserId = assertLiveObjectId(userId, 'userId');
  const cleanRoomId = assertLiveObjectId(roomId, 'roomId');

  await prisma.multiGuestRequest.deleteMany({
    where: { roomId: cleanRoomId, userId: cleanUserId },
  });

  return { cancelled: true };
}

export async function listRoomGuests(
  prisma: PrismaClient,
  roomId: string,
): Promise<LiveGuestsState> {
  const cleanRoomId = assertLiveObjectId(roomId, 'roomId');
  const seatRoom = await Promise.resolve()
    .then(() =>
      prisma.liveRoom.findUnique({ where: { id: cleanRoomId }, select: { maxSeats: true } }),
    )
    .catch(() => null);
  const maxSeats = seatRoom?.maxSeats ?? DEFAULT_GUEST_SEATS;
  const rows = await prisma.multiGuestRequest.findMany({
    where: { roomId: cleanRoomId, status: { in: ['PENDING', 'APPROVED'] } },
    orderBy: [{ seatIndex: 'asc' }, { createdAt: 'asc' }],
  });

  const userIds = [...new Set(rows.map((r) => r.userId))];
  const users =
    userIds.length > 0
      ? await prisma.user.findMany({
          where: { id: { in: userIds } },
          select: {
            id: true,
            name: true,
            avatarUrl: true,
            countryFlag: true,
            level: true,
            wallet: { select: { diamonds: true, beans: true } },
            callCoinsPerMinute: true,
          },
        })
      : [];
  const userMap = new Map(users.map((u) => [u.id, u]));

  const mapped = rows.map((r) => {
    const u = userMap.get(r.userId);
    return {
      requestId: r.id,
      roomId: r.roomId,
      userId: r.userId,
      agoraUid: agoraUidFromUserId(r.userId),
      name: u?.name ?? 'User',
      avatarUrl: u?.avatarUrl ?? null,
      countryFlag: u?.countryFlag ?? null,
      level: publicUserLevel(u),
      status: r.status,
      kind: r.kind ?? 'MULTI',
      seatIndex: r.seatIndex,
      callRate: u?.callCoinsPerMinute ?? null,
      beans: u?.wallet?.beans ?? 0,
    };
  });

  const activeGuests = mapped.filter((m) => m.status === 'APPROVED').slice(0, maxSeats);
  return {
    requests: mapped.filter((m) => m.status === 'PENDING'),
    activeGuests,
    maxSeats,
    beans: await liveBeansOnCamera(
      prisma,
      cleanRoomId,
      activeGuests.map((g) => g.userId),
    ),
  };
}

/**
 * Beans the host and the guests got from gifts in this live, by user id
 * (shown on their video tiles). Best effort: an error gives an empty map.
 */
export async function liveBeansOnCamera(
  prisma: PrismaClient,
  roomId: string,
  guestIds: string[],
): Promise<Record<string, number>> {
  try {
    const room = await prisma.liveRoom.findUnique({
      where: { id: roomId },
      select: { hostId: true },
    });
    const ids = [...new Set([...(room?.hostId ? [room.hostId] : []), ...guestIds])];
    if (ids.length === 0) return {};
    const rows = await prisma.giftTransaction.groupBy({
      by: ['recipientId'],
      where: { contextType: 'LIVE_ROOM', contextId: roomId, recipientId: { in: ids } },
      _sum: { beansEarned: true },
    });
    const out: Record<string, number> = {};
    for (const id of ids) out[id] = 0;
    for (const r of rows) out[r.recipientId] = r._sum.beansEarned ?? 0;
    return out;
  } catch {
    return {};
  }
}

export async function approveRoomGuest(
  prisma: PrismaClient,
  hostId: string,
  roomId: string,
  targetUserId: string,
): Promise<LiveGuestsState & { charge?: GuestChargeResult }> {
  const cleanHostId = assertLiveObjectId(hostId, 'hostId');
  const cleanRoomId = assertLiveObjectId(roomId, 'roomId');
  const cleanTargetId = assertLiveObjectId(targetUserId, 'userId');

  const room = await prisma.liveRoom.findUnique({ where: { id: cleanRoomId } });
  if (!room) throw new NotFoundError('Live room not found');
  if (room.hostId !== cleanHostId) {
    throw new ForbiddenError('Only the host can accept call requests');
  }
  if (room.status !== 'LIVE') throw new BadRequestError('Live room has ended');
  if (room.privateCallUserId && room.privateCallUserId !== cleanTargetId) {
    throw new BadRequestError('End the private call before accepting someone else');
  }

  const request = await prisma.multiGuestRequest.findUnique({
    where: { roomId_userId: { roomId: cleanRoomId, userId: cleanTargetId } },
  });
  const isSingle = request?.kind === 'SINGLE';

  const approved = await prisma.multiGuestRequest.findMany({
    where: { roomId: cleanRoomId, status: 'APPROVED' },
    select: { userId: true, seatIndex: true },
  });

  const alreadyApproved = approved.some((g) => g.userId === cleanTargetId);
  const seats = room.maxSeats ?? DEFAULT_GUEST_SEATS;
  if (!isSingle && !alreadyApproved && approved.length >= seats) {
    throw new BadRequestError(`All ${seats} seats are taken`);
  }

  if (alreadyApproved) return listRoomGuests(prisma, cleanRoomId);

  const usedSeats = new Set(
    approved.map((g) => g.seatIndex).filter((s): s is number => s !== null),
  );
  const freeSeat = isSingle
    ? 0
    : (Array.from({ length: seats }, (_, i) => i).find((s) => !usedSeats.has(s)) ??
      approved.length);

  await prisma.multiGuestRequest.upsert({
    where: { roomId_userId: { roomId: cleanRoomId, userId: cleanTargetId } },
    update: { status: 'APPROVED', seatIndex: freeSeat, paidUntil: null },
    create: {
      roomId: cleanRoomId,
      userId: cleanTargetId,
      status: 'APPROVED',
      kind: 'MULTI',
      seatIndex: freeSeat,
      paidUntil: null,
    },
  });

  // A private call pays its first minute when the host accepts. Live Now
  // guests (multi call) are free: nobody earns from them.
  const charge = isSingle ? await chargeGuestMinute(prisma, cleanRoomId, cleanTargetId) : undefined;
  if (charge?.status === 'insufficient') {
    await prisma.multiGuestRequest.deleteMany({
      where: { roomId: cleanRoomId, userId: cleanTargetId },
    });
    throw new BadRequestError(
      'This user does not have enough diamonds to join',
      ErrorCodes.INSUFFICIENT_BALANCE,
      { required: charge.ratePerMinute, balance: charge.balance, userId: cleanTargetId },
    );
  }

  if (isSingle) {
    const now = new Date();
    // Private call: end any PK / group call and keep only the host and caller.
    await prisma.pkBattle.updateMany({
      where: { roomId: cleanRoomId, status: { in: ['ACTIVE', 'INVITED'] } },
      data: { status: 'ENDED', endReason: 'private_call', endedAt: now },
    });
    await prisma.multiGuestRequest.deleteMany({
      where: {
        roomId: cleanRoomId,
        userId: { not: cleanTargetId },
      },
    });
    await prisma.liveRoom.update({
      where: { id: cleanRoomId },
      data: {
        privateCallUserId: cleanTargetId,
        isPkActive: false,
        pkMode: false,
        activePkId: null,
      },
    });
  }

  // A caller the host accepts goes on camera, so they become a host too
  // (same rule as starting Live Now or Party).
  await prisma.user.updateMany({
    where: { id: cleanTargetId, role: 'USER' },
    data: { role: 'HOST' },
  });
  return {
    ...(await listRoomGuests(prisma, cleanRoomId)),
    ...(charge ? { charge } : {}),
    ...(isSingle
      ? {
          privateCall: {
            active: true,
            userId: cleanTargetId,
            isPk: false,
            keepStage: false,
          },
        }
      : {}),
  };
}

export async function rejectRoomGuest(
  prisma: PrismaClient,
  hostId: string,
  roomId: string,
  targetUserId: string,
): Promise<LiveGuestsState> {
  const cleanHostId = assertLiveObjectId(hostId, 'hostId');
  const cleanRoomId = assertLiveObjectId(roomId, 'roomId');
  const cleanTargetId = assertLiveObjectId(targetUserId, 'userId');

  const room = await prisma.liveRoom.findUnique({ where: { id: cleanRoomId } });
  if (!room) throw new NotFoundError('Live room not found');
  if (room.hostId !== cleanHostId) {
    throw new ForbiddenError('Only the host can reject call requests');
  }

  await prisma.multiGuestRequest.deleteMany({
    where: { roomId: cleanRoomId, userId: cleanTargetId, status: 'PENDING' },
  });

  return listRoomGuests(prisma, cleanRoomId);
}

export async function removeRoomGuest(
  prisma: PrismaClient,
  actorUserId: string,
  roomId: string,
  targetUserId: string,
): Promise<LiveGuestsState> {
  const cleanActorId = assertLiveObjectId(actorUserId, 'actorUserId');
  const cleanRoomId = assertLiveObjectId(roomId, 'roomId');
  const cleanTargetId = assertLiveObjectId(targetUserId, 'userId');

  const room = await prisma.liveRoom.findUnique({ where: { id: cleanRoomId } });
  if (!room) throw new NotFoundError('Live room not found');
  if (room.hostId !== cleanActorId && cleanActorId !== cleanTargetId) {
    throw new ForbiddenError('Not authorized to remove this guest');
  }

  await prisma.multiGuestRequest.deleteMany({
    where: { roomId: cleanRoomId, userId: cleanTargetId },
  });

  if (room.privateCallUserId === cleanTargetId) {
    await prisma.liveRoom.update({
      where: { id: cleanRoomId },
      data: { privateCallUserId: null },
    });
    return {
      ...(await listRoomGuests(prisma, cleanRoomId)),
      privateCall: {
        active: false,
        userId: cleanTargetId,
        isPk: false,
        keepStage: false,
      },
    };
  }

  return listRoomGuests(prisma, cleanRoomId);
}

export async function startRoomPrivateCall(
  prisma: PrismaClient,
  userId: string,
  roomId: string,
): Promise<StartPrivateCallRecord> {
  const cleanUserId = assertLiveObjectId(userId, 'userId');
  const cleanRoomId = assertLiveObjectId(roomId, 'roomId');

  return prisma.$transaction(async (tx) => {
    const room = await tx.liveRoom.findUnique({ where: { id: cleanRoomId } });
    if (!room) throw new NotFoundError('Live room not found');
    if (room.status !== 'LIVE') throw new BadRequestError('Live room has ended');
    if (room.hostId === cleanUserId) {
      throw new BadRequestError('Host cannot start a private call with themselves');
    }

    const caller = await tx.user.findUnique({
      where: { id: cleanUserId },
      include: { wallet: true },
    });
    if (!caller) throw new NotFoundError('Caller not found');

    const fee = Math.max(0, room.coinsPerMinute);
    const currentDiamonds = caller.wallet?.diamonds ?? 0;
    if (fee > 0 && currentDiamonds < fee) {
      throw new BadRequestError(
        `Insufficient diamond balance for ${fee}/min private call`,
        ErrorCodes.INSUFFICIENT_BALANCE,
      );
    }

    let remainingDiamonds = currentDiamonds;
    const level = caller.level;
    const callId = `call_${crypto.randomBytes(6).toString('hex')}`;
    const callChannelName = `tuki_call_${room.id}_${cleanUserId}`;

    if (fee > 0) {
      const updatedCaller = await tx.wallet.update({
        where: { userId: cleanUserId },
        data: { diamonds: { decrement: fee } },
      });
      remainingDiamonds = updatedCaller.diamonds;

      // Track consumption history only; user level changes strictly on top-ups.
      await tx.user.update({
        where: { id: cleanUserId },
        data: { historicalConsumption: { increment: fee } },
      });

      const { hostBeans: beansEarned, adminShare } = splitHostAndAdminShare(
        fee,
        EconomyConstants.CALL_RECEIVER_SHARE_PERCENT,
      );
      const updatedHost = await tx.wallet.upsert({
        where: { userId: room.hostId },
        update: { beans: { increment: beansEarned } },
        create: { userId: room.hostId, diamonds: 0, beans: beansEarned },
      });

      await tx.walletTransaction.createMany({
        data: [
          {
            userId: cleanUserId,
            currency: 'DIAMONDS',
            type: 'CALL_SPENT',
            amount: -fee,
            balanceAfter: updatedCaller.diamonds,
            referenceId: callId,
            note: `Private 1-on-1 call in room ${room.id}`,
          },
          {
            userId: room.hostId,
            currency: 'BEANS',
            type: 'CALL_EARNED',
            amount: beansEarned,
            balanceAfter: updatedHost.beans,
            referenceId: callId,
            note: `Private 1-on-1 call earnings`,
          },
        ],
      });

      await creditAdminShare(
        tx,
        adminShare,
        callId,
        `Admin 50% share from private call in room ${room.id}`,
      );
    }

    return {
      room: mapLiveRoom(room),
      callId,
      callChannelName,
      coinsPerMinute: room.coinsPerMinute,
      remainingDiamonds,
      level,
      levelUp: level > caller.level,
    };
  });
}
