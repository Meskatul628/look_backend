import { EventEmitter } from 'node:events';
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { PrismaClient } from '@prisma/client';
import { AgoraLiveTokenProvider } from '@core/providers/agora-token.provider';
import { SocketEvents } from '@core/socket/socket-events';
import { registerLiveSocketHandlers } from '@core/socket/socket-live.handlers';
import { signAccessToken } from '@core/utils/jwt';
import { PrismaLiveRepository } from '@modules/live/data/repositories/prisma-live.repository';
import { createApp } from '../src/app';
import { createContainer } from '../src/core/di/container';

describe('Sector 7 — Live Streaming, PK Battle, Multi-Guest & Socket.IO Tests', () => {
  const hostId = '6b0bc4a172aae9e26c3700e1';
  const viewerId = '6b0bc4a172aae9e26c3700e2';
  const roomId = '6b0bc4a172aae9e26c3700f1';
  const pkId = '6b0bc4a172aae9e26c3700f9';

  const hostToken = signAccessToken({ sub: hostId, role: 'USER', isGuest: false });

  it('createRoom closes prior LIVE rooms and creates active LiveRoom with RTC token', async () => {
    const updateMany = vi.fn().mockResolvedValue({ count: 1 });
    const createFn = vi.fn().mockResolvedValue({
      id: roomId,
      hostId,
      channelName: 'tuki_live_00e1_abc123',
      title: 'Friday Music',
      mode: 'live',
      status: 'LIVE',
      countryFlag: '🇧🇩',
      coinsPerMinute: 60,
      viewerCount: 1,
      heartCount: 0,
      isPkActive: false,
      activePkId: null,
    });

    const mockPrisma = {
      user: {
        findUnique: vi.fn().mockResolvedValue({
          id: hostId,
          name: 'Host Nadia',
          avatarUrl: null,
          countryFlag: '🇧🇩',
          callCoinsPerMinute: 60,
        }),
      },
      liveRoom: { updateMany, create: createFn },
    } as unknown as PrismaClient;

    const container = createContainer({ prisma: mockPrisma });
    const app = createApp(container);

    const res = await request(app)
      .post('/api/v1/live/rooms')
      .set('Authorization', `Bearer ${hostToken}`)
      .send({ mode: 'live', title: 'Friday Music' });

    expect(res.status).toBe(201);
    expect(res.body.data.room.id).toBe(roomId);
    expect(res.body.data.token.token).toContain('mock_rtc_');
    expect(updateMany).toHaveBeenCalledTimes(1);
  });

  it('togglePk rejects non-host with 403 and starts PKBattle for host', async () => {
    const mockPrisma = {
      liveRoom: {
        findUnique: vi.fn().mockResolvedValue({
          id: roomId,
          hostId,
          status: 'LIVE',
          isPkActive: false,
          activePkId: null,
        }),
        update: vi.fn().mockResolvedValue({}),
      },
      user: {
        findFirst: vi.fn().mockResolvedValue({ id: viewerId }),
      },
      pkBattle: {
        create: vi.fn().mockResolvedValue({
          id: pkId,
          roomId,
          hostAId: hostId,
          hostBId: viewerId,
          hostAPoints: 0,
          hostBPoints: 0,
          status: 'ACTIVE',
          endsAt: new Date(Date.now() + 300_000),
        }),
      },
    } as unknown as PrismaClient;

    const repo = new PrismaLiveRepository(mockPrisma);

    await expect(repo.togglePk(viewerId, roomId)).rejects.toMatchObject({
      statusCode: 403,
    });

    const pkRes = await repo.togglePk(hostId, roomId);
    expect(pkRes.isPkActive).toBe(true);
    expect(pkRes.pkBattle?.id).toBe(pkId);
  });

  it('startPrivateCall checks diamond balance and rejects insufficient coins', async () => {
    const mockPrisma = {
      $transaction: vi.fn().mockImplementation(async (cb: (tx: unknown) => Promise<unknown>) =>
        cb({
          liveRoom: {
            findUnique: vi.fn().mockResolvedValue({
              id: roomId,
              hostId,
              channelName: 'tuki_live_00e1_abc123',
              title: 'Live',
              mode: 'live',
              status: 'LIVE',
              countryFlag: '🇧🇩',
              coinsPerMinute: 60,
              viewerCount: 3,
              heartCount: 5,
              isPkActive: false,
            }),
          },
          user: {
            findUnique: vi.fn().mockResolvedValue({
              id: viewerId,
              wallet: { diamonds: 30, beans: 0 },
            }),
          },
        }),
      ),
    } as unknown as PrismaClient;

    const repo = new PrismaLiveRepository(mockPrisma);
    await expect(repo.startPrivateCall(viewerId, roomId)).rejects.toMatchObject({
      statusCode: 400,
      code: 'INSUFFICIENT_BALANCE',
    });
  });

  it('startPrivateCall counts the call fee as consumption and levels the caller up', async () => {
    const userUpdate = vi.fn().mockResolvedValue({});
    const walletTxCreateMany = vi.fn().mockResolvedValue({ count: 2 });

    const mockPrisma = {
      $transaction: vi.fn().mockImplementation(async (cb: (tx: unknown) => Promise<unknown>) =>
        cb({
          liveRoom: {
            findUnique: vi.fn().mockResolvedValue({
              id: roomId,
              hostId,
              channelName: 'tuki_live_00e1_abc123',
              title: 'Live',
              mode: 'live',
              status: 'LIVE',
              countryFlag: '🇧🇩',
              coinsPerMinute: 60,
              viewerCount: 3,
              heartCount: 5,
              isPkActive: false,
            }),
          },
          user: {
            findUnique: vi.fn().mockResolvedValue({
              id: viewerId,
              level: 0,
              historicalTopup: 5_000,
              historicalConsumption: 9_950,
              wallet: { diamonds: 500, beans: 0 },
            }),
            update: userUpdate,
          },
          wallet: {
            update: vi.fn().mockResolvedValue({ diamonds: 440, beans: 0 }),
            upsert: vi.fn().mockResolvedValue({ diamonds: 0, beans: 60 }),
          },
          levelRule: { findMany: vi.fn().mockResolvedValue([]) },
          walletTransaction: { createMany: walletTxCreateMany },
        }),
      ),
    } as unknown as PrismaClient;

    const repo = new PrismaLiveRepository(mockPrisma);
    const record = await repo.startPrivateCall(viewerId, roomId);

    expect(record.remainingDiamonds).toBe(440);
    // 9,950 + 60 = 10,010 consumption points crosses the Lv1 threshold (10,000).
    expect(record.level).toBe(1);
    expect(record.levelUp).toBe(true);
    expect(userUpdate).toHaveBeenCalledWith({
      where: { id: viewerId },
      data: { historicalConsumption: { increment: 60 }, level: 1 },
    });
    expect(walletTxCreateMany).toHaveBeenCalledTimes(1);
  });

  it('AgoraLiveTokenProvider fails fast with 503 when Agora keys are absent', async () => {
    const provider = new AgoraLiveTokenProvider();
    await expect(
      provider.generateRtcToken({
        channelName: 'test_channel',
        uid: 0,
        role: 'publisher',
      }),
    ).rejects.toMatchObject({ statusCode: 503 });
  });

  it('registerLiveSocketHandlers validates and broadcasts live:join, comment, heart & leave', async () => {
    const socketEmitter = new EventEmitter() as EventEmitter & {
      join: (r: string) => Promise<void>;
      leave: (r: string) => Promise<void>;
    };
    const joinSpy = vi.fn().mockResolvedValue(undefined);
    const leaveSpy = vi.fn().mockResolvedValue(undefined);
    socketEmitter.join = joinSpy;
    socketEmitter.leave = leaveSpy;

    const roomEmitSpy = vi.fn();
    const fakeIo = {
      to: vi.fn().mockReturnValue({ emit: roomEmitSpy }),
    };

    const joinedRooms = new Set<string>();
    registerLiveSocketHandlers(fakeIo as never, socketEmitter as never, viewerId, joinedRooms, {
      joinRoom: vi.fn().mockResolvedValue({ viewerCount: 5 }),
      leaveRoom: vi.fn().mockResolvedValue({ viewerCount: 4 }),
      incrementHearts: vi.fn().mockResolvedValue({ totalHearts: 12 }),
      getSenderSummary: vi.fn().mockResolvedValue({
        userId: viewerId,
        userName: 'Viewer One',
        userLevel: 3,
        isVip: false,
      }),
    });

    const joinAck = await new Promise<{ ok: boolean; data?: { viewerCount: number } }>((res) => {
      socketEmitter.emit(SocketEvents.LIVE_JOIN, { roomId }, res);
    });
    expect(joinAck.ok).toBe(true);
    expect(joinAck.data?.viewerCount).toBe(5);
    expect(joinSpy).toHaveBeenCalledWith(`live:${roomId}`);

    const commentAck = await new Promise<{ ok: boolean }>((res) => {
      socketEmitter.emit(SocketEvents.LIVE_COMMENT, { roomId, message: 'Hello Stream!' }, res);
    });
    expect(commentAck.ok).toBe(true);
    expect(roomEmitSpy).toHaveBeenCalledWith(
      SocketEvents.LIVE_COMMENT_BROADCAST,
      expect.objectContaining({
        roomId,
        userName: 'Viewer One',
        message: 'Hello Stream!',
      }),
    );

    const heartAck = await new Promise<{ ok: boolean }>((res) => {
      socketEmitter.emit(SocketEvents.LIVE_HEART, { roomId, count: 2 }, res);
    });
    expect(heartAck.ok).toBe(true);
    expect(roomEmitSpy).toHaveBeenCalledWith(
      SocketEvents.LIVE_HEART_BROADCAST,
      expect.objectContaining({ roomId, totalHearts: 12 }),
    );

    const leaveAck = await new Promise<{ ok: boolean }>((res) => {
      socketEmitter.emit(SocketEvents.LIVE_LEAVE, { roomId }, res);
    });
    expect(leaveAck.ok).toBe(true);
    expect(leaveSpy).toHaveBeenCalledWith(`live:${roomId}`);
  });
});
