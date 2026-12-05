import { Request, Response } from 'express';
import { sendSuccess } from '@core/utils/api-response';
import { UploadedDocumentFile } from '../../domain/entities/reseller.entity';
import { ResellerService } from '../../domain/services/reseller.service';

function toDocumentFile(file?: Express.Multer.File): UploadedDocumentFile | undefined {
  if (!file) return undefined;
  return {
    buffer: file.buffer,
    originalName: file.originalname,
    mimeType: file.mimetype,
  };
}

export class ResellerController {
  constructor(private readonly resellerService: ResellerService) {}

  apply = async (req: Request, res: Response): Promise<void> => {
    const files = (req.files ?? {}) as Record<string, Express.Multer.File[] | undefined>;
    const data = await this.resellerService.apply({
      userId: req.user!.sub,
      ...req.body,
      selfieFile: toDocumentFile(files.selfie?.[0]),
      nidFrontFile: toDocumentFile(files.nidFront?.[0]),
      nidBackFile: toDocumentFile(files.nidBack?.[0]),
    });
    sendSuccess(res, data, 'Reseller application submitted', 201);
  };

  getMyApplication = async (req: Request, res: Response): Promise<void> => {
    const data = await this.resellerService.getMyApplication(req.user!.sub);
    sendSuccess(res, data);
  };
}
