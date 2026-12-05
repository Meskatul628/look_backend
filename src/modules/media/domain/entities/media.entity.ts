export interface MediaAttachmentItem {
  url: string;
  isVideo: boolean;
  thumbnail?: string;
}

export interface UploadedMediaFile {
  buffer: Buffer;
  originalName: string;
  mimeType: string;
}

export interface MediaCommentEntity {
  id: string;
  authorId: string;
  authorName: string;
  authorAvatar: string | null;
  content: string;
  createdAt: string;
}

export interface MediaPostEntity {
  id: string;
  authorId: string;
  authorName: string;
  authorAvatar: string | null;
  content: string;
  mediaItems: MediaAttachmentItem[];
  likesCount: number;
  commentsCount: number;
  comments: MediaCommentEntity[];
  isLiked: boolean;
  isFollowing: boolean;
  createdAt: string;
}
