import { NextFunction, Request, Response } from 'express';
import multer from 'multer';
import { ErrorCodes } from '../constants/error-codes';
import { AppError, BadRequestError } from '../errors/app-error';

export const MAX_UPLOAD_BYTES = 15 * 1024 * 1024; // 15 MB

const ALLOWED_IMAGE_MIME = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/heic']);

const ALLOWED_MEDIA_MIME = new Set([...ALLOWED_IMAGE_MIME, 'video/mp4', 'video/quicktime']);

const ALLOWED_CHAT_AUDIO_MIME = new Set([
  'audio/mpeg',
  'audio/mp4',
  'audio/m4a',
  'audio/x-m4a',
  'audio/aac',
  'audio/wav',
  'audio/webm',
  'audio/ogg',
  'audio/3gpp',
]);

const ALLOWED_CHAT_MEDIA_MIME = new Set([
  ...ALLOWED_MEDIA_MIME,
  'video/webm',
  'video/3gpp',
  ...ALLOWED_CHAT_AUDIO_MIME,
]);

export const uploadImage = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_UPLOAD_BYTES },
  fileFilter: (_req, file, cb) => {
    if (!ALLOWED_IMAGE_MIME.has(file.mimetype)) {
      cb(new BadRequestError(`Unsupported image type: ${file.mimetype}`));
      return;
    }
    cb(null, true);
  },
});

export const uploadMedia = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_UPLOAD_BYTES },
  fileFilter: (_req, file, cb) => {
    if (!ALLOWED_MEDIA_MIME.has(file.mimetype)) {
      cb(new BadRequestError(`Unsupported media type: ${file.mimetype}`));
      return;
    }
    cb(null, true);
  },
});

export const uploadChatMedia = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_UPLOAD_BYTES },
  fileFilter: (_req, file, cb) => {
    if (!ALLOWED_CHAT_MEDIA_MIME.has(file.mimetype)) {
      cb(new BadRequestError(`Unsupported chat media type: ${file.mimetype}`));
      return;
    }
    cb(null, true);
  },
});

function collectRequestFiles(req: Request): Express.Multer.File[] {
  const collected: Express.Multer.File[] = [];
  if (req.file) {
    collected.push(req.file);
  }
  if (Array.isArray(req.files)) {
    collected.push(...req.files);
  } else if (req.files && typeof req.files === 'object') {
    for (const group of Object.values(req.files)) {
      if (Array.isArray(group)) {
        collected.push(...group);
      }
    }
  }
  return collected;
}

/**
 * Rejects requests whose combined uploaded file sizes exceed [maxBytes] (default 15 MB).
 */
export function enforceTotalUploadSize(maxBytes = MAX_UPLOAD_BYTES) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    const files = collectRequestFiles(req);
    const totalBytes = files.reduce((sum, file) => sum + (file.size || 0), 0);
    if (totalBytes > maxBytes) {
      const limitMb = Math.round(maxBytes / (1024 * 1024));
      next(
        new AppError(
          `Total upload size cannot exceed ${limitMb} MB.`,
          413,
          ErrorCodes.VALIDATION_ERROR,
        ),
      );
      return;
    }
    next();
  };
}
