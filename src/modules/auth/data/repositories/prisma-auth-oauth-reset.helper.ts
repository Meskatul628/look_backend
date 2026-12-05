import crypto from 'node:crypto';
import { OtpPurpose, PrismaClient } from '@prisma/client';
import { NotFoundError, UnauthorizedError } from '@core/errors/app-error';
import { IGoogleTokenVerifier } from '@core/interfaces/google-token-verifier';
import { assertAccountStanding } from '@core/middleware/auth.middleware';
import { LoginBruteForceGuard, recordSecurityAudit } from '@core/security/security-audit';
import { hashPassword, sha256 } from '@core/utils/crypto';
import { signPasswordResetToken, verifyPasswordResetToken } from '@core/utils/jwt';
import { AuthSessionResult } from '../../domain/entities/auth.entity';
import { PrismaAuthSupportHelper } from './prisma-auth-otp.helper';

export class PrismaAuthOAuthResetHelper {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly otpHelper: PrismaAuthSupportHelper,
    private readonly googleVerifier: IGoogleTokenVerifier,
    private readonly bruteForceGuard: LoginBruteForceGuard,
  ) {}

  async loginWithGoogle(idToken: string): Promise<AuthSessionResult> {
    const claims = await this.googleVerifier.verifyIdToken(idToken);
    const existing = await this.prisma.user.findFirst({
      where: { OR: [{ googleId: claims.googleId }, { email: claims.email }] },
    });

    const now = new Date();
    if (existing) {
      if (existing.isBanned === true) {
        recordSecurityAudit('ACCOUNT_BANNED', { userId: existing.id });
        throw new UnauthorizedError('Your account has been permanently suspended.');
      }
      if (existing.suspendedUntil && existing.suspendedUntil > now) {
        recordSecurityAudit('ACCOUNT_SUSPENDED', { userId: existing.id });
        throw new UnauthorizedError(
          `Your account is suspended until ${existing.suspendedUntil.toISOString()}.`,
        );
      }

      return this.prisma.$transaction(async (tx) => {
        const updated = await tx.user.update({
          where: { id: existing.id },
          data: {
            googleId: existing.googleId ?? claims.googleId,
            isVerified: true,
            isGuest: false,
            isOnline: true,
            lastSeenAt: now,
            ...(!existing.avatarUrl && claims.avatarUrl ? { avatarUrl: claims.avatarUrl } : {}),
          },
        });
        const existingWallet = await tx.wallet.findUnique({ where: { userId: existing.id } });
        if (!existingWallet) {
          await tx.wallet.create({ data: { userId: existing.id, diamonds: 0, beans: 0 } });
        }
        recordSecurityAudit('LOGIN_SUCCESS', { userId: updated.id, provider: 'google' });
        return this.otpHelper.issueSession(tx, updated);
      });
    }

    const [displayId, username, referralCode] = await Promise.all([
      this.otpHelper.generateUniqueDisplayId(),
      this.otpHelper.generateUniqueUsername(claims.name),
      this.otpHelper.generateUniqueReferralCode(),
    ]);

    return this.prisma.$transaction(async (tx) => {
      const created = await tx.user.create({
        data: {
          displayId,
          name: claims.name,
          username,
          email: claims.email,
          googleId: claims.googleId,
          avatarUrl: claims.avatarUrl,
          isGuest: false,
          isVerified: true,
          isOnline: true,
          lastSeenAt: now,
          referralCode,
        },
      });
      await tx.wallet.create({ data: { userId: created.id, diamonds: 0, beans: 0 } });
      recordSecurityAudit('LOGIN_SUCCESS', { userId: created.id, provider: 'google' });
      return this.otpHelper.issueSession(tx, created);
    });
  }

  async loginAsGuest(deviceId?: string): Promise<AuthSessionResult> {
    const cleanDevice = deviceId?.trim();
    const guestKey = cleanDevice ? `guest:${sha256(cleanDevice).slice(0, 24)}` : null;
    const now = new Date();

    if (guestKey) {
      const existing = await this.prisma.user.findFirst({
        where: { googleId: guestKey, isGuest: true },
      });
      if (existing) {
        assertAccountStanding(existing, { userId: existing.id });
        return this.prisma.$transaction(async (tx) => {
          const updated = await tx.user.update({
            where: { id: existing.id },
            data: { isOnline: true, lastSeenAt: now },
          });
          const existingWallet = await tx.wallet.findUnique({ where: { userId: existing.id } });
          if (!existingWallet) {
            await tx.wallet.create({ data: { userId: existing.id, diamonds: 0, beans: 0 } });
          }
          recordSecurityAudit('LOGIN_SUCCESS', { userId: updated.id, provider: 'guest' });
          return this.otpHelper.issueSession(tx, updated);
        });
      }
    }

    const [displayId, username, referralCode] = await Promise.all([
      this.otpHelper.generateUniqueDisplayId(),
      this.otpHelper.generateUniqueUsername('guest'),
      this.otpHelper.generateUniqueReferralCode(),
    ]);
    const guestSuffix = displayId.slice(-4);

    return this.prisma.$transaction(async (tx) => {
      const created = await tx.user.create({
        data: {
          displayId,
          name: `Guest ${guestSuffix}`,
          username,
          ...(guestKey ? { googleId: guestKey } : {}),
          isGuest: true,
          isVerified: true,
          isOnline: true,
          lastSeenAt: now,
          referralCode,
        },
      });
      await tx.wallet.create({ data: { userId: created.id, diamonds: 0, beans: 0 } });
      recordSecurityAudit('LOGIN_SUCCESS', { userId: created.id, provider: 'guest' });
      return this.otpHelper.issueSession(tx, created);
    });
  }

  async sendForgotPasswordOtp(emailInput: string): Promise<{ isSent: boolean; email: string }> {
    const email = emailInput.trim().toLowerCase();
    const user = await this.prisma.user.findFirst({ where: { email } });
    if (!user) {
      throw new NotFoundError('No account found with this email address.');
    }

    await this.otpHelper.issueAndSendOtp(email, email, OtpPurpose.FORGOT_PASSWORD);
    return { isSent: true, email };
  }

  async verifyForgotPasswordOtp(
    emailInput: string,
    otpInput: string,
  ): Promise<{ isValid: boolean; resetToken: string; email: string }> {
    const email = emailInput.trim().toLowerCase();
    const otp = otpInput.trim();
    const user = await this.prisma.user.findFirst({ where: { email } });
    if (!user) {
      throw new NotFoundError('No account found with this email address.');
    }

    const otpRecord = await this.otpHelper.validateOtpCode(email, OtpPurpose.FORGOT_PASSWORD, otp);
    const tokenId = crypto.randomUUID();
    const resetToken = signPasswordResetToken(email, tokenId);

    await this.prisma.$transaction(async (tx) => {
      await tx.otpCode.update({
        where: { id: otpRecord.id },
        data: { consumedAt: new Date() },
      });
      await tx.otpCode.create({
        data: {
          target: `reset:${email}`,
          purpose: OtpPurpose.FORGOT_PASSWORD,
          codeHash: sha256(resetToken),
          expiresAt: new Date(Date.now() + 10 * 60 * 1000),
          consumedAt: null,
        },
      });
    });

    return { isValid: true, resetToken, email };
  }

  async resendForgotPasswordOtp(
    emailInput: string,
  ): Promise<{ sent: boolean; retryAfter: number }> {
    const email = emailInput.trim().toLowerCase();
    const user = await this.prisma.user.findFirst({ where: { email } });
    if (!user) {
      throw new NotFoundError('No account found with this email address.');
    }

    await this.otpHelper.assertResendCooldown(email, OtpPurpose.FORGOT_PASSWORD);
    await this.otpHelper.issueAndSendOtp(email, email, OtpPurpose.FORGOT_PASSWORD);
    return { sent: true, retryAfter: 30 };
  }

  async resetPassword(
    emailInput: string,
    resetToken: string,
    newPassword: string,
  ): Promise<{ isSuccess: boolean; message: string }> {
    const email = emailInput.trim().toLowerCase();

    let payload: { sub: string };
    try {
      payload = verifyPasswordResetToken(resetToken);
    } catch {
      throw new UnauthorizedError('Password reset session expired or invalid.');
    }

    if (payload.sub !== email) {
      throw new UnauthorizedError('Reset token does not match this email address.');
    }

    const tokenRecord = await this.prisma.otpCode.findFirst({
      where: {
        target: `reset:${email}`,
        purpose: OtpPurpose.FORGOT_PASSWORD,
        codeHash: sha256(resetToken),
        OR: [{ consumedAt: null }, { consumedAt: { isSet: false } }],
      },
      orderBy: { createdAt: 'desc' },
    });

    if (!tokenRecord || tokenRecord.expiresAt < new Date()) {
      throw new UnauthorizedError('Password reset session expired or already used.');
    }

    const user = await this.prisma.user.findFirst({ where: { email } });
    if (!user) {
      throw new NotFoundError('Account not found.');
    }

    const passwordHash = await hashPassword(newPassword);

    await this.prisma.$transaction(async (tx) => {
      await tx.otpCode.update({
        where: { id: tokenRecord.id },
        data: { consumedAt: new Date() },
      });
      await tx.user.update({
        where: { id: user.id },
        data: { passwordHash, isVerified: true },
      });
      await tx.refreshToken.updateMany({
        where: {
          userId: user.id,
          OR: [{ revokedAt: null }, { revokedAt: { isSet: false } }],
        },
        data: { revokedAt: new Date() },
      });
    });

    this.bruteForceGuard.clear(email);
    recordSecurityAudit('PASSWORD_RESET_SUCCESS', { userId: user.id });

    return { isSuccess: true, message: 'Password reset successfully.' };
  }
}
