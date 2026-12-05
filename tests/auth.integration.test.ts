import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { PrismaClient } from '@prisma/client';
import { createApp } from '../src/app';
import { createContainer } from '../src/core/di/container';
import { LoginBruteForceGuard } from '@core/security/security-audit';
import { hashPassword } from '@core/utils/crypto';
import { PrismaAuthRepository } from '@modules/auth/data/repositories/prisma-auth.repository';

describe('System, Swagger & Auth Integration Tests', () => {
  it('serves /health, /ready, /api-docs.json and /api-docs UI cleanly', async () => {
    const appUp = createApp(createContainer({ checkDatabaseHealth: async () => true }));
    const healthRes = await request(appUp).get('/health');
    expect(healthRes.status).toBe(200);
    expect(healthRes.body.success).toBe(true);
    expect(healthRes.body.data.status).toBe('up');

    const readyRes = await request(appUp).get('/ready');
    expect(readyRes.status).toBe(200);
    expect(readyRes.body.data.database).toBe('connected');

    const docsJsonRes = await request(appUp).get('/api-docs.json');
    expect(docsJsonRes.status).toBe(200);
    expect(docsJsonRes.body.openapi).toBe('3.0.3');

    const docsUiRes = await request(appUp).get('/api-docs/');
    expect(docsUiRes.status).toBe(200);
    expect(docsUiRes.text).toContain('Tuki API Docs');

    const appDown = createApp(createContainer({ checkDatabaseHealth: async () => false }));
    const readyDownRes = await request(appDown).get('/ready');
    expect(readyDownRes.status).toBe(503);
  });

  it('rejects malformed /auth/register body via Zod validation', async () => {
    const app = createApp(createContainer({ checkDatabaseHealth: async () => true }));
    const res = await request(app).post('/api/v1/auth/register').send({
      email: 'not-an-email',
      password: '123',
    });

    expect(res.status).toBe(400);
    expect(res.body.success).toBe(false);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('enforces brute-force lockout and banned-user denial in PrismaAuthRepository', async () => {
    const passwordHash = await hashPassword('SecretPass123!');
    const mockUser = {
      id: '6b0bc4a172aae9e26c3700e1',
      displayId: '100001',
      name: 'Banned User',
      username: 'banned_user',
      email: 'banned@example.com',
      passwordHash,
      isGuest: false,
      isVerified: true,
      isBanned: true,
      suspendedUntil: null,
      role: 'USER' as const,
      avatarUrl: null,
      coverUrl: null,
      bio: '',
      country: 'Bangladesh',
      countryFlag: '🇧🇩',
      gender: null,
      dateOfBirth: null,
      level: 0,
      isVip: false,
      vipTier: null,
      referralCode: 'REF001',
    };

    const mockPrisma = {
      user: {
        findFirst: vi.fn().mockResolvedValue(mockUser),
      },
    } as unknown as PrismaClient;

    const repo = new PrismaAuthRepository(
      mockPrisma,
      { sendOtp: vi.fn() },
      new LoginBruteForceGuard({ maxAttempts: 2, windowMs: 60_000, lockoutMs: 60_000 }),
    );

    await expect(repo.loginWithEmail('banned@example.com', 'Wrong1')).rejects.toThrow(
      /Invalid email or password/,
    );
    await expect(repo.loginWithEmail('banned@example.com', 'Wrong2')).rejects.toThrow(
      /Invalid email or password/,
    );
    await expect(repo.loginWithEmail('banned@example.com', 'SecretPass123!')).rejects.toThrow(
      /Too many failed login attempts/,
    );

    const freshRepo = new PrismaAuthRepository(
      mockPrisma,
      { sendOtp: vi.fn() },
      new LoginBruteForceGuard(),
    );
    await expect(freshRepo.loginWithEmail('banned@example.com', 'SecretPass123!')).rejects.toThrow(
      /permanently suspended/,
    );
  });
});
