import dotenv from 'dotenv';
import { PrismaClient, UserRole } from '@prisma/client';
import {
  generateDisplayId,
  generateReferralCode,
  hashPassword,
} from '../../src/core/utils/crypto';

dotenv.config();

const prisma = new PrismaClient();

async function main() {
  const email = (process.env.ADMIN_EMAIL ?? '').trim().toLowerCase();
  const password = (process.env.ADMIN_PASSWORD ?? '').trim();
  const name = (process.env.ADMIN_NAME ?? 'Tuki Super Admin').trim();

  if (!email) {
    throw new Error('ADMIN_EMAIL is required. Example: ADMIN_EMAIL=admin@tuki.app npm run seed:admin');
  }

  const existing = await prisma.user.findFirst({ where: { email } });

  if (existing) {
    const updateData: {
      role: UserRole;
      isVerified: boolean;
      passwordHash?: string;
    } = {
      role: UserRole.ADMIN,
      isVerified: true,
    };
    if (password) {
      if (password.length < 6) {
        throw new Error('ADMIN_PASSWORD must be at least 6 characters.');
      }
      updateData.passwordHash = await hashPassword(password);
    }
    const updated = await prisma.user.update({
      where: { id: existing.id },
      data: updateData,
      select: { id: true, email: true, name: true, role: true },
    });
    console.log('Promoted existing user to ADMIN:', updated);
    return;
  }

  if (password.length < 6) {
    throw new Error('ADMIN_PASSWORD (min 6 chars) is required when creating a new admin account.');
  }

  const passwordHash = await hashPassword(password);
  const displayId = generateDisplayId();
  const referralCode = generateReferralCode('ADMIN');
  const created = await prisma.$transaction(async (tx) => {
    const user = await tx.user.create({
      data: {
        displayId,
        name,
        username: `@admin_${displayId}`,
        email,
        passwordHash,
        isVerified: true,
        isGuest: false,
        role: UserRole.ADMIN,
        referralCode,
      },
    });
    await tx.wallet.create({
      data: { userId: user.id, diamonds: 0, beans: 0 },
    });
    return user;
  });

  console.log('Created new ADMIN user:', {
    id: created.id,
    email: created.email,
    name: created.name,
    role: created.role,
  });
}

main()
  .catch((err) => {
    console.error('Admin seed failed:', err instanceof Error ? err.message : err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
