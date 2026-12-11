import http from 'node:http';
import { createApp } from './app';
import { env } from './core/config/env';
import { connectDatabase, disconnectDatabase } from './core/database/prisma';
import { createContainer } from './core/di/container';
import { startLiveGuestBillingJob } from './core/jobs/live-guest-billing.job';
import { startLiveRoomSweepJob } from './core/jobs/live-room-sweep.job';
import { startTokenCleanupJob } from './core/jobs/token-cleanup.job';
import { logger } from './core/logger/logger';
import { closeRateLimitRedis } from './core/middleware/rate-limit.middleware';
import { initSocketServer } from './core/socket/socket-server';

async function bootstrap(): Promise<void> {
  await connectDatabase();

  const container = createContainer();
  const app = createApp(container);
  const server = http.createServer(app);
  const io = initSocketServer(server, {
    messageHandlers: container.socketHandlers,
    liveHandlers: container.liveHandlers,
    presenceTracker: container.presenceTracker,
    presenceStore: container.presenceStore,
    realtimePublisher: container.realtimePublisher,
    redisUrl: env.REDIS_URL,
  });
  const cleanupJob = startTokenCleanupJob({ runOnStart: true });
  const billingJob = startLiveGuestBillingJob(container.liveGuestBiller);
  // Presence is tracked in this process (the server runs as one process).
  const sweepJob = startLiveRoomSweepJob(container.liveRoomSweeper);
  // PK battles: results the moment time is up (checked every 3 s).
  const pkSweepJob = startLiveRoomSweepJob(container.pkSweeper, 3_000);

  server.listen(env.PORT, () => {
    logger.info(
      {
        port: env.PORT,
        apiPrefix: env.API_PREFIX,
        env: env.NODE_ENV,
        liveProvider: env.LIVE_PROVIDER,
        redisEnabled: Boolean(env.REDIS_URL.trim()),
      },
      'Tuki Backend server is listening',
    );
  });

  const shutdown = async (signal: string) => {
    logger.info({ signal }, 'Graceful shutdown initiated');
    cleanupJob.stop();
    billingJob.stop();
    sweepJob.stop();
    pkSweepJob.stop();
    io.close();
    server.close(async () => {
      await Promise.all([container.close(), closeRateLimitRedis(), disconnectDatabase()]);
      logger.info('Server and database closed cleanly');
      process.exit(0);
    });

    setTimeout(() => {
      logger.error('Forced shutdown after timeout');
      process.exit(1);
    }, 10_000).unref();
  };

  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));
}

bootstrap().catch((err) => {
  logger.fatal({ err }, 'Failed to start Tuki Backend server');
  process.exit(1);
});
