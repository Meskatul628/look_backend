import { OtpPurpose, PrismaClient, User } from '@prisma/client';
import {
  AppError,
  BadRequestError,
  ConflictError,
  NotFoundError,
  UnauthorizedError,
} from '@core/errors/app-error';
import { ErrorCodes } from '@core/constants/error-codes';
import { IGoogleTokenVerifier } from '@core/interfaces/google-token-verifier';
import { IOtpSender } from '@core/interfaces/otp-sender';
import { assertAccountStanding } from '@core/middleware/auth.middleware';
import { GoogleTokenInfoProvider } from '@core/providers/google-token.provider';
import {
  defaultLoginBruteForceGuard,
  LoginBruteForceGuard,
  recordSecurityAudit,
} from '@core/security/security-audit';
import { hashPassword, sha256, verifyPassword } from '@core/utils/crypto';
import { verifyRefreshToken } from '@core/utils/jwt';
import { isRetryableTxError, runTxWithRetry } from '@core/utils/prisma-tx';
import {
  AuthSessionResult,
  AuthTokensEntity,
  GoogleLoginResult,
  GoogleProfileInput,
  RegisterInput,
  RegisterResult,
} from '../../domain/entities/auth.entity';
import { IAuthRepository } from '../../domain/repositories/auth.repository';
import { parseAdultDob } from '../mappers/auth.mapper';
import { PrismaAuthOAuthResetHelper } from './prisma-auth-oauth-reset.helper';
import { PrismaAuthSupportHelper } from './prisma-auth-otp.helper';

export class PrismaAuthRepository implements IAuthRepository {
  private readonly helper: PrismaAuthSupportHelper;
  private readonly oauthResetHelper: PrismaAuthOAuthResetHelper;

  constructor(
    protected readonly prisma: PrismaClient,
    protected readonly otpSender: IOtpSender,
    protected readonly bruteForceGuard: LoginBruteForceGuard = defaultLoginBruteForceGuard,
    protected readonly googleVerifier: IGoogleTokenVerifier = new GoogleTokenInfoProvider(),
  ) {
    this.helper = new PrismaAuthSupportHelper(prisma, otpSender);
    this.oauthResetHelper = new PrismaAuthOAuthResetHelper(
      prisma,
      this.helper,
      googleVerifier,
      bruteForceGuard,
    );
  }

  async register(input: RegisterInput): Promise<RegisterResult> {
    const email = input.email.trim().toLowerCase();
    const phone = input.phone.trim();
    const dob = parseAdultDob(input.dateOfBirth);

    const existingMatches = await this.prisma.user.findMany({
      where: { OR: [{ email }, { phone }] },
    });

    const verifiedConflict = existingMatches.find((u) => u.isVerified);
    if (verifiedConflict) {
      if (verifiedConflict.email === email) {
        throw new ConflictError('This email address is already registered.');
      }
      throw new ConflictError('This phone number is already registered.');
    }

    if (existingMatches.length > 1) {
      throw new ConflictError('Email and phone belong to different pending accounts.');
    }

    const pendingUser = existingMatches[0] ?? null;
    const referredByUserId = await this.helper.resolveSignupReferrer(
      this.prisma,
      input.referralCode,
      pendingUser?.id,
    );
    const passwordHash = await hashPassword(input.password);

    let savedUser: User;
    if (pendingUser) {
      savedUser = await this.prisma.user.update({
        where: { id: pendingUser.id, isVerified: false },
        data: {
          name: input.name.trim(),
          email,
          phone,
          passwordHash,
          country: input.country.trim(),
          countryFlag: input.countryFlag?.trim() || pendingUser.countryFlag,
          gender: input.gender,
          dateOfBirth: dob,
          referredByUserId,
        },
      });
    } else {
      const [displayId, username, referralCode] = await Promise.all([
        this.helper.generateUniqueDisplayId(),
        this.helper.generateUniqueUsername(input.name),
        this.helper.generateUniqueReferralCode(),
      ]);

      savedUser = await runTxWithRetry(this.prisma, async (tx) => {
        const created = await tx.user.create({
          data: {
            displayId,
            name: input.name.trim(),
            username,
            email,
            phone,
            passwordHash,
            country: input.country.trim(),
            countryFlag: input.countryFlag?.trim() || '🇧🇩',
            gender: input.gender,
            dateOfBirth: dob,
            referralCode,
            referredByUserId,
            isVerified: false,
          },
        });
        await tx.wallet.create({
          data: { userId: created.id, diamonds: 0, beans: 0 },
        });
        return created;
      });
    }

    await this.helper.issueAndSendOtp(phone, email, OtpPurpose.SIGN_UP);

    return {
      id: savedUser.id,
      userId: savedUser.id,
      name: savedUser.name,
      email,
      phone,
      gender: input.gender,
      dateOfBirth: input.dateOfBirth,
      country: savedUser.country,
      otpExpiresIn: 300,
    };
  }

  async verifySignUpOtp(phoneInput: string, otpInput: string): Promise<AuthSessionResult> {
    const phone = phoneInput.trim();
    const otp = otpInput.trim();

    const user = await this.prisma.user.findFirst({ where: { phone } });
    if (!user) {
      throw new NotFoundError('No pending account found for this phone number.');
    }

    if (user.isVerified) {
      throw new BadRequestError('Account is already verified. Please sign in.');
    }
    const otpRecord = await this.helper.validateOtpCode(phone, OtpPurpose.SIGN_UP, otp);

    return runTxWithRetry(this.prisma, async (tx) => {
      const pending = await tx.user.findUnique({ where: { id: user.id } });
      if (!pending || pending.phone !== phone) {
        throw new NotFoundError('No pending account found for this phone number.');
      }
      if (pending.isVerified) {
        throw new BadRequestError('Account is already verified. Please sign in.');
      }

      await tx.otpCode.update({
        where: { id: otpRecord.id },
        data: { consumedAt: new Date() },
      });

      const verifiedUser = await tx.user.update({
        where: { id: user.id },
        data: { isVerified: true, isOnline: true, lastSeenAt: new Date() },
      });

      await this.helper.rewardSignupReferral(tx, verifiedUser);

      return this.helper.issueSession(tx, verifiedUser);
    }).catch((error: unknown) => {
      if (!isRetryableTxError(error)) throw error;
      throw new AppError(
        'Verification is temporarily busy. Please try again shortly.',
        503,
        ErrorCodes.DATABASE_UNAVAILABLE,
      );
    });
  }

  async resendSignUpOtp(phoneInput: string): Promise<{ sent: boolean; retryAfter: number }> {
    const phone = phoneInput.trim();
    const user = await this.prisma.user.findFirst({ where: { phone } });
    if (!user || !user.email) {
      throw new NotFoundError('No account found for this phone number.');
    }
    if (user.isVerified) {
      throw new BadRequestError('Account is already verified. Please sign in.');
    }

    await this.helper.assertResendCooldown(phone, OtpPurpose.SIGN_UP);
    await this.helper.issueAndSendOtp(phone, user.email, OtpPurpose.SIGN_UP);
    return { sent: true, retryAfter: 30 };
  }

  async loginWithEmail(emailInput: string, password: string): Promise<AuthSessionResult> {
    const email = emailInput.trim().toLowerCase();
    this.bruteForceGuard.assertNotLocked(email);

    const user = await this.prisma.user.findFirst({ where: { email } });

    if (!user || !user.passwordHash) {
      this.bruteForceGuard.recordFailure(email, 'account_not_found');
      throw new UnauthorizedError('Invalid email or password.');
    }

    const isPasswordValid = await verifyPassword(password, user.passwordHash);
    if (!isPasswordValid) {
      this.bruteForceGuard.recordFailure(email, 'invalid_password');
      throw new UnauthorizedError('Invalid email or password.');
    }

    assertAccountStanding(user, { userId: user.id });
    this.bruteForceGuard.clear(email);
    recordSecurityAudit('LOGIN_SUCCESS', { userId: user.id });

    return this.prisma.$transaction(async (tx) => {
      const updatedUser = await tx.user.update({
        where: { id: user.id },
        data: { isOnline: true, lastSeenAt: new Date() },
      });
      return this.helper.issueSession(tx, updatedUser);
    });
  }

  loginWithGoogle(idToken: string, profile?: GoogleProfileInput): Promise<GoogleLoginResult> {
    return this.oauthResetHelper.loginWithGoogle(idToken, profile);
  }

  loginAsGuest(deviceId?: string): Promise<AuthSessionResult> {
    return this.oauthResetHelper.loginAsGuest(deviceId);
  }

  async refreshTokens(refreshToken: string): Promise<AuthTokensEntity> {
    let payload: { sub: string; tokenId: string };
    try {
      payload = verifyRefreshToken(refreshToken);
    } catch {
      throw new UnauthorizedError('Invalid or expired refresh token.');
    }

    const tokenHash = sha256(refreshToken);
    const stored = await this.prisma.refreshToken.findFirst({
      where: {
        userId: payload.sub,
        tokenHash,
        OR: [{ revokedAt: null }, { revokedAt: { isSet: false } }],
      },
    });

    if (!stored || stored.expiresAt < new Date()) {
      throw new UnauthorizedError('Session expired. Please sign in again.');
    }

    const user = await this.prisma.user.findUnique({ where: { id: payload.sub } });
    assertAccountStanding(user, { userId: payload.sub });

    return this.prisma.$transaction(async (tx) => {
      await tx.refreshToken.update({
        where: { id: stored.id },
        data: { revokedAt: new Date() },
      });

      const session = await this.helper.issueSession(tx, user!);
      return {
        accessToken: session.accessToken,
        refreshToken: session.refreshToken,
      };
    });
  }

  async logout(userId: string, refreshToken: string): Promise<{ loggedOut: boolean }> {
    const tokenHash = sha256(refreshToken);
    await this.prisma.$transaction(async (tx) => {
      await tx.refreshToken.updateMany({
        where: { userId, tokenHash },
        data: { revokedAt: new Date() },
      });
      await tx.user.update({
        where: { id: userId },
        data: { isOnline: false, lastSeenAt: new Date() },
      });
    });
    return { loggedOut: true };
  }

  sendForgotPasswordOtp(emailInput: string): Promise<{ isSent: boolean; email: string }> {
    return this.oauthResetHelper.sendForgotPasswordOtp(emailInput);
  }

  verifyForgotPasswordOtp(
    emailInput: string,
    otpInput: string,
  ): Promise<{ isValid: boolean; resetToken: string; email: string }> {
    return this.oauthResetHelper.verifyForgotPasswordOtp(emailInput, otpInput);
  }

  resendForgotPasswordOtp(emailInput: string): Promise<{ sent: boolean; retryAfter: number }> {
    return this.oauthResetHelper.resendForgotPasswordOtp(emailInput);
  }

  resetPassword(
    emailInput: string,
    resetToken: string,
    newPassword: string,
  ): Promise<{ isSuccess: boolean; message: string }> {
    return this.oauthResetHelper.resetPassword(emailInput, resetToken, newPassword);
  }
}
