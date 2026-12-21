export const publicLevelWalletSelect = { select: { diamonds: true } } as const;

export function publicUserLevel(
  user: { level: number; wallet?: { diamonds: number } | null } | null | undefined,
): number {
  return user && (user.wallet?.diamonds ?? 0) > 2_000 ? user.level : 0;
}
