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

function billingPrisma(opts: { rate: number; guestDiamonds: number }) {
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
  const client = {
    liveRoom: {
      findUnique: vi
        .fn()
        .mockResolvedValue({ id: roomId, hostId, status: 'LIVE', coinsPerMinute: opts.rate }),
    },
    multiGuestRequest: {
      findMany: vi.fn().mockResolvedValue([]),
      upsert: vi.fn().mockResolvedValue({}),
      findUnique: vi.fn(async () => ({ ...state.seat })),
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
  return { prisma, state, userUpdateMany, deleteMany, txCreateMany };
}

describe('Accepting a Live Now caller', () => {
  it('charges the first minute, pays the host and promotes the caller to HOST', async () => {
    const { approveRoomGuest } =
      await import('@modules/live/data/repositories/prisma-live-interactions.helper');
    const { prisma, state, userUpdateMany, txCreateMany } = billingPrisma({
      rate: 60,
      guestDiamonds: 100,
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
    const { prisma, state, deleteMany } = billingPrisma({ rate: 60, guestDiamonds: 30 });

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
