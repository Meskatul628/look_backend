import { PrismaClient } from '@prisma/client';
import { DEFAULT_TOPUP_PACKAGES } from '../../src/core/constants/economy-catalog';

export async function seedTopUpPackages(prisma: PrismaClient): Promise<void> {
  const existingPackages = await prisma.topUpPackage.count();
  if (existingPackages === 0) {
    await prisma.topUpPackage.createMany({ data: DEFAULT_TOPUP_PACKAGES });
  }
}
