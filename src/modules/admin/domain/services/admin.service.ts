import { IRealtimePublisher } from '@core/interfaces/realtime-publisher';
import { SocketEvents } from '@core/socket/socket-events';
import {
  AdminOfferEntity,
  CreateAdminOfferInput,
  ListAdminOffersFilter,
  UpdateAdminOfferInput,
} from '../entities/admin-offer.entity';
import {
  AdminTopUpPackageEntity,
  CreateAdminTopUpPackageInput,
  ListAdminTopUpPackagesFilter,
  UpdateAdminTopUpPackageInput,
} from '../entities/admin-topup-package.entity';
import {
  AdminPaymentMethodConfigEntity,
  AdminTopUpOrderEntity,
  ListAdminTopUpOrdersFilter,
  ListAdminTopUpOrdersResult,
  UpsertAdminPaymentMethodInput,
} from '../entities/admin-topup-payment.entity';
import {
  AdminResellerApplicationEntity,
  ListAdminResellersFilter,
  ListAdminResellersResult,
} from '../entities/admin-reseller.entity';
import {
  AdminWithdrawConfigEntity,
  AdminWithdrawRequestEntity,
  ListAdminWithdrawsFilter,
  ListAdminWithdrawsResult,
  UpdateAdminWithdrawConfigInput,
} from '../entities/admin-withdraw.entity';
import { IAdminRepository } from '../repositories/admin.repository';

export class AdminService {
  constructor(
    private readonly repo: IAdminRepository,
    private readonly realtime: IRealtimePublisher,
  ) {}

  listOffers(filter?: ListAdminOffersFilter): Promise<AdminOfferEntity[]> {
    return this.repo.listOffers(filter);
  }

  async createOffer(input: CreateAdminOfferInput): Promise<AdminOfferEntity> {
    const created = await this.repo.createOffer(input);
    this.realtime.broadcast(SocketEvents.OFFER_NEW, {
      action: 'created',
      offer: created,
    });
    return created;
  }

  async updateOffer(offerId: string, input: UpdateAdminOfferInput): Promise<AdminOfferEntity> {
    const updated = await this.repo.updateOffer(offerId, input);
    this.realtime.broadcast(SocketEvents.OFFER_NEW, {
      action: 'updated',
      offer: updated,
    });
    return updated;
  }

  async deleteOffer(offerId: string): Promise<{ deleted: boolean; offerId: string }> {
    const result = await this.repo.deleteOffer(offerId);
    this.realtime.broadcast(SocketEvents.OFFER_NEW, {
      action: 'deleted',
      offerId,
    });
    return result;
  }

  listTopUpPackages(filter?: ListAdminTopUpPackagesFilter): Promise<AdminTopUpPackageEntity[]> {
    return this.repo.listTopUpPackages(filter);
  }

  async createTopUpPackage(input: CreateAdminTopUpPackageInput): Promise<AdminTopUpPackageEntity> {
    const created = await this.repo.createTopUpPackage(input);
    this.realtime.broadcast(SocketEvents.TOPUP_PACKAGES_UPDATED, {
      action: 'created',
      package: created,
    });
    return created;
  }

  async updateTopUpPackage(
    packageId: string,
    input: UpdateAdminTopUpPackageInput,
  ): Promise<AdminTopUpPackageEntity> {
    const updated = await this.repo.updateTopUpPackage(packageId, input);
    this.realtime.broadcast(SocketEvents.TOPUP_PACKAGES_UPDATED, {
      action: 'updated',
      package: updated,
    });
    return updated;
  }

  async deleteTopUpPackage(packageId: string): Promise<{ deleted: boolean; packageId: string }> {
    const result = await this.repo.deleteTopUpPackage(packageId);
    this.realtime.broadcast(SocketEvents.TOPUP_PACKAGES_UPDATED, {
      action: 'deleted',
      packageId,
    });
    return result;
  }

  listPaymentMethods(): Promise<AdminPaymentMethodConfigEntity[]> {
    return this.repo.listPaymentMethods();
  }

  async updatePaymentMethod(
    input: UpsertAdminPaymentMethodInput,
  ): Promise<AdminPaymentMethodConfigEntity> {
    const updated = await this.repo.upsertPaymentMethod(input);
    this.realtime.broadcast(SocketEvents.TOPUP_CONFIG_UPDATED, {
      method: updated.method,
      config: updated,
    });
    return updated;
  }

  listTopUpOrders(filter?: ListAdminTopUpOrdersFilter): Promise<ListAdminTopUpOrdersResult> {
    return this.repo.listTopUpOrders(filter);
  }

  async approveTopUpOrder(orderId: string): Promise<AdminTopUpOrderEntity> {
    const updated = await this.repo.approveTopUpOrder(orderId);
    this.realtime.emitToUser(updated.userId, SocketEvents.TOPUP_ORDER_UPDATED, {
      action: 'approved',
      order: updated,
    });
    return updated;
  }

  async rejectTopUpOrder(orderId: string, reason?: string): Promise<AdminTopUpOrderEntity> {
    const updated = await this.repo.rejectTopUpOrder(orderId, reason);
    this.realtime.emitToUser(updated.userId, SocketEvents.TOPUP_ORDER_UPDATED, {
      action: 'rejected',
      order: updated,
    });
    return updated;
  }

  getWithdrawConfig(): Promise<AdminWithdrawConfigEntity> {
    return this.repo.getWithdrawConfig();
  }

  async updateWithdrawConfig(
    input: UpdateAdminWithdrawConfigInput,
  ): Promise<AdminWithdrawConfigEntity> {
    const updated = await this.repo.updateWithdrawConfig(input);
    this.realtime.broadcast(SocketEvents.WITHDRAW_CONFIG_UPDATED, updated);
    return updated;
  }

  listWithdraws(filter?: ListAdminWithdrawsFilter): Promise<ListAdminWithdrawsResult> {
    return this.repo.listWithdraws(filter);
  }

  async approveWithdraw(
    withdrawId: string,
    adminNote?: string,
  ): Promise<AdminWithdrawRequestEntity> {
    const updated = await this.repo.approveWithdraw(withdrawId, adminNote);
    this.realtime.emitToUser(updated.userId, SocketEvents.WITHDRAW_REQUEST_UPDATED, {
      action: 'approved',
      request: updated,
    });
    return updated;
  }

  async payWithdraw(withdrawId: string, adminNote?: string): Promise<AdminWithdrawRequestEntity> {
    const updated = await this.repo.payWithdraw(withdrawId, adminNote);
    this.realtime.emitToUser(updated.userId, SocketEvents.WITHDRAW_REQUEST_UPDATED, {
      action: 'paid',
      request: updated,
    });
    return updated;
  }

  async rejectWithdraw(
    withdrawId: string,
    adminNote?: string,
  ): Promise<AdminWithdrawRequestEntity> {
    const updated = await this.repo.rejectWithdraw(withdrawId, adminNote);
    this.realtime.emitToUser(updated.userId, SocketEvents.WITHDRAW_REQUEST_UPDATED, {
      action: 'rejected',
      request: updated,
    });
    return updated;
  }

  listResellers(filter?: ListAdminResellersFilter): Promise<ListAdminResellersResult> {
    return this.repo.listResellers(filter);
  }

  async approveReseller(
    applicationId: string,
    adminNote?: string,
  ): Promise<AdminResellerApplicationEntity> {
    const updated = await this.repo.approveReseller(applicationId, adminNote);
    this.realtime.emitToUser(updated.userId, SocketEvents.RESELLER_STATUS_UPDATED, {
      action: 'approved',
      status: updated.status,
      role: updated.userRole,
      adminNote: updated.adminNote,
      application: updated,
    });
    return updated;
  }

  async rejectReseller(
    applicationId: string,
    adminNote?: string,
  ): Promise<AdminResellerApplicationEntity> {
    const updated = await this.repo.rejectReseller(applicationId, adminNote);
    this.realtime.emitToUser(updated.userId, SocketEvents.RESELLER_STATUS_UPDATED, {
      action: 'rejected',
      status: updated.status,
      role: updated.userRole,
      adminNote: updated.adminNote,
      application: updated,
    });
    return updated;
  }
}
