import crypto from 'node:crypto';
import { env } from '../config/env';
import { sha256 } from '../utils/crypto';
import { signAccessToken, signRefreshToken } from '../utils/jwt';

const UNIT_MS: Record<string, number> = {
  s: 1000,
  m: 60 * 1000,
  h: 60 * 60 * 1000,
  d: 24 * 60 * 60 * 1000,
};

export function parseDurationToMs(raw: string, fallbackMs: number): number {
  const match = raw.trim().match(/^(\d+)([smhd])$/i);
  if (!match) return fallbackMs;
  const amount = Number(match[1]);
  const multiplier = UNIT_MS[match[2].toLowerCase()];
  if (!Number.isFinite(amount) || amount <= 0 || !multiplier) return fallbackMs;
  return amount * multiplier;
}

export const REFRESH_TOKEN_TTL_MS = parseDurationToMs(
  env.JWT_REFRESH_EXPIRES_IN,
  90 * 24 * 60 * 60 * 1000,
);

export interface SessionTokenSubject {
  id: string;
  role: string;
  displayId: string;
  isGuest: boolean;
}

export interface SessionTokens {
  accessToken: string;
  refreshToken: string;
  /** Row to persist in `RefreshToken` so the refresh token can be redeemed later. */
  refreshTokenRecord: {
    userId: string;
    tokenHash: string;
    revokedAt: null;
    expiresAt: Date;
  };
}

/**
 * Signs a fresh access/refresh token pair. The caller must store
 * `refreshTokenRecord` (ideally in the same transaction as the change that
 * triggered the new session), otherwise the refresh token is unusable.
 */
export function createSessionTokens(user: SessionTokenSubject): SessionTokens {
  const tokenId = crypto.randomUUID();
  const refreshToken = signRefreshToken({ sub: user.id, tokenId });
  const accessToken = signAccessToken({
    sub: user.id,
    role: user.role,
    displayId: user.displayId,
    isGuest: user.isGuest,
  });

  return {
    accessToken,
    refreshToken,
    refreshTokenRecord: {
      userId: user.id,
      tokenHash: sha256(refreshToken),
      revokedAt: null,
      expiresAt: new Date(Date.now() + REFRESH_TOKEN_TTL_MS),
    },
  };
}
