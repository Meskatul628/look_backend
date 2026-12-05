import { ResellerApplicationInput } from '../entities/reseller.entity';
import { IResellerRepository } from '../repositories/reseller.repository';

export class ResellerService {
  constructor(private readonly resellerRepo: IResellerRepository) {}

  apply(input: ResellerApplicationInput) {
    return this.resellerRepo.apply(input);
  }

  getMyApplication(userId: string) {
    return this.resellerRepo.getMyApplication(userId);
  }
}
