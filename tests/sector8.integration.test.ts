import Redis from 'ioredis';
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { IPresenceStore } from '@core/interfaces/presence-tracker';
import { createRedisRateLimitStore } from '@core/middleware/rate-limit.middleware';
import { SentryErrorTracker } from '@core/observability/error-tracker';
import { QueuedOtpSender } from '@core/providers/queued-otp.sender';
import { InlineJobQueue } from '@core/queue/bullmq-queue.service';
import { RedisPresenceStore } from '@core/redis/redis-presence.store';
import { createApp } from '../src/app';
import { createContainer } from '../src/core/di/container';

describe('Sector 8 — Redis Scaling, Queue, Observability & Metrics Tests', () => {
  it('RedisPresenceStore caches presence in Redis and falls back to DB store for misses', async () => {
    const storeMap = new Map<string, string>();
    const mockRedis = {
      set: vi.fn().mockImplementation(async (key: string, val: string) => {
        storeMap.set(key, val);
        return 'OK';
      }),
      mget: vi
        .fn()
        .mockImplementation(async (keys: string[]) => keys.map((k) => storeMap.get(k) ?? null)),
    } as unknown as Redis;

    const fallback: IPresenceStore = {
      updateUserPresence: vi.fn().mockResolvedValue(undefined),
      getPresenceBatch: vi
        .fn()
        .mockResolvedValue([
          { id: 'u2', isOnline: false, lastSeenAt: new Date('2026-12-01T10:00:00.000Z') },
        ]),
    };

    const presence = new RedisPresenceStore(mockRedis, fallback);
    await presence.updateUserPresence('u1', true, new Date('2026-12-01T12:00:00.000Z'));

    const batch = await presence.getPresenceBatch(['u1', 'u2']);
    expect(batch).toHaveLength(2);
    expect(batch.find((u) => u.id === 'u1')?.isOnline).toBe(true);
    expect(batch.find((u) => u.id === 'u2')?.isOnline).toBe(false);
    expect(fallback.getPresenceBatch).toHaveBeenCalledWith(['u2']);
  });

  it('InlineJobQueue + QueuedOtpSender dispatches OTP and notification jobs and tracks stats', async () => {
    const sendOtp = vi.fn().mockResolvedValue(undefined);
    const emitToUser = vi.fn();

    const queue = new InlineJobQueue(
      { sendOtp },
      { emitToUser, emitToUsers: vi.fn(), broadcast: vi.fn() },
    );
    const queuedOtp = new QueuedOtpSender(queue);

    await queuedOtp.sendOtp({
      target: 'test@tuki.app',
      code: '123456',
      purpose: 'SIGN_UP',
    });
    await queue.enqueueNotification({
      userId: 'u1',
      title: 'Welcome',
      body: 'Joined Tuki!',
    });
    await queue.enqueueMediaProcessing({
      postId: 'p1',
      mediaUrls: ['/uploads/posts/demo.png'],
    });

    expect(sendOtp).toHaveBeenCalledTimes(1);
    expect(emitToUser).toHaveBeenCalledWith('u1', 'notification:new', expect.any(Object));
    expect(queue.getStats()).toEqual({
      backend: 'inline',
      queuedCount: 3,
      completedCount: 3,
      failedCount: 0,
    });
  });

  it('SentryErrorTracker parses valid DSN cleanly and creates rate-limit Redis store', () => {
    const parsed = SentryErrorTracker.parseDsn('https://abc123def@o123.ingest.sentry.io/456789');
    expect(parsed).toEqual({
      endpoint: 'https://o123.ingest.sentry.io/api/456789/store/',
      publicKey: 'abc123def',
    });
    expect(SentryErrorTracker.parseDsn('invalid-dsn')).toBeNull();

    const mockRedis = { call: vi.fn().mockResolvedValue('OK') } as unknown as Redis;
    const rlStore = createRedisRateLimitStore(mockRedis, 'rl:test:');
    expect(rlStore).toBeDefined();
  });

  it('GET /metrics exposes Prometheus text format and JSON snapshot with queue stats', async () => {
    const container = createContainer({
      checkDatabaseHealth: vi.fn().mockResolvedValue(true),
    });
    const app = createApp(container);

    const healthRes = await request(app).get('/health');
    expect(healthRes.status).toBe(200);

    const promRes = await request(app).get('/metrics');
    expect(promRes.status).toBe(200);
    expect(promRes.text).toContain('tuki_http_requests_total');
    expect(promRes.text).toContain('tuki_socket_active_connections');
    expect(promRes.text).toContain('tuki_process_uptime_seconds');

    const jsonRes = await request(app).get('/metrics?format=json');
    expect(jsonRes.status).toBe(200);
    expect(jsonRes.body.data.totalHttpRequests).toBeGreaterThanOrEqual(2);
    expect(jsonRes.body.data.queue.backend).toBe('inline');
  });
});
