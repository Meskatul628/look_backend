import { Prisma, PrismaClient, UserRole } from '@prisma/client';
import { BadRequestError, NotFoundError } from '@core/errors/app-error';
import { OBJECT_ID_REGEX } from '@core/validators/common.validator';
import {
  AdminReportEntity,
  AdminReportParty,
  AdminReportStatus,
  ListAdminReportsFilter,
  ListAdminReportsResult,
} from '../../domain/entities/admin-report.entity';

interface RawPartyRecord {
  id: string;
  displayId: string;
  name: string;
  username: string;
  email: string | null;
  avatarUrl: string | null;
  role: UserRole;
  isBanned: boolean | null;
  suspendedUntil: Date | null;
}

const PARTY_SELECT = {
  id: true,
  displayId: true,
  name: true,
  username: true,
  email: true,
  avatarUrl: true,
  role: true,
  isBanned: true,
  suspendedUntil: true,
} as const;

function toParty(id: string, user?: RawPartyRecord): AdminReportParty {
  if (!user) {
    return {
      id,
      displayId: '—',
      name: 'Deleted User',
      username: '',
      email: null,
      avatarUrl: null,
      role: UserRole.USER,
      isBanned: false,
      suspendedUntil: null,
    };
  }
  return {
    id: user.id,
    displayId: user.displayId,
    name: user.name,
    username: user.username,
    email: user.email,
    avatarUrl: user.avatarUrl,
    role: user.role,
    isBanned: Boolean(user.isBanned),
    suspendedUntil: user.suspendedUntil ? user.suspendedUntil.toISOString() : null,
  };
}

function normalizeStatus(status: string): AdminReportStatus {
  if (status === 'REVIEWED' || status === 'DISMISSED') return status;
  return 'OPEN';
}

export async function listAdminReports(
  prisma: PrismaClient,
  filter: ListAdminReportsFilter = {},
): Promise<ListAdminReportsResult> {
  const safePage = Math.max(1, Number(filter.page ?? 1));
  const safeLimit = Math.min(100, Math.max(1, Number(filter.limit ?? 50)));
  const search = filter.search?.trim();

  let matchedUserIds: string[] = [];
  if (search) {
    const matchedUsers = await prisma.user.findMany({
      where: {
        OR: [
          { name: { contains: search, mode: 'insensitive' } },
          { username: { contains: search, mode: 'insensitive' } },
          { email: { contains: search, mode: 'insensitive' } },
          { displayId: { contains: search, mode: 'insensitive' } },
        ],
      },
      select: { id: true },
      take: 50,
    });
    matchedUserIds = matchedUsers.map((u) => u.id);
  }

  const searchWhere: Prisma.UserReportWhereInput = search
    ? {
        OR: [
          { reason: { contains: search, mode: 'insensitive' } },
          { details: { contains: search, mode: 'insensitive' } },
          ...(matchedUserIds.length > 0
            ? [
                { reporterId: { in: matchedUserIds } },
                { reportedUserId: { in: matchedUserIds } },
              ]
            : []),
        ],
      }
    : {};

  const statusWhere: Prisma.UserReportWhereInput =
    filter.status && filter.status !== 'ALL' ? { status: filter.status } : {};

  const where: Prisma.UserReportWhereInput = {
    ...searchWhere,
    ...statusWhere,
  };

  const [totalCount, openCount, reviewedCount, dismissedCount, rows] = await Promise.all([
    prisma.userReport.count(),
    prisma.userReport.count({ where: { status: 'OPEN' } }),
    prisma.userReport.count({ where: { status: 'REVIEWED' } }),
    prisma.userReport.count({ where: { status: 'DISMISSED' } }),
    prisma.userReport.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      skip: (safePage - 1) * safeLimit,
      take: safeLimit,
    }),
  ]);

  const userIds = Array.from(
    new Set(rows.flatMap((r) => [r.reporterId, r.reportedUserId])),
  );
  const users =
    userIds.length > 0
      ? await prisma.user.findMany({
          where: { id: { in: userIds } },
          select: PARTY_SELECT,
        })
      : [];
  const byId = new Map(users.map((u) => [u.id, u]));

  const reports: AdminReportEntity[] = rows.map((row) => ({
    id: row.id,
    reason: row.reason,
    details: row.details ?? null,
    status: normalizeStatus(row.status),
    createdAt: row.createdAt.toISOString(),
    reporter: toParty(row.reporterId, byId.get(row.reporterId)),
    reportedUser: toParty(row.reportedUserId, byId.get(row.reportedUserId)),
  }));

  return {
    reports,
    totalCount,
    openCount,
    reviewedCount,
    dismissedCount,
  };
}

export async function updateAdminReportStatus(
  prisma: PrismaClient,
  reportId: string,
  status: AdminReportStatus,
): Promise<AdminReportEntity> {
  const trimmedId = reportId.trim();
  if (!OBJECT_ID_REGEX.test(trimmedId)) {
    throw new BadRequestError('Invalid reportId');
  }

  const existing = await prisma.userReport.findUnique({ where: { id: trimmedId } });
  if (!existing) {
    throw new NotFoundError('Report not found');
  }

  const updated = await prisma.userReport.update({
    where: { id: trimmedId },
    data: { status },
  });

  const users = await prisma.user.findMany({
    where: { id: { in: [updated.reporterId, updated.reportedUserId] } },
    select: PARTY_SELECT,
  });
  const byId = new Map(users.map((u) => [u.id, u]));

  return {
    id: updated.id,
    reason: updated.reason,
    details: updated.details ?? null,
    status: normalizeStatus(updated.status),
    createdAt: updated.createdAt.toISOString(),
    reporter: toParty(updated.reporterId, byId.get(updated.reporterId)),
    reportedUser: toParty(updated.reportedUserId, byId.get(updated.reportedUserId)),
  };
}
