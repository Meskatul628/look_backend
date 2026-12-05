import { IRankingRepository } from '../repositories/ranking.repository';

export class RankingService {
  constructor(private readonly rankingRepo: IRankingRepository) {}

  getTopRanking(period: 'weekly' | 'monthly' = 'weekly') {
    return this.rankingRepo.getTopRanking(period);
  }
}
