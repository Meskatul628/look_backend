import crypto from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CloudinaryStorageProvider } from '../src/core/providers/cloudinary-storage.provider';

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

  it('uploads file to Cloudinary auto/upload endpoint and returns secure_url', async () => {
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
      url: 'https://res.cloudinary.com/demo-cloud/image/upload/v1700000000/tuki/avatars/sample.png',
      mimeType: 'image/png',
      size: 42,
    });
  });

  it('deletes an uploaded asset using full Cloudinary URL', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ result: 'ok' }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    );

    await provider.deleteFile(
      'https://res.cloudinary.com/demo-cloud/video/upload/v1700000000/tuki/posts/clip_1.mp4',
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
