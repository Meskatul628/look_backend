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
   * One page of Home: live hosts first (most viewers first), then idle hosts.
   * Live rooms are filtered in memory; idle hosts are paged in the database,
   * so the feed can scroll through any number of hosts.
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
      // Hosts in a private call are busy: hide them from Home.
      OR: [{ privateCallUserId: null }, { privateCallUserId: { isSet: false } }],
      hostId: {
        notIn: Array.from(excludedIds),
        ...(input.tab === 'following' ? { in: Array.from(followingSet) } : {}),
      },
      ...(input.tab === 'party' ? { mode: 'party' } : {}),
      ...(input.tab === 'pk' ? { isPkActive: true } : {}),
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
              callCoinsPerMinute: true,
            },
          })
        : [];
    const hostMap = new Map(roomHosts.map((h) => [h.id, h]));

    const combined: DiscoverHostEntity[] = [];
    const seenHostIds = new Set<string>();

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

      seenHostIds.add(host.id);
      combined.push({
        roomId: room.id,
        hostId: host.id,
        displayId: host.displayId,
        name: host.name,
        flag: room.countryFlag || host.countryFlag,
        coinsPerMinute: room.coinsPerMinute,
        level: host.level,
        live: true,
        mode: room.mode,
        isPkActive: room.isPkActive,
        viewerCount: room.viewerCount,
        image: host.avatarUrl,
      });
    }

    const start = (safePage - 1) * safeLimit;
    const liveCount = combined.length;
    const items = combined.slice(start, start + safeLimit);
    let total = liveCount;

    // Idle HOST accounts fill the "all" and "following" feeds after the lives.
    if (input.tab === 'all' || input.tab === 'following') {
      const standbyExcluded = new Set([...excludedIds, ...seenHostIds]);
      const standbyWhere = this.standbyWhere(
        standbyExcluded,
        input.tab === 'following' ? followingSet : null,
        input.region,
        input.search,
      );
      const room = safeLimit - items.length;
      const skip = Math.max(0, start - liveCount);
      const [standbyTotal, standbyHosts] = await Promise.all([
        this.prisma.user.count({ where: standbyWhere }),
        room > 0
          ? this.prisma.user.findMany({
              where: standbyWhere,
              orderBy: [{ isOnline: 'desc' }, { level: 'desc' }, { id: 'asc' }],
              skip,
              take: room,
              select: {
                id: true,
                displayId: true,
                name: true,
                avatarUrl: true,
                country: true,
                countryFlag: true,
                level: true,
                callCoinsPerMinute: true,
              },
            })
          : Promise.resolve([]),
      ]);
      total += standbyTotal ?? 0;

      for (const host of standbyHosts) {
        items.push({
          roomId: '',
          hostId: host.id,
          displayId: host.displayId,
          name: host.name,
          flag: host.countryFlag,
          coinsPerMinute: host.callCoinsPerMinute,
          level: host.level,
          live: false,
          mode: 'live',
          isPkActive: false,
          viewerCount: 0,
          image: host.avatarUrl,
        });
      }
    }

    return {
      items,
      page: safePage,
      limit: safeLimit,
      total,
      hasMore: start + safeLimit < total,
    };
  }

  /** Idle verified hosts matching the region and search, in the database. */
  private standbyWhere(
    excluded: Set<string>,
    onlyIds: Set<string> | null,
    region?: string,
    search?: string,
  ): Prisma.UserWhereInput {
    const and: Prisma.UserWhereInput[] = [
      { OR: [{ isBanned: false }, { isBanned: null }, { isBanned: { isSet: false } }] },
    ];
    const r = region?.trim();
    if (r && r.toLowerCase() !== 'all') {
      and.push({
        OR: [{ country: { equals: r, mode: 'insensitive' } }, { countryFlag: r }],
      });
    }
    const q = search?.trim();
    if (q) {
      and.push({
        OR: [
          { name: { contains: q, mode: 'insensitive' } },
          { displayId: { contains: q, mode: 'insensitive' } },
        ],
      });
    }
    return {
      role: 'HOST',
      isVerified: true,
      id: {
        notIn: Array.from(excluded),
        ...(onlyIds ? { in: Array.from(onlyIds) } : {}),
      },
      AND: and,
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
      level: host.level,
      live: Boolean(activeRoom),
      mode: activeRoom?.mode ?? 'live',
      isPkActive: activeRoom?.isPkActive ?? false,
      viewerCount: activeRoom?.viewerCount ?? 0,
      image: host.avatarUrl,
    };
  }
}
