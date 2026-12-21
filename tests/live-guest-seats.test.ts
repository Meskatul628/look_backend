import { Prisma } from '@prisma/client';
import { describe, expect, it, vi } from 'vitest';
import { MockLiveTokenProvider } from '@core/providers/mock-token.provider';
import { SocketEvents } from '@core/socket/socket-events';
import {
  LiveGuestEntity,
  LiveGuestsState,
  LiveRoomEntity,
} from '@modules/live/domain/entities/live.entity';
import { ILiveRepository } from '@modules/live/domain/repositories/live.repository';
import { LiveService } from '@modules/live/domain/services/live.service';

const hostId = '6b0bc4a172aae9e26c3700e1';
const guestId = '6b0bc4a172aae9e26c3700e2';
const viewerId = '6b0bc4a172aae9e26c3700e3';
const roomId = '6b0bc4a172aae9e26c3700f1';

const room: LiveRoomEntity = {
  id: roomId,
  hostId,
  channelName: 'tuki_live_test',
  title: 'Test',
  mode: 'live',
  status: 'LIVE',
  countryFlag: '🇧🇩',
  coinsPerMinute: 60,
  viewerCount: 3,
  heartCount: 0,
  isPkActive: false,
};

function guest(userId: string, status: 'PENDING' | 'APPROVED'): LiveGuestEntity {
  return {
    requestId: `req-${userId}`,
    roomId,
    userId,
    agoraUid: 1,
    name: 'Guest',
    avatarUrl: null,
    level: 1,
    status,
    seatIndex: status === 'APPROVED' ? 0 : null,
  };
}

function makeService(state: LiveGuestsState) {
  const removeMultiGuest = vi.fn().mockResolvedValue({ requests: [], activeGuests: [] });
  const repo = {
    getRoomById: vi.fn().mockResolvedValue(room),
    listGuests: vi.fn().mockResolvedValue(state),
    leaveRoom: vi.fn().mockResolvedValue({ left: true, viewerCount: 2 }),
    removeMultiGuest,
  } as unknown as ILiveRepository;
  const emitToRoom = vi.fn();
  const publisher = {
    emitToUser: vi.fn(),
    emitToUsers: vi.fn(),
    broadcast: vi.fn(),
    emitToRoom,
  };
  const service = new LiveService(repo, new MockLiveTokenProvider(), publisher);
  return { service, removeMultiGuest, emitToRoom };
}

describe('Live rooms list updates', () => {
  it('tells every client when a live starts and ends', async () => {
    const broadcast = vi.fn();
    const repo = {
      createRoom: vi.fn().mockResolvedValue(room),
      endRoom: vi.fn().mockResolvedValue({ ended: true }),
    } as unknown as ILiveRepository;
    const service = new LiveService(repo, new MockLiveTokenProvider(), {
      emitToUser: vi.fn(),
      emitToUsers: vi.fn(),
      emitToRoom: vi.fn(),
      broadcast,
    });

    await service.createRoom(hostId, 'live');
    await service.endRoom(hostId, roomId);

    expect(broadcast).toHaveBeenNthCalledWith(1, SocketEvents.LIVE_ROOMS_UPDATED, {
      roomId,
      hostId,
      status: 'LIVE',
    });
    expect(broadcast).toHaveBeenNthCalledWith(2, SocketEvents.LIVE_ROOMS_UPDATED, {
      roomId,
      hostId,
      status: 'ENDED',
    });
  });
});

describe('Live Now guest seats', () => {
  it('issues a publisher token to the host and to approved guests only', async () => {
    const { service } = makeService({
      requests: [guest(viewerId, 'PENDING')],
      activeGuests: [guest(guestId, 'APPROVED')],
    });

    await expect(service.getToken(roomId, 'publisher', hostId)).resolves.toMatchObject({
      channelName: room.channelName,
    });
    await expect(service.getToken(roomId, 'publisher', guestId)).resolves.toMatchObject({
      channelName: room.channelName,
    });
    await expect(service.getToken(roomId, 'publisher', viewerId)).rejects.toMatchObject({
      statusCode: 403,
    });
    // Anyone may still watch.
    await expect(service.getToken(roomId, 'subscriber', viewerId)).resolves.toMatchObject({
      channelName: room.channelName,
    });
  });

  it('frees the seat of a guest who leaves the room and tells the room', async () => {
    const { service, removeMultiGuest, emitToRoom } = makeService({
      requests: [],
      activeGuests: [guest(guestId, 'APPROVED')],
    });

    await service.leaveRoom(guestId, roomId);

    expect(removeMultiGuest).toHaveBeenCalledWith(guestId, roomId, guestId);
    expect(emitToRoom).toHaveBeenCalledWith(
      `live:${roomId}`,
      SocketEvents.LIVE_MULTI_GUEST_UPDATE,
      expect.objectContaining({ userId: guestId, action: 'left' }),
    );
  });

  it('does not touch seats when a plain viewer leaves', async () => {
    const { service, removeMultiGuest } = makeService({
      requests: [],
      activeGuests: [guest(guestId, 'APPROVED')],
    });

    await service.leaveRoom(viewerId, roomId);

    expect(removeMultiGuest).not.toHaveBeenCalled();
  });
});

function billingPrisma(opts: { rate: number; guestDiamonds: number; kind?: string }) {
  const state = {
    seat: {
      id: 'seat-1',
      roomId,
      userId: guestId,
      status: 'APPROVED',
      paidUntil: null as Date | null,
    },
    guestDiamonds: opts.guestDiamonds,
    hostBeans: 0,
  };
  const walletUpdateMany = vi.fn(async ({ where, data }) => {
    if (where.userId !== guestId || state.guestDiamonds < where.diamonds.gte) {
      return { count: 0 };
    }
    state.guestDiamonds -= data.diamonds.decrement;
    return { count: 1 };
  });
  const walletUpsert = vi.fn(async ({ update }) => {
    state.hostBeans += update.beans.increment;
    return { beans: state.hostBeans };
  });
  const txCreateMany = vi.fn().mockResolvedValue({ count: 2 });
  const userUpdateMany = vi.fn().mockResolvedValue({ count: 1 });
  const deleteMany = vi.fn().mockResolvedValue({ count: 1 });
  const roomUpdate = vi.fn().mockResolvedValue({});
  const client = {
    liveRoom: {
      findUnique: vi
        .fn()
        .mockResolvedValue({ id: roomId, hostId, status: 'LIVE', coinsPerMinute: opts.rate }),
      update: roomUpdate,
    },
    multiGuestRequest: {
      findMany: vi.fn().mockResolvedValue([]),
      upsert: vi.fn().mockResolvedValue({}),
      findUnique: vi.fn(async () => ({ ...state.seat, kind: opts.kind ?? 'MULTI' })),
      updateMany: vi.fn(async ({ data }) => {
        state.seat.paidUntil = data.paidUntil;
        return { count: 1 };
      }),
      update: vi.fn().mockResolvedValue({}),
      deleteMany,
    },
    wallet: {
      updateMany: walletUpdateMany,
      findUnique: vi.fn(async ({ where }) =>
        where.userId === guestId ? { diamonds: state.guestDiamonds } : null,
      ),
      upsert: walletUpsert,
    },
    walletTransaction: { createMany: txCreateMany },
    user: {
      update: vi.fn().mockResolvedValue({}),
      updateMany: userUpdateMany,
      findMany: vi.fn().mockResolvedValue([]),
    },
  };
  const prisma = {
    ...client,
    $transaction: vi.fn(async (fn: (tx: typeof client) => unknown) => fn(client)),
  };
  return { prisma, state, userUpdateMany, deleteMany, txCreateMany, roomUpdate };
}

describe('Accepting a Live Now caller', () => {
  it('lets Live Now guests join for free and promotes them to HOST', async () => {
    const { approveRoomGuest } =
      await import('@modules/live/data/repositories/prisma-live-interactions.helper');
    const { prisma, state, userUpdateMany, txCreateMany } = billingPrisma({
      rate: 60,
      guestDiamonds: 0,
    });

    const res = await approveRoomGuest(
      prisma as unknown as Parameters<typeof approveRoomGuest>[0],
      hostId,
      roomId,
      guestId,
    );

    expect(state.guestDiamonds).toBe(0);
    expect(state.hostBeans).toBe(0);
    expect(txCreateMany).not.toHaveBeenCalled();
    expect('charge' in res).toBe(false);
    expect(userUpdateMany).toHaveBeenCalledWith({
      where: { id: guestId, role: 'USER' },
      data: { role: 'HOST' },
    });
  });

  it('lets anyone ask to join Live Now without diamonds', async () => {
    const { requestRoomMultiGuest } =
      await import('@modules/live/data/repositories/prisma-live-interactions.helper');
    const { prisma } = billingPrisma({ rate: 60, guestDiamonds: 0 });
    await expect(
      requestRoomMultiGuest(
        prisma as unknown as Parameters<typeof requestRoomMultiGuest>[0],
        guestId,
        roomId,
        'MULTI',
      ),
    ).resolves.toBeDefined();
    await expect(
      requestRoomMultiGuest(
        prisma as unknown as Parameters<typeof requestRoomMultiGuest>[0],
        guestId,
        roomId,
        'SINGLE',
      ),
    ).rejects.toMatchObject({ code: 'INSUFFICIENT_BALANCE' });
  });

  it('charges a private call its first minute and pays the host', async () => {
    const { approveRoomGuest } =
      await import('@modules/live/data/repositories/prisma-live-interactions.helper');
    const { prisma, state, userUpdateMany, txCreateMany } = billingPrisma({
      rate: 60,
      guestDiamonds: 100,
      kind: 'SINGLE',
    });

    const res = await approveRoomGuest(
      prisma as unknown as Parameters<typeof approveRoomGuest>[0],
      hostId,
      roomId,
      guestId,
    );

    expect(state.guestDiamonds).toBe(40);
    expect(state.hostBeans).toBe(60);
    expect(res.charge).toMatchObject({
      status: 'charged',
      remainingDiamonds: 40,
      beansEarned: 60,
      lowBalance: true,
    });
    expect(txCreateMany).toHaveBeenCalledTimes(1);
    expect(userUpdateMany).toHaveBeenCalledWith({
      where: { id: guestId, role: 'USER' },
      data: { role: 'HOST' },
    });
  });

  it('refuses a caller who cannot pay the first minute', async () => {
    const { approveRoomGuest } =
      await import('@modules/live/data/repositories/prisma-live-interactions.helper');
    const { prisma, state, deleteMany } = billingPrisma({
      rate: 60,
      guestDiamonds: 30,
      kind: 'SINGLE',
    });

    await expect(
      approveRoomGuest(
        prisma as unknown as Parameters<typeof approveRoomGuest>[0],
        hostId,
        roomId,
        guestId,
      ),
    ).rejects.toMatchObject({ code: 'INSUFFICIENT_BALANCE' });
    expect(state.guestDiamonds).toBe(30);
    expect(deleteMany).toHaveBeenCalled();
  });
});

describe('Per-minute guest billing', () => {
  it('charges due guests and removes those who run out of diamonds', async () => {
    const chargeGuestMinute = vi
      .fn()
      .mockResolvedValueOnce({
        status: 'charged',
        roomId,
        hostId,
        guestId,
        ratePerMinute: 60,
        remainingDiamonds: 40,
        beansEarned: 60,
        hostBeans: 600,
        paidUntil: new Date().toISOString(),
        lowBalance: true,
      })
      .mockResolvedValueOnce({
        status: 'insufficient',
        roomId,
        hostId,
        guestId: viewerId,
        ratePerMinute: 60,
        balance: 10,
      });
    const removeMultiGuest = vi.fn().mockResolvedValue({ requests: [], activeGuests: [] });
    const repo = {
      findDueGuestSeats: vi.fn().mockResolvedValue([
        { roomId, userId: guestId },
        { roomId, userId: viewerId },
      ]),
      chargeGuestMinute,
      removeMultiGuest,
    } as unknown as ILiveRepository;
    const emitToUser = vi.fn();
    const emitToRoom = vi.fn();
    const service = new LiveService(repo, new MockLiveTokenProvider(), {
      emitToUser,
      emitToUsers: vi.fn(),
      emitToRoom,
      broadcast: vi.fn(),
    });

    const res = await service.billDueGuests();

    expect(res).toEqual({ charged: 1, removed: 1 });
    expect(emitToUser).toHaveBeenCalledWith(
      guestId,
      SocketEvents.LIVE_GUEST_BILLING,
      expect.objectContaining({ role: 'guest', remainingDiamonds: 40, lowBalance: true }),
    );
    expect(emitToUser).toHaveBeenCalledWith(
      hostId,
      SocketEvents.LIVE_GUEST_BILLING,
      expect.objectContaining({ role: 'host', beansEarned: 60 }),
    );
    expect(removeMultiGuest).toHaveBeenCalledWith(hostId, roomId, viewerId);
    expect(emitToRoom).toHaveBeenCalledWith(
      `live:${roomId}`,
      SocketEvents.LIVE_MULTI_GUEST_UPDATE,
      expect.objectContaining({ userId: viewerId, reason: 'insufficient_diamonds' }),
    );
  });
});

describe('GET /live/config', () => {
  it('returns the live provider for signed-in users only', async () => {
    const request = (await import('supertest')).default;
    const { createApp } = await import('../src/app');
    const { createContainer } = await import('../src/core/di/container');
    const { signAccessToken } = await import('@core/utils/jwt');
    const app = createApp(createContainer({ prisma: {} as never }));

    const anon = await request(app).get('/api/v1/live/config');
    expect(anon.status).toBe(401);

    const token = signAccessToken({ sub: hostId, role: 'USER', isGuest: false });
    const res = await request(app)
      .get('/api/v1/live/config')
      .set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ provider: 'mock', appId: '', maxGuests: 4 });
  });
});

describe('Live comments over Socket.IO', () => {
  async function setup(addComment?: ReturnType<typeof vi.fn>) {
    const { EventEmitter } = await import('node:events');
    const { registerLiveSocketHandlers } = await import('@core/socket/socket-live.handlers');
    const socket = new EventEmitter() as EventEmitter & {
      join: (r: string) => Promise<void>;
      leave: (r: string) => Promise<void>;
    };
    socket.join = vi.fn().mockResolvedValue(undefined);
    socket.leave = vi.fn().mockResolvedValue(undefined);
    const roomEmit = vi.fn();
    const target: { emit: typeof roomEmit; to: ReturnType<typeof vi.fn> } = {
      emit: roomEmit,
      to: vi.fn(),
    };
    target.to.mockReturnValue(target);
    const io = { to: vi.fn().mockReturnValue(target) };
    const handlers = {
      joinRoom: vi.fn().mockResolvedValue({ viewerCount: 2 }),
      leaveRoom: vi.fn().mockResolvedValue({ viewerCount: 1 }),
      incrementHearts: vi.fn().mockResolvedValue({ totalHearts: 1 }),
      getSenderSummary: vi.fn().mockResolvedValue({
        userId: viewerId,
        userName: 'Riya',
        userAvatar: null,
        userLevel: 3,
        isVip: false,
      }),
      addComment,
    };
    registerLiveSocketHandlers(io as never, socket as never, viewerId, new Set<string>(), handlers);
    const send = (event: string, payload: unknown) =>
      new Promise<{ ok: boolean; data?: Record<string, unknown>; error?: string }>((resolve) =>
        socket.emit(event, payload, resolve),
      );
    return { send, roomEmit, io, target };
  }

  it('only lets people inside the live comment', async () => {
    const { send, roomEmit } = await setup();
    const res = await send(SocketEvents.LIVE_COMMENT, { roomId, message: 'hi' });
    expect(res.ok).toBe(false);
    expect(roomEmit).not.toHaveBeenCalled();
  });

  it('saves the comment with name + avatar and echoes the clientId', async () => {
    const addComment = vi.fn().mockResolvedValue({
      id: 'c1',
      userId: viewerId,
      userName: 'Riya',
      userAvatar: '/uploads/riya.jpg',
      userLevel: 3,
      isVip: false,
      message: 'Wow',
      createdAt: new Date().toISOString(),
    });
    const { send, roomEmit } = await setup(addComment);
    await send(SocketEvents.LIVE_JOIN, { roomId });
    const res = await send(SocketEvents.LIVE_COMMENT, {
      roomId,
      message: 'Wow',
      clientId: 'local-1',
    });

    expect(res.ok).toBe(true);
    expect(addComment).toHaveBeenCalledWith(viewerId, roomId, 'Wow');
    expect(roomEmit).toHaveBeenCalledWith(
      SocketEvents.LIVE_COMMENT_BROADCAST,
      expect.objectContaining({
        id: 'c1',
        roomId,
        userAvatar: '/uploads/riya.jpg',
        clientId: 'local-1',
      }),
    );
  });

  it('keeps private-call comments between the host and the caller', async () => {
    const addComment = vi.fn().mockResolvedValue({
      id: 'c2',
      userId: viewerId,
      userName: 'Riya',
      userAvatar: null,
      userLevel: 3,
      isVip: false,
      message: 'just us',
      createdAt: new Date().toISOString(),
      isPrivate: true,
      visibleTo: [hostId, viewerId],
    });
    const { send, roomEmit, io, target } = await setup(addComment);
    await send(SocketEvents.LIVE_JOIN, { roomId });
    io.to.mockClear();
    roomEmit.mockClear();
    const res = await send(SocketEvents.LIVE_COMMENT, { roomId, message: 'just us' });

    expect(res.ok).toBe(true);
    expect(io.to).toHaveBeenCalledWith(`user:${hostId}`);
    expect(target.to).toHaveBeenCalledWith(`user:${viewerId}`);
    expect(io.to).not.toHaveBeenCalledWith(`live:${roomId}`);
    expect(roomEmit).toHaveBeenCalledWith(
      SocketEvents.LIVE_COMMENT_BROADCAST,
      expect.objectContaining({ id: 'c2', isPrivate: true }),
    );
    expect(roomEmit.mock.calls[0][1]).not.toHaveProperty('visibleTo');
  });

  it('slows down comment spam', async () => {
    const { send } = await setup();
    await send(SocketEvents.LIVE_JOIN, { roomId });
    const first = await send(SocketEvents.LIVE_COMMENT, { roomId, message: 'one' });
    const second = await send(SocketEvents.LIVE_COMMENT, { roomId, message: 'two' });
    expect(first.ok).toBe(true);
    expect(second.ok).toBe(false);
  });
});

describe('Private (single) call', () => {
  it('accepting a single call removes other guests and makes the room private', async () => {
    const { approveRoomGuest } =
      await import('@modules/live/data/repositories/prisma-live-interactions.helper');
    const { prisma, deleteMany, roomUpdate, state } = billingPrisma({
      rate: 20,
      guestDiamonds: 100,
      kind: 'SINGLE',
    });

    const res = await approveRoomGuest(
      prisma as unknown as Parameters<typeof approveRoomGuest>[0],
      hostId,
      roomId,
      guestId,
    );

    expect(state.guestDiamonds).toBe(80);
    expect(deleteMany).toHaveBeenCalledWith({
      where: { roomId, userId: { not: guestId } },
    });
    expect(roomUpdate).toHaveBeenCalledWith({
      where: { id: roomId },
      data: { privateCallUserId: guestId },
    });
    expect(res.privateCall).toEqual({ active: true, userId: guestId });
  });

  it('the room opens again when the private caller leaves', async () => {
    const { removeRoomGuest } =
      await import('@modules/live/data/repositories/prisma-live-interactions.helper');
    const roomUpdate = vi.fn().mockResolvedValue({});
    const prisma = {
      liveRoom: {
        findUnique: vi
          .fn()
          .mockResolvedValue({ id: roomId, hostId, status: 'LIVE', privateCallUserId: guestId }),
        update: roomUpdate,
      },
      multiGuestRequest: {
        deleteMany: vi.fn().mockResolvedValue({ count: 1 }),
        findMany: vi.fn().mockResolvedValue([]),
      },
      user: { findMany: vi.fn().mockResolvedValue([]) },
    } as unknown as Parameters<typeof removeRoomGuest>[0];

    const res = await removeRoomGuest(prisma, guestId, roomId, guestId);

    expect(roomUpdate).toHaveBeenCalledWith({
      where: { id: roomId },
      data: { privateCallUserId: null },
    });
    expect(res.privateCall).toEqual({ active: false, userId: guestId });
  });

  it('tells the room and refreshes Home when a private call starts', async () => {
    const repo = {
      approveMultiGuest: vi.fn().mockResolvedValue({
        requests: [],
        activeGuests: [],
        privateCall: { active: true, userId: guestId },
      }),
    } as unknown as ILiveRepository;
    const emitToRoom = vi.fn();
    const broadcast = vi.fn();
    const service = new LiveService(repo, new MockLiveTokenProvider(), {
      emitToUser: vi.fn(),
      emitToUsers: vi.fn(),
      emitToRoom,
      broadcast,
    });

    await service.approveMultiGuest(hostId, roomId, guestId);

    expect(emitToRoom).toHaveBeenCalledWith(`live:${roomId}`, SocketEvents.LIVE_PRIVATE_CALL, {
      roomId,
      active: true,
      userId: guestId,
    });
    expect(broadcast).toHaveBeenCalledWith(
      SocketEvents.LIVE_ROOMS_UPDATED,
      expect.objectContaining({ roomId, status: 'PRIVATE_CALL' }),
    );
  });
});

describe('Private call chat history', () => {
  it('stores private-call comments as private and only lets the two of them write', async () => {
    const { PrismaLiveRepository } =
      await import('@modules/live/data/repositories/prisma-live.repository');
    const create = vi.fn(async ({ data }: { data: Record<string, unknown> }) => ({
      id: 'c9',
      createdAt: new Date(),
      userAvatar: null,
      ...data,
    }));
    const prisma = {
      liveRoom: {
        findUnique: vi.fn().mockResolvedValue({ hostId, privateCallUserId: guestId }),
      },
      liveComment: { create },
    } as unknown as ConstructorParameters<typeof PrismaLiveRepository>[0];
    const repo = new PrismaLiveRepository(prisma);
    const sender = (userId: string) => ({
      userId,
      userName: 'X',
      userAvatar: null,
      userLevel: 1,
      isVip: false,
    });

    const saved = await repo.saveComment(roomId, sender(guestId), 'hi');
    expect(create).toHaveBeenCalledWith({ data: expect.objectContaining({ isPrivate: true }) });
    expect(saved.visibleTo).toEqual([hostId, guestId]);

    await expect(repo.saveComment(roomId, sender(viewerId), 'me too')).rejects.toThrow(
      /private call/,
    );
  });
});

describe('Lives whose host disconnected', () => {
  it('ends a live once its host has been offline for the grace period', async () => {
    const endRoom = vi.fn().mockResolvedValue({ ended: true });
    const repo = {
      listLiveRoomHosts: vi.fn().mockResolvedValue([
        { roomId, hostId },
        { roomId: 'r2', hostId: guestId },
      ]),
      endRoom,
    } as unknown as ILiveRepository;
    const broadcast = vi.fn();
    const service = new LiveService(repo, new MockLiveTokenProvider(), {
      emitToUser: vi.fn(),
      emitToUsers: vi.fn(),
      emitToRoom: vi.fn(),
      broadcast,
    });
    const online = (id: string) => id === guestId;

    expect(await service.endAbandonedRooms(online, 45_000, 1_000)).toEqual({ ended: 0 });
    expect(await service.endAbandonedRooms(online, 45_000, 30_000)).toEqual({ ended: 0 });
    expect(await service.endAbandonedRooms(online, 45_000, 47_000)).toEqual({ ended: 1 });

    expect(endRoom).toHaveBeenCalledTimes(1);
    expect(endRoom).toHaveBeenCalledWith(hostId, roomId);
    expect(broadcast).toHaveBeenCalledWith(
      SocketEvents.LIVE_ROOMS_UPDATED,
      expect.objectContaining({ roomId, status: 'ENDED' }),
    );
  });

  it('keeps the live when the host comes back in time', async () => {
    const endRoom = vi.fn();
    const repo = {
      listLiveRoomHosts: vi.fn().mockResolvedValue([{ roomId, hostId }]),
      endRoom,
    } as unknown as ILiveRepository;
    const service = new LiveService(repo, new MockLiveTokenProvider());
    let online = false;
    await service.endAbandonedRooms(() => online, 45_000, 0);
    online = true;
    await service.endAbandonedRooms(() => online, 45_000, 20_000);
    online = false;
    await service.endAbandonedRooms(() => online, 45_000, 50_000);
    expect(endRoom).not.toHaveBeenCalled();
  });
});

describe('Live viewers', () => {
  it('announces concurrent joins once and allows a new announcement after leaving', async () => {
    const { PrismaLiveRepository } =
      await import('@modules/live/data/repositories/prisma-live.repository');
    const viewers = new Set<string>();
    const prisma = {
      liveRoom: {
        findUnique: vi.fn().mockResolvedValue({ id: roomId, hostId, status: 'LIVE', channelName: 'c' }),
        update: vi.fn(async ({ data }) => ({
          id: roomId,
          hostId,
          channelName: 'c',
          title: 't',
          mode: 'live',
          status: 'LIVE',
          countryFlag: '',
          coinsPerMinute: 0,
          heartCount: 0,
          isPkActive: false,
          activePkId: null,
          startedAt: new Date(),
          endedAt: null,
          viewerCount: data.viewerCount,
        })),
      },
      liveViewer: {
        findUnique: vi.fn(async ({ where }) =>
          viewers.has(where.roomId_userId.userId) ? { id: 'viewer' } : null,
        ),
        create: vi.fn(async ({ data }) => {
          if (viewers.has(data.userId)) {
            throw new Prisma.PrismaClientKnownRequestError('Duplicate viewer', {
              code: 'P2002', clientVersion: 'test',
            });
          }
          viewers.add(data.userId);
        }),
        deleteMany: vi.fn(async ({ where }) => viewers.delete(where.userId)),
        count: vi.fn(async () => viewers.size),
      },
      user: { findUnique: vi.fn().mockResolvedValue({ id: hostId, name: 'H', avatarUrl: null }) },
      userFollow: { findFirst: vi.fn().mockResolvedValue(null) },
      wallet: { findUnique: vi.fn().mockResolvedValue(null) },
    } as unknown as ConstructorParameters<typeof PrismaLiveRepository>[0];
    const repo = new PrismaLiveRepository(prisma);

    const concurrent = await Promise.all([
      repo.joinRoom(viewerId, roomId),
      repo.joinRoom(viewerId, roomId),
    ]);
    expect(prisma.liveViewer.create).toHaveBeenCalledTimes(2);
    expect(concurrent.filter((join) => join.newlyJoined)).toHaveLength(1);
    expect(concurrent.map((join) => join.viewerCount)).toEqual([1, 1]);
    const again = await repo.joinRoom(viewerId, roomId);
    expect(again.viewerCount).toBe(1);
    expect(again.newlyJoined).toBe(false);
    const host = await repo.joinRoom(hostId, roomId);
    expect(host.viewerCount).toBe(1);
    expect(host.newlyJoined).toBe(false);
    const left = await repo.leaveRoom(viewerId, roomId);
    expect(left.viewerCount).toBe(0);
    const rejoined = await repo.joinRoom(viewerId, roomId);
    expect(rejoined.newlyJoined).toBe(true);
  });
});

describe('Host app drops', () => {
  it('ends every live the host is running', async () => {
    const endRoom = vi.fn().mockResolvedValue({ ended: true });
    const repo = {
      listLiveRoomHosts: vi.fn().mockResolvedValue([
        { roomId, hostId },
        { roomId: 'other', hostId: guestId },
      ]),
      endRoom,
    } as unknown as ILiveRepository;
    const broadcast = vi.fn();
    const service = new LiveService(repo, new MockLiveTokenProvider(), {
      emitToUser: vi.fn(),
      emitToUsers: vi.fn(),
      emitToRoom: vi.fn(),
      broadcast,
    });
    expect(await service.endRoomsOfHost(hostId)).toEqual({ ended: 1 });
    expect(endRoom).toHaveBeenCalledWith(hostId, roomId);
  });
});
