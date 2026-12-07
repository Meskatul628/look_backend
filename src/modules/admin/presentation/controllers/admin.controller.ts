import { Request, Response } from 'express';
import { sendSuccess } from '@core/utils/api-response';
import { AdminService } from '../../domain/services/admin.service';

export class AdminController {
  constructor(private readonly adminService: AdminService) {}

  listOffers = async (req: Request, res: Response): Promise<void> => {
    const rawActive = req.query.isActive as string | undefined;
    const search = req.query.search as string | undefined;
    const data = await this.adminService.listOffers({
      ...(rawActive === 'true' ? { isActive: true } : {}),
      ...(rawActive === 'false' ? { isActive: false } : {}),
      ...(search ? { search } : {}),
    });
    sendSuccess(res, {
      totalCount: data.length,
      activeCount: data.filter((o) => o.isActive).length,
      offers: data,
    });
  };

  createOffer = async (req: Request, res: Response): Promise<void> => {
    const created = await this.adminService.createOffer(req.body);
    sendSuccess(res, created, 'Offer created', 201);
  };

  updateOffer = async (req: Request, res: Response): Promise<void> => {
    const updated = await this.adminService.updateOffer(req.params.offerId, req.body);
    sendSuccess(res, updated, 'Offer updated');
  };

  deleteOffer = async (req: Request, res: Response): Promise<void> => {
    const result = await this.adminService.deleteOffer(req.params.offerId);
    sendSuccess(res, result, 'Offer deleted');
  };
}
