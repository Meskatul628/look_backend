import { PrismaClient } from '@prisma/client';
import { env } from '../config/env';
import { logger } from '../logger/logger';

const globalForPrisma = globalThis as unknown as { prisma?: PrismaClient };

export const prisma: PrismaClient =
  globalForPrisma.prisma ??
  new PrismaClient({
    log: env.NODE_ENV === 'development' ? ['warn', 'error'] : ['error'],
  });

if (env.NODE_ENV !== 'production') {
  globalForPrisma.prisma = prisma;
}

export async function connectDatabase(): Promise<boolean> {
  try {
    await prisma.$connect();
    await prisma.$runCommandRaw({ ping: 1 });
    logger.info('MongoDB connected via Prisma');
    return true;
  } catch (err) {
    if (env.NODE_ENV === 'production') {
      logger.fatal({ err }, 'MongoDB connection failed on startup in production; aborting boot');
      throw err;
    }
    logger.warn({ err }, 'MongoDB connection unavailable on startup (check DATABASE_URL)');
    return false;
  }
}

export async function checkDatabaseHealth(): Promise<boolean> {
  try {
    await prisma.$runCommandRaw({ ping: 1 });
    return true;
  } catch {
    return false;
  }
}

export async function disconnectDatabase(): Promise<void> {
  await prisma.$disconnect();
}
