import { Request, Response } from 'express';
import { sendSuccess } from '@core/utils/api-response';
import { MediaService } from '../../domain/services/media.service';

export class MediaController {
  constructor(private readonly mediaService: MediaService) {}

  listPosts = async (req: Request, res: Response): Promise<void> => {
    const authorId = req.query.authorId ? String(req.query.authorId) : undefined;
    const page = Number(req.query.page ?? 1);
    const limit = Number(req.query.limit ?? 20);
    const data = await this.mediaService.listPosts(req.user!.sub, authorId, page, limit);
    sendSuccess(res, data);
  };

  createPost = async (req: Request, res: Response): Promise<void> => {
    const files = (req.files as Express.Multer.File[] | undefined) ?? [];
    const uploadedFiles = files.map((file) => ({
      buffer: file.buffer,
      originalName: file.originalname,
      mimeType: file.mimetype,
    }));
    const data = await this.mediaService.createPost(
      req.user!.sub,
      req.body.content ?? '',
      [],
      uploadedFiles,
    );
    sendSuccess(res, data, 'Post created', 201);
  };

  deletePost = async (req: Request, res: Response): Promise<void> => {
    const data = await this.mediaService.deletePost(req.user!.sub, req.params.postId);
    sendSuccess(res, data, 'Post deleted');
  };

  updatePost = async (req: Request, res: Response): Promise<void> => {
    const files = (req.files as Express.Multer.File[] | undefined) ?? [];
    const uploadedFiles = files.map((file) => ({
      buffer: file.buffer,
      originalName: file.originalname,
      mimeType: file.mimetype,
    }));

    let keepMediaUrls: string[] | undefined;
    if (typeof req.body.keepMediaUrls === 'string') {
      try {
        const parsed = JSON.parse(req.body.keepMediaUrls);
        if (Array.isArray(parsed)) {
          keepMediaUrls = parsed.map((v) => String(v));
        }
      } catch {
        keepMediaUrls = undefined;
      }
    }

    const data = await this.mediaService.updatePost(
      req.user!.sub,
      req.params.postId,
      req.body.content ?? '',
      keepMediaUrls,
      uploadedFiles,
    );
    sendSuccess(res, data, 'Post updated');
  };

  toggleLike = async (req: Request, res: Response): Promise<void> => {
    const data = await this.mediaService.toggleLike(req.user!.sub, req.params.postId);
    sendSuccess(res, data);
  };

  listComments = async (req: Request, res: Response): Promise<void> => {
    const page = Number(req.query.page ?? 1);
    const limit = Number(req.query.limit ?? 30);
    const data = await this.mediaService.listComments(req.params.postId, page, limit);
    sendSuccess(res, data);
  };

  addComment = async (req: Request, res: Response): Promise<void> => {
    const data = await this.mediaService.addComment(
      req.user!.sub,
      req.params.postId,
      req.body.content,
    );
    sendSuccess(res, data, 'Comment added', 201);
  };
}
