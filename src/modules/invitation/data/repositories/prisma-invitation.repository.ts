import { PrismaClient } from '@prisma/client';
import { EconomyConstants } from '@core/constants/economy';
import { BadRequestError, NotFoundError } from '@core/errors/app-error';
import { OBJECT_ID_REGEX } from '@core/validators/common.validator';
import { InvitationSummaryEntity } from '../../domain/entities/invitation.entity';
import { IInvitationRepository } from '../../domain/repositories/invitation.repository';

export class PrismaInvitationRepository implements IInvitationRepository {
  constructor(protected readonly prisma: PrismaClient) {}

  async getMyInvitation(userId: string): Promise<InvitationSummaryEntity> {
    const trimmed = userId.trim();
    if (!OBJECT_ID_REGEX.test(trimmed)) {
      throw new BadRequestError('Invalid userId');
    }

    const [user, rewards] = await Promise.all([
      this.prisma.user.findUnique({
        where: { id: trimmed },
        select: { id: true, referralCode: true },
      }),
      this.prisma.referralLog.findMany({
        where: { referrerId: trimmed },
        select: { bonusDiamonds: true },
      }),
    ]);

    if (!user) {
      throw new NotFoundError('User not found');
    }

    const totalEarnedDiamonds = rewards.reduce((sum, r) => sum + r.bonusDiamonds, 0);

    return {
      referralCode: user.referralCode,
      bonusDiamonds: EconomyConstants.REFERRAL_BONUS_DIAMONDS,
      invitedCount: rewards.length,
      totalEarnedDiamonds,
    };
  }
}
