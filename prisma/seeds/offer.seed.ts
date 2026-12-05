import { PrismaClient } from '@prisma/client';

const OFFERS = [
  {
    title: 'Weekend Diamond Bonus',
    description: 'Top up 48,000+ Gold Diamonds via bKash or Nagad and get extra bonus diamonds.',
    tag: 'Top-Up Bonus',
    rewardText: '+25% Bonus Diamonds',
    validUntil: 'Ends in 2 days',
    accentColor: '#FF1F6D',
  },
  {
    title: 'V Plus VIP Flash Deal',
    description: 'Unlock V Plus badge, priority live entry effect, and exclusive gift pack.',
    tag: 'VIP Deal',
    rewardText: '30% OFF Membership',
    validUntil: 'Ends in 5 days',
    accentColor: '#FF8A00',
  },
  {
    title: 'PK Battle Double Rewards',
    description: 'Win 3 PK battles today and earn extra Beans & Level XP boost.',
    tag: 'Live Event',
    rewardText: '2x Beans & XP',
    validUntil: 'Valid today',
    accentColor: '#8017E9',
  },
  {
    title: 'Invite Friends Reward',
    description: 'Share your invitation code with friends and earn bonus coins on their first top-up.',
    tag: 'Referral',
    rewardText: '500 Free Diamonds',
    validUntil: 'Ongoing offer',
    accentColor: '#00B65E',
  },
];

export async function seedOffers(prisma: PrismaClient): Promise<void> {
  for (const offer of OFFERS) {
    await prisma.offer.upsert({
      where: { title: offer.title },
      update: offer,
      create: offer,
    });
  }
}
