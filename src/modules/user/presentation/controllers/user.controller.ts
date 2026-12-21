import { Request, Response } from 'express';
import { sendSuccess } from '@core/utils/api-response';
import { UserService } from '../../domain/services/user.service';

export class UserController {
  constructor(private readonly userService: UserService) {}

  getMyProfile = async (req: Request, res: Response): Promise<void> => {
    const data = await this.userService.getMyProfile(req.user!.sub);
    sendSuccess(res, data);
  };

  updateMyProfile = async (req: Request, res: Response): Promise<void> => {
    const files = (req.files as Record<string, Express.Multer.File[]> | undefined) ?? {};
    const avatar = files.avatar?.[0];
    const cover = files.cover?.[0];
    const data = await this.userService.updateMyProfile(req.user!.sub, {
      ...req.body,
      ...(avatar
        ? {
            avatarFile: {
              buffer: avatar.buffer,
              originalName: avatar.originalname,
              mimeType: avatar.mimetype,
            },
          }
        : {}),
      ...(cover
        ? {
            coverFile: {
              buffer: cover.buffer,
              originalName: cover.originalname,
              mimeType: cover.mimetype,
            },
          }
        : {}),
    });
    sendSuccess(res, data, 'Profile updated');
  };

  getPublicProfile = async (req: Request, res: Response): Promise<void> => {
    const data = await this.userService.getPublicProfile(req.user!.sub, req.params.userId);
    sendSuccess(res, data);
  };

  toggleFollow = async (req: Request, res: Response): Promise<void> => {
    const data = await this.userService.toggleFollow(req.user!.sub, req.params.userId);
    sendSuccess(res, data);
  };

  getFollowing = async (req: Request, res: Response): Promise<void> => {
    const search = String(req.query.search ?? '');
    const page = Number(req.query.page ?? 1);
    const limit = Number(req.query.limit ?? 20);
    const data = await this.userService.getFollowing(
      req.user!.sub,
      req.params.userId,
      search,
      page,
      limit,
    );
    sendSuccess(res, data);
  };

  getFollowers = async (req: Request, res: Response): Promise<void> => {
    const search = String(req.query.search ?? '');
    const page = Number(req.query.page ?? 1);
    const limit = Number(req.query.limit ?? 20);
    const data = await this.userService.getFollowers(
      req.user!.sub,
      req.params.userId,
      search,
      page,
      limit,
    );
    sendSuccess(res, data);
  };

  changePassword = async (req: Request, res: Response): Promise<void> => {
    const data = await this.userService.changePassword(
      req.user!.sub,
      req.body.currentPassword,
      req.body.newPassword,
    );
    sendSuccess(res, data, 'Password updated');
  };

  getBlockedUsers = async (req: Request, res: Response): Promise<void> => {
    const data = await this.userService.getBlockedUsers(req.user!.sub);
    sendSuccess(res, data);
  };

  blockUser = async (req: Request, res: Response): Promise<void> => {
    const data = await this.userService.blockUser(req.user!.sub, req.params.userId);
    sendSuccess(res, data, 'User blocked');
  };

  unblockUser = async (req: Request, res: Response): Promise<void> => {
    const data = await this.userService.unblockUser(req.user!.sub, req.params.userId);
    sendSuccess(res, data, 'User unblocked');
  };

  reportUser = async (req: Request, res: Response): Promise<void> => {
    const data = await this.userService.reportUser(
      req.user!.sub,
      req.params.userId,
      req.body.reason,
      req.body.details,
    );
    sendSuccess(res, data, 'Report submitted', 201);
  };

  updateCallRate = async (req: Request, res: Response): Promise<void> => {
    const data = await this.userService.updateCallRate(
      req.user!.sub,
      Number(req.body.callCoinsPerMinute),
    );
    sendSuccess(res, data, 'Call rate updated');
  };
}
