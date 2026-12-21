import crypto from 'node:crypto';
import { OtpPurpose, Prisma, PrismaClient, User, WalletCurrency, WalletTxType } from '@prisma/client';
import { EconomyConstants } from '@core/constants/economy';
import { ErrorCodes } from '@core/constants/error-codes';
import { BadRequestError } from '@core/errors/app-error';
import { IOtpSender } from '@core/interfaces/otp-sender';
import { createSessionTokens } from '@core/security/session-tokens';
import {
  generateDisplayId,
  generateNumericOtp,
  generateReferralCode,
  sha256,
} from '@core/utils/crypto';
import { storedReferralCode } from '@core/utils/referral-code';
import { AuthSessionResult } from '../../domain/entities/auth.entity';
import { toAuthUserEntity } from '../mappers/auth.mapper';

const OTP_TTL_MS = 5 * 60 * 1000;
const OTP_RESEND_COOLDOWN_MS = 30 * 1000;
const MAX_OTP_ATTEMPTS = 5;

export class PrismaAuthSupportHelper {
  async resolveSignupReferrer(
    db: Pick<Prisma.TransactionClient, 'user'>,
    referralCode?: string,
    signupUserId?: string,
  ): Promise<string | null> {
    const code = storedReferralCode(referralCode ?? '');
    if (!code) return null;

    const referrer = await db.user.findUnique({
      where: { referralCode: code },
      select: { id: true, isVerified: true, isGuest: true },
    });
    if (!referrer?.isVerified || referrer.isGuest || referrer.id === signupUserId) {
      throw new BadRequestError('Invalid referral code.');
    }
    return referrer.id;
  }

  async rewardSignupReferral(tx: Prisma.TransactionClient, user: User): Promise<void> {
    const referrerId = user.referredByUserId;
    if (!user.isVerified || user.isGuest || !referrerId || referrerId === user.id) return;

    const alreadyRewarded = await tx.referralLog.findUnique({
      where: { referredUserId: user.id },
      select: { id: true },
    });
    if (alreadyRewarded) return;

    const referrerBonus = EconomyConstants.REFERRER_BONUS_DIAMONDS;
    const newUserBonus = EconomyConstants.NEW_USER_REFERRAL_BONUS_DIAMONDS;
    await tx.referralLog.create({
      data: { referrerId, referredUserId: user.id, bonusDiamonds: referrerBonus },
    });

    for (const [userId, amount, referenceId, note] of [
      [user.id, newUserBonus, referrerId, 'Sign-up referral bonus'],
      [referrerId, referrerBonus, user.id, 'Friend sign-up referral bonus'],
    ] as const) {
      const wallet = await tx.wallet.upsert({
        where: { userId },
        update: { diamonds: { increment: amount } },
        create: { userId, diamonds: amount, beans: 0 },
      });
      await tx.walletTransaction.create({
        data: {
          userId,
          currency: WalletCurrency.DIAMONDS,
          type: WalletTxType.REFERRAL_BONUS,
          amount,
          balanceAfter: wallet.diamonds,
          referenceId,
          note,
        },
      });
    }
  }

  constructor(
    private readonly prisma: PrismaClient,
    private readonly otpSender: IOtpSender,
  ) {}

  async generateUniqueDisplayId(): Promise<string> {
    for (let i = 0; i < 10; i++) {
      const candidate = generateDisplayId();
      const exists = await this.prisma.user.findUnique({ where: { displayId: candidate } });
      if (!exists) return candidate;
    }
    return String(Date.now()).slice(-7);
  }

  async generateUniqueUsername(name: string): Promise<string> {
    const base =
      name
        .toLowerCase()
        .replace(/[^a-z0-9]/g, '_')
        .replace(/_+/g, '_')
        .replace(/^_|_$/g, '')
        .slice(0, 14) || 'tuki';

    for (let i = 0; i < 10; i++) {
      const suffix = crypto.randomInt(100, 9999);
      const candidate = `@${base}_${suffix}`;
      const exists = await this.prisma.user.findUnique({ where: { username: candidate } });
      if (!exists) return candidate;
    }
    return `@${base}_${Date.now().toString().slice(-6)}`;
  }

  async generateUniqueReferralCode(): Promise<string> {
    for (let i = 0; i < 10; i++) {
      const candidate = generateReferralCode('TUKI');
      const exists = await this.prisma.user.findUnique({ where: { referralCode: candidate } });
      if (!exists) return candidate;
    }
    throw new Error('Could not allocate a unique referral code.');
  }

  async issueSession(tx: Prisma.TransactionClient, user: User): Promise<AuthSessionResult> {
    const { accessToken, refreshToken, refreshTokenRecord } = createSessionTokens(user);
    await tx.refreshToken.create({ data: refreshTokenRecord });

    const wallet = await tx.wallet.findUnique({ where: { userId: user.id } });
    return {
      accessToken,
      refreshToken,
      user: toAuthUserEntity(user, wallet),
    };
  }

  async issueAndSendOtp(target: string, email: string, purpose: OtpPurpose): Promise<void> {
    const code = generateNumericOtp(4);
    await this.prisma.otpCode.updateMany({
      where: {
        target,
        purpose,
        OR: [{ consumedAt: null }, { consumedAt: { isSet: false } }],
      },
      data: { consumedAt: new Date() },
    });

    await this.prisma.otpCode.create({
      data: {
        target,
        purpose,
        codeHash: sha256(code),
        expiresAt: new Date(Date.now() + OTP_TTL_MS),
        consumedAt: null,
      },
    });

    await this.otpSender.sendOtp({ target: email, code, purpose });
  }

  async validateOtpCode(target: string, purpose: OtpPurpose, otp: string) {
    const otpRecord = await this.prisma.otpCode.findFirst({
      where: {
        target,
        purpose,
        OR: [{ consumedAt: null }, { consumedAt: { isSet: false } }],
      },
      orderBy: { createdAt: 'desc' },
    });

    if (!otpRecord || otpRecord.expiresAt < new Date()) {
      throw new BadRequestError(
        'OTP has expired. Please request a new code.',
        ErrorCodes.OTP_EXPIRED,
      );
    }

    if (otpRecord.attempts >= MAX_OTP_ATTEMPTS) {
      throw new BadRequestError(
        'Too many invalid attempts. Please request a new code.',
        ErrorCodes.OTP_LOCKED,
      );
    }

    if (sha256(otp) !== otpRecord.codeHash) {
      await this.prisma.otpCode.update({
        where: { id: otpRecord.id },
        data: { attempts: { increment: 1 } },
      });
      throw new BadRequestError('Invalid verification code.', ErrorCodes.OTP_INVALID);
    }

    return otpRecord;
  }

  async assertResendCooldown(target: string, purpose: OtpPurpose): Promise<void> {
    const latestOtp = await this.prisma.otpCode.findFirst({
      where: {
        target,
        purpose,
        OR: [{ consumedAt: null }, { consumedAt: { isSet: false } }],
      },
      orderBy: { createdAt: 'desc' },
    });

    if (latestOtp && Date.now() - latestOtp.createdAt.getTime() < OTP_RESEND_COOLDOWN_MS) {
      throw new BadRequestError('Please wait 30 seconds before requesting another OTP.');
    }
  }
}
