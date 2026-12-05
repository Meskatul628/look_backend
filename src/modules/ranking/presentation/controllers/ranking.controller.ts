import { Request, Response } from 'express';
import { sendSuccess } from '@core/utils/api-response';
import { RankingService } from '../../domain/services/ranking.service';

export class RankingController {
  constructor(private readonly rankingService: RankingService) {}

  getTopRanking = async (req: Request, res: Response): Promise<void> => {
    const period = req.query.period === 'monthly' ? 'monthly' : 'weekly';
    const data = await this.rankingService.getTopRanking(period);
    sendSuccess(res, data);
  };
}
