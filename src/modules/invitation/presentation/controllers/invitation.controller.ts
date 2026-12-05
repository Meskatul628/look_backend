import { Request, Response } from 'express';
import { sendSuccess } from '@core/utils/api-response';
import { InvitationService } from '../../domain/services/invitation.service';

export class InvitationController {
  constructor(private readonly invitationService: InvitationService) {}

  getMyInvitation = async (req: Request, res: Response): Promise<void> => {
    const data = await this.invitationService.getMyInvitation(req.user!.sub);
    sendSuccess(res, data);
  };
}
