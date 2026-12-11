import { Prisma, PrismaClient } from '@prisma/client';

type TxClient = Prisma.TransactionClient;

/** Prisma codes that mean "the transaction lost a race, try again". */
const RETRYABLE = new Set(['P2034', 'P2028']);

export function isRetryableTxError(err: unknown): boolean {
  if (err instanceof Prisma.PrismaClientKnownRequestError) {
    return RETRYABLE.has(err.code);
  }
  // MongoDB write conflicts sometimes surface as unknown request errors.
  const msg = err instanceof Error ? err.message : '';
  return /write ?conflict|TransientTransactionError|Transaction already closed/i.test(msg);
}

/**
 * Interactive transaction that retries on write conflicts. On MongoDB two
 * transactions touching the same wallet at once (e.g. fast repeated gifts)
 * make one fail with a write conflict; retrying it a moment later succeeds.
 */
export async function runTxWithRetry<T>(
  prisma: PrismaClient,
  fn: (tx: TxClient) => Promise<T>,
  retries = 4,
): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await prisma.$transaction(fn, { maxWait: 10_000, timeout: 15_000 });
    } catch (err) {
      if (attempt >= retries || !isRetryableTxError(err)) throw err;
      const wait = 40 * 2 ** attempt + Math.floor(Math.random() * 40);
      await new Promise((r) => setTimeout(r, wait));
    }
  }
}
