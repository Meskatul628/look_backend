import { Request, Response } from 'express';
import { env } from '@core/config/env';
import { sendSuccess } from '@core/utils/api-response';
import { LiveService } from '../../domain/services/live.service';

export class LiveController {
  constructor(private readonly liveService: LiveService) {}

  /**
   * Public Agora settings the app needs before a room exists (camera preview
   * with beauty/filters before going live). The App ID is not a secret; the
   * certificate never leaves the server.
   */
  getConfig = async (_req: Request, res: Response): Promise<void> => {
    const isAgora = env.LIVE_PROVIDER === 'agora';
    sendSuccess(res, {
      provider: env.LIVE_PROVIDER,
      appId: isAgora ? env.AGORA_APP_ID : '',
      maxGuests: 4,
    });
  };

  listRooms = async (req: Request, res: Response): Promise<void> => {
    const rawMode = req.query.mode ? String(req.query.mode) : undefined;
    const mode = rawMode === 'live' || rawMode === 'party' ? rawMode : undefined;
    const page = Number(req.query.page ?? 1);
    const limit = Number(req.query.limit ?? 20);
    const data = await this.liveService.listRooms(mode, page, limit);
    sendSuccess(res, data);
  };

  createRoom = async (req: Request, res: Response): Promise<void> => {
    const data = await this.liveService.createRoom(
      req.user!.sub,
      req.body.mode,
      req.body.title,
      req.body.callRate,
      req.body.maxSeats,
    );
    sendSuccess(res, data, 'Live room started', 201);
  };

  joinRoom = async (req: Request, res: Response): Promise<void> => {
    const data = await this.liveService.joinRoom(req.user!.sub, req.params.roomId);
    sendSuccess(res, data);
  };

  leaveRoom = async (req: Request, res: Response): Promise<void> => {
    const data = await this.liveService.leaveRoom(req.user!.sub, req.params.roomId);
    sendSuccess(res, data);
  };

  endRoom = async (req: Request, res: Response): Promise<void> => {
    const data = await this.liveService.endRoom(req.user!.sub, req.params.roomId);
    sendSuccess(res, data, 'Live room ended');
  };

  getToken = async (req: Request, res: Response): Promise<void> => {
    const role = req.query.role === 'publisher' ? 'publisher' : 'subscriber';
    const data = await this.liveService.getToken(req.params.roomId, role, req.user!.sub);
    sendSuccess(res, data);
  };

  togglePk = async (req: Request, res: Response): Promise<void> => {
    const data = await this.liveService.togglePk(
      req.user!.sub,
      req.params.roomId,
      req.body.opponentHostId,
    );
    sendSuccess(res, data);
  };

  requestMultiGuest = async (req: Request, res: Response): Promise<void> => {
    const callRate = (req.body as { callRate?: number } | undefined)?.callRate;
    const data = await this.liveService.requestMultiGuest(
      req.user!.sub,
      req.params.roomId,
      'MULTI',
      callRate,
    );
    sendSuccess(res, data, 'Multi-guest request sent', 201);
  };

  requestSingleCall = async (req: Request, res: Response): Promise<void> => {
    const targetUserId =
      typeof req.body?.targetUserId === 'string' && req.body.targetUserId.trim().length > 0
        ? req.body.targetUserId.trim()
        : undefined;
    const data = await this.liveService.requestMultiGuest(
      req.user!.sub,
      req.params.roomId,
      'SINGLE',
      undefined,
      targetUserId,
    );
    sendSuccess(res, data, 'Private call request sent', 201);
  };

  cancelMultiGuest = async (req: Request, res: Response): Promise<void> => {
    const data = await this.liveService.cancelMultiGuest(req.user!.sub, req.params.roomId);
    sendSuccess(res, data);
  };

  listComments = async (req: Request, res: Response): Promise<void> => {
    const limit = Number(req.query.limit ?? 30);
    const data = await this.liveService.listComments(
      req.params.roomId,
      Number.isFinite(limit) ? limit : 30,
    );
    sendSuccess(res, data);
  };

  listViewers = async (req: Request, res: Response): Promise<void> => {
    const data = await this.liveService.listViewers(req.params.roomId);
    sendSuccess(res, data);
  };

  listGuests = async (req: Request, res: Response): Promise<void> => {
    const data = await this.liveService.listGuests(req.params.roomId);
    sendSuccess(res, data);
  };

  approveMultiGuest = async (req: Request, res: Response): Promise<void> => {
    const data = await this.liveService.approveMultiGuest(
      req.user!.sub,
      req.params.roomId,
      req.body.userId,
    );
    sendSuccess(res, data, 'Caller added to Live Now');
  };

  rejectMultiGuest = async (req: Request, res: Response): Promise<void> => {
    const data = await this.liveService.rejectMultiGuest(
      req.user!.sub,
      req.params.roomId,
      req.body.userId,
    );
    sendSuccess(res, data, 'Call request declined');
  };

  removeMultiGuest = async (req: Request, res: Response): Promise<void> => {
    const data = await this.liveService.removeMultiGuest(
      req.user!.sub,
      req.params.roomId,
      req.body.userId,
    );
    sendSuccess(res, data, 'Caller removed');
  };

  startPrivateCall = async (req: Request, res: Response): Promise<void> => {
    const data = await this.liveService.startPrivateCall(req.user!.sub, req.params.roomId);
    sendSuccess(res, data, 'Private call started', 201);
  };

  startRandomCall = async (req: Request, res: Response): Promise<void> => {
    const data = await this.liveService.startRandomCall(req.user!.sub);
    sendSuccess(res, data, 'Random call started', 201);
  };

  cancelRandomCall = async (req: Request, res: Response): Promise<void> => {
    const data = await this.liveService.cancelRandomCall(req.user!.sub, req.params.sessionId);
    sendSuccess(res, data);
  };

  declineRandomCall = async (req: Request, res: Response): Promise<void> => {
    const data = await this.liveService.declineRandomCall(req.user!.sub, req.params.sessionId);
    sendSuccess(res, data);
  };

  acceptRandomCall = async (req: Request, res: Response): Promise<void> => {
    const data = await this.liveService.acceptRandomCall(req.user!.sub, req.params.sessionId);
    sendSuccess(res, data, 'Random call accepted');
  };
}
