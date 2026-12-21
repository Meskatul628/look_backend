import { PrismaClient } from '@prisma/client';
import { EconomyConstants, splitHostAndAdminShare } from '@core/constants/economy';
import { runTxWithRetry } from '@core/utils/prisma-tx';
import { creditAdminShare } from '../../../wallet/data/repositories/admin-commission.helper';

/** Length of one billed period for Live Now guests. */
export const GUEST_BILLING_PERIOD_MS = 60_000;

export type GuestChargeResult =
  | {
      status: 'charged';
      roomId: string;
      hostId: string;
      guestId: string;
      ratePerMinute: number;
      remainingDiamonds: number;
      beansEarned: number;
      hostBeans: number;
      paidUntil: string;
      /** The guest cannot pay for the next minute. */
      lowBalance: boolean;
    }
  | { status: 'free'; roomId: string; guestId: string; paidUntil: string }
  | {
      status: 'insufficient';
      roomId: string;
      hostId: string;
      guestId: string;
      ratePerMinute: number;
      balance: number;
    }
  | { status: 'skipped' };

/**
 * Charges a seated guest for the next minute: diamonds from the guest, the
 * same value as beans to the host. Safe to call twice for the same minute
 * (the `paidUntil` cursor is claimed first, so only one call charges).
 */
export async function chargeGuestMinute(
  prisma: PrismaClient,
  roomId: string,
  guestId: string,
  now: Date = new Date(),
): Promise<GuestChargeResult> {
  const room = await prisma.liveRoom.findUnique({ where: { id: roomId } });
  if (!room || room.status !== 'LIVE') return { status: 'skipped' };

  const seat = await prisma.multiGuestRequest.findUnique({
    where: { roomId_userId: { roomId, userId: guestId } },
  });
  if (!seat || seat.status !== 'APPROVED') return { status: 'skipped' };
  if (seat.paidUntil && seat.paidUntil.getTime() > now.getTime()) {
    return { status: 'skipped' };
  }

  const rate = Math.max(0, room.coinsPerMinute);
  const base =
    seat.paidUntil && seat.paidUntil.getTime() > now.getTime() - GUEST_BILLING_PERIOD_MS
      ? seat.paidUntil
      : now;
  const nextPaidUntil = new Date(base.getTime() + GUEST_BILLING_PERIOD_MS);

  // Claim this minute so a parallel tick cannot charge it again.
  const claimed = await prisma.multiGuestRequest.updateMany({
    where: {
      id: seat.id,
      status: 'APPROVED',
      ...(seat.paidUntil
        ? { paidUntil: seat.paidUntil }
        : { OR: [{ paidUntil: null }, { paidUntil: { isSet: false } }] }),
    },
    data: { paidUntil: nextPaidUntil },
  });
  if (claimed.count !== 1) return { status: 'skipped' };

  if (rate === 0) {
    return { status: 'free', roomId, guestId, paidUntil: nextPaidUntil.toISOString() };
  }

  try {
    // Retries if another write (a gift, the billing tick) hits the same wallet.
    return await runTxWithRetry(prisma, async (tx) => {
      const paid = await tx.wallet.updateMany({
        where: { userId: guestId, diamonds: { gte: rate } },
        data: { diamonds: { decrement: rate } },
      });
      if (paid.count !== 1) {
        const wallet = await tx.wallet.findUnique({ where: { userId: guestId } });
        throw new InsufficientGuestBalance(wallet?.diamonds ?? 0);
      }
      const guestWallet = await tx.wallet.findUnique({ where: { userId: guestId } });
      const remainingDiamonds = guestWallet?.diamonds ?? 0;

      await tx.user.update({
        where: { id: guestId },
        data: { historicalConsumption: { increment: rate } },
      });

      const { hostBeans: beansEarned, adminShare } = splitHostAndAdminShare(
        rate,
        EconomyConstants.CALL_RECEIVER_SHARE_PERCENT,
      );
      const hostWallet = await tx.wallet.upsert({
        where: { userId: room.hostId },
        update: { beans: { increment: beansEarned } },
        create: { userId: room.hostId, diamonds: 0, beans: beansEarned },
      });

      await tx.multiGuestRequest.update({
        where: { id: seat.id },
        data: { totalCharged: { increment: rate } },
      });

      const ref = `live_guest_${seat.id}_${nextPaidUntil.getTime()}`;
      await tx.walletTransaction.createMany({
        data: [
          {
            userId: guestId,
            currency: 'DIAMONDS',
            type: 'CALL_SPENT',
            amount: -rate,
            balanceAfter: remainingDiamonds,
            referenceId: ref,
            note: `Live Now guest seat (1 min) in room ${room.id}`,
          },
          {
            userId: room.hostId,
            currency: 'BEANS',
            type: 'CALL_EARNED',
            amount: beansEarned,
            balanceAfter: hostWallet.beans,
            referenceId: ref,
            note: 'Live Now guest earnings (1 min)',
          },
        ],
      });

      await creditAdminShare(
        tx,
        adminShare,
        ref,
        `Admin 50% share from call in room ${room.id} (1 min)`,
      );

      return {
        status: 'charged' as const,
        roomId,
        hostId: room.hostId,
        guestId,
        ratePerMinute: rate,
        remainingDiamonds,
        beansEarned,
        hostBeans: hostWallet.beans,
        paidUntil: nextPaidUntil.toISOString(),
        lowBalance: remainingDiamonds < rate,
      };
    });
  } catch (err) {
    // Give the claimed minute back; the caller removes the guest.
    await prisma.multiGuestRequest.updateMany({
      where: { id: seat.id, paidUntil: nextPaidUntil },
      data: { paidUntil: seat.paidUntil ?? null },
    });
    if (err instanceof InsufficientGuestBalance) {
      return {
        status: 'insufficient',
        roomId,
        hostId: room.hostId,
        guestId,
        ratePerMinute: rate,
        balance: err.balance,
      };
    }
    throw err;
  }
}

class InsufficientGuestBalance extends Error {
  constructor(public readonly balance: number) {
    super('Insufficient diamonds');
  }
}

/** Seated guests whose paid time has run out (or rooms that ended). */
export async function findDueGuestSeats(
  prisma: PrismaClient,
  now: Date = new Date(),
): Promise<{ roomId: string; userId: string }[]> {
  const rows = await prisma.multiGuestRequest.findMany({
    where: {
      status: 'APPROVED',
      // Only private calls are billed per minute.
      kind: 'SINGLE',
      OR: [{ paidUntil: null }, { paidUntil: { isSet: false } }, { paidUntil: { lte: now } }],
    },
    select: { roomId: true, userId: true },
    take: 500,
  });
  return rows;
}

/** Diamonds a user has right now (0 without a wallet). */
export async function getDiamondBalance(prisma: PrismaClient, userId: string): Promise<number> {
  const wallet = await prisma.wallet.findUnique({ where: { userId } });
  return wallet?.diamonds ?? 0;
}
