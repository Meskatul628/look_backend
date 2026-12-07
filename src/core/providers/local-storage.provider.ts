import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { env } from '../config/env';
import { IStorageProvider, StoredFile } from '../interfaces/storage-provider';
import { optimizeUploadMedia } from '../utils/media-optimizer';

export class LocalStorageProvider implements IStorageProvider {
  private readonly baseDir: string;

  constructor(baseDir = env.UPLOAD_DIR) {
    this.baseDir = path.resolve(baseDir);
  }

  async saveFile(params: {
    buffer: Buffer;
    originalName: string;
    mimeType: string;
    folder: string;
  }): Promise<StoredFile> {
    const optimized = await optimizeUploadMedia(params);
    const ext = path.extname(optimized.originalName) || '.bin';
    const fileName = `${Date.now()}-${crypto.randomUUID()}${ext}`;
    const safeFolder = params.folder.replace(/[^a-zA-Z0-9_-]/g, '');
    const targetDir = path.join(this.baseDir, safeFolder);

    await fs.mkdir(targetDir, { recursive: true });
    const fullPath = path.join(targetDir, fileName);
    await fs.writeFile(fullPath, optimized.buffer);

    const key = path.posix.join(safeFolder, fileName);
    return {
      key,
      url: `${env.PUBLIC_BASE_URL}/uploads/${key}`,
      mimeType: optimized.mimeType,
      size: optimized.buffer.length,
    };
  }

  async deleteFile(keyOrUrl: string): Promise<void> {
    const key = this.resolveKey(keyOrUrl);
    if (!key) return;
    const targetPath = path.resolve(this.baseDir, key);
    if (!targetPath.startsWith(this.baseDir)) return;
    await fs.rm(targetPath, { force: true });
  }

  private resolveKey(keyOrUrl: string): string | null {
    const trimmed = keyOrUrl.trim();
    if (!trimmed) return null;

    if (!/^https?:\/\//i.test(trimmed)) {
      const stripped = trimmed.replace(/^\/?uploads\//, '').replace(/^\/+/, '');
      return stripped || null;
    }

    try {
      const parsed = new URL(trimmed);
      if (!parsed.pathname.startsWith('/uploads/')) return null;
      return decodeURIComponent(parsed.pathname.slice('/uploads/'.length)) || null;
    } catch {
      return null;
    }
  }
}
