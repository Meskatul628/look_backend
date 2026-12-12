import { describe, expect, it, vi } from 'vitest';
import { LivePkService } from '../src/modules/live/domain/services/live-pk.service';
import type { PrismaLivePkRepository } from '../src/modules/live/data/repositories/prisma-live-pk.repository';
import type { ILiveRepository } from '../src/modules/live/domain/repositories/live.repository';

const A = 'aaaaaaaaaaaaaaaaaaaaaaaa';
const B = 'bbbbbbbbbbbbbbbbbbbbbbbb';
const C = 'cccccccccccccccccccccccc';
const ROOM = 'dddddddddddddddddddddddd';

const user = (id: string, name: string) => ({ id, name, avatarUrl: null, level: 1 });
const pk = (over: Record<string, unknown> = {}) => ({
  id: 'eeeeeeeeeeeeeeeeeeeeeeee',
  roomId: ROOM,
  hostAId: A,
  hostBId: B,
  hostAPoints: 0,
  hostBPoints: 0,
  status: 'ACTIVE',
  startedAt: new Date('2026-12-11T10:00:00Z'),
  endsAt: new Date('2026-12-11T10:05:00Z'),
  winnerId: null,
  endedAt: null,
  ...over,
});

function setup(online: string[]) {
  const repo = {
    listFollowers: vi.fn().mockResolvedValue([user(B, 'Bee'), user(C, 'Cee')]),
    listLiveHostIds: vi.fn().mockResolvedValue(new Set<string>()),
    invite: vi.fn().mockResolvedValue({
      pk: pk({ status: 'INVITED' }),
      host: user(A, 'Ann'),
      target: user(B, 'Bee'),
    }),
    accept: vi.fn().mockResolvedValue({ pk: pk({ status: 'READY' }), removedGuestIds: [] }),
    start: vi
      .fn()
      .mockImplementation(async () =>
        pk({ startedAt: new Date(Date.now() + 4000), endsAt: new Date(Date.now() + 184000) }),
      ),
    reconcile: vi.fn(),
    isRoomHost: vi.fn().mockResolvedValue(true),
    getUsers: vi.fn().mockResolvedValue(
      new Map([
        [A, user(A, 'Ann')],
        [B, user(B, 'Bee')],
      ]),
    ),
  } as unknown as PrismaLivePkRepository;
  const live = {
    listGuests: vi.fn().mockResolvedValue({ requests: [], activeGuests: [] }),
  } as unknown as ILiveRepository;
  const rt = {
    emitToUser: vi.fn(),
    emitToUsers: vi.fn(),
    emitToRoom: vi.fn(),
    broadcast: vi.fn(),
  };
  const svc = new LivePkService(repo, live, (id) => online.includes(id), rt);
  return { svc, repo, rt };
}

describe('LivePkService', () => {
  it('lists only online followers', async () => {
    const { svc } = setup([B]);
    const res = await svc.listCandidates(A);
    expect(res.map((u) => u.id)).toEqual([B]);
  });

  it('sends the invite popup to the follower', async () => {
    const { svc, rt } = setup([B]);
    await svc.invite(A, ROOM, B);
    expect(rt.emitToUser).toHaveBeenCalledWith(
      B,
      'live:pk_invite',
      expect.objectContaining({ roomId: ROOM, host: expect.objectContaining({ id: A }) }),
    );
  });

  it('refuses to invite someone offline', async () => {
    const { svc } = setup([]);
    await expect(svc.invite(A, ROOM, B)).rejects.toThrow('not online');
  });

  it('accepting starts the PK for the room and tells the host', async () => {
    const { svc, rt } = setup([B]);
    const res = await svc.accept(B, 'eeeeeeeeeeeeeeeeeeeeeeee', 80);
    expect(res.roomId).toBe(ROOM);
    expect(rt.emitToRoom).toHaveBeenCalledWith(
      `live:${ROOM}`,
      'live:pk_update',
      expect.objectContaining({ isPkActive: true }),
    );
    expect(rt.emitToUser).toHaveBeenCalledWith(
      A,
      'live:pk_invite_result',
      expect.objectContaining({ status: 'ACCEPTED' }),
    );
  });

  it('sweep announces the winner when time is up', async () => {
    const { svc, repo, rt } = setup([A, B]);
    (repo.reconcile as ReturnType<typeof vi.fn>).mockResolvedValue({
      rounds: [],
      ended: [
        {
          pk: pk({ status: 'ENDED', hostAPoints: 50 }),
          roomId: ROOM,
          winnerId: A,
          started: true,
          reason: 'time',
        },
      ],
      expiredInvites: [],
    });
    const res = await svc.sweep(new Date('2026-12-11T10:06:00Z'));
    expect(res.ended).toBe(1);
    expect(rt.emitToRoom).toHaveBeenCalledWith(
      `live:${ROOM}`,
      'live:pk_update',
      expect.objectContaining({
        isPkActive: false,
        result: expect.objectContaining({ winnerId: A, reason: 'time' }),
      }),
    );
  });

  it('time up keeps the two on stage (READY) and shows the result', async () => {
    const { svc, repo, rt } = setup([A, B]);
    (repo.reconcile as ReturnType<typeof vi.fn>).mockResolvedValue({
      rounds: [
        {
          pk: pk({ status: 'READY', hostBPoints: 9 }),
          roomId: ROOM,
          winnerId: B,
          started: true,
          reason: 'time',
        },
      ],
      ended: [],
      expiredInvites: [],
    });
    await svc.sweep();
    expect(rt.emitToRoom).toHaveBeenCalledWith(
      `live:${ROOM}`,
      'live:pk_update',
      expect.objectContaining({
        isPkActive: true,
        result: expect.objectContaining({ winnerId: B }),
      }),
    );
  });

  it('host start sends the countdown to the room', async () => {
    const { svc, rt } = setup([A, B]);
    await svc.start(A, ROOM, 3);
    const call = rt.emitToRoom.mock.calls.find((c) => c[1] === 'live:pk_update');
    expect(call?.[2]).toMatchObject({ isPkActive: true });
    expect((call?.[2] as { countdownMs: number }).countdownMs).toBeGreaterThan(3000);
  });
});
