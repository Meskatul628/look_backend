import { PrismaClient } from '@prisma/client';
import { NotFoundError } from '@core/errors/app-error';
import { OfferEntity } from '../../domain/entities/message.entity';
import { assertObjectId } from '../mappers/message.mapper';

export class PrismaOfferHelper {
  constructor(private readonly prisma: PrismaClient) {}

  async listOffers(
    userId: string,
    filter: 'all' | 'new' = 'all',
  ): Promise<{ totalCount: number; newOfferCount: number; offers: OfferEntity[] }> {
    assertObjectId(userId, 'userId');

    const [offers, userStates] = await Promise.all([
      this.prisma.offer.findMany({
        where: { isActive: true },
        orderBy: { createdAt: 'desc' },
      }),
      this.prisma.userOffer.findMany({ where: { userId } }),
    ]);

    const stateMap = new Map(userStates.map((s) => [s.offerId, s]));
    const mapped: OfferEntity[] = offers.map((o) => {
      const state = stateMap.get(o.id);
      return {
        id: o.id,
        title: o.title,
        description: o.description,
        tag: o.tag,
        rewardText: o.rewardText,
        validUntil: o.validUntil,
        accentColor: o.accentColor,
        isNew: state ? state.isNew : true,
        isClaimed: state ? state.isClaimed : false,
        createdAt: o.createdAt.toISOString(),
      };
    });

    const newOfferCount = mapped.filter((o) => o.isNew).length;
    const filtered = filter === 'new' ? mapped.filter((o) => o.isNew) : mapped;
    return { totalCount: mapped.length, newOfferCount, offers: filtered };
  }

  async markOfferRead(userId: string, offerId: string): Promise<{ newOfferCount: number }> {
    assertObjectId(userId, 'userId');
    assertObjectId(offerId, 'offerId');

    const offer = await this.prisma.offer.findUnique({ where: { id: offerId } });
    if (!offer) throw new NotFoundError('Offer not found');

    await this.prisma.userOffer.upsert({
      where: { userId_offerId: { userId, offerId } },
      update: { isNew: false },
      create: { userId, offerId, isNew: false, isClaimed: false, claimedAt: null },
    });

    const summary = await this.listOffers(userId, 'all');
    return { newOfferCount: summary.newOfferCount };
  }

  async markAllOffersRead(userId: string): Promise<{ newOfferCount: number }> {
    assertObjectId(userId, 'userId');
    const offers = await this.prisma.offer.findMany({
      where: { isActive: true },
      select: { id: true },
    });

    await Promise.all(
      offers.map((o) =>
        this.prisma.userOffer.upsert({
          where: { userId_offerId: { userId, offerId: o.id } },
          update: { isNew: false },
          create: { userId, offerId: o.id, isNew: false, isClaimed: false, claimedAt: null },
        }),
      ),
    );

    return { newOfferCount: 0 };
  }

  async claimOffer(
    userId: string,
    offerId: string,
  ): Promise<{ offer: OfferEntity; newOfferCount: number }> {
    assertObjectId(userId, 'userId');
    assertObjectId(offerId, 'offerId');

    const offer = await this.prisma.offer.findUnique({ where: { id: offerId } });
    if (!offer || !offer.isActive) throw new NotFoundError('Offer not found');

    const now = new Date();
    const state = await this.prisma.userOffer.upsert({
      where: { userId_offerId: { userId, offerId } },
      update: { isNew: false, isClaimed: true, claimedAt: now },
      create: { userId, offerId, isNew: false, isClaimed: true, claimedAt: now },
    });

    const summary = await this.listOffers(userId, 'all');
    return {
      offer: {
        id: offer.id,
        title: offer.title,
        description: offer.description,
        tag: offer.tag,
        rewardText: offer.rewardText,
        validUntil: offer.validUntil,
        accentColor: offer.accentColor,
        isNew: state.isNew,
        isClaimed: state.isClaimed,
        createdAt: offer.createdAt.toISOString(),
      },
      newOfferCount: summary.newOfferCount,
    };
  }
}
