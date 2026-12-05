import { PrismaClient } from '@prisma/client';
import { seedGifts } from './seeds/gift.seed';
import { seedLevelRules } from './seeds/level.seed';
import { seedOffers } from './seeds/offer.seed';
import { seedTopUpPackages } from './seeds/topup.seed';

const prisma = new PrismaClient();

async function main() {
  await seedLevelRules(prisma);
  await seedGifts(prisma);
  await seedTopUpPackages(prisma);
  await seedOffers(prisma);
  console.log('Seed completed across all feature seeders.');
}

main()
  .catch((err) => {
    console.error('Seed failed:', err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
