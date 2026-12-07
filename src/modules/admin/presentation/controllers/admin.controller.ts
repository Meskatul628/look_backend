import { TopUpCategory } from '@prisma/client';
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

  listTopUpPackages = async (req: Request, res: Response): Promise<void> => {
    const rawActive = req.query.isActive as string | undefined;
    const category = req.query.category as TopUpCategory | undefined;
    const data = await this.adminService.listTopUpPackages({
      ...(category ? { category } : {}),
      ...(rawActive === 'true' ? { isActive: true } : {}),
      ...(rawActive === 'false' ? { isActive: false } : {}),
    });
    sendSuccess(res, {
      totalCount: data.length,
      activeCount: data.filter((p) => p.isActive).length,
      categories: ['Gold', 'Silver', 'Diamond'],
      packages: data,
    });
  };

  createTopUpPackage = async (req: Request, res: Response): Promise<void> => {
    const created = await this.adminService.createTopUpPackage(req.body);
    sendSuccess(res, created, 'Top-up package created', 201);
  };

  updateTopUpPackage = async (req: Request, res: Response): Promise<void> => {
    const updated = await this.adminService.updateTopUpPackage(req.params.packageId, req.body);
    sendSuccess(res, updated, 'Top-up package updated');
  };

  deleteTopUpPackage = async (req: Request, res: Response): Promise<void> => {
    const result = await this.adminService.deleteTopUpPackage(req.params.packageId);
    sendSuccess(res, result, 'Top-up package deleted');
  };
}
