import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { Gender, PrismaClient, ResellerStatus, UserRole } from '@prisma/client';
import { signAccessToken } from '@core/utils/jwt';
import { createApp } from '../src/app';
import { createContainer } from '../src/core/di/container';

describe('Admin Reseller KYC Approval/Cancel & User Role Sync Integration', () => {
  const adminId = '6b0bc4a172aae9e26c3700a1';
  const userId = '6b0bc4a172aae9e26c3700b2';
  const applicationId = '6b0bc4a172aae9e26c3700f9';

  const adminToken = signAccessToken({ sub: adminId, role: 'ADMIN', isGuest: false });
  const userToken = signAccessToken({ sub: userId, role: 'USER', isGuest: false });

  function buildTestApp() {
    const now = new Date('2026-12-07T10:20:00.000Z');
    let currentStatus: ResellerStatus = ResellerStatus.pending;
    let currentRole: UserRole = UserRole.USER;
    let currentNote: string | null = null;

    const appRecord = {
      id: applicationId,
      userId,
      fullName: 'Shakil Seller',
      phone: '+8801711223344',
      gender: Gender.Male,
      dateOfBirth: new Date('2000-01-15T00:00:00.000Z'),
      selfieUrl: 'https://res.cloudinary.com/demo/image/upload/selfie.jpg',
      nidFrontUrl: 'https://res.cloudinary.com/demo/image/upload/front.jpg',
      nidBackUrl: 'https://res.cloudinary.com/demo/image/upload/back.jpg',
      status: currentStatus,
      adminNote: currentNote,
      createdAt: now,
      updatedAt: now,
    };

    const tx = {
      resellerApplication: {
        findUnique: vi.fn().mockImplementation(async () => ({
          ...appRecord,
          status: currentStatus,
          adminNote: currentNote,
        })),
        update: vi.fn().mockImplementation(async ({ data }: { data: Partial<typeof appRecord> }) => {
          currentStatus = data.status ?? currentStatus;
          currentNote = data.adminNote ?? null;
          return { ...appRecord, status: currentStatus, adminNote: currentNote };
        }),
      },
      user: {
        findUnique: vi.fn().mockImplementation(async () => ({
          id: userId,
          name: 'Shakil',
          displayId: '103356',
          email: 'shakil@tuki.test',
          role: currentRole,
        })),
        update: vi.fn().mockImplementation(async ({ data }: { data: { role?: UserRole } }) => {
          if (data.role) currentRole = data.role;
          return {
            id: userId,
            name: 'Shakil',
            displayId: '103356',
            email: 'shakil@tuki.test',
            role: currentRole,
          };
        }),
      },
    };

    const mockPrisma = {
      resellerApplication: {
        findMany: vi.fn().mockImplementation(async () => [
          { ...appRecord, status: currentStatus, adminNote: currentNote },
        ]),
        count: vi.fn().mockResolvedValue(1),
      },
      user: {
        findMany: vi.fn().mockImplementation(async () => [
          {
            id: userId,
            name: 'Shakil',
            displayId: '103356',
            email: 'shakil@tuki.test',
            role: currentRole,
          },
        ]),
        findUnique: vi.fn().mockImplementation(async ({ where }: { where: { id: string } }) => {
          if (where.id === adminId) {
            return {
              id: adminId,
              isBanned: false,
              suspendedUntil: null,
              role: UserRole.ADMIN,
            };
          }
          return {
            id: userId,
            displayId: '103356',
            name: 'Shakil',
            username: '@shakil',
            avatarUrl: null,
            coverUrl: null,
            bio: '',
            phone: null,
            gender: null,
            dateOfBirth: null,
            country: 'Bangladesh',
            countryFlag: '🇧🇩',
            level: 0,
            isVip: false,
            vipTier: null,
            followersCount: 0,
            followingCount: 0,
            likesCount: 0,
            referralCode: 'TUKI1234',
            role: currentRole,
            isBanned: false,
            suspendedUntil: null,
            wallet: { diamonds: 4000, beans: 1000 },
          };
        }),
      },
      $transaction: vi
        .fn()
        .mockImplementation(async (cb: (client: typeof tx) => Promise<unknown>) => cb(tx)),
    } as unknown as PrismaClient;

    const emitToUser = vi.fn();
    const container = createContainer({
      prisma: mockPrisma,
      checkDatabaseHealth: async () => true,
      loadAccountStatus: async (id) => ({
        isVerified: true,
        isGuest: false,
        isBanned: false,
        suspendedUntil: null,
        role: id === adminId ? UserRole.ADMIN : currentRole,
      }),
    });
    container.realtimePublisher.emitToUser = emitToUser;
    return { app: createApp(container), emitToUser };
  }

  it('denies non-ADMIN callers on /api/v1/admin/resellers', async () => {
    const { app } = buildTestApp();
    const res = await request(app)
      .get('/api/v1/admin/resellers')
      .set('Authorization', `Bearer ${userToken}`);
    expect(res.status).toBe(403);
  });

  it('lists reseller applications and promotes User.role to RESELLER on approve', async () => {
    const { app, emitToUser } = buildTestApp();

    const listRes = await request(app)
      .get('/api/v1/admin/resellers')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(listRes.status).toBe(200);
    expect(listRes.body.data.applications).toHaveLength(1);
    expect(listRes.body.data.applications[0].userRole).toBe('USER');

    const approveRes = await request(app)
      .post(`/api/v1/admin/resellers/${applicationId}/approve`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ adminNote: 'NID & selfie verified' });
    expect(approveRes.status).toBe(200);
    expect(approveRes.body.data.status).toBe('approved');
    expect(approveRes.body.data.userRole).toBe('RESELLER');
    expect(emitToUser).toHaveBeenCalledWith(
      userId,
      'reseller:status_updated',
      expect.objectContaining({ action: 'approved', role: 'RESELLER', status: 'approved' }),
    );

    const profileRes = await request(app)
      .get('/api/v1/user/profile')
      .set('Authorization', `Bearer ${userToken}`);
    expect(profileRes.status).toBe(200);
    expect(profileRes.body.data.role).toBe('RESELLER');
  });

  it('cancels/rejects application and reverts User.role back to USER', async () => {
    const { app, emitToUser } = buildTestApp();

    await request(app)
      .post(`/api/v1/admin/resellers/${applicationId}/approve`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({});

    const rejectRes = await request(app)
      .post(`/api/v1/admin/resellers/${applicationId}/reject`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ adminNote: 'Blurry NID image' });
    expect(rejectRes.status).toBe(200);
    expect(rejectRes.body.data.status).toBe('rejected');
    expect(rejectRes.body.data.userRole).toBe('USER');
    expect(emitToUser).toHaveBeenCalledWith(
      userId,
      'reseller:status_updated',
      expect.objectContaining({ action: 'rejected', role: 'USER', status: 'rejected' }),
    );
  });
});
