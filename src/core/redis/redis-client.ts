import Redis from 'ioredis';
import { logger } from '../logger/logger';

export function createRedisClient(redisUrl: string, name = 'main'): Redis {
  const client = new Redis(redisUrl, {
    maxRetriesPerRequest: null,
    enableReadyCheck: true,
    lazyConnect: false,
  });

  client.on('error', (err) => {
    logger.warn({ err: err.message, redisClient: name }, 'Redis connection error');
  });

  client.on('ready', () => {
    logger.info({ redisClient: name }, 'Redis connection ready');
  });

  return client;
}

export function createRedisPubSubPair(redisUrl: string): { pubClient: Redis; subClient: Redis } {
  const pubClient = createRedisClient(redisUrl, 'socket-pub');
  const subClient = pubClient.duplicate();
  subClient.on('error', (err) => {
    logger.warn({ err: err.message, redisClient: 'socket-sub' }, 'Redis sub connection error');
  });
  return { pubClient, subClient };
}
