import crypto from 'node:crypto';
import path from 'node:path';
import { env } from '../config/env';
import { IStorageProvider, StoredFile } from '../interfaces/storage-provider';
import { optimizeUploadMedia } from '../utils/media-optimizer';

export interface S3StorageConfig {
  bucket?: string;
  region?: string;
  endpoint?: string;
  accessKeyId?: string;
  secretAccessKey?: string;
  publicBaseUrl?: string;
}

function sha256Hex(data: Buffer | string): string {
  return crypto.createHash('sha256').update(data).digest('hex');
}

function hmacSha256(key: Buffer | string, data: string): Buffer {
  return crypto.createHmac('sha256', key).update(data).digest();
}

function encodeS3Path(key: string): string {
  return key
    .split('/')
    .map((segment) => encodeURIComponent(segment))
    .join('/');
}

/**
 * S3-compatible object storage adapter (AWS S3, Cloudflare R2, MinIO, Spaces)
 * implemented with native fetch + AWS Signature Version 4.
 */
export class S3StorageProvider implements IStorageProvider {
  private readonly bucket: string;
  private readonly region: string;
  private readonly endpointUrl: URL;
  private readonly usePathStyle: boolean;
  private readonly accessKeyId: string;
  private readonly secretAccessKey: string;
  private readonly publicBaseUrl: string;

  constructor(config: S3StorageConfig = {}) {
    this.bucket = (config.bucket ?? env.S3_BUCKET).trim();
    this.region = (config.region ?? env.S3_REGION).trim() || 'us-east-1';
    this.accessKeyId = (config.accessKeyId ?? env.S3_ACCESS_KEY_ID).trim();
    this.secretAccessKey = (config.secretAccessKey ?? env.S3_SECRET_ACCESS_KEY).trim();

    if (!this.bucket || !this.accessKeyId || !this.secretAccessKey) {
      throw new Error(
        'STORAGE_PROVIDER=s3 requires S3_BUCKET, S3_ACCESS_KEY_ID, and S3_SECRET_ACCESS_KEY',
      );
    }

    const rawEndpoint = (config.endpoint ?? env.S3_ENDPOINT).trim().replace(/\/+$/, '');
    this.usePathStyle = Boolean(rawEndpoint);
    this.endpointUrl = new URL(
      rawEndpoint || `https://${this.bucket}.s3.${this.region}.amazonaws.com`,
    );

    const rawPublic = (config.publicBaseUrl ?? env.S3_PUBLIC_BASE_URL).trim().replace(/\/+$/, '');
    this.publicBaseUrl =
      rawPublic ||
      (this.usePathStyle ? `${this.endpointUrl.origin}/${this.bucket}` : this.endpointUrl.origin);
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
    const key = safeFolder ? `${safeFolder}/${fileName}` : fileName;

    const target = this.buildObjectUrl(key);
    const headers = this.signRequest('PUT', target, optimized.buffer, {
      'content-type': optimized.mimeType,
    });

    const response = await fetch(target.toString(), {
      method: 'PUT',
      headers,
      body: new Uint8Array(optimized.buffer),
    });

    if (!response.ok) {
      const errorText = await response.text().catch(() => response.statusText);
      throw new Error(`S3 upload failed (${response.status}): ${errorText}`);
    }

    return {
      key,
      url: `${this.publicBaseUrl}/${key}`,
      mimeType: optimized.mimeType,
      size: optimized.buffer.length,
    };
  }

  async deleteFile(keyOrUrl: string): Promise<void> {
    const key = this.extractKey(keyOrUrl);
    if (!key) return;

    const target = this.buildObjectUrl(key);
    const headers = this.signRequest('DELETE', target, '');

    const response = await fetch(target.toString(), {
      method: 'DELETE',
      headers,
    });

    if (!response.ok && response.status !== 404) {
      const errorText = await response.text().catch(() => response.statusText);
      throw new Error(`S3 delete failed (${response.status}): ${errorText}`);
    }
  }

  private extractKey(keyOrUrl: string): string | null {
    const trimmed = keyOrUrl.trim();
    if (!trimmed) return null;

    if (!/^https?:\/\//i.test(trimmed)) {
      return trimmed.replace(/^\/+/, '');
    }

    if (trimmed.startsWith(`${this.publicBaseUrl}/`)) {
      return trimmed.slice(this.publicBaseUrl.length + 1);
    }

    try {
      const parsed = new URL(trimmed);
      if (parsed.origin !== this.endpointUrl.origin) return null;
      const cleanPath = decodeURIComponent(parsed.pathname).replace(/^\/+/, '');
      if (this.usePathStyle && cleanPath.startsWith(`${this.bucket}/`)) {
        return cleanPath.slice(this.bucket.length + 1);
      }
      return cleanPath || null;
    } catch {
      return null;
    }
  }

  private buildObjectUrl(key: string): URL {
    const encodedKey = encodeS3Path(key);
    const objectPath = this.usePathStyle ? `/${this.bucket}/${encodedKey}` : `/${encodedKey}`;
    return new URL(`${this.endpointUrl.origin}${objectPath}`);
  }

  private signRequest(
    method: 'PUT' | 'DELETE',
    target: URL,
    payload: Buffer | string,
    extraHeaders: Record<string, string> = {},
  ): Record<string, string> {
    const now = new Date();
    const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '');
    const dateStamp = amzDate.slice(0, 8);
    const payloadHash = sha256Hex(payload);

    const canonicalHeadersMap: Record<string, string> = {
      host: target.host,
      'x-amz-content-sha256': payloadHash,
      'x-amz-date': amzDate,
      ...extraHeaders,
    };

    const sortedKeys = Object.keys(canonicalHeadersMap).sort();
    const canonicalHeaders = sortedKeys
      .map((k) => `${k}:${canonicalHeadersMap[k].trim()}\n`)
      .join('');
    const signedHeaders = sortedKeys.join(';');

    const canonicalRequest = [
      method,
      target.pathname,
      '',
      canonicalHeaders,
      signedHeaders,
      payloadHash,
    ].join('\n');

    const credentialScope = `${dateStamp}/${this.region}/s3/aws4_request`;
    const stringToSign = [
      'AWS4-HMAC-SHA256',
      amzDate,
      credentialScope,
      sha256Hex(canonicalRequest),
    ].join('\n');

    const kDate = hmacSha256(`AWS4${this.secretAccessKey}`, dateStamp);
    const kRegion = hmacSha256(kDate, this.region);
    const kService = hmacSha256(kRegion, 's3');
    const kSigning = hmacSha256(kService, 'aws4_request');
    const signature = crypto.createHmac('sha256', kSigning).update(stringToSign).digest('hex');

    return {
      ...canonicalHeadersMap,
      Authorization: `AWS4-HMAC-SHA256 Credential=${this.accessKeyId}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`,
    };
  }
}
