import {
  CreateTopUpOrderInput,
  CreateWithdrawInput,
  SendGiftInput,
  WalletBalanceEntity,
} from '../entities/wallet.entity';

export interface IWalletRepository {
  getBalance(userId: string): Promise<WalletBalanceEntity>;
  getPackages(category?: 'Gold' | 'Silver' | 'Diamond'): Promise<unknown[]>;
  getPaymentMethods(): Promise<unknown[]>;
  createTopUpOrder(input: CreateTopUpOrderInput): Promise<unknown>;
  listTopUpOrders(
    userId: string,
    status?: string,
    page?: number,
  ): Promise<{ currentProcesses: unknown[]; previousPurchases: unknown[] }>;
  getTopUpOrderById(userId: string, orderId: string): Promise<unknown>;
  verifyTopUpPurchase(userId: string, orderId: string, gatewayTxnId?: string): Promise<unknown>;
  getGiftCatalog(tab?: string): Promise<unknown[]>;
  sendGift(input: SendGiftInput): Promise<unknown>;
  createWithdrawRequest(input: CreateWithdrawInput): Promise<unknown>;
  listWithdrawRequests(userId: string, page?: number, limit?: number): Promise<unknown[]>;
  getWithdrawConfig(): Promise<unknown>;
  getMyLevelProgress(userId: string): Promise<unknown>;
}
