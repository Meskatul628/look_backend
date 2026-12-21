import {
  CreateTopUpOrderInput,
  CreateWithdrawInput,
  SendGiftInput,
} from '../entities/wallet.entity';
import { IWalletRepository } from '../repositories/wallet.repository';

export class WalletService {
  constructor(private readonly walletRepo: IWalletRepository) {}

  listBonuses(userId: string, cursor?: string) {
    return this.walletRepo.listBonuses(userId, cursor);
  }

  markBonusRead(userId: string, bonusId?: string) {
    return this.walletRepo.markBonusRead(userId, bonusId);
  }

  getBalance(userId: string) {
    return this.walletRepo.getBalance(userId);
  }

  getPackages(category?: 'Gold' | 'Silver' | 'Diamond') {
    return this.walletRepo.getPackages(category);
  }

  getPaymentMethods() {
    return this.walletRepo.getPaymentMethods();
  }

  createTopUpOrder(input: CreateTopUpOrderInput) {
    return this.walletRepo.createTopUpOrder(input);
  }

  listTopUpOrders(userId: string, status?: string, page = 1) {
    return this.walletRepo.listTopUpOrders(userId, status, page);
  }

  getTopUpOrderById(userId: string, orderId: string) {
    return this.walletRepo.getTopUpOrderById(userId, orderId);
  }

  verifyTopUpPurchase(userId: string, orderId: string, gatewayTxnId?: string) {
    return this.walletRepo.verifyTopUpPurchase(userId, orderId, gatewayTxnId);
  }

  getGiftCatalog(tab?: string) {
    return this.walletRepo.getGiftCatalog(tab);
  }

  sendGift(input: SendGiftInput) {
    return this.walletRepo.sendGift(input);
  }

  createWithdrawRequest(input: CreateWithdrawInput) {
    return this.walletRepo.createWithdrawRequest(input);
  }

  listWithdrawRequests(userId: string, page = 1, limit = 50) {
    return this.walletRepo.listWithdrawRequests(userId, page, limit);
  }

  getWithdrawConfig() {
    return this.walletRepo.getWithdrawConfig();
  }

  getMyLevelProgress(userId: string) {
    return this.walletRepo.getMyLevelProgress(userId);
  }
}
