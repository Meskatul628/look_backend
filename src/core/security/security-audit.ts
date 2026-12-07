import { ErrorCodes } from '../constants/error-codes';
import { AppError } from '../errors/app-error';
import { logger } from '../logger/logger';

export type SecurityAuditEvent =
  | 'LOGIN_SUCCESS'
  | 'LOGIN_FAILED'
  | 'LOGIN_LOCKED'
  | 'ACCOUNT_BANNED'
  | 'ACCOUNT_SUSPENDED'
  | 'ACCOUNT_UNVERIFIED'
  | 'FORBIDDEN_ROLE'
  | 'TOKEN_INVALID'
  | 'PASSWORD_RESET_SUCCESS'
  | 'PASSWORD_CHANGED'
  | 'RATE_LIMIT_TRIGGERED';

const INFO_EVENTS: ReadonlySet<SecurityAuditEvent> = new Set([
  'LOGIN_SUCCESS',
  'PASSWORD_RESET_SUCCESS',
  'PASSWORD_CHANGED',
]);

export function recordSecurityAudit(
  event: SecurityAuditEvent,
  meta: Record<string, unknown> = {},
): void {
  const level = INFO_EVENTS.has(event) ? 'info' : 'warn';
  logger[level]({ securityEvent: event, ...meta }, `Security audit: ${event}`);
}

interface AttemptBucket {
  failures: number;
  firstFailureAt: number;
  lockedUntil: number | null;
}

export interface BruteForceGuardOptions {
  maxAttempts?: number;
  windowMs?: number;
  lockoutMs?: number;
}

/**
 * In-memory per-account brute-force protector for password login attempts.
 */
export class LoginBruteForceGuard {
  private readonly maxAttempts: number;
  private readonly windowMs: number;
  private readonly lockoutMs: number;
  private readonly buckets = new Map<string, AttemptBucket>();

  constructor(options: BruteForceGuardOptions = {}) {
    this.maxAttempts = options.maxAttempts ?? 5;
    this.windowMs = options.windowMs ?? 15 * 60 * 1000;
    this.lockoutMs = options.lockoutMs ?? 15 * 60 * 1000;
  }

  assertNotLocked(key: string, now = Date.now()): void {
    const normalized = key.trim().toLowerCase();
    const bucket = this.buckets.get(normalized);
    if (!bucket) return;

    if (bucket.lockedUntil && bucket.lockedUntil > now) {
      const retryAfterSec = Math.ceil((bucket.lockedUntil - now) / 1000);
      recordSecurityAudit('LOGIN_LOCKED', { key: normalized, retryAfterSec });
      throw new AppError(
        `Too many failed login attempts. Try again in ${retryAfterSec} seconds.`,
        429,
        ErrorCodes.RATE_LIMITED,
      );
    }

    if (bucket.lockedUntil && bucket.lockedUntil <= now) {
      this.buckets.delete(normalized);
    }
  }

  recordFailure(key: string, reason: string, now = Date.now()): void {
    const normalized = key.trim().toLowerCase();
    const existing = this.buckets.get(normalized);

    if (!existing || now - existing.firstFailureAt > this.windowMs) {
      this.buckets.set(normalized, {
        failures: 1,
        firstFailureAt: now,
        lockedUntil: this.maxAttempts <= 1 ? now + this.lockoutMs : null,
      });
      recordSecurityAudit('LOGIN_FAILED', { key: normalized, attempts: 1, reason });
      return;
    }

    const failures = existing.failures + 1;
    const lockedUntil = failures >= this.maxAttempts ? now + this.lockoutMs : null;
    this.buckets.set(normalized, {
      failures,
      firstFailureAt: existing.firstFailureAt,
      lockedUntil,
    });
    recordSecurityAudit(lockedUntil ? 'LOGIN_LOCKED' : 'LOGIN_FAILED', {
      key: normalized,
      attempts: failures,
      reason,
    });
  }

  clear(key: string): void {
    this.buckets.delete(key.trim().toLowerCase());
  }
}

export const defaultLoginBruteForceGuard = new LoginBruteForceGuard();
