import { env } from '../config/env';
import { logger } from '../logger/logger';

export interface IErrorTracker {
  captureException(err: unknown, context?: Record<string, unknown>): void;
}

export class NoopErrorTracker implements IErrorTracker {
  captureException(_err: unknown, _context?: Record<string, unknown>): void {
    // Disabled when SENTRY_DSN is not configured
  }
}

/**
 * Lightweight Sentry Store API reporter using parsed SENTRY_DSN (zero native SDK lock-in).
 */
export class SentryErrorTracker implements IErrorTracker {
  private readonly endpoint: string | null;
  private readonly publicKey: string | null;

  constructor(dsn: string) {
    const parsed = SentryErrorTracker.parseDsn(dsn);
    this.endpoint = parsed?.endpoint ?? null;
    this.publicKey = parsed?.publicKey ?? null;
  }

  static parseDsn(dsn: string): { endpoint: string; publicKey: string } | null {
    try {
      const u = new URL(dsn.trim());
      const projectId = u.pathname.replace(/^\/+|\/+$/g, '');
      if (!projectId || !u.username) return null;
      const endpoint = `${u.protocol}//${u.host}/api/${projectId}/store/`;
      return { endpoint, publicKey: u.username };
    } catch {
      return null;
    }
  }

  captureException(err: unknown, context: Record<string, unknown> = {}): void {
    const errorObj = err instanceof Error ? err : new Error(String(err));
    logger.error(
      {
        err: errorObj.message,
        stack: errorObj.stack,
        context,
        sentryEnabled: Boolean(this.endpoint),
      },
      'Captured exception for error tracker',
    );

    if (!this.endpoint || !this.publicKey) return;

    const payload = {
      platform: 'node',
      level: 'error',
      environment: env.NODE_ENV,
      message: errorObj.message,
      extra: context,
      exception: {
        values: [
          {
            type: errorObj.name,
            value: errorObj.message,
          },
        ],
      },
      timestamp: Math.floor(Date.now() / 1000),
    };

    void fetch(this.endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Sentry-Auth': `Sentry sentry_version=7, sentry_key=${this.publicKey}, sentry_client=tuki-backend/1.0`,
      },
      body: JSON.stringify(payload),
    }).catch((postErr) => {
      logger.debug({ postErr }, 'Failed to forward error event to Sentry DSN');
    });
  }
}

export function createErrorTracker(dsn = env.SENTRY_DSN): IErrorTracker {
  return dsn.trim() ? new SentryErrorTracker(dsn) : new NoopErrorTracker();
}

export const defaultErrorTracker = createErrorTracker();
