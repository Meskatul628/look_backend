import { PrismaClient } from '@prisma/client';
import { IPresenceStore, UserPresenceRecord } from '../interfaces/presence-tracker';

/**
 * Prisma-backed persistence adapter for user online/last-seen presence.
 */
export class PrismaPresenceStore implements IPresenceStore {
  constructor(private readonly prisma: PrismaClient) {}

  async updateUserPresence(userId: string, isOnline: boolean, at: Date): Promise<void> {
    await this.prisma.user.update({
      where: { id: userId },
      data: { isOnline, lastSeenAt: at },
    });
  }

  async getPresenceBatch(userIds: string[]): Promise<UserPresenceRecord[]> {
    if (userIds.length === 0) return [];
    return this.prisma.user.findMany({
      where: { id: { in: userIds } },
      select: { id: true, isOnline: true, lastSeenAt: true },
    });
  }
}
