import { Prisma, PrismaClient, User } from '@prisma/client';
import { sha256 } from '@core/utils/crypto';
import { PrismaAuthRepository } from '@modules/auth/data/repositories/prisma-auth.repository';
import { PrismaAuthSupportHelper } from '@modules/auth/data/repositories/prisma-auth-otp.helper';
import { describe, expect, it, vi } from 'vitest';

const referredId = '6b0bc4a172aae9e26c3700e1';
const referrerId = '6b0bc4a172aae9e26c3700e2';
const phone = '+8801712345678';
const user = {
  id: referredId,
  phone,
  email: 'new@gmail.com',
  name: 'New User',
  isGuest: false,
  isVerified: false,
  referredByUserId: referrerId,
  role: 'USER',
} as const;

function referralStore() {
  const balances = new Map([[referredId, 20], [referrerId, 40]]);
  let referralLogged = false;
  const tx = {
    referralLog: {
      findUnique: vi.fn(async () => referralLogged ? { id: 'reward' } : null),
      create: vi.fn(async () => { referralLogged = true; }),
    },
    wallet: {
      upsert: vi.fn(async ({ where, update }) => {
        const diamonds = (balances.get(where.userId) ?? 0) + update.diamonds.increment;
        balances.set(where.userId, diamonds);
        return { diamonds, beans: 0 };
      }),
      findUnique: vi.fn(async ({ where }) => ({ diamonds: balances.get(where.userId), beans: 0 })),
    },
    walletTransaction: { create: vi.fn() },
    refreshToken: { create: vi.fn() },
  };
  return { tx, balances };
}

describe('Signup referral rewards', () => {
  it('credits both wallets on email OTP verification, once for the new account', async () => {
    const { tx, balances } = referralStore();
    let account: User = { ...user } as User;
    const userTable = {
      findFirst: vi.fn(async () => account),
      findUnique: vi.fn(async () => account),
      update: vi.fn(async () => {
        account = { ...account, isVerified: true };
        return account;
      }),
    };
    const otpCode = {
      findFirst: vi.fn(async () => ({
        id: 'otp', codeHash: sha256('1234'), attempts: 0,
        expiresAt: new Date(Date.now() + 60_000),
      })),
      update: vi.fn(),
    };
    const transaction = vi.fn((fn) => fn({ ...tx, user: userTable, otpCode }))
      .mockRejectedValueOnce(new Prisma.PrismaClientKnownRequestError('Write conflict', {
        code: 'P2034', clientVersion: 'test',
      }));
    const prisma = {
      user: userTable,
      otpCode,
      $transaction: transaction,
    } as unknown as PrismaClient;
    const repo = new PrismaAuthRepository(prisma, { sendOtp: vi.fn() });

    const session = await repo.verifySignUpOtp(phone, '1234');
    expect(transaction).toHaveBeenCalledTimes(2);
    expect(session.user.diamonds).toBe(5020);
    expect(balances.get(referrerId)).toBe(10040);
    expect(tx.referralLog.create).toHaveBeenCalledWith({
      data: { referrerId, referredUserId: referredId, bonusDiamonds: 10_000 },
    });
    expect(tx.walletTransaction.create.mock.calls.map(([entry]) => entry.data.amount))
      .toEqual([5_000, 10_000]);

    await expect(repo.verifySignUpOtp(phone, '1234')).rejects.toThrow('already verified');
    await new PrismaAuthSupportHelper(prisma, { sendOtp: vi.fn() })
      .rewardSignupReferral(tx as unknown as Prisma.TransactionClient, account);
    expect(tx.referralLog.create).toHaveBeenCalledTimes(1);
    expect(tx.wallet.upsert).toHaveBeenCalledTimes(2);
  });

  it('rewards a first Google signup and ignores referral codes on later sign-ins', async () => {
    const { tx, balances } = referralStore();
    let account: User | null = null;
    const userTable = {
      findFirst: vi.fn(async ({ where }) => where.OR ? account : null),
      findUnique: vi.fn(async () => ({ id: referrerId, isVerified: true, isGuest: false })),
      create: vi.fn(async ({ data }) => {
        account = { ...user, ...data, id: referredId } as User;
        return account;
      }),
      update: vi.fn(async () => account),
    };
    const prisma = {
      user: { findUnique: vi.fn().mockResolvedValue(null) },
      $transaction: vi.fn((fn) => fn({ ...tx, user: userTable })),
    } as unknown as PrismaClient;
    const repo = new PrismaAuthRepository(prisma, { sendOtp: vi.fn() }, undefined, {
      verifyIdToken: vi.fn().mockResolvedValue({
        googleId: 'google-id', name: user.name, email: user.email,
      }),
    });
    const profile = {
      name: user.name, phone, country: 'Bangladesh', gender: 'Other' as const,
      dateOfBirth: '01/01/1995', referralCode: '  lookabc  ',
    };

    await expect(repo.loginWithGoogle('token', profile)).resolves.toMatchObject({
      user: { diamonds: 5020 },
    });
    if (!account) throw new Error('Expected a verified Google account');
    account = { ...(account as User), phone: null, referredByUserId: null };
    await repo.loginWithGoogle('token', { ...profile, referralCode: 'TUKIOTHER' });
    expect(userTable.findUnique).toHaveBeenCalledOnce();
    expect(userTable.findUnique).toHaveBeenCalledWith(expect.objectContaining({
      where: { referralCode: 'TUKIABC' },
    }));
    expect(balances.get(referrerId)).toBe(10040);
    expect(tx.referralLog.create).toHaveBeenCalledTimes(1);
  });

  it('resolves previously shared TUKI codes to the same account as LOOK codes', async () => {
    const findUnique = vi.fn().mockResolvedValue({ id: referrerId, isVerified: true, isGuest: false });
    const db = { user: { findUnique } } as unknown as PrismaClient;
    const helper = new PrismaAuthSupportHelper(db, { sendOtp: vi.fn() });
    for (const code of ['TUKI630C', 'LOOK630C']) {
      await expect(helper.resolveSignupReferrer(db, code)).resolves.toBe(referrerId);
    }
    expect(findUnique).toHaveBeenCalledTimes(2);
    for (const [query] of findUnique.mock.calls) {
      expect(query.where).toEqual({ referralCode: 'TUKI630C' });
    }
  });

  it('rejects a pending account using its own code', async () => {
    const prisma = {
      user: {
        findMany: vi.fn().mockResolvedValue([user]),
        findUnique: vi.fn().mockResolvedValue({ id: referredId, isVerified: false, isGuest: false }),
        update: vi.fn(),
      },
    };
    const repo = new PrismaAuthRepository(prisma as unknown as PrismaClient, { sendOtp: vi.fn() });
    await expect(repo.register({
      name: user.name, email: user.email, phone, password: 'new-password',
      gender: 'Other', country: 'Bangladesh', dateOfBirth: '01/01/1995', referralCode: 'TUKIOWN',
    })).rejects.toThrow('Invalid referral code');
    expect(prisma.user.update).not.toHaveBeenCalled();
  });
});
