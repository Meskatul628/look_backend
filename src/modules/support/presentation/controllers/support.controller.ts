import { Request, Response } from 'express';
import { sendSuccess } from '@core/utils/api-response';
import { SupportService } from '../../domain/services/support.service';

export class SupportController {
  constructor(private readonly supportService: SupportService) {}

  createTicket = async (req: Request, res: Response): Promise<void> => {
    const files = Array.isArray(req.files) ? req.files : [];
    const data = await this.supportService.createTicket({
      userId: req.user!.sub,
      email: req.body.email,
      subject: req.body.subject,
      message: req.body.message,
      images: files.map((file) => ({
        buffer: file.buffer,
        originalName: file.originalname,
        mimeType: file.mimetype,
      })),
    });
    sendSuccess(res, data, 'Support ticket submitted', 201);
  };

  getLegalConfig = async (_req: Request, res: Response): Promise<void> => {
    const data = await this.supportService.getLegalConfig();
    sendSuccess(res, data);
  };
}
