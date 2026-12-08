import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { PrismaClient, UserRole } from '@prisma/client';
import { signAccessToken } from '@core/utils/jwt';
import { PrismaMessageRepository } from '@modules/message/data/repositories/prisma-message.repository';
import { createApp } from '../src/app';
import { createContainer } from '../src/core/di/container';

describe('Admin User Reports & Message Block Enforcement Integration', () => {
  const adminId = '6b0bc4a172aae9e26c3700a1';
  const reporterId = '6b0bc4a172aae9e26c3700b2';
  const reportedId = '6b0bc4a172aae9e26c3700c3';
  const reportId = '6b0bc4a172aae9e26c3700d4';

  const adminToken = signAccessToken({ sub: adminId, role: 'ADMIN', isGuest: false });
  const userToken = signAccessToken({ sub: reporterId, role: 'USER', isGuest: false });

  function buildReportsApp() {
    const now = new Date('2026-12-08T10:00:00.000Z');
    const reportRow = {
      id: reportId,
      reporterId,
      reportedUserId: reportedId,
      reason: 'Harassment or Abuse',
      details: 'Sending abusive messages in chat',
      status: 'OPEN',
      createdAt: now,
    };

    const reporterParty = {
      id: reporterId,
      displayId: '103356',
      name: 'shakil meskat',
      username: '@shakil_2205',
      email: 'shakil@tuki.test',
      avatarUrl: null,
      role: UserRole.USER,
      isBanned: false,
      suspendedUntil: null,
    };

    const reportedParty = {
      id: reportedId,
      displayId: '369380',
      name: 'Mrs',
      username: '@fgdfgdfg_9685',
      email: 'mrs@tuki.test',
      avatarUrl: null,
      role: UserRole.USER,
      isBanned: false,
      suspendedUntil: null,
    };

    const mockPrisma = {
      userReport: {
        count: vi.fn().mockImplementation(async (args?: { where?: { status?: string } }) => {
          const st = args?.where?.status;
          if (!st) return 1;
          return st === reportRow.status ? 1 : 0;
        }),
        findMany: vi.fn().mockImplementation(async () => [reportRow]),
        findUnique: vi.fn().mockImplementation(async ({ where }: { where: { id: string } }) =>
          where.id === reportId ? reportRow : null,
        ),
        update: vi.fn().mockImplementation(async ({ data }: { data: { status: string } }) => {
          reportRow.status = data.status;
          return reportRow;
        }),
      },
      user: {
        findMany: vi.fn().mockResolvedValue([reporterParty, reportedParty]),
      },
    } as unknown as PrismaClient;

    return createApp(
      createContainer({
        prisma: mockPrisma,
        loadAccountStatus: async (uid) => ({
          isVerified: true,
          isGuest: false,
          isBanned: false,
          suspendedUntil: null,
          role: uid === adminId ? UserRole.ADMIN : UserRole.USER,
        }),
      }),
    );
  }

  it('GET /admin/reports enforces ADMIN role and returns reporter + reportedUser details', async () => {
    const app = buildReportsApp();

    const denied = await request(app)
      .get('/api/v1/admin/reports')
      .set('Authorization', `Bearer ${userToken}`);
    expect(denied.status).toBe(403);

    const listRes = await request(app)
      .get('/api/v1/admin/reports?status=OPEN&search=Mrs')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(listRes.status).toBe(200);
    expect(listRes.body.data).toMatchObject({
      totalCount: 1,
      openCount: 1,
      reviewedCount: 0,
      dismissedCount: 0,
    });
    expect(listRes.body.data.reports[0]).toMatchObject({
      id: reportId,
      reason: 'Harassment or Abuse',
      details: 'Sending abusive messages in chat',
      status: 'OPEN',
      reporter: { displayId: '103356', name: 'shakil meskat' },
      reportedUser: { displayId: '369380', name: 'Mrs' },
    });

    const patchRes = await request(app)
      .patch(`/api/v1/admin/reports/${reportId}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'REVIEWED' });
    expect(patchRes.status).toBe(200);
    expect(patchRes.body.data.status).toBe('REVIEWED');
  });

  it('listConversations hides blocked peers and getMessages rejects blocked peers with 403', async () => {
    const realtime = { emitToUser: vi.fn(), emitToUsers: vi.fn(), broadcast: vi.fn() };
    const presence = { isUserOnline: vi.fn().mockReturnValue(false), getOnlineUserIds: vi.fn() };

    const mockPrisma = {
      conversation: {
        findMany: vi.fn().mockResolvedValue([
          {
            id: '6b0bc4a172aae9e26c3700e9',
            participantIds: [reporterId, reportedId],
            lastMessage: 'hidden',
            lastMessageSenderId: reportedId,
            lastMessageAt: new Date(),
          },
        ]),
      },
      userBlock: {
        findMany: vi.fn().mockResolvedValue([{ blockerId: reporterId, blockedUserId: reportedId }]),
        findFirst: vi.fn().mockResolvedValue({ id: '6b0bc4a172aae9e26c3700f0' }),
      },
      user: {
        findUnique: vi.fn().mockResolvedValue({
          id: reportedId,
          displayId: '369380',
          name: 'Mrs',
          username: '@fgdfgdfg_9685',
          avatarUrl: null,
          isOnline: false,
          lastSeenAt: null,
          level: 2,
          isVip: false,
        }),
      },
    } as unknown as PrismaClient;

    const repo = new PrismaMessageRepository(mockPrisma, realtime, presence);
    const inbox = await repo.listConversations(reporterId);
    expect(inbox).toEqual([]);

    await expect(repo.getMessages(reporterId, reportedId)).rejects.toMatchObject({
      statusCode: 403,
    });
  });
});
