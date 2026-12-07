import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { MulterError } from 'multer';
import sharp from 'sharp';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { errorHandler } from '../src/core/errors/error-handler';
import { enforceTotalUploadSize, MAX_UPLOAD_BYTES } from '../src/core/middleware/upload.middleware';
import { CloudinaryStorageProvider } from '../src/core/providers/cloudinary-storage.provider';
import { optimizeUploadMedia } from '../src/core/utils/media-optimizer';

describe('CloudinaryStorageProvider', () => {
  const provider = new CloudinaryStorageProvider({
    cloudName: 'demo-cloud',
    apiKey: '1234567890',
    apiSecret: 'super-secret',
    folderPrefix: 'tuki',
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('throws when required credentials are missing', () => {
    expect(
      () =>
        new CloudinaryStorageProvider({
          cloudName: '',
          apiKey: '123',
          apiSecret: 'abc',
        }),
    ).toThrow(/CLOUDINARY_CLOUD_NAME/);
  });

  it('computes SHA-1 signature with sorted parameters', () => {
    const signature = provider.signParams({
      timestamp: '1700000000',
      folder: 'tuki/avatars',
      public_id: 'abc-123',
    });

    const expected = crypto
      .createHash('sha1')
      .update('folder=tuki/avatars&public_id=abc-123&timestamp=1700000000super-secret')
      .digest('hex');
    expect(signature).toBe(expected);
  });

  it('uploads image to Cloudinary auto/upload and returns optimized CDN URL', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(
        JSON.stringify({
          secure_url:
            'https://res.cloudinary.com/demo-cloud/image/upload/v1700000000/tuki/avatars/sample.png',
          public_id: 'tuki/avatars/sample',
          resource_type: 'image',
          bytes: 42,
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      ),
    );

    const stored = await provider.saveFile({
      buffer: Buffer.from('hello-cloudinary'),
      originalName: 'avatar.png',
      mimeType: 'image/png',
      folder: 'avatars',
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [calledUrl, init] = fetchMock.mock.calls[0];
    expect(calledUrl).toBe('https://api.cloudinary.com/v1_1/demo-cloud/auto/upload');
    expect(init?.method).toBe('POST');
    expect(init?.body).toBeInstanceOf(FormData);
    const form = init?.body as FormData;
    expect(form.get('folder')).toBe('tuki/avatars');
    expect(form.get('api_key')).toBe('1234567890');
    expect(stored).toEqual({
      key: 'image:tuki/avatars/sample',
      url: 'https://res.cloudinary.com/demo-cloud/image/upload/f_auto,q_auto:good,w_512,c_limit/v1700000000/tuki/avatars/sample.png',
      mimeType: 'image/png',
      size: 42,
    });
  });

  it('uploads video with eager compression and returns fast delivery URL + thumbnail', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(
        JSON.stringify({
          secure_url:
            'https://res.cloudinary.com/demo-cloud/video/upload/v1700000000/tuki/posts/clip_1.mp4',
          public_id: 'tuki/posts/clip_1',
          resource_type: 'video',
          bytes: 2048,
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      ),
    );

    const stored = await provider.saveFile({
      buffer: Buffer.from('video-bytes'),
      originalName: 'clip.mp4',
      mimeType: 'video/mp4',
      folder: 'posts',
    });

    expect(stored).toEqual({
      key: 'video:tuki/posts/clip_1',
      url: 'https://res.cloudinary.com/demo-cloud/video/upload/f_auto,q_auto:good,vc_auto,w_720,c_limit/v1700000000/tuki/posts/clip_1.mp4',
      mimeType: 'video/mp4',
      size: 2048,
      thumbnail:
        'https://res.cloudinary.com/demo-cloud/video/upload/so_0,f_auto,q_auto,w_720,c_limit/v1700000000/tuki/posts/clip_1.jpg',
    });
  });

  it('deletes an uploaded asset using full Cloudinary URL with transforms', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ result: 'ok' }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    );

    await provider.deleteFile(
      'https://res.cloudinary.com/demo-cloud/video/upload/f_auto,q_auto:good,vc_auto,w_720,c_limit/v1700000000/tuki/posts/clip_1.mp4',
    );

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [calledUrl, init] = fetchMock.mock.calls[0];
    expect(calledUrl).toBe('https://api.cloudinary.com/v1_1/demo-cloud/video/destroy');
    const form = init?.body as FormData;
    expect(form.get('public_id')).toBe('tuki/posts/clip_1');
    expect(form.get('invalidate')).toBe('true');
  });

  it('ignores URLs belonging to other hosts or cloud names', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch');
    await provider.deleteFile('https://res.cloudinary.com/other-cloud/image/upload/v1/foo.png');
    await provider.deleteFile('https://s3.zenex.cloud/souhayeb/foo.png');
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('Upload 15 MB enforcement and sharp optimization', () => {
  it('compresses large raw image buffers to smaller WebP via sharp', async () => {
    const largePng = await sharp({
      create: {
        width: 2400,
        height: 2400,
        channels: 3,
        background: { r: 220, g: 80, b: 140 },
      },
    })
      .png({ compressionLevel: 0 })
      .toBuffer();

    const result = await optimizeUploadMedia({
      buffer: largePng,
      originalName: 'photo.png',
      mimeType: 'image/png',
      folder: 'posts',
    });

    expect(result.mimeType).toBe('image/webp');
    expect(result.originalName).toBe('photo.webp');
    expect(result.buffer.length).toBeLessThan(largePng.length);
  });

  it('rejects combined uploads larger than 15 MB', () => {
    const middleware = enforceTotalUploadSize(MAX_UPLOAD_BYTES);
    const req = {
      files: [{ size: 9 * 1024 * 1024 }, { size: 7 * 1024 * 1024 }],
    } as unknown as Request;
    const next = vi.fn() as unknown as NextFunction;

    middleware(req, {} as Response, next);

    const err = (next as unknown as ReturnType<typeof vi.fn>).mock.calls[0][0] as {
      statusCode: number;
      message: string;
    };
    expect(err.statusCode).toBe(413);
    expect(err.message).toContain('15 MB');
  });

  it('returns 413 JSON error when Multer LIMIT_FILE_SIZE is thrown', () => {
    const jsonMock = vi.fn();
    const statusMock = vi.fn().mockReturnValue({ json: jsonMock });
    const res = { status: statusMock } as unknown as Response;

    errorHandler(
      new MulterError('LIMIT_FILE_SIZE', 'files'),
      { requestId: 'req_test' } as Request,
      res,
      vi.fn(),
    );

    expect(statusMock).toHaveBeenCalledWith(413);
    expect(jsonMock).toHaveBeenCalledWith(
      expect.objectContaining({
        success: false,
        error: expect.objectContaining({
          message: 'File size exceeds the 15 MB limit.',
        }),
      }),
    );
  });
});
