import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { PrismaClient } from '@prisma/client';
import { createApp } from '../src/app';
import { createContainer } from '../src/core/di/container';
import { ForbiddenError } from '@core/errors/app-error';
import { signAccessToken } from '@core/utils/jwt';
import { PrismaMediaRepository } from '@modules/media/data/repositories/prisma-media.repository';

describe('Media Validation, Storage Cleanup & Integration Tests', () => {
  const userId = '6b0bc4a172aae9e26c3700e1';
  const postId = '6b0bc4a172aae9e26c3700e9';
  const token = signAccessToken({ sub: userId, role: 'USER', isGuest: false });

  it('validates media query authorId ("me" or ObjectId) and ObjectId route params', async () => {
    const baseContainer = createContainer({ checkDatabaseHealth: async () => true });
    baseContainer.controllers.media = {
      ...baseContainer.controllers.media,
      listPosts: async (req, res) => {
        res.json({ success: true, data: [], authorId: req.query.authorId });
      },
    };
    const app = createApp(baseContainer);

    const badAuthor = await request(app)
      .get('/api/v1/media/posts?authorId=invalid')
      .set('Authorization', `Bearer ${token}`);
    expect(badAuthor.status).toBe(400);

    const meAuthor = await request(app)
      .get('/api/v1/media/posts?authorId=me&page=1&limit=10')
      .set('Authorization', `Bearer ${token}`);
    expect(meAuthor.status).toBe(200);
    expect(meAuthor.body.authorId).toBe('me');

    const badPostId = await request(app)
      .delete('/api/v1/media/posts/not-valid-id')
      .set('Authorization', `Bearer ${token}`);
    expect(badPostId.status).toBe(400);
    expect(badPostId.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('deletePost enforces ownership and removes DB post plus storage files', async () => {
    const deleteFile = vi.fn().mockResolvedValue(undefined);
    const mockStorage = {
      saveFile: vi.fn(),
      deleteFile,
    };

    const mockPrisma = {
      mediaPost: {
        findUnique: vi.fn().mockResolvedValue({
          id: postId,
          authorId: userId,
          mediaItems: [
            {
              url: 'http://localhost:4000/uploads/posts/pic1.jpg',
              thumbnail: 'http://localhost:4000/uploads/posts/thumb1.jpg',
              isVideo: false,
            },
          ],
        }),
        delete: vi.fn().mockReturnValue('del_post'),
      },
      mediaPostLike: { deleteMany: vi.fn().mockReturnValue('del_likes') },
      mediaComment: { deleteMany: vi.fn().mockReturnValue('del_comments') },
      $transaction: vi.fn().mockResolvedValue([]),
    } as unknown as PrismaClient;

    const repo = new PrismaMediaRepository(mockPrisma, mockStorage);

    await expect(repo.deletePost('6b0bc4a172aae9e26c3700ff', postId)).rejects.toThrow(
      ForbiddenError,
    );
    expect(deleteFile).not.toHaveBeenCalled();

    const result = await repo.deletePost(userId, postId);
    expect(result).toEqual({ deleted: true, postId });
    expect(deleteFile).toHaveBeenCalledTimes(2);
    expect(deleteFile).toHaveBeenCalledWith('http://localhost:4000/uploads/posts/pic1.jpg');
    expect(deleteFile).toHaveBeenCalledWith('http://localhost:4000/uploads/posts/thumb1.jpg');
  });
});
