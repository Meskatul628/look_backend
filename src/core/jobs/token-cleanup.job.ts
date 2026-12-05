import { PrismaClient } from '@prisma/client';
import { prisma as defaultPrisma } from '../database/prisma';
import { logger } from '../logger/logger';

export interface TokenCleanupResult {
  deletedOtps: number;
  deletedRefreshTokens: number;
}

export interface TokenCleanupJobHandle {
  stop: () => void;
  runNow: () => Promise<TokenCleanupResult>;
}

const DEFAULT_INTERVAL_MS = 60 * 60 * 1000; // 1 hour

/**
 * Removes expired or stale consumed OtpCode and RefreshToken records.
 */
export async function cleanupExpiredTokens(
  db: PrismaClient = defaultPrisma,
  now: Date = new Date(),
): Promise<TokenCleanupResult> {
  const consumedCutoff = new Date(now.getTime() - 24 * 60 * 60 * 1000);
  const revokedCutoff = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);

  const [otpRes, tokenRes] = await Promise.all([
    db.otpCode.deleteMany({
      where: {
        OR: [{ expiresAt: { lt: now } }, { consumedAt: { isSet: true, lt: consumedCutoff } }],
      },
    }),
    db.refreshToken.deleteMany({
      where: {
        OR: [{ expiresAt: { lt: now } }, { revokedAt: { isSet: true, lt: revokedCutoff } }],
      },
    }),
  ]);

  return {
    deletedOtps: otpRes.count,
    deletedRefreshTokens: tokenRes.count,
  };
}

export function startTokenCleanupJob(
  options: {
    db?: PrismaClient;
    intervalMs?: number;
    runOnStart?: boolean;
  } = {},
): TokenCleanupJobHandle {
  const db = options.db ?? defaultPrisma;
  const intervalMs = options.intervalMs ?? DEFAULT_INTERVAL_MS;

  const runNow = async (): Promise<TokenCleanupResult> => {
    try {
      const result = await cleanupExpiredTokens(db);
      if (result.deletedOtps > 0 || result.deletedRefreshTokens > 0) {
        logger.info(result, 'Scheduled token cleanup completed');
      }
      return result;
    } catch (err) {
      logger.warn({ err }, 'Scheduled token cleanup failed');
      return { deletedOtps: 0, deletedRefreshTokens: 0 };
    }
  };

  if (options.runOnStart) {
    void runNow();
  }

  const timer = setInterval(() => {
    void runNow();
  }, intervalMs);
  timer.unref();

  return {
    stop: () => clearInterval(timer),
    runNow,
  };
}
