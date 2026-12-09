import { MediaAttachmentItem, UploadedMediaFile } from '../entities/media.entity';
import { IMediaRepository } from '../repositories/media.repository';

export class MediaService {
  constructor(private readonly mediaRepo: IMediaRepository) {}

  listPosts(viewerId: string, authorId?: string, page = 1, limit = 20) {
    return this.mediaRepo.listPosts(viewerId, authorId, page, limit);
  }

  createPost(
    authorId: string,
    content: string,
    mediaItems: MediaAttachmentItem[],
    uploadedFiles?: UploadedMediaFile[],
  ) {
    return this.mediaRepo.createPost(authorId, content, mediaItems, uploadedFiles);
  }

  updatePost(
    userId: string,
    postId: string,
    content: string,
    keepMediaUrls?: string[],
    uploadedFiles?: UploadedMediaFile[],
  ) {
    if (!this.mediaRepo.updatePost) {
      throw new Error('Post update not supported');
    }
    return this.mediaRepo.updatePost(userId, postId, content, keepMediaUrls, uploadedFiles);
  }

  deletePost(userId: string, postId: string) {
    return this.mediaRepo.deletePost(userId, postId);
  }

  toggleLike(userId: string, postId: string) {
    return this.mediaRepo.toggleLike(userId, postId);
  }

  listComments(postId: string, page = 1, limit = 30) {
    return this.mediaRepo.listComments(postId, page, limit);
  }

  addComment(userId: string, postId: string, content: string) {
    return this.mediaRepo.addComment(userId, postId, content);
  }
}
