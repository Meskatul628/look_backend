import { NextFunction, Request, Response } from 'express';
import { Prisma } from '@prisma/client';
import { MulterError } from 'multer';
import { ZodError } from 'zod';
import { env } from '../config/env';
import { ErrorCodes } from '../constants/error-codes';
import { logger } from '../logger/logger';
import { defaultErrorTracker } from '../observability/error-tracker';
import { AppError } from './app-error';

export function errorHandler(err: unknown, req: Request, res: Response, _next: NextFunction): void {
  const requestId = req.requestId ?? 'unknown';

  if (err instanceof AppError) {
    res.status(err.statusCode).json({
      success: false,
      error: {
        code: err.code,
        message: err.message,
        details: err.details ?? null,
      },
      requestId,
    });
    return;
  }

  if (err instanceof ZodError) {
    res.status(400).json({
      success: false,
      error: {
        code: ErrorCodes.VALIDATION_ERROR,
        message: 'Validation failed',
        details: err.flatten().fieldErrors,
      },
      requestId,
    });
    return;
  }

  if (err instanceof MulterError) {
    const isTooLarge = err.code === 'LIMIT_FILE_SIZE';
    res.status(isTooLarge ? 413 : 400).json({
      success: false,
      error: {
        code: ErrorCodes.VALIDATION_ERROR,
        message: isTooLarge ? 'File size exceeds the 15 MB limit.' : err.message,
        details: { code: err.code, field: err.field ?? null },
      },
      requestId,
    });
    return;
  }

  if (err instanceof Prisma.PrismaClientKnownRequestError) {
    if (err.code === 'P2002') {
      res.status(409).json({
        success: false,
        error: {
          code: ErrorCodes.CONFLICT,
          message: 'A record with this unique value already exists.',
          details: env.NODE_ENV === 'development' ? err.meta : null,
        },
        requestId,
      });
      return;
    }

    if (err.code === 'P2034' || err.code === 'P2028') {
      // Lost a race with another request on the same records.
      res.status(409).json({
        success: false,
        error: {
          code: ErrorCodes.CONFLICT,
          message: 'Too many requests at once. Please try again.',
          details: null,
        },
        requestId,
      });
      return;
    }

    if (err.code === 'P2025') {
      res.status(404).json({
        success: false,
        error: {
          code: ErrorCodes.NOT_FOUND,
          message: 'Requested record was not found.',
          details: null,
        },
        requestId,
      });
      return;
    }
  }

  logger.error({ err, requestId, path: req.path, method: req.method }, 'Unhandled error');
  defaultErrorTracker.captureException(err, {
    requestId,
    path: req.path,
    method: req.method,
  });

  res.status(500).json({
    success: false,
    error: {
      code: ErrorCodes.INTERNAL_ERROR,
      message:
        env.NODE_ENV === 'production'
          ? 'Internal server error'
          : ((err as Error)?.message ?? 'Internal server error'),
      // A short, safe hint (error kind / database code, never the message)
      // so a screenshot is enough to find the cause in the logs.
      details: {
        type: (err as Error)?.name ?? 'Error',
        ...(err instanceof Prisma.PrismaClientKnownRequestError ? { dbCode: err.code } : {}),
      },
    },
    requestId,
  });
}
