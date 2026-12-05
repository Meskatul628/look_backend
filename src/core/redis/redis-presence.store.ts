import Redis from 'ioredis';
import { IPresenceStore, UserPresenceRecord } from '../interfaces/presence-tracker';
import { logger } from '../logger/logger';

interface CachedPresence {
  isOnline: boolean;
  lastSeenAt: string;
}

/**
 * Multi-instance Redis-backed Presence Store with optional persistence fallback.
 */
export class RedisPresenceStore implements IPresenceStore {
  private readonly keyPrefix = 'tuki:presence:';
  private readonly ttlSeconds = 7 * 24 * 60 * 60;

  constructor(
    private readonly redis: Redis,
    private readonly fallbackStore?: IPresenceStore,
  ) {}

  async updateUserPresence(userId: string, isOnline: boolean, at: Date): Promise<void> {
    const payload: CachedPresence = { isOnline, lastSeenAt: at.toISOString() };
    await this.redis
      .set(`${this.keyPrefix}${userId}`, JSON.stringify(payload), 'EX', this.ttlSeconds)
      .catch((err: unknown) => {
        logger.warn({ err, userId }, 'Failed to update presence in Redis');
      });

    if (this.fallbackStore) {
      await this.fallbackStore.updateUserPresence(userId, isOnline, at).catch(() => undefined);
    }
  }

  async getPresenceBatch(userIds: string[]): Promise<UserPresenceRecord[]> {
    if (userIds.length === 0) return [];
    const keys = userIds.map((id) => `${this.keyPrefix}${id}`);
    const values = await this.redis.mget(keys).catch(() => keys.map(() => null));

    const results: UserPresenceRecord[] = [];
    const missingIds: string[] = [];

    userIds.forEach((id, idx) => {
      const raw = values[idx];
      if (raw) {
        try {
          const parsed = JSON.parse(raw) as CachedPresence;
          results.push({
            id,
            isOnline: Boolean(parsed.isOnline),
            lastSeenAt: parsed.lastSeenAt ? new Date(parsed.lastSeenAt) : null,
          });
          return;
        } catch {
          // Fall through to missingIds
        }
      }
      missingIds.push(id);
    });

    if (missingIds.length > 0 && this.fallbackStore) {
      const dbRecords = await this.fallbackStore.getPresenceBatch(missingIds).catch(() => []);
      results.push(...dbRecords);
    }

    return results;
  }
}
