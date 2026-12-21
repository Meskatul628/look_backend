import { Request, Response } from 'express';
import { sendSuccess } from '@core/utils/api-response';
import { WalletService } from '../../domain/services/wallet.service';

export class WalletController {
  constructor(private readonly walletService: WalletService) {}

  listBonuses = async (req: Request, res: Response): Promise<void> => {
    const cursor = typeof req.query.cursor === 'string' ? req.query.cursor : undefined;
    sendSuccess(res, await this.walletService.listBonuses(req.user!.sub, cursor));
  };

  markBonusRead = async (req: Request, res: Response): Promise<void> => {
    await this.walletService.markBonusRead(req.user!.sub, req.params.bonusId);
    res.sendStatus(204);
  };

  getBalance = async (req: Request, res: Response): Promise<void> => {
    const data = await this.walletService.getBalance(req.user!.sub);
    sendSuccess(res, data);
  };

  getPackages = async (req: Request, res: Response): Promise<void> => {
    const raw = req.query.category ? String(req.query.category) : undefined;
    const category = raw === 'Gold' || raw === 'Silver' || raw === 'Diamond' ? raw : undefined;
    const data = await this.walletService.getPackages(category);
    sendSuccess(res, data);
  };

  getPaymentMethods = async (_req: Request, res: Response): Promise<void> => {
    const data = await this.walletService.getPaymentMethods();
    sendSuccess(res, data);
  };

  createTopUpOrder = async (req: Request, res: Response): Promise<void> => {
    const data = await this.walletService.createTopUpOrder({
      userId: req.user!.sub,
      ...req.body,
    });
    sendSuccess(res, data, 'Top-up order submitted', 201);
  };

  listTopUpOrders = async (req: Request, res: Response): Promise<void> => {
    const status = req.query.status ? String(req.query.status) : undefined;
    const page = Number(req.query.page ?? 1);
    const data = await this.walletService.listTopUpOrders(req.user!.sub, status, page);
    sendSuccess(res, data);
  };

  getTopUpOrderById = async (req: Request, res: Response): Promise<void> => {
    const data = await this.walletService.getTopUpOrderById(req.user!.sub, req.params.orderId);
    sendSuccess(res, data);
  };

  verifyPurchase = async (req: Request, res: Response): Promise<void> => {
    const data = await this.walletService.verifyTopUpPurchase(
      req.user!.sub,
      req.body.orderId,
      req.body.gatewayTxnId,
    );
    sendSuccess(res, data, 'Purchase verified');
  };

  getGiftCatalog = async (req: Request, res: Response): Promise<void> => {
    const tab = req.query.tab ? String(req.query.tab) : undefined;
    const data = await this.walletService.getGiftCatalog(tab);
    sendSuccess(res, data);
  };

  sendGift = async (req: Request, res: Response): Promise<void> => {
    const data = await this.walletService.sendGift({
      senderId: req.user!.sub,
      ...req.body,
    });
    sendSuccess(res, data, 'Gift sent');
  };

  createWithdrawRequest = async (req: Request, res: Response): Promise<void> => {
    const data = await this.walletService.createWithdrawRequest({
      userId: req.user!.sub,
      ...req.body,
    });
    sendSuccess(res, data, 'Withdraw request submitted', 201);
  };

  listWithdrawRequests = async (req: Request, res: Response): Promise<void> => {
    const page = Number(req.query.page ?? 1);
    const limit = Number(req.query.limit ?? 50);
    const data = await this.walletService.listWithdrawRequests(req.user!.sub, page, limit);
    sendSuccess(res, data);
  };

  getWithdrawConfig = async (_req: Request, res: Response): Promise<void> => {
    const data = await this.walletService.getWithdrawConfig();
    sendSuccess(res, data);
  };

  getMyLevelProgress = async (req: Request, res: Response): Promise<void> => {
    const data = await this.walletService.getMyLevelProgress(req.user!.sub);
    sendSuccess(res, data);
  };
}
