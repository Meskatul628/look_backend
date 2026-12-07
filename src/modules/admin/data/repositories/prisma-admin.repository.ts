import { PrismaClient, TopUpPackage } from '@prisma/client';
import { DEFAULT_TOPUP_PACKAGES } from '@core/constants/economy-catalog';
import { BadRequestError, ConflictError, NotFoundError } from '@core/errors/app-error';
import {
  AdminOfferEntity,
  CreateAdminOfferInput,
  ListAdminOffersFilter,
  UpdateAdminOfferInput,
} from '../../domain/entities/admin-offer.entity';
import {
  AdminTopUpPackageEntity,
  CreateAdminTopUpPackageInput,
  ListAdminTopUpPackagesFilter,
  UpdateAdminTopUpPackageInput,
} from '../../domain/entities/admin-topup-package.entity';
import { IAdminRepository } from '../../domain/repositories/admin.repository';

const OBJECT_ID_REGEX = /^[a-fA-F0-9]{24}$/;

export class PrismaAdminRepository implements IAdminRepository {
  constructor(private readonly prisma: PrismaClient) {}

  private assertObjectId(id: string, label: string): string {
    if (!OBJECT_ID_REGEX.test(id)) {
      throw new BadRequestError(`Invalid ${label}`);
    }
    return id;
  }

  private toOfferEntity(
    offer: {
      id: string;
      title: string;
      description: string;
      tag: string;
      rewardText: string;
      validUntil: string;
      accentColor: string;
      isActive: boolean;
      createdAt: Date;
    },
    counts: { claimedCount: number; readCount: number },
  ): AdminOfferEntity {
    return {
      id: offer.id,
      title: offer.title,
      description: offer.description,
      tag: offer.tag,
      rewardText: offer.rewardText,
      validUntil: offer.validUntil,
      accentColor: offer.accentColor,
      isActive: offer.isActive,
      claimedCount: counts.claimedCount,
      readCount: counts.readCount,
      createdAt: offer.createdAt.toISOString(),
    };
  }

  async listOffers(filter: ListAdminOffersFilter = {}): Promise<AdminOfferEntity[]> {
    const trimmedSearch = filter.search?.trim();
    const offers = await this.prisma.offer.findMany({
      where: {
        ...(filter.isActive !== undefined ? { isActive: filter.isActive } : {}),
        ...(trimmedSearch
          ? {
              OR: [
                { title: { contains: trimmedSearch, mode: 'insensitive' } },
                { tag: { contains: trimmedSearch, mode: 'insensitive' } },
                { rewardText: { contains: trimmedSearch, mode: 'insensitive' } },
              ],
            }
          : {}),
      },
      orderBy: { createdAt: 'desc' },
    });

    if (offers.length === 0) return [];

    const offerIds = offers.map((o) => o.id);
    const states = await this.prisma.userOffer.findMany({
      where: { offerId: { in: offerIds } },
      select: { offerId: true, isNew: true, isClaimed: true },
    });

    const statsByOffer = new Map<string, { claimedCount: number; readCount: number }>();
    for (const s of states) {
      const current = statsByOffer.get(s.offerId) ?? { claimedCount: 0, readCount: 0 };
      if (s.isClaimed) current.claimedCount += 1;
      if (!s.isNew) current.readCount += 1;
      statsByOffer.set(s.offerId, current);
    }

    return offers.map((offer) =>
      this.toOfferEntity(offer, statsByOffer.get(offer.id) ?? { claimedCount: 0, readCount: 0 }),
    );
  }

  async createOffer(input: CreateAdminOfferInput): Promise<AdminOfferEntity> {
    const title = input.title.trim();
    const existing = await this.prisma.offer.findUnique({ where: { title } });
    if (existing) {
      throw new ConflictError('An offer with this title already exists.');
    }

    const created = await this.prisma.offer.create({
      data: {
        title,
        description: input.description.trim(),
        tag: input.tag.trim(),
        rewardText: input.rewardText.trim(),
        validUntil: input.validUntil.trim(),
        accentColor: (input.accentColor ?? '#FF1F6D').trim(),
        isActive: input.isActive ?? true,
      },
    });

    return this.toOfferEntity(created, { claimedCount: 0, readCount: 0 });
  }

  async updateOffer(offerId: string, input: UpdateAdminOfferInput): Promise<AdminOfferEntity> {
    this.assertObjectId(offerId, 'offerId');

    const existing = await this.prisma.offer.findUnique({ where: { id: offerId } });
    if (!existing) {
      throw new NotFoundError('Offer not found');
    }

    if (input.title !== undefined && input.title.trim() !== existing.title) {
      const duplicate = await this.prisma.offer.findUnique({
        where: { title: input.title.trim() },
      });
      if (duplicate) {
        throw new ConflictError('An offer with this title already exists.');
      }
    }

    const updated = await this.prisma.offer.update({
      where: { id: offerId },
      data: {
        ...(input.title !== undefined ? { title: input.title.trim() } : {}),
        ...(input.description !== undefined ? { description: input.description.trim() } : {}),
        ...(input.tag !== undefined ? { tag: input.tag.trim() } : {}),
        ...(input.rewardText !== undefined ? { rewardText: input.rewardText.trim() } : {}),
        ...(input.validUntil !== undefined ? { validUntil: input.validUntil.trim() } : {}),
        ...(input.accentColor !== undefined ? { accentColor: input.accentColor.trim() } : {}),
        ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
      },
    });

    const states = await this.prisma.userOffer.findMany({
      where: { offerId },
      select: { isNew: true, isClaimed: true },
    });
    const counts = states.reduce(
      (acc, s) => {
        if (s.isClaimed) acc.claimedCount += 1;
        if (!s.isNew) acc.readCount += 1;
        return acc;
      },
      { claimedCount: 0, readCount: 0 },
    );

    return this.toOfferEntity(updated, counts);
  }

  async deleteOffer(offerId: string): Promise<{ deleted: boolean; offerId: string }> {
    this.assertObjectId(offerId, 'offerId');

    const existing = await this.prisma.offer.findUnique({ where: { id: offerId } });
    if (!existing) {
      throw new NotFoundError('Offer not found');
    }

    await this.prisma.$transaction(async (tx) => {
      await tx.userOffer.deleteMany({ where: { offerId } });
      await tx.offer.delete({ where: { id: offerId } });
    });

    return { deleted: true, offerId };
  }

  private toTopUpPackageEntity(pkg: TopUpPackage, ordersCount: number): AdminTopUpPackageEntity {
    return {
      id: pkg.id,
      category: pkg.category,
      amount: pkg.amount,
      originalAmount: pkg.originalAmount,
      priceBdt: pkg.priceBdt,
      clusterCount: pkg.clusterCount,
      isPopular: pkg.isPopular,
      isActive: pkg.isActive,
      sortOrder: pkg.sortOrder,
      ordersCount,
    };
  }

  async listTopUpPackages(
    filter: ListAdminTopUpPackagesFilter = {},
  ): Promise<AdminTopUpPackageEntity[]> {
    const existingCount = await this.prisma.topUpPackage.count();
    if (existingCount === 0) {
      await this.prisma.topUpPackage
        .createMany({ data: DEFAULT_TOPUP_PACKAGES })
        .catch(() => undefined);
    }

    const packages = await this.prisma.topUpPackage.findMany({
      where: {
        ...(filter.category ? { category: filter.category } : {}),
        ...(filter.isActive !== undefined ? { isActive: filter.isActive } : {}),
      },
      orderBy: [{ category: 'asc' }, { sortOrder: 'asc' }, { amount: 'asc' }],
    });

    if (packages.length === 0) return [];

    const pkgIds = packages.map((p) => p.id);
    const orders = await this.prisma.topUpOrder.findMany({
      where: { packageId: { in: pkgIds } },
      select: { packageId: true },
    });
    const orderCounts = new Map<string, number>();
    for (const order of orders) {
      orderCounts.set(order.packageId, (orderCounts.get(order.packageId) ?? 0) + 1);
    }

    return packages.map((pkg) => this.toTopUpPackageEntity(pkg, orderCounts.get(pkg.id) ?? 0));
  }

  async createTopUpPackage(input: CreateAdminTopUpPackageInput): Promise<AdminTopUpPackageEntity> {
    const existingInCat = await this.prisma.topUpPackage.count({
      where: { category: input.category },
    });

    const created = await this.prisma.topUpPackage.create({
      data: {
        category: input.category,
        amount: input.amount,
        originalAmount: input.originalAmount ?? null,
        priceBdt: input.priceBdt,
        clusterCount: input.clusterCount ?? 1,
        isPopular: input.isPopular ?? false,
        isActive: input.isActive ?? true,
        sortOrder: input.sortOrder ?? existingInCat + 1,
      },
    });

    return this.toTopUpPackageEntity(created, 0);
  }

  async updateTopUpPackage(
    packageId: string,
    input: UpdateAdminTopUpPackageInput,
  ): Promise<AdminTopUpPackageEntity> {
    this.assertObjectId(packageId, 'packageId');

    const existing = await this.prisma.topUpPackage.findUnique({ where: { id: packageId } });
    if (!existing) {
      throw new NotFoundError('Top-up package not found');
    }

    const updated = await this.prisma.topUpPackage.update({
      where: { id: packageId },
      data: {
        ...(input.category !== undefined ? { category: input.category } : {}),
        ...(input.amount !== undefined ? { amount: input.amount } : {}),
        ...(input.originalAmount !== undefined ? { originalAmount: input.originalAmount } : {}),
        ...(input.priceBdt !== undefined ? { priceBdt: input.priceBdt } : {}),
        ...(input.clusterCount !== undefined ? { clusterCount: input.clusterCount } : {}),
        ...(input.isPopular !== undefined ? { isPopular: input.isPopular } : {}),
        ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
        ...(input.sortOrder !== undefined ? { sortOrder: input.sortOrder } : {}),
      },
    });

    const ordersCount = await this.prisma.topUpOrder.count({ where: { packageId } });
    return this.toTopUpPackageEntity(updated, ordersCount);
  }

  async deleteTopUpPackage(packageId: string): Promise<{ deleted: boolean; packageId: string }> {
    this.assertObjectId(packageId, 'packageId');

    const existing = await this.prisma.topUpPackage.findUnique({ where: { id: packageId } });
    if (!existing) {
      throw new NotFoundError('Top-up package not found');
    }

    await this.prisma.topUpPackage.delete({ where: { id: packageId } });
    return { deleted: true, packageId };
  }
}
