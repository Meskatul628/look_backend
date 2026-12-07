import crypto from 'node:crypto';
import { env } from '../config/env';
import { IStorageProvider, StoredFile } from '../interfaces/storage-provider';
import { optimizeUploadMedia } from '../utils/media-optimizer';

export interface CloudinaryStorageConfig {
  cloudName?: string;
  apiKey?: string;
  apiSecret?: string;
  folderPrefix?: string;
}

interface CloudinaryTarget {
  resourceType: 'image' | 'video' | 'raw';
  publicId: string;
}

/**
 * Cloudinary object storage adapter implemented with native fetch + SHA-1 request signing.
 * Compresses images locally with sharp before upload and serves CDN-optimized delivery URLs.
 */
export class CloudinaryStorageProvider implements IStorageProvider {
  private readonly cloudName: string;
  private readonly apiKey: string;
  private readonly apiSecret: string;
  private readonly folderPrefix: string;

  constructor(config: CloudinaryStorageConfig = {}) {
    this.cloudName = (config.cloudName ?? env.CLOUDINARY_CLOUD_NAME).trim();
    this.apiKey = (config.apiKey ?? env.CLOUDINARY_API_KEY).trim();
    this.apiSecret = (config.apiSecret ?? env.CLOUDINARY_API_SECRET).trim();
    this.folderPrefix = (config.folderPrefix ?? env.CLOUDINARY_FOLDER)
      .trim()
      .replace(/[^a-zA-Z0-9_/-]/g, '')
      .replace(/^\/+|\/+$/g, '');

    if (!this.cloudName || !this.apiKey || !this.apiSecret) {
      throw new Error(
        'STORAGE_PROVIDER=cloudinary requires CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, and CLOUDINARY_API_SECRET',
      );
    }
  }

  async saveFile(params: {
    buffer: Buffer;
    originalName: string;
    mimeType: string;
    folder: string;
  }): Promise<StoredFile> {
    const optimized = await optimizeUploadMedia(params);

    const safeFolder = params.folder
      .replace(/[^a-zA-Z0-9_/-]/g, '')
      .replace(/^\/+|\/+$/g, '');
    const targetFolder = [this.folderPrefix, safeFolder].filter(Boolean).join('/');
    const publicId = `${Date.now()}-${crypto.randomUUID()}`;
    const timestamp = String(Math.floor(Date.now() / 1000));
    const isVideo = optimized.mimeType.startsWith('video/');

    const signedParams: Record<string, string> = {
      public_id: publicId,
      timestamp,
      ...(targetFolder ? { folder: targetFolder } : {}),
      ...(isVideo
        ? {
            eager: 'f_mp4,vc_auto,q_auto:good,w_720,c_limit|so_0,f_jpg,q_auto,w_720,c_limit',
            eager_async: 'true',
          }
        : {}),
    };
    const signature = this.signParams(signedParams);

    const form = new FormData();
    const blob = new Blob([new Uint8Array(optimized.buffer)], {
      type: optimized.mimeType || 'application/octet-stream',
    });
    form.append('file', blob, optimized.originalName || `${publicId}.bin`);
    form.append('api_key', this.apiKey);
    form.append('timestamp', timestamp);
    form.append('public_id', publicId);
    if (targetFolder) {
      form.append('folder', targetFolder);
    }
    if (isVideo) {
      form.append('eager', signedParams.eager);
      form.append('eager_async', signedParams.eager_async);
    }
    form.append('signature', signature);

    const uploadUrl = `https://api.cloudinary.com/v1_1/${encodeURIComponent(this.cloudName)}/auto/upload`;
    const response = await fetch(uploadUrl, {
      method: 'POST',
      body: form,
    });

    if (!response.ok) {
      const errorText = await response.text().catch(() => response.statusText);
      throw new Error(`Cloudinary upload failed (${response.status}): ${errorText}`);
    }

    const payload = (await response.json()) as {
      secure_url?: string;
      url?: string;
      public_id?: string;
      resource_type?: string;
      bytes?: number;
    };

    const secureUrl = payload.secure_url || payload.url;
    const uploadedPublicId = payload.public_id;
    if (!secureUrl || !uploadedPublicId) {
      throw new Error('Cloudinary upload succeeded without secure_url or public_id');
    }

    const resourceType = payload.resource_type || (isVideo ? 'video' : 'image');
    const optimizedUrl = this.buildDeliveryUrl(secureUrl, resourceType, safeFolder);
    const thumbnail =
      resourceType === 'video' ? this.buildVideoThumbnailUrl(secureUrl) : undefined;

    return {
      key: `${resourceType}:${uploadedPublicId}`,
      url: optimizedUrl,
      mimeType: optimized.mimeType,
      size: payload.bytes ?? optimized.buffer.length,
      ...(thumbnail ? { thumbnail } : {}),
    };
  }

  async deleteFile(keyOrUrl: string): Promise<void> {
    const target = this.extractTarget(keyOrUrl);
    if (!target) return;

    const timestamp = String(Math.floor(Date.now() / 1000));
    const signedParams = {
      invalidate: 'true',
      public_id: target.publicId,
      timestamp,
    };
    const signature = this.signParams(signedParams);

    const form = new FormData();
    form.append('public_id', target.publicId);
    form.append('invalidate', 'true');
    form.append('api_key', this.apiKey);
    form.append('timestamp', timestamp);
    form.append('signature', signature);

    const destroyUrl = `https://api.cloudinary.com/v1_1/${encodeURIComponent(this.cloudName)}/${target.resourceType}/destroy`;
    const response = await fetch(destroyUrl, {
      method: 'POST',
      body: form,
    });

    if (!response.ok && response.status !== 404) {
      const errorText = await response.text().catch(() => response.statusText);
      throw new Error(`Cloudinary delete failed (${response.status}): ${errorText}`);
    }

    if (response.ok) {
      const payload = (await response.json().catch(() => ({}))) as { result?: string };
      if (payload.result && payload.result !== 'ok' && payload.result !== 'not found') {
        throw new Error(`Cloudinary delete failed: ${payload.result}`);
      }
    }
  }

  signParams(params: Record<string, string>): string {
    const paramString = Object.keys(params)
      .filter((key) => params[key] !== undefined && params[key] !== '')
      .sort()
      .map((key) => `${key}=${params[key]}`)
      .join('&');

    return crypto.createHash('sha1').update(`${paramString}${this.apiSecret}`).digest('hex');
  }

  private buildDeliveryUrl(secureUrl: string, resourceType: string, folder: string): string {
    const marker = `/${resourceType}/upload/`;
    const idx = secureUrl.indexOf(marker);
    if (idx === -1) return secureUrl;

    let transform = '';
    if (resourceType === 'image') {
      const maxWidth = folder.toLowerCase().includes('avatar') ? 512 : 1280;
      transform = `f_auto,q_auto:good,w_${maxWidth},c_limit/`;
    } else if (resourceType === 'video') {
      transform = 'f_auto,q_auto:good,vc_auto,w_720,c_limit/';
    }
    if (!transform) return secureUrl;

    const prefix = secureUrl.slice(0, idx + marker.length);
    const suffix = secureUrl.slice(idx + marker.length);
    return `${prefix}${transform}${suffix}`;
  }

  private buildVideoThumbnailUrl(secureUrl: string): string | undefined {
    const marker = '/video/upload/';
    const idx = secureUrl.indexOf(marker);
    if (idx === -1) return undefined;
    const prefix = secureUrl.slice(0, idx + marker.length);
    const suffix = secureUrl.slice(idx + marker.length).replace(/\.[^./?]+(?:\?.*)?$/, '.jpg');
    return `${prefix}so_0,f_auto,q_auto,w_720,c_limit/${suffix}`;
  }

  private extractTarget(keyOrUrl: string): CloudinaryTarget | null {
    const trimmed = keyOrUrl.trim();
    if (!trimmed) return null;

    if (!/^https?:\/\//i.test(trimmed)) {
      const prefixed = /^(image|video|raw):(.+)$/.exec(trimmed);
      if (prefixed) {
        return {
          resourceType: prefixed[1] as CloudinaryTarget['resourceType'],
          publicId: prefixed[2].replace(/^\/+/, ''),
        };
      }
      return {
        resourceType: 'image',
        publicId: trimmed.replace(/^\/+/, ''),
      };
    }

    try {
      const parsed = new URL(trimmed);
      if (parsed.hostname !== 'res.cloudinary.com') return null;

      const segments = parsed.pathname.split('/').filter(Boolean);
      if (segments.length < 4) return null;
      if (decodeURIComponent(segments[0]) !== this.cloudName) return null;

      const rawResourceType = segments[1];
      if (rawResourceType !== 'image' && rawResourceType !== 'video' && rawResourceType !== 'raw') {
        return null;
      }
      if (segments[2] !== 'upload') return null;

      let tail = segments.slice(3);
      const versionIdx = tail.findIndex((seg) => /^v\d+$/.test(seg));
      if (versionIdx !== -1) {
        tail = tail.slice(versionIdx + 1);
      }
      if (tail.length === 0) return null;

      const joined = tail.map((seg) => decodeURIComponent(seg)).join('/');
      const publicId = joined.replace(/\.[^./]+$/, '');
      return publicId ? { resourceType: rawResourceType, publicId } : null;
    } catch {
      return null;
    }
  }
}
