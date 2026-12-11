function giftShare(): number {
  const n = Number(process.env.GIFT_RECEIVER_SHARE_PERCENT ?? 40);
  return Number.isFinite(n) ? Math.min(100, Math.max(0, n)) : 40;
}

export const EconomyConstants = {
  /** Withdraw conversion rate from WithdrawPage: 100 Beans = 10 BDT */
  BEANS_PER_TEN_BDT: 100,
  BDT_PER_HUNDRED_BEANS: 10,
  MIN_WITHDRAW_BEANS: 100,
  /** Referral bonus from MyInvaitationPage */
  REFERRAL_BONUS_DIAMONDS: 500,
  /** Host bean share per diamond gift spent (1:1 default, configurable) */
  GIFT_DIAMOND_TO_BEAN_RATIO: 1,
  /**
   * Gifts: share of the spent diamonds the receiver gets as beans, in percent.
   * The rest (60% by default) is the platform's (admin) cut. Server-side only;
   * override with GIFT_RECEIVER_SHARE_PERCENT.
   */
  GIFT_RECEIVER_SHARE_PERCENT: giftShare(),
} as const;
