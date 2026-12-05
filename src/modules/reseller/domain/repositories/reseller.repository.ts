import { ResellerApplicationEntity, ResellerApplicationInput } from '../entities/reseller.entity';

export interface IResellerRepository {
  apply(input: ResellerApplicationInput): Promise<{ applicationId: string; status: string }>;
  getMyApplication(userId: string): Promise<ResellerApplicationEntity | null>;
}
