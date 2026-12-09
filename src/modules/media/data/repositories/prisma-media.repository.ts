import { Prisma, PrismaClient } from '@prisma/client';
import { BadRequestError, ForbiddenError, NotFoundError } from '@core/errors/app-error';
import { IStorageProvider } from '@core/interfaces/storage-provider';
import { logger } from '@core/logger/logger';
import { assertNotBlocked, isBlockedBetween } from '@core/utils/user-block';
import {
  MediaAttachmentItem,
  MediaCommentEntity,
  MediaPostEntity,
  UploadedMediaFile,
} from '../../domain/entities/media.entity';
import { IMediaRepository } from '../../domain/repositories/media.repository';

const OBJECT_ID_REGEX = /^[a-fA-F0-9]{24}$/;
const BLOCKED_INTERACTION_MESSAGE = 'You cannot interact with this user.';

export class PrismaMediaRepository implements IMediaRepository {
  constructor(
    protected readonly prisma: PrismaClient,
    protected readonly storage: IStorageProvider,
  ) {}

  private assertObjectId(id: string, label: string): string {
    const trimmed = id.trim();
    if (!OBJECT_ID_REGEX.test(trimmed)) {
      throw new BadRequestError(`Invalid ${label}`);
    }
    return trimmed;
  }

  private parseMediaItems(raw: Prisma.JsonValue): MediaAttachmentItem[] {
    if (!Array.isArray(raw)) return [];
    const items: MediaAttachmentItem[] = [];
    for (const entry of raw) {
      if (entry && typeof entry === 'object' && !Array.isArray(entry)) {
        const obj = entry as Record<string, unknown>;
        if (typeof obj.url === 'string' && obj.url.trim().length > 0) {
          items.push({
            url: obj.url,
            isVideo: Boolean(obj.isVideo),
            ...(typeof obj.thumbnail === 'string' ? { thumbnail: obj.thumbnail } : {}),
          });
        }
      }
    }
    return items;
  }

  async listPosts(
    viewerId: string,
    authorId?: string,
    page = 1,
    limit = 20,
  ): Promise<MediaPostEntity[]> {
    this.assertObjectId(viewerId, 'viewerId');
    const safePage = Math.max(page, 1);
    const safeLimit = Math.min(Math.max(limit, 1), 50);
    const skip = (safePage - 1) * safeLimit;

    let targetAuthorId: string | undefined;
    if (authorId && authorId.trim().length > 0) {
      targetAuthorId = authorId === 'me' ? viewerId : this.assertObjectId(authorId, 'authorId');
    }

    // A profile's posts are hidden in both directions once either user blocks the other.
    if (targetAuthorId && (await isBlockedBetween(this.prisma, viewerId, targetAuthorId))) {
      return [];
    }

    const blocks = targetAuthorId
      ? []
      : await this.prisma.userBlock.findMany({
          where: {
            OR: [{ blockerId: viewerId }, { blockedUserId: viewerId }],
          },
          select: { blockerId: true, blockedUserId: true },
        });

    const blockedIds = new Set<string>();
    for (const b of blocks) {
      if (b.blockerId !== viewerId) blockedIds.add(b.blockerId);
      if (b.blockedUserId !== viewerId) blockedIds.add(b.blockedUserId);
    }

    const where: Prisma.MediaPostWhereInput = targetAuthorId
      ? { authorId: targetAuthorId }
      : blockedIds.size > 0
        ? { authorId: { notIn: Array.from(blockedIds) } }
        : {};

    const posts = await this.prisma.mediaPost.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      skip,
      take: safeLimit,
    });

    if (posts.length === 0) return [];

    const postIds = posts.map((p) => p.id);
    const authorIds = Array.from(new Set(posts.map((p) => p.authorId)));

    const [authors, likes, follows, rawComments] = await Promise.all([
      this.prisma.user.findMany({
        where: { id: { in: authorIds } },
        select: { id: true, name: true, avatarUrl: true },
      }),
      this.prisma.mediaPostLike.findMany({
        where: { userId: viewerId, postId: { in: postIds } },
        select: { postId: true },
      }),
      this.prisma.userFollow.findMany({
        where: { followerId: viewerId, followingId: { in: authorIds } },
        select: { followingId: true },
      }),
      this.prisma.mediaComment.findMany({
        where: { postId: { in: postIds } },
        orderBy: { createdAt: 'asc' },
      }),
    ]);

    const commentAuthorIds = Array.from(new Set(rawComments.map((c) => c.authorId)));
    const extraAuthorIds = commentAuthorIds.filter((id) => !authorIds.includes(id));
    const extraAuthors =
      extraAuthorIds.length > 0
        ? await this.prisma.user.findMany({
            where: { id: { in: extraAuthorIds } },
            select: { id: true, name: true, avatarUrl: true },
          })
        : [];

    const userMap = new Map([...authors, ...extraAuthors].map((u) => [u.id, u]));
    const likedPostSet = new Set(likes.map((l) => l.postId));
    const followingSet = new Set(follows.map((f) => f.followingId));

    const commentsByPost = new Map<string, MediaCommentEntity[]>();
    for (const c of rawComments) {
      const commenter = userMap.get(c.authorId);
      const list = commentsByPost.get(c.postId) ?? [];
      list.push({
        id: c.id,
        authorId: c.authorId,
        authorName: commenter?.name ?? 'Tuki User',
        authorAvatar: commenter?.avatarUrl ?? null,
        content: c.content,
        createdAt: c.createdAt.toISOString(),
      });
      commentsByPost.set(c.postId, list);
    }

    return posts.map((post) => {
      const author = userMap.get(post.authorId);
      const comments = commentsByPost.get(post.id) ?? [];
      return {
        id: post.id,
        authorId: post.authorId,
        authorName: author?.name ?? 'Tuki User',
        authorAvatar: author?.avatarUrl ?? null,
        content: post.content,
        mediaItems: this.parseMediaItems(post.mediaItems),
        likesCount: post.likesCount,
        commentsCount: post.commentsCount,
        comments,
        isLiked: likedPostSet.has(post.id),
        isFollowing: followingSet.has(post.authorId),
        createdAt: post.createdAt.toISOString(),
      };
    });
  }

  async createPost(
    authorId: string,
    content: string,
    mediaItems: MediaAttachmentItem[],
    uploadedFiles?: UploadedMediaFile[],
  ): Promise<MediaPostEntity> {
    this.assertObjectId(authorId, 'authorId');
    const trimmedContent = content.trim();

    const storedItems: MediaAttachmentItem[] = [...mediaItems];
    if (uploadedFiles && uploadedFiles.length > 0) {
      const saved = await Promise.all(
        uploadedFiles.map(async (file) => {
          const stored = await this.storage.saveFile({
            buffer: file.buffer,
            originalName: file.originalName,
            mimeType: file.mimeType,
            folder: 'posts',
          });
          return {
            url: stored.url,
            isVideo: file.mimeType.startsWith('video/'),
            ...(stored.thumbnail ? { thumbnail: stored.thumbnail } : {}),
          };
        }),
      );
      storedItems.push(...saved);
    }

    if (!trimmedContent && storedItems.length === 0) {
      throw new BadRequestError('Post must have text or media');
    }

    const author = await this.prisma.user.findUnique({
      where: { id: authorId },
      select: { id: true, name: true, avatarUrl: true },
    });
    if (!author) {
      throw new NotFoundError('Author not found');
    }

    const created = await this.prisma.mediaPost.create({
      data: {
        authorId,
        content: trimmedContent,
        mediaItems: storedItems as unknown as Prisma.InputJsonValue,
        likesCount: 0,
        commentsCount: 0,
      },
    });

    return {
      id: created.id,
      authorId: created.authorId,
      authorName: author.name,
      authorAvatar: author.avatarUrl,
      content: created.content,
      mediaItems: storedItems,
      likesCount: 0,
      commentsCount: 0,
      comments: [],
      isLiked: false,
      isFollowing: false,
      createdAt: created.createdAt.toISOString(),
    };
  }

  async deletePost(userId: string, postId: string): Promise<{ deleted: boolean; postId: string }> {
    this.assertObjectId(userId, 'userId');
    this.assertObjectId(postId, 'postId');

    const post = await this.prisma.mediaPost.findUnique({ where: { id: postId } });
    if (!post) {
      throw new NotFoundError('Post not found');
    }
    if (post.authorId !== userId) {
      throw new ForbiddenError('You can only delete your own posts');
    }

    const storedMedia = this.parseMediaItems(post.mediaItems);
    const urlsToDelete = storedMedia.flatMap((item) =>
      item.thumbnail ? [item.url, item.thumbnail] : [item.url],
    );

    await this.prisma.$transaction([
      this.prisma.mediaPostLike.deleteMany({ where: { postId } }),
      this.prisma.mediaComment.deleteMany({ where: { postId } }),
      this.prisma.mediaPost.delete({ where: { id: postId } }),
    ]);

    if (urlsToDelete.length > 0) {
      const deletions = await Promise.allSettled(
        urlsToDelete.map((url) => this.storage.deleteFile(url)),
      );
      for (const result of deletions) {
        if (result.status === 'rejected') {
          logger.warn({ err: result.reason, postId }, 'Failed to clean up media storage object');
        }
      }
    }

    return { deleted: true, postId };
  }

  async updatePost(
    userId: string,
    postId: string,
    content: string,
    keepMediaUrls?: string[],
    uploadedFiles?: UploadedMediaFile[],
  ): Promise<MediaPostEntity> {
    this.assertObjectId(userId, 'userId');
    this.assertObjectId(postId, 'postId');

    const post = await this.prisma.mediaPost.findUnique({ where: { id: postId } });
    if (!post) throw new NotFoundError('Post not found');
    if (post.authorId !== userId) {
      throw new ForbiddenError('You can only edit your own posts');
    }

    const trimmedContent = content.trim();
    const existingMedia = this.parseMediaItems(post.mediaItems);
    const keepSet = keepMediaUrls ? new Set(keepMediaUrls) : null;
    const keptMedia = keepSet
      ? existingMedia.filter((item) => keepSet.has(item.url))
      : existingMedia;
    const removedMedia = keepSet
      ? existingMedia.filter((item) => !keepSet.has(item.url))
      : [];

    const newlyStored: MediaAttachmentItem[] = [];
    if (uploadedFiles && uploadedFiles.length > 0) {
      const saved = await Promise.all(
        uploadedFiles.map(async (file) => {
          const stored = await this.storage.saveFile({
            buffer: file.buffer,
            originalName: file.originalName,
            mimeType: file.mimeType,
            folder: 'posts',
          });
          return {
            url: stored.url,
            isVideo: file.mimeType.startsWith('video/'),
            ...(stored.thumbnail ? { thumbnail: stored.thumbnail } : {}),
          };
        }),
      );
      newlyStored.push(...saved);
    }

    const finalMedia = [...keptMedia, ...newlyStored];
    if (!trimmedContent && finalMedia.length === 0) {
      throw new BadRequestError('Post must have text or media');
    }

    const [updated, author, liked] = await Promise.all([
      this.prisma.mediaPost.update({
        where: { id: postId },
        data: {
          content: trimmedContent,
          mediaItems: finalMedia as unknown as Prisma.InputJsonValue,
        },
      }),
      this.prisma.user.findUnique({
        where: { id: userId },
        select: { id: true, name: true, avatarUrl: true },
      }),
      this.prisma.mediaPostLike.findUnique({
        where: { postId_userId: { postId, userId } },
      }),
    ]);

    if (removedMedia.length > 0) {
      const urls = removedMedia.flatMap((m) => (m.thumbnail ? [m.url, m.thumbnail] : [m.url]));
      await Promise.allSettled(urls.map((u) => this.storage.deleteFile(u)));
    }

    return {
      id: updated.id,
      authorId: updated.authorId,
      authorName: author?.name ?? 'User',
      authorAvatar: author?.avatarUrl ?? null,
      content: updated.content,
      mediaItems: finalMedia,
      likesCount: updated.likesCount,
      commentsCount: updated.commentsCount,
      comments: [],
      isLiked: Boolean(liked),
      isFollowing: false,
      createdAt: updated.createdAt.toISOString(),
    };
  }

  async toggleLike(
    userId: string,
    postId: string,
  ): Promise<{ isLiked: boolean; likesCount: number }> {
    this.assertObjectId(userId, 'userId');
    this.assertObjectId(postId, 'postId');

    const post = await this.prisma.mediaPost.findUnique({ where: { id: postId } });
    if (!post) {
      throw new NotFoundError('Post not found');
    }
    await assertNotBlocked(this.prisma, userId, post.authorId, BLOCKED_INTERACTION_MESSAGE);

    const existing = await this.prisma.mediaPostLike.findUnique({
      where: { postId_userId: { postId, userId } },
    });

    if (existing) {
      const updated = await this.prisma.$transaction(async (tx) => {
        await tx.mediaPostLike.delete({ where: { id: existing.id } });
        const nextCount = Math.max(0, post.likesCount - 1);
        return tx.mediaPost.update({
          where: { id: postId },
          data: { likesCount: nextCount },
          select: { likesCount: true },
        });
      });
      return { isLiked: false, likesCount: updated.likesCount };
    }

    const updated = await this.prisma.$transaction(async (tx) => {
      await tx.mediaPostLike.create({ data: { postId, userId } });
      return tx.mediaPost.update({
        where: { id: postId },
        data: { likesCount: { increment: 1 } },
        select: { likesCount: true },
      });
    });

    return { isLiked: true, likesCount: updated.likesCount };
  }

  async listComments(postId: string, page = 1, limit = 30): Promise<MediaCommentEntity[]> {
    this.assertObjectId(postId, 'postId');
    const post = await this.prisma.mediaPost.findUnique({
      where: { id: postId },
      select: { id: true },
    });
    if (!post) {
      throw new NotFoundError('Post not found');
    }

    const safePage = Math.max(page, 1);
    const safeLimit = Math.min(Math.max(limit, 1), 100);
    const skip = (safePage - 1) * safeLimit;

    const comments = await this.prisma.mediaComment.findMany({
      where: { postId },
      orderBy: { createdAt: 'asc' },
      skip,
      take: safeLimit,
    });

    if (comments.length === 0) return [];

    const authorIds = Array.from(new Set(comments.map((c) => c.authorId)));
    const authors = await this.prisma.user.findMany({
      where: { id: { in: authorIds } },
      select: { id: true, name: true, avatarUrl: true },
    });
    const authorMap = new Map(authors.map((u) => [u.id, u]));

    return comments.map((c) => {
      const author = authorMap.get(c.authorId);
      return {
        id: c.id,
        authorId: c.authorId,
        authorName: author?.name ?? 'Tuki User',
        authorAvatar: author?.avatarUrl ?? null,
        content: c.content,
        createdAt: c.createdAt.toISOString(),
      };
    });
  }

  async addComment(userId: string, postId: string, content: string): Promise<MediaCommentEntity> {
    this.assertObjectId(userId, 'userId');
    this.assertObjectId(postId, 'postId');
    const trimmed = content.trim();
    if (!trimmed) {
      throw new BadRequestError('Comment cannot be empty');
    }

    const [post, author] = await Promise.all([
      this.prisma.mediaPost.findUnique({
        where: { id: postId },
        select: { id: true, authorId: true },
      }),
      this.prisma.user.findUnique({
        where: { id: userId },
        select: { id: true, name: true, avatarUrl: true },
      }),
    ]);

    if (!post) throw new NotFoundError('Post not found');
    if (!author) throw new NotFoundError('User not found');
    await assertNotBlocked(this.prisma, userId, post.authorId, BLOCKED_INTERACTION_MESSAGE);

    const created = await this.prisma.$transaction(async (tx) => {
      const comment = await tx.mediaComment.create({
        data: { postId, authorId: userId, content: trimmed },
      });
      await tx.mediaPost.update({
        where: { id: postId },
        data: { commentsCount: { increment: 1 } },
      });
      return comment;
    });

    return {
      id: created.id,
      authorId: created.authorId,
      authorName: author.name,
      authorAvatar: author.avatarUrl,
      content: created.content,
      createdAt: created.createdAt.toISOString(),
    };
  }
}
