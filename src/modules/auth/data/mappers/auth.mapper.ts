import { User } from '@prisma/client';
export { parseAdultDob } from '@core/utils/date';
import { AuthUserEntity } from '../../domain/entities/auth.entity';

export function toAuthUserEntity(
  user: User,
  wallet?: { diamonds: number; beans: number } | null,
): AuthUserEntity {
  return {
    id: user.id,
    displayId: user.displayId,
    name: user.name,
    username: user.username,
    email: user.email,
    phone: user.phone,
    role: user.role,
    avatarUrl: user.avatarUrl,
    country: user.country,
    countryFlag: user.countryFlag,
    level: user.level,
    isVip: user.isVip,
    vipTier: user.vipTier,
    diamonds: wallet?.diamonds ?? 0,
    beans: wallet?.beans ?? 0,
    followersCount: user.followersCount,
    followingCount: user.followingCount,
  };
}
