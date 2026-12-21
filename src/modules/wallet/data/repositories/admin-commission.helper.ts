import { Prisma } from '@prisma/client';

/**
 * Credits the primary ADMIN user's wallet with the platform's 50% share
 * from a gift or paid call transaction.
 */
export async function creditAdminShare(
  tx: Prisma.TransactionClient,
  amount: number,
  referenceId: string,
  note: string,
): Promise<void> {
  if (amount <= 0) return;

  const admin = await tx.user.findFirst({
    where: { role: 'ADMIN' },
    orderBy: { createdAt: 'asc' },
    select: { id: true },
  });
  if (!admin) return;

  const adminWallet = await tx.wallet.upsert({
    where: { userId: admin.id },
    update: { beans: { increment: amount } },
    create: { userId: admin.id, diamonds: 0, beans: amount },
  });

  await tx.walletTransaction.create({
    data: {
      userId: admin.id,
      currency: 'BEANS',
      type: 'ADMIN_ADJUSTMENT',
      amount,
      balanceAfter: adminWallet.beans,
      referenceId,
      note,
    },
  });
}
