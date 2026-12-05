import { Request, Response } from 'express';
import { sendSuccess } from '@core/utils/api-response';
import { DiscoverService } from '../../domain/services/discover.service';

export class DiscoverController {
  constructor(private readonly discoverService: DiscoverService) {}

  discoverHosts = async (req: Request, res: Response): Promise<void> => {
    const tabParam = String(req.query.tab ?? 'all');
    const tab = (['all', 'party', 'pk', 'following'].includes(tabParam) ? tabParam : 'all') as
      'all' | 'party' | 'pk' | 'following';

    const data = await this.discoverService.discoverHosts({
      viewerId: req.user!.sub,
      tab,
      region: req.query.region ? String(req.query.region) : undefined,
      search: req.query.search ? String(req.query.search) : undefined,
      page: Number(req.query.page ?? 1),
      limit: Number(req.query.limit ?? 20),
    });
    sendSuccess(res, data);
  };

  getHostDetails = async (req: Request, res: Response): Promise<void> => {
    const data = await this.discoverService.getHostDetails(req.params.hostId);
    sendSuccess(res, data);
  };
}
