import { PrismaClient } from '@prisma/client';
import { ForbiddenError } from '../errors/app-error';

/** Works with both the root client and an interactive transaction client. */
type UserBlockReader = Pick<PrismaClient, 'userBlock'>;

/** True when either user has blocked the other. A block cuts contact both ways. */
export async function isBlockedBetween(
  db: UserBlockReader,
  userId: string,
  otherUserId: string,
): Promise<boolean> {
  if (userId === otherUserId) return false;
  const block = await db.userBlock.findFirst({
    where: {
      OR: [
        { blockerId: userId, blockedUserId: otherUserId },
        { blockerId: otherUserId, blockedUserId: userId },
      ],
    },
    select: { id: true },
  });
  return Boolean(block);
}

export async function assertNotBlocked(
  db: UserBlockReader,
  userId: string,
  otherUserId: string,
  message: string,
): Promise<void> {
  if (await isBlockedBetween(db, userId, otherUserId)) {
    throw new ForbiddenError(message);
  }
}
