import { UserRole } from '@prisma/client';
import { NextFunction, Request, Response } from 'express';
import { ForbiddenError, UnauthorizedError } from '../errors/app-error';
import { recordSecurityAudit } from '../security/security-audit';
import { verifyAccessToken } from '../utils/jwt';

export interface AccountStatusSnapshot {
  isVerified: boolean;
  isGuest: boolean;
  isBanned: boolean | null;
  suspendedUntil: Date | null;
  role: UserRole;
}

export type AccountStatusLoader = (userId: string) => Promise<AccountStatusSnapshot | null>;
export type StandingGuard = (userId: string) => Promise<void>;

let globalStandingGuard: StandingGuard | null = null;

export function registerStandingGuard(guard: StandingGuard | null): void {
  globalStandingGuard = guard;
}

export async function verifyUserStanding(userId: string): Promise<void> {
  if (!globalStandingGuard) return;
  await globalStandingGuard(userId);
}

export function assertAccountStanding(
  account: AccountStatusSnapshot | null,
  context: { userId: string },
): void {
  if (!account) {
    recordSecurityAudit('TOKEN_INVALID', { userId: context.userId, reason: 'user_not_found' });
    throw new UnauthorizedError('Account not found.');
  }
  if (account.isBanned === true) {
    recordSecurityAudit('ACCOUNT_BANNED', { userId: context.userId });
    throw new ForbiddenError('Your account has been permanently suspended.');
  }
  if (account.suspendedUntil && account.suspendedUntil > new Date()) {
    recordSecurityAudit('ACCOUNT_SUSPENDED', {
      userId: context.userId,
      suspendedUntil: account.suspendedUntil.toISOString(),
    });
    throw new ForbiddenError(
      `Your account is suspended until ${account.suspendedUntil.toISOString()}.`,
    );
  }
  if (!account.isVerified && !account.isGuest) {
    recordSecurityAudit('ACCOUNT_UNVERIFIED', { userId: context.userId });
    throw new ForbiddenError('Your account is not verified yet.');
  }
}

export function authMiddleware(req: Request, _res: Response, next: NextFunction): void {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) {
    next(new UnauthorizedError('Missing or invalid Authorization header'));
    return;
  }

  const token = header.slice('Bearer '.length).trim();
  if (!token) {
    next(new UnauthorizedError('Empty bearer token'));
    return;
  }

  try {
    const payload = verifyAccessToken(token);
    req.user = payload;
    if (!globalStandingGuard) {
      next();
      return;
    }
    void globalStandingGuard(payload.sub)
      .then(() => next())
      .catch((err) => next(err));
  } catch {
    recordSecurityAudit('TOKEN_INVALID', {
      path: req.originalUrl,
      ip: req.ip,
      reason: 'jwt_verify_failed',
    });
    next(new UnauthorizedError('Invalid or expired access token'));
  }
}

/**
 * RBAC middleware ensuring the authenticated user holds one of the allowed roles.
 */
export function requireRole(...allowedRoles: UserRole[]) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    if (!req.user) {
      next(new UnauthorizedError('Authentication required'));
      return;
    }

    if (!allowedRoles.includes(req.user.role as UserRole)) {
      recordSecurityAudit('FORBIDDEN_ROLE', {
        userId: req.user.sub,
        role: req.user.role,
        allowedRoles,
        path: req.originalUrl,
      });
      next(new ForbiddenError('You do not have permission to perform this action'));
      return;
    }

    next();
  };
}

/**
 * Async guard verifying account standing (not banned/suspended, verified) against persistence.
 */
export function requireActiveAccount(loadStatus: AccountStatusLoader) {
  return async (req: Request, _res: Response, next: NextFunction): Promise<void> => {
    try {
      if (!req.user) {
        next(new UnauthorizedError('Authentication required'));
        return;
      }
      const snapshot = await loadStatus(req.user.sub);
      assertAccountStanding(snapshot, { userId: req.user.sub });
      req.user.role = snapshot!.role;
      next();
    } catch (err) {
      next(err);
    }
  };
}
