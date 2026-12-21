function sharePercent(envKey: string, fallback = 50): number {
  const n = Number(process.env[envKey] ?? fallback);
  return Number.isFinite(n) ? Math.min(100, Math.max(0, n)) : fallback;
}

export const EconomyConstants = {
  /** Withdraw conversion rate from WithdrawPage: 100 Beans = 10 BDT */
  BEANS_PER_TEN_BDT: 100,
  BDT_PER_HUNDRED_BEANS: 10,
  MIN_WITHDRAW_BEANS: 100,
  REFERRER_BONUS_DIAMONDS: 10_000,
  NEW_USER_REFERRAL_BONUS_DIAMONDS: 5_000,
  /** Host bean share per diamond gift spent (1:1 default, configurable) */
  GIFT_DIAMOND_TO_BEAN_RATIO: 1,
  /** Gifts: 50% to host (beans), 50% to admin. */
  GIFT_RECEIVER_SHARE_PERCENT: sharePercent('GIFT_RECEIVER_SHARE_PERCENT', 50),
  /** Calls: 50% to host (beans), 50% to admin. */
  CALL_RECEIVER_SHARE_PERCENT: sharePercent('CALL_RECEIVER_SHARE_PERCENT', 50),
} as const;

/** Splits [totalDiamonds] into 50% host beans and 50% admin share. */
export function splitHostAndAdminShare(
  totalDiamonds: number,
  hostPercent: number,
): { hostBeans: number; adminShare: number } {
  const totalBeans = totalDiamonds * EconomyConstants.GIFT_DIAMOND_TO_BEAN_RATIO;
  const hostBeans = Math.floor((totalBeans * hostPercent) / 100);
  const adminShare = Math.max(0, totalBeans - hostBeans);
  return { hostBeans, adminShare };
}
