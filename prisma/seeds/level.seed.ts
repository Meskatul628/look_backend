import { PrismaClient } from '@prisma/client';

const LEVEL_RULES = [
  { level: 0, label: 'Lv0', requiredPoints: 0 },
  { level: 1, label: 'Lv1', requiredPoints: 10_000 },
  { level: 2, label: 'Lv2', requiredPoints: 30_000 },
  { level: 3, label: 'Lv3', requiredPoints: 100_000 },
  { level: 4, label: 'Lv4', requiredPoints: 300_000 },
  { level: 5, label: 'Lv5', requiredPoints: 1_000_000 },
  { level: 6, label: 'Lv6', requiredPoints: 3_000_000 },
  { level: 7, label: 'Lv7', requiredPoints: 10_000_000 },
  { level: 8, label: 'Lv8', requiredPoints: 30_000_000 },
  { level: 9, label: 'Lv9', requiredPoints: 100_000_000 },
  { level: 10, label: 'Lv10', requiredPoints: 300_000_000 },
  { level: 20, label: 'Lv20', requiredPoints: 1_000_000_000 },
];

export async function seedLevelRules(prisma: PrismaClient): Promise<void> {
  for (const rule of LEVEL_RULES) {
    await prisma.levelRule.upsert({
      where: { level: rule.level },
      update: { label: rule.label, requiredPoints: rule.requiredPoints },
      create: rule,
    });
  }
}
