import { PrismaClient } from '@prisma/client';
import { DEFAULT_GIFT_ITEMS } from '../../src/core/constants/economy-catalog';

export async function seedGifts(prisma: PrismaClient): Promise<void> {
  for (const gift of DEFAULT_GIFT_ITEMS) {
    await prisma.giftCatalogItem.upsert({
      where: { tab_name: { tab: gift.tab, name: gift.name } },
      update: gift,
      create: gift,
    });
  }
}
