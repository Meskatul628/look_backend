import { Request, Response } from 'express';
import { sendSuccess } from '@core/utils/api-response';
import { LivePkService } from '../../domain/services/live-pk.service';

export class LivePkController {
  constructor(private readonly pkService: LivePkService) {}

  /** My followers who are online (to invite to a PK). */
  listCandidates = async (req: Request, res: Response): Promise<void> => {
    sendSuccess(res, await this.pkService.listCandidates(req.user!.sub));
  };

  invite = async (req: Request, res: Response): Promise<void> => {
    const data = await this.pkService.invite(req.user!.sub, req.params.roomId, req.body.userId);
    sendSuccess(res, data, 'PK invite sent');
  };

  accept = async (req: Request, res: Response): Promise<void> => {
    const data = await this.pkService.accept(req.user!.sub, req.params.pkId, req.body?.callRate);
    sendSuccess(res, data, 'PK started');
  };

  start = async (req: Request, res: Response): Promise<void> => {
    const data = await this.pkService.start(
      req.user!.sub,
      req.params.roomId,
      Number(req.body?.minutes ?? 5),
    );
    sendSuccess(res, data, 'PK started');
  };

  decline = async (req: Request, res: Response): Promise<void> => {
    sendSuccess(res, await this.pkService.decline(req.user!.sub, req.params.pkId));
  };

  end = async (req: Request, res: Response): Promise<void> => {
    sendSuccess(res, await this.pkService.end(req.user!.sub, req.params.roomId), 'PK ended');
  };
}
