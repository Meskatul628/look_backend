import { execSync } from 'node:child_process';
import fs from 'node:fs';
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

  const releaseMetaPath = path.resolve(env.UPLOAD_DIR, 'releases', 'app-version.json');
  apiRouter.get('/app/version', (_req, res) => {
    try {
      if (fs.existsSync(releaseMetaPath)) {
        const parsed = JSON.parse(fs.readFileSync(releaseMetaPath, 'utf8'));
        sendSuccess(res, parsed);
        return;
      }
    } catch {
      // Fallback to default below if file is unreadable
    }
    sendSuccess(res, {
      buildNumber: 1,
      versionName: '1.0.0',
      downloadUrl: '',
      releaseNotes: '',
      forceUpdate: false,
    });
  });

  apiRouter.post('/app/version', (req, res) => {
    const token = req.header('x-deploy-token')?.trim();
    const expected = process.env.APP_DEPLOY_TOKEN?.trim() || 'look_app_deploy_2026';
    if (!token || token !== expected) {
      res.status(401).json({ success: false, message: 'Unauthorized deploy token' });
      return;
    }
    const buildNumber = Number(req.body?.buildNumber ?? 1);
    const versionName = String(req.body?.versionName ?? '1.0.0').trim();
    const downloadUrl = String(req.body?.downloadUrl ?? '').trim();
    const releaseNotes = String(req.body?.releaseNotes ?? '').trim();
    const forceUpdate = Boolean(req.body?.forceUpdate ?? false);
    if (!Number.isFinite(buildNumber) || buildNumber < 1 || !downloadUrl) {
      res.status(400).json({ success: false, message: 'buildNumber and downloadUrl are required' });
      return;
    }
    const payload = {
      buildNumber: Math.floor(buildNumber),
      versionName: versionName || '1.0.0',
      downloadUrl,
      releaseNotes,
      forceUpdate,
      updatedAt: new Date().toISOString(),
    };
    fs.mkdirSync(path.dirname(releaseMetaPath), { recursive: true });
    fs.writeFileSync(releaseMetaPath, JSON.stringify(payload, null, 2), 'utf8');
    sendSuccess(res, payload, 'App version updated');
  });

  const releaseApkPath = path.resolve(env.UPLOAD_DIR, 'releases', 'look-arm64-v8a-release.apk');
  apiRouter.get('/app/download', (_req, res) => {
    if (!fs.existsSync(releaseApkPath)) {
      res.status(404).json({ success: false, message: 'APK build not uploaded yet' });
      return;
    }
    res.setHeader('Content-Type', 'application/vnd.android.package-archive');
    res.download(releaseApkPath, 'Look-Live-Stream.apk');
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
