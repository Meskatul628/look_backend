import { publicLevelWalletSelect, publicUserLevel } from '@core/utils/public-user-level';
import { Prisma, PrismaClient } from '@prisma/client';
import { BadRequestError, NotFoundError } from '@core/errors/app-error';
import { OBJECT_ID_REGEX } from '@core/validators/common.validator';
import {
  DiscoverHostEntity,
  DiscoverHostsPage,
  DiscoverQueryInput,
} from '../../domain/entities/discover.entity';

/** Live rooms are few, so they are filtered in memory; this caps the scan. */
const MAX_LIVE_ROOMS = 500;
import { IDiscoverRepository } from '../../domain/repositories/discover.repository';

export class PrismaDiscoverRepository implements IDiscoverRepository {
  constructor(protected readonly prisma: PrismaClient) {}

  /** Countries people signed up from, most users first. */
  async listRegions(): Promise<{ name: string; flag: string; users: number }[]> {
    const rows = await this.prisma.user.groupBy({
      by: ['country', 'countryFlag'],
      _count: { _all: true },
    });
    const byName = new Map<string, { name: string; flag: string; users: number }>();
    for (const r of rows) {
      const name = (r.country ?? '').trim();
      if (!name) continue;
      const prev = byName.get(name);
      if (prev) {
        prev.users += r._count._all;
      } else {
        byName.set(name, { name, flag: r.countryFlag || '🏳️', users: r._count._all });
      }
    }
    return [...byName.values()].sort((a, b) => b.users - a.users || a.name.localeCompare(b.name));
  }

  private assertObjectId(id: string, label: string): string {
    const trimmed = id.trim();
    if (!OBJECT_ID_REGEX.test(trimmed)) {
      throw new BadRequestError(`Invalid ${label}`);
    }
    return trimmed;
  }

  private matchesFilters(
    entry: {
      name: string;
      displayId: string;
      country: string;
      flag: string;
      title?: string | null;
    },
    region?: string,
    search?: string,
  ): boolean {
    if (region && region.trim() && region.trim().toLowerCase() !== 'all') {
      const targetRegion = region.trim().toLowerCase();
      const regionMatch =
        entry.country.toLowerCase() === targetRegion || entry.flag.toLowerCase() === targetRegion;
      if (!regionMatch) return false;
    }

    if (search && search.trim()) {
      const q = search.trim().toLowerCase();
      const searchMatch =
        entry.name.toLowerCase().includes(q) ||
        entry.displayId.toLowerCase().includes(q) ||
        (entry.title?.toLowerCase().includes(q) ?? false);
      if (!searchMatch) return false;
    }

    return true;
  }

  async discoverHosts(input: DiscoverQueryInput): Promise<DiscoverHostEntity[]> {
    return (await this.discoverHostsPage(input)).items;
  }

  /**
   * One page of Home: hosts who are live now, most viewers first.
   * A host in a private call, banned or blocked is left out.
   */
  async discoverHostsPage(input: DiscoverQueryInput): Promise<DiscoverHostsPage> {
    this.assertObjectId(input.viewerId, 'viewerId');

    const safePage = Math.max(Math.floor(input.page) || 1, 1);
    const safeLimit = Math.min(Math.max(Math.floor(input.limit) || 20, 1), 50);
    const empty: DiscoverHostsPage = {
      items: [],
      page: safePage,
      limit: safeLimit,
      total: 0,
      hasMore: false,
    };

    const [blocks, followingRows] = await Promise.all([
      this.prisma.userBlock.findMany({
        where: {
          OR: [{ blockerId: input.viewerId }, { blockedUserId: input.viewerId }],
        },
        select: { blockerId: true, blockedUserId: true },
      }),
      input.tab === 'following'
        ? this.prisma.userFollow.findMany({
            where: { followerId: input.viewerId },
            select: { followingId: true },
          })
        : Promise.resolve([]),
    ]);

    const excludedIds = new Set<string>([input.viewerId]);
    for (const b of blocks) {
      excludedIds.add(b.blockerId);
      excludedIds.add(b.blockedUserId);
    }

    const followingSet = new Set(followingRows.map((f) => f.followingId));
    if (input.tab === 'following' && followingSet.size === 0) {
      return empty;
    }

    const roomWhere: Prisma.LiveRoomWhereInput = {
      status: 'LIVE',
      // Standalone private-only calls stay hidden; public live hosts remain visible with story fallback.
      OR: [
        { privateCallUserId: null },
        { privateCallUserId: { isSet: false } },
        { channelName: { startsWith: 'tuki_live_' } },
        { channelName: { startsWith: 'tuki_party_' } },
      ],
      hostId: {
        notIn: Array.from(excludedIds),
        ...(input.tab === 'following' ? { in: Array.from(followingSet) } : {}),
      },
      ...(input.tab === 'party' ? { mode: 'party' } : {}),
      // PK tab: lives with a PK running or waiting for an opponent.
      ...(input.tab === 'pk' ? { AND: [{ OR: [{ isPkActive: true }, { pkMode: true }] }] } : {}),
    };

    const rooms = await this.prisma.liveRoom.findMany({
      where: roomWhere,
      orderBy: [{ viewerCount: 'desc' }, { startedAt: 'desc' }],
      take: MAX_LIVE_ROOMS,
    });

    const hostIdsFromRooms = Array.from(new Set(rooms.map((r) => r.hostId)));
    const roomHosts =
      hostIdsFromRooms.length > 0
        ? await this.prisma.user.findMany({
            where: {
              id: { in: hostIdsFromRooms },
              OR: [{ isBanned: false }, { isBanned: null }, { isBanned: { isSet: false } }],
            },
            select: {
              id: true,
              displayId: true,
              name: true,
              avatarUrl: true,
              country: true,
              countryFlag: true,
              level: true,
              wallet: publicLevelWalletSelect,
              callCoinsPerMinute: true,
            },
          })
        : [];
    const hostMap = new Map(roomHosts.map((h) => [h.id, h]));

    const combined: DiscoverHostEntity[] = [];

    for (const room of rooms) {
      const host = hostMap.get(room.hostId);
      if (!host) continue;
      if (
        !this.matchesFilters(
          {
            name: host.name,
            displayId: host.displayId,
            country: host.country,
            flag: room.countryFlag || host.countryFlag,
            title: room.title,
          },
          input.region,
          input.search,
        )
      ) {
        continue;
      }

      combined.push({
        roomId: room.id,
        hostId: host.id,
        displayId: host.displayId,
        name: host.name,
        flag: room.countryFlag || host.countryFlag,
        coinsPerMinute: room.coinsPerMinute,
        level: publicUserLevel(host),
        live: true,
        mode: room.mode,
        isPkActive: room.isPkActive,
        viewerCount: room.viewerCount,
        image: host.avatarUrl,
      });
    }

    // Live Now guests are on camera too: each gets a card that opens the
    // same live, so people can find a friend who joined someone's live.
    const seen = new Set(combined.map((h) => h.hostId));
    const roomById = new Map(rooms.map((r) => [r.id, r]));
    const guestRows =
      rooms.length > 0
        ? await this.prisma.multiGuestRequest.findMany({
            where: { roomId: { in: rooms.map((r) => r.id) }, status: 'APPROVED' },
            select: { roomId: true, userId: true },
          })
        : [];
    const guestIds = guestRows
      .map((g) => g.userId)
      .filter(
        (id) =>
          !seen.has(id) &&
          !excludedIds.has(id) &&
          (input.tab !== 'following' || followingSet.has(id)),
      );
    if (guestIds.length > 0) {
      const guestUsers = await this.prisma.user.findMany({
        where: {
          id: { in: Array.from(new Set(guestIds)) },
          OR: [{ isBanned: false }, { isBanned: null }, { isBanned: { isSet: false } }],
        },
        select: {
          id: true,
          displayId: true,
          name: true,
          avatarUrl: true,
          country: true,
          countryFlag: true,
          level: true,
          wallet: publicLevelWalletSelect,
          callCoinsPerMinute: true,
        },
      });
      const guestMap = new Map(guestUsers.map((u) => [u.id, u]));
      for (const g of guestRows) {
        const user = guestMap.get(g.userId);
        const room = roomById.get(g.roomId);
        if (!user || !room || seen.has(user.id)) continue;
        if (
          !this.matchesFilters(
            {
              name: user.name,
              displayId: user.displayId,
              country: user.country,
              flag: user.countryFlag,
              title: room.title,
            },
            input.region,
            input.search,
          )
        ) {
          continue;
        }
        seen.add(user.id);
        combined.push({
          roomId: room.id,
          hostId: user.id,
          displayId: user.displayId,
          name: user.name,
          flag: user.countryFlag,
          coinsPerMinute: user.callCoinsPerMinute,
          level: publicUserLevel(user),
          live: true,
          mode: room.mode,
          isPkActive: room.isPkActive,
          viewerCount: room.viewerCount,
          image: user.avatarUrl,
        });
      }
    }

    // A new seed (the app sends one per refresh) gives a new order, so the
    // same host is not always first; pages of one seed stay in step.
    if (typeof input.seed === 'number' && Number.isFinite(input.seed)) {
      shuffleSeeded(combined, input.seed);
    }

    // Home lists only hosts who are live right now (idle hosts are not shown).
    const start = (safePage - 1) * safeLimit;
    const total = combined.length;
    return {
      items: combined.slice(start, start + safeLimit),
      page: safePage,
      limit: safeLimit,
      total,
      hasMore: start + safeLimit < total,
    };
  }

  async getHostDetails(hostId: string): Promise<DiscoverHostEntity> {
    this.assertObjectId(hostId, 'hostId');

    const [host, activeRoom] = await Promise.all([
      this.prisma.user.findUnique({
        where: { id: hostId },
        select: {
          id: true,
          displayId: true,
          name: true,
          avatarUrl: true,
          countryFlag: true,
          level: true,
          wallet: publicLevelWalletSelect,
          callCoinsPerMinute: true,
        },
      }),
      this.prisma.liveRoom.findFirst({
        where: { hostId, status: 'LIVE' },
        orderBy: { startedAt: 'desc' },
      }),
    ]);

    if (!host) {
      throw new NotFoundError('Host not found');
    }

    return {
      roomId: activeRoom?.id ?? '',
      hostId: host.id,
      displayId: host.displayId,
      name: host.name,
      flag: activeRoom?.countryFlag || host.countryFlag,
      coinsPerMinute: activeRoom?.coinsPerMinute ?? host.callCoinsPerMinute,
      level: publicUserLevel(host),
      live: Boolean(activeRoom),
      mode: activeRoom?.mode ?? 'live',
      isPkActive: activeRoom?.isPkActive ?? false,
      viewerCount: activeRoom?.viewerCount ?? 0,
      image: host.avatarUrl,
    };
  }
}

/** Fisher-Yates with a small seeded random (mulberry32). */
function shuffleSeeded<T>(list: T[], seed: number): void {
  let a = Math.floor(seed) >>> 0;
  const rand = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  for (let i = list.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [list[i], list[j]] = [list[j], list[i]];
  }
}
