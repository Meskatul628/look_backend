import { Request, Response } from 'express';
import { sendSuccess } from '@core/utils/api-response';
import { SupportService } from '../../domain/services/support.service';

export class SupportController {
  constructor(private readonly supportService: SupportService) {}

  createTicket = async (req: Request, res: Response): Promise<void> => {
    const data = await this.supportService.createTicket({
      userId: req.user!.sub,
      ...req.body,
    });
    sendSuccess(res, data, 'Support ticket submitted', 201);
  };
}
