import { describe, expect, it, vi } from 'vitest';
import { PrismaClient } from '@prisma/client';
import { cleanupExpiredTokens } from '@core/jobs/token-cleanup.job';
import {
  assertAccountStanding,
  requireActiveAccount,
  requireRole,
} from '@core/middleware/auth.middleware';
import { LoginBruteForceGuard } from '@core/security/security-audit';
import {
  socketChatMarkReadSchema,
  socketChatSendSchema,
  socketChatTypingSchema,
  socketPresenceQuerySchema,
} from '@core/validators/common.validator';
import { ForbiddenError, UnauthorizedError } from '@core/errors/app-error';
import { NextFunction, Request, Response } from 'express';

describe('Security guards, Socket Zod validators & Cleanup job', () => {
  it('LoginBruteForceGuard locks after repeated failures and resets on clear', () => {
    const guard = new LoginBruteForceGuard({ maxAttempts: 3, windowMs: 60_000, lockoutMs: 60_000 });
    const email = 'user@example.com';

    guard.assertNotLocked(email, 1000);
    guard.recordFailure(email, 'wrong_password', 1000);
    guard.recordFailure(email, 'wrong_password', 2000);
    guard.assertNotLocked(email, 2500);

    guard.recordFailure(email, 'wrong_password', 3000);
    expect(() => guard.assertNotLocked(email, 4000)).toThrow(/Too many failed login attempts/);

    guard.clear(email);
    expect(() => guard.assertNotLocked(email, 4500)).not.toThrow();
  });

  it('assertAccountStanding enforces ban, temporary suspension, and verification rules', () => {
    expect(() => assertAccountStanding(null, { userId: 'u1' })).toThrow(UnauthorizedError);

    expect(() =>
      assertAccountStanding(
        {
          isVerified: true,
          isGuest: false,
          isBanned: true,
          suspendedUntil: null,
          role: 'USER',
        },
        { userId: 'u1' },
      ),
    ).toThrow(ForbiddenError);

    expect(() =>
      assertAccountStanding(
        {
          isVerified: true,
          isGuest: false,
          isBanned: false,
          suspendedUntil: new Date(Date.now() + 60_000),
          role: 'USER',
        },
        { userId: 'u1' },
      ),
    ).toThrow(/suspended until/);

    expect(() =>
      assertAccountStanding(
        {
          isVerified: false,
          isGuest: false,
          isBanned: false,
          suspendedUntil: null,
          role: 'USER',
        },
        { userId: 'u1' },
      ),
    ).toThrow(/not verified/);

    expect(() =>
      assertAccountStanding(
        {
          isVerified: true,
          isGuest: false,
          isBanned: false,
          suspendedUntil: null,
          role: 'USER',
        },
        { userId: 'u1' },
      ),
    ).not.toThrow();
  });

  it('requireRole allows matching roles and blocks unauthorized roles', () => {
    const adminOnly = requireRole('ADMIN');
    const res = {} as Response;

    const noUserNext = vi.fn<NextFunction>();
    adminOnly({ originalUrl: '/admin' } as Request, res, noUserNext);
    expect(noUserNext).toHaveBeenCalledWith(expect.any(UnauthorizedError));

    const wrongRoleNext = vi.fn<NextFunction>();
    adminOnly(
      { originalUrl: '/admin', user: { sub: 'u1', role: 'USER', isGuest: false } } as Request,
      res,
      wrongRoleNext,
    );
    expect(wrongRoleNext).toHaveBeenCalledWith(expect.any(ForbiddenError));

    const validNext = vi.fn<NextFunction>();
    adminOnly(
      { originalUrl: '/admin', user: { sub: 'u2', role: 'ADMIN', isGuest: false } } as Request,
      res,
      validNext,
    );
    expect(validNext).toHaveBeenCalledWith();
  });

  it('requireActiveAccount updates req.user.role from persistence snapshot', async () => {
    const middleware = requireActiveAccount(async () => ({
      isVerified: true,
      isGuest: false,
      isBanned: false,
      suspendedUntil: null,
      role: 'RESELLER',
    }));

    const req = {
      user: { sub: 'u1', role: 'USER', isGuest: false },
    } as Request;
    const next = vi.fn<NextFunction>();

    await middleware(req, {} as Response, next);
    expect(next).toHaveBeenCalledWith();
    expect(req.user?.role).toBe('RESELLER');
  });

  it('validates Socket.IO event payloads with Zod schemas', () => {
    const validId = '6b0bc4a172aae9e26c3700e2';
    expect(socketChatSendSchema.safeParse({ peerId: 'bad', text: 'hi' }).success).toBe(false);
    expect(socketChatSendSchema.safeParse({ peerId: validId, text: 'hello' }).success).toBe(true);

    expect(socketChatMarkReadSchema.safeParse({}).success).toBe(false);
    expect(socketChatMarkReadSchema.safeParse({ conversationId: validId }).success).toBe(true);

    expect(socketChatTypingSchema.safeParse({ peerId: validId, isTyping: true }).success).toBe(
      true,
    );
    expect(socketPresenceQuerySchema.safeParse({ userIds: ['invalid'] }).success).toBe(false);
    expect(socketPresenceQuerySchema.safeParse({ userIds: [validId] }).success).toBe(true);
  });

  it('cleanupExpiredTokens deletes stale OTP and RefreshToken rows', async () => {
    const mockDb = {
      otpCode: { deleteMany: vi.fn().mockResolvedValue({ count: 4 }) },
      refreshToken: { deleteMany: vi.fn().mockResolvedValue({ count: 2 }) },
    } as unknown as PrismaClient;

    const result = await cleanupExpiredTokens(mockDb, new Date('2026-12-01T00:00:00Z'));
    expect(result).toEqual({ deletedOtps: 4, deletedRefreshTokens: 2 });
    expect(mockDb.otpCode.deleteMany).toHaveBeenCalledTimes(1);
    expect(mockDb.refreshToken.deleteMany).toHaveBeenCalledTimes(1);
  });
});
