import path from 'node:path';
import sharp from 'sharp';
import { logger } from '../logger/logger';

export interface OptimizeMediaParams {
  buffer: Buffer;
  originalName: string;
  mimeType: string;
  folder: string;
}

export interface OptimizedMediaResult {
  buffer: Buffer;
  originalName: string;
  mimeType: string;
}

/**
 * Compresses and resizes image uploads via sharp before persisting to storage
 * so uploads transfer faster and serve smaller assets to clients.
 */
export async function optimizeUploadMedia(
  params: OptimizeMediaParams,
): Promise<OptimizedMediaResult> {
  if (!params.mimeType.startsWith('image/')) {
    return {
      buffer: params.buffer,
      originalName: params.originalName,
      mimeType: params.mimeType,
    };
  }

  const normalizedFolder = params.folder.toLowerCase();
  const maxDimension = normalizedFolder.includes('avatar') ? 640 : 1440;

  try {
    const optimized = await sharp(params.buffer)
      .rotate()
      .resize({
        width: maxDimension,
        height: maxDimension,
        fit: 'inside',
        withoutEnlargement: true,
      })
      .webp({ quality: 80, effort: 4 })
      .toBuffer();

    if (optimized.length > 0 && optimized.length < params.buffer.length) {
      const parsed = path.parse(params.originalName || 'upload');
      return {
        buffer: optimized,
        originalName: `${parsed.name || 'upload'}.webp`,
        mimeType: 'image/webp',
      };
    }
  } catch (err) {
    logger.warn(
      { err: err instanceof Error ? err.message : String(err), mimeType: params.mimeType },
      'Image optimization skipped; using original upload buffer',
    );
  }

  return {
    buffer: params.buffer,
    originalName: params.originalName,
    mimeType: params.mimeType,
  };
}
