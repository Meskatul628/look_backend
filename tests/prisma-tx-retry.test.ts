import { Prisma, PrismaClient } from '@prisma/client';
import { describe, expect, it, vi } from 'vitest';
import { runTxWithRetry } from '../src/core/utils/prisma-tx';

const conflict = () =>
  new Prisma.PrismaClientKnownRequestError('Write conflict', {
    code: 'P2034',
    clientVersion: 'test',
  });

describe('runTxWithRetry', () => {
  it('retries a write conflict and then succeeds', async () => {
    const tx = vi
      .fn()
      .mockRejectedValueOnce(conflict())
      .mockImplementation(async (cb: (t: unknown) => Promise<unknown>) => cb({}));
    const prisma = { $transaction: tx } as unknown as PrismaClient;
    await expect(runTxWithRetry(prisma, async () => 'ok')).resolves.toBe('ok');
    expect(tx).toHaveBeenCalledTimes(2);
  });

  it('does not retry other errors', async () => {
    const tx = vi.fn().mockRejectedValue(new Error('boom'));
    const prisma = { $transaction: tx } as unknown as PrismaClient;
    await expect(runTxWithRetry(prisma, async () => 'ok')).rejects.toThrow('boom');
    expect(tx).toHaveBeenCalledTimes(1);
  });

  it('gives up after the retries', async () => {
    const tx = vi.fn().mockRejectedValue(conflict());
    const prisma = { $transaction: tx } as unknown as PrismaClient;
    await expect(runTxWithRetry(prisma, async () => 'ok', 2)).rejects.toBeInstanceOf(
      Prisma.PrismaClientKnownRequestError,
    );
    expect(tx).toHaveBeenCalledTimes(3);
  });
});
