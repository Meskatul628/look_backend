export const EconomyConstants = {
  /** Withdraw conversion rate from WithdrawPage: 100 Beans = 10 BDT */
  BEANS_PER_TEN_BDT: 100,
  BDT_PER_HUNDRED_BEANS: 10,
  MIN_WITHDRAW_BEANS: 100,
  /** Referral bonus from MyInvaitationPage */
  REFERRAL_BONUS_DIAMONDS: 500,
  /** Host bean share per diamond gift spent (1:1 default, configurable) */
  GIFT_DIAMOND_TO_BEAN_RATIO: 1,
} as const;
