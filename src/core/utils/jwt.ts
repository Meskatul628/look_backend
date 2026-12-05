import jwt, { SignOptions } from 'jsonwebtoken';
import { env } from '../config/env';

export interface AccessTokenPayload {
  sub: string;
  role: string;
  displayId?: string;
  isGuest?: boolean;
}

export interface RefreshTokenPayload {
  sub: string;
  tokenId: string;
}

export interface PasswordResetTokenPayload {
  sub: string;
  purpose: 'PASSWORD_RESET';
  jti: string;
}

export function signAccessToken(payload: AccessTokenPayload): string {
  return jwt.sign(payload, env.JWT_ACCESS_SECRET, {
    expiresIn: env.JWT_ACCESS_EXPIRES_IN as SignOptions['expiresIn'],
  });
}

export function verifyAccessToken(token: string): AccessTokenPayload {
  return jwt.verify(token, env.JWT_ACCESS_SECRET) as AccessTokenPayload;
}

export function signRefreshToken(payload: RefreshTokenPayload): string {
  return jwt.sign(payload, env.JWT_REFRESH_SECRET, {
    expiresIn: env.JWT_REFRESH_EXPIRES_IN as SignOptions['expiresIn'],
  });
}

export function verifyRefreshToken(token: string): RefreshTokenPayload {
  return jwt.verify(token, env.JWT_REFRESH_SECRET) as RefreshTokenPayload;
}

export function signPasswordResetToken(email: string, tokenId: string): string {
  return jwt.sign({ sub: email, purpose: 'PASSWORD_RESET', jti: tokenId }, env.JWT_ACCESS_SECRET, {
    expiresIn: '10m',
  });
}

export function verifyPasswordResetToken(token: string): PasswordResetTokenPayload {
  const decoded = jwt.verify(token, env.JWT_ACCESS_SECRET) as PasswordResetTokenPayload;
  if (decoded.purpose !== 'PASSWORD_RESET') {
    throw new Error('Invalid password reset token purpose');
  }
  return decoded;
}
