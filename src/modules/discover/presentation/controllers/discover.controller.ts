import { Request, Response } from 'express';
import { sendSuccess } from '@core/utils/api-response';
import { DiscoverService } from '../../domain/services/discover.service';

export class DiscoverController {
  constructor(private readonly discoverService: DiscoverService) {}

  discoverHosts = async (req: Request, res: Response): Promise<void> => {
    const tabParam = String(req.query.tab ?? 'all');
    const tab = (['all', 'party', 'pk', 'following'].includes(tabParam) ? tabParam : 'all') as
      'all' | 'party' | 'pk' | 'following';

    const page = await this.discoverService.discoverHostsPage({
      viewerId: req.user!.sub,
      tab,
      region: req.query.region ? String(req.query.region) : undefined,
      search: req.query.search ? String(req.query.search) : undefined,
      page: Number(req.query.page ?? 1),
      limit: Number(req.query.limit ?? 20),
      seed: req.query.seed !== undefined ? Number(req.query.seed) : undefined,
    });
    // data stays a plain list (older apps read it); paging info is in meta.
    sendSuccess(res, page.items, 'OK', 200, {
      page: page.page,
      limit: page.limit,
      total: page.total,
      hasMore: page.hasMore,
    });
  };

  /** Countries people signed up from (Home's region filter). */
  listRegions = async (_req: Request, res: Response): Promise<void> => {
    sendSuccess(res, await this.discoverService.listRegions());
  };

  getHostDetails = async (req: Request, res: Response): Promise<void> => {
    const data = await this.discoverService.getHostDetails(req.params.hostId);
    sendSuccess(res, data);
  };
}
