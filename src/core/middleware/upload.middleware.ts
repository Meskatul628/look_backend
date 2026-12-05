import multer from 'multer';
import { BadRequestError } from '../errors/app-error';

const ALLOWED_IMAGE_MIME = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/heic']);

const ALLOWED_MEDIA_MIME = new Set([...ALLOWED_IMAGE_MIME, 'video/mp4', 'video/quicktime']);

export const uploadImage = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 },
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
  limits: { fileSize: 50 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    if (!ALLOWED_MEDIA_MIME.has(file.mimetype)) {
      cb(new BadRequestError(`Unsupported media type: ${file.mimetype}`));
      return;
    }
    cb(null, true);
  },
});
