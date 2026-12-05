import { Request, Response } from 'express';
import rateLimit, { Store } from 'express-rate-limit';
import Redis from 'ioredis';
import { RedisStore, type RedisReply } from 'rate-limit-redis';
import { env } from '../config/env';
import { ErrorCodes } from '../constants/error-codes';
import { createRedisClient } from '../redis/redis-client';
import { recordSecurityAudit } from '../security/security-audit';

let sharedRateLimitRedis: Redis | null = null;

function getRateLimitRedisClient(): Redis | null {
  if (!env.REDIS_URL.trim() || env.NODE_ENV === 'test') return null;
  if (!sharedRateLimitRedis) {
    sharedRateLimitRedis = createRedisClient(env.REDIS_URL, 'rate-limit');
  }
  return sharedRateLimitRedis;
}

export function createRedisRateLimitStore(redis: Redis, prefix: string): Store {
  return new RedisStore({
    prefix,
    sendCommand: (...args: string[]) => {
      const [command, ...rest] = args;
      return redis.call(command, ...rest) as Promise<RedisReply>;
    },
  });
}

function createRateLimitHandler(scope: string, message: string) {
  return (req: Request, res: Response): void => {
    recordSecurityAudit('RATE_LIMIT_TRIGGERED', {
      scope,
      ip: req.ip,
      path: req.originalUrl,
    });
    res.status(429).json({
      success: false,
      error: {
        code: ErrorCodes.RATE_LIMITED,
        message,
        details: null,
      },
      requestId: req.requestId ?? null,
    });
  };
}

const rateLimitRedis = getRateLimitRedisClient();

export const globalRateLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 120,
  standardHeaders: true,
  legacyHeaders: false,
  store: rateLimitRedis ? createRedisRateLimitStore(rateLimitRedis, 'rl:global:') : undefined,
  handler: createRateLimitHandler('global', 'Too many requests. Please try again shortly.'),
});

export const authRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 25,
  standardHeaders: true,
  legacyHeaders: false,
  store: rateLimitRedis ? createRedisRateLimitStore(rateLimitRedis, 'rl:auth:') : undefined,
  handler: createRateLimitHandler(
    'auth',
    'Too many authentication attempts. Please try again later.',
  ),
});

export async function closeRateLimitRedis(): Promise<void> {
  if (sharedRateLimitRedis) {
    await sharedRateLimitRedis.quit().catch(() => undefined);
    sharedRateLimitRedis = null;
  }
}
