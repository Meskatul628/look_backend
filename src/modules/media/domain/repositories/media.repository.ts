import {
  MediaAttachmentItem,
  MediaCommentEntity,
  MediaPostEntity,
  UploadedMediaFile,
} from '../entities/media.entity';

export interface IMediaRepository {
  listPosts(
    viewerId: string,
    authorId?: string,
    page?: number,
    limit?: number,
  ): Promise<MediaPostEntity[]>;
  createPost(
    authorId: string,
    content: string,
    mediaItems: MediaAttachmentItem[],
    uploadedFiles?: UploadedMediaFile[],
  ): Promise<MediaPostEntity>;
  updatePost?(
    userId: string,
    postId: string,
    content: string,
    keepMediaUrls?: string[],
    uploadedFiles?: UploadedMediaFile[],
  ): Promise<MediaPostEntity>;
  deletePost(userId: string, postId: string): Promise<{ deleted: boolean; postId: string }>;
  toggleLike(userId: string, postId: string): Promise<{ isLiked: boolean; likesCount: number }>;
  listComments(postId: string, page?: number, limit?: number): Promise<MediaCommentEntity[]>;
  addComment(userId: string, postId: string, content: string): Promise<MediaCommentEntity>;
}
