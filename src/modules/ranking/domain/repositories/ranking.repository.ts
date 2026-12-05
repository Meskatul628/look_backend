import { RankingEntryEntity } from '../entities/ranking.entity';

export interface IRankingRepository {
  getTopRanking(period: 'weekly' | 'monthly'): Promise<RankingEntryEntity[]>;
}
