import { PrismaClient } from '@prisma/client';
import {
  DEFAULT_LEVEL_RULES,
  LevelRuleConfig,
  resolveLevelFromPoints,
} from '@core/constants/economy-catalog';

/** Works with both the root client and an interactive transaction client. */
type LevelRuleReader = Pick<PrismaClient, 'levelRule'>;

export interface LevelProgress {
  level: number;
  label: string;
  points: number;
  nextLevel: number;
  nextLabel: string;
  nextRequiredPoints: number;
  remainingPoints: number;
  isMax: boolean;
  progress: number;
}

const LEVEL_RULES_CACHE_TTL_MS = 60 * 1000;
let cachedLevelRules: LevelRuleConfig[] | null = null;
let cachedLevelRulesAt = 0;

export function invalidateLevelRulesCache(): void {
  cachedLevelRules = null;
  cachedLevelRulesAt = 0;
}

/** Level rules from the DB (cached 60s in runtime), falling back to the built-in table when none are seeded. */
export async function loadLevelRules(db: LevelRuleReader): Promise<LevelRuleConfig[]> {
  const now = Date.now();
  if (
    process.env.NODE_ENV !== 'test' &&
    cachedLevelRules &&
    now - cachedLevelRulesAt < LEVEL_RULES_CACHE_TTL_MS
  ) {
    return cachedLevelRules;
  }

  const dbRules = await db.levelRule.findMany({ orderBy: { level: 'asc' } });
  const resolved =
    dbRules.length > 0
      ? dbRules.map((r) => ({ level: r.level, label: r.label, requiredPoints: r.requiredPoints }))
      : [...DEFAULT_LEVEL_RULES];

  if (process.env.NODE_ENV !== 'test') {
    cachedLevelRules = resolved;
    cachedLevelRulesAt = now;
  }
  return resolved;
}

/** Level points are the larger of lifetime top-up and lifetime consumption. */
export function resolveLevelPoints(historicalTopup: number, historicalConsumption: number): number {
  return Math.max(historicalTopup, historicalConsumption);
}

/** Level a user holds after spending `spent` more diamonds (gift, video call, ...). */
export function resolveLevelAfterConsumption(
  user: { historicalTopup: number; historicalConsumption: number },
  spent: number,
  rules: readonly LevelRuleConfig[],
): number {
  const points = resolveLevelPoints(user.historicalTopup, user.historicalConsumption + spent);
  return resolveLevelFromPoints(points, rules);
}

export function computeLevelProgress(
  points: number,
  rules: readonly LevelRuleConfig[],
): LevelProgress {
  let currentIdx = 0;
  for (let i = 0; i < rules.length; i += 1) {
    if (points >= rules[i].requiredPoints) {
      currentIdx = i;
    }
  }

  const currentRule = rules[currentIdx];
  const isMax = currentIdx >= rules.length - 1;
  const nextRule = isMax ? currentRule : rules[currentIdx + 1];
  const span = nextRule.requiredPoints - currentRule.requiredPoints;

  return {
    level: currentRule.level,
    label: currentRule.label,
    points,
    nextLevel: nextRule.level,
    nextLabel: nextRule.label,
    nextRequiredPoints: nextRule.requiredPoints,
    remainingPoints: isMax ? 0 : Math.max(0, nextRule.requiredPoints - points),
    isMax,
    progress:
      isMax || span <= 0
        ? 1
        : Math.min(1, Math.max(0, (points - currentRule.requiredPoints) / span)),
  };
}
