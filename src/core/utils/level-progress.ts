import { PrismaClient } from '@prisma/client';
import {
  DEFAULT_LEVEL_RULES,
  LevelRuleConfig,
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

function findLevelRuleIndex(level: number, rules: readonly LevelRuleConfig[]): number {
  if (rules.length === 0) return 0;
  let matchedIdx = 0;
  for (let i = 0; i < rules.length; i += 1) {
    if (rules[i].level === level) return i;
    if (rules[i].level < level) matchedIdx = i;
  }
  return matchedIdx;
}

/**
 * Advances level strictly from top-ups/recharges, resetting stage progress to 0
 * each time a new level threshold is crossed (and never downgrading).
 */
export function advanceLevelFromTopup(
  currentLevel: number,
  currentLevelPoints: number,
  topupAmount: number,
  rules: readonly LevelRuleConfig[],
): { level: number; levelPoints: number } {
  const effectiveRules = rules.length > 0 ? rules : DEFAULT_LEVEL_RULES;
  let idx = findLevelRuleIndex(currentLevel, effectiveRules);
  let remaining = Math.max(0, currentLevelPoints) + Math.max(0, topupAmount);

  while (idx < effectiveRules.length - 1) {
    const nextRule = effectiveRules[idx + 1];
    if (nextRule.requiredPoints > 0 && remaining >= nextRule.requiredPoints) {
      remaining -= nextRule.requiredPoints;
      idx += 1;
    } else {
      break;
    }
  }

  return {
    level: Math.max(currentLevel, effectiveRules[idx].level),
    levelPoints: remaining,
  };
}

/** Computes per-level recharge progress starting from 0 toward the next level's target. */
export function computeLevelStageProgress(
  level: number,
  levelPoints: number,
  rules: readonly LevelRuleConfig[],
): LevelProgress {
  const effectiveRules = rules.length > 0 ? rules : DEFAULT_LEVEL_RULES;
  const resolved = advanceLevelFromTopup(level, levelPoints, 0, effectiveRules);
  const currentIdx = findLevelRuleIndex(resolved.level, effectiveRules);
  const currentRule = effectiveRules[currentIdx];
  const isMax = currentIdx >= effectiveRules.length - 1;
  const nextRule = isMax ? currentRule : effectiveRules[currentIdx + 1];
  const target = nextRule.requiredPoints;

  return {
    level: currentRule.level,
    label: currentRule.label,
    points: resolved.levelPoints,
    nextLevel: nextRule.level,
    nextLabel: nextRule.label,
    nextRequiredPoints: target,
    remainingPoints: isMax ? 0 : Math.max(0, target - resolved.levelPoints),
    isMax,
    progress:
      isMax || target <= 0
        ? 1
        : Math.min(1, Math.max(0, resolved.levelPoints / target)),
  };
}
