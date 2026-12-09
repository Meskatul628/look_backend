import { execSync } from 'node:child_process';
import path from 'node:path';
import compression from 'compression';
import cors from 'cors';
import express, { Express, NextFunction, Request, Response, Router } from 'express';
import helmet from 'helmet';
import pinoHttp from 'pino-http';
import swaggerUi from 'swagger-ui-express';
import { env } from './core/config/env';
import { AppContainer, createContainer } from './core/di/container';
import { openApiSpec } from './core/docs/openapi.spec';
import { NotFoundError } from './core/errors/app-error';
import { errorHandler } from './core/errors/error-handler';
import { logger } from './core/logger/logger';
import { globalRateLimiter } from './core/middleware/rate-limit.middleware';
import { requestIdMiddleware } from './core/middleware/request-id.middleware';
import { metricsMiddleware, metricsRegistry } from './core/observability/metrics';
import { sendSuccess } from './core/utils/api-response';
import { registerModuleRoutes } from './modules/routes';

/** Git commit the server is running (shown on /health to confirm deploys). */
const RUNNING_COMMIT = (() => {
  try {
    return execSync('git rev-parse --short HEAD', { stdio: ['ignore', 'pipe', 'ignore'] })
      .toString()
      .trim();
  } catch {
    return 'unknown';
  }
})();

export function createApp(container: AppContainer = createContainer()): Express {
  const app = express();

  app.set('trust proxy', 1);

  app.use(requestIdMiddleware);
  app.use(helmet());
  app.use(
    cors({
      origin: env.CORS_ORIGIN === '*' ? true : env.CORS_ORIGIN.split(','),
      credentials: true,
    }),
  );
  app.use(compression());
  app.use(express.json({ limit: '2mb' }));
  app.use(express.urlencoded({ extended: true, limit: '2mb' }));
  if (env.METRICS_ENABLED) {
    app.use(metricsMiddleware);
  }
  app.use(
    pinoHttp({
      logger,
      customProps: (req) => ({ requestId: req.requestId }),
    }),
  );
  app.use(globalRateLimiter);

  app.use('/uploads', express.static(path.resolve(env.UPLOAD_DIR)));

  app.get('/health', (_req, res) => {
    sendSuccess(res, {
      status: 'up',
      env: env.NODE_ENV,
      liveProvider: env.LIVE_PROVIDER,
      commit: RUNNING_COMMIT,
      timestamp: new Date().toISOString(),
    });
  });

  app.get('/ready', async (_req, res) => {
    const dbReady = await container.checkDatabaseHealth();
    const statusCode = dbReady ? 200 : 503;
    res.status(statusCode).json({
      success: dbReady,
      message: dbReady ? 'Ready' : 'Database not reachable',
      data: {
        database: dbReady ? 'connected' : 'disconnected',
        liveProvider: env.LIVE_PROVIDER,
      },
    });
  });

  app.get('/metrics', (req, res) => {
    if (!env.METRICS_ENABLED) {
      res.status(404).json({ success: false, message: 'Metrics disabled' });
      return;
    }
    if (req.query.format === 'json') {
      sendSuccess(res, {
        ...metricsRegistry.getSnapshot(),
        queue: container.jobQueue.getStats(),
      });
      return;
    }
    res.setHeader('Content-Type', 'text/plain; version=0.0.4; charset=utf-8');
    res.send(metricsRegistry.toPrometheusText());
  });

  app.get('/api-docs.json', (_req, res) => {
    res.json(openApiSpec);
  });

  app.use(
    '/api-docs',
    (_req: Request, res: Response, next: NextFunction) => {
      res.removeHeader('Content-Security-Policy');
      next();
    },
    swaggerUi.serve,
    swaggerUi.setup(openApiSpec, {
      customSiteTitle: 'Tuki API Docs',
    }),
  );

  const apiRouter = Router();
  apiRouter.get('/', (_req, res) => {
    sendSuccess(res, {
      service: 'tuki-backend',
      version: 'v1',
      liveProvider: env.LIVE_PROVIDER,
    });
  });

  // Mount all Clean Architecture feature module routes using injected container
  registerModuleRoutes(apiRouter, container);

  app.use(env.API_PREFIX, apiRouter);

  app.use((req, _res, next) => {
    next(new NotFoundError(`Route not found: ${req.method} ${req.originalUrl}`));
  });

  app.use(errorHandler);

  return app;
}
