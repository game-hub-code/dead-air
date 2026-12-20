// Phase 7: player progression.
//
// Pure functions over the persisted progression object: apply a finished run,
// work out which cosmetics that unlocks, and report progress towards the ones
// still locked. Nothing here changes survival balance; unlocks are looks and
// labels only (see UNLOCKS in shared/constants/progression.js).

import { DEFAULT_PROGRESSION, UNLOCKS } from '../../../../shared/constants/progression.js';

const number = (value) => (typeof value === 'number' && Number.isFinite(value) ? value : 0);
const nonNegative = (value) => Math.max(0, number(value));

/**
 * Folds one finished run into the progression.
 * @param {object} progression
 * @param {object} run
 * @param {'extracted'|'failed'} run.outcome
 * @param {number} run.survivedSeconds
 * @param {number} run.fragments
 * @param {number} run.requiredFragments
 * @param {number} [run.distance]
 * @param {number} [run.hunterEncounters]
 * @param {Object<string, number>} [run.abilityUses]
 * @returns {{ progression: object, unlocked: string[], newUnlocks: string[] }}
 */
export function applyRunResult(progression, run = {}) {
  const before = { ...DEFAULT_PROGRESSION, ...(progression ?? {}) };
  const extracted = run.outcome === 'extracted';
  const survived = nonNegative(run.survivedSeconds);
  const fragments = nonNegative(run.fragments);

  const next = {
    ...before,
    totalRuns: number(before.totalRuns) + 1,
    successfulExtractions: number(before.successfulExtractions) + (extracted ? 1 : 0),
    failedRuns: number(before.failedRuns) + (extracted ? 0 : 1),
    totalFragments: number(before.totalFragments) + fragments,
    totalSurvivedSeconds: number(before.totalSurvivedSeconds) + survived,
    longestSurvivalSeconds: Math.max(number(before.longestSurvivalSeconds), survived),
    hunterEncounters: number(before.hunterEncounters) + nonNegative(run.hunterEncounters),
    distanceTravelled: number(before.distanceTravelled) + nonNegative(run.distance),
    bestFragmentsInRun: Math.max(number(before.bestFragmentsInRun), fragments),
    extractionStreak: extracted ? number(before.extractionStreak) + 1 : 0,
    abilityUses: { ...(before.abilityUses ?? {}) },
  };
  next.bestExtractionStreak = Math.max(number(before.bestExtractionStreak), next.extractionStreak);

  for (const [ability, count] of Object.entries(run.abilityUses ?? {})) {
    if (nonNegative(count) === 0) continue;
    next.abilityUses[ability] = number(next.abilityUses[ability]) + nonNegative(count);
  }

  const unlocked = unlockedIds(next);
  const previously = new Set(unlockedIds(before));
  const newUnlocks = unlocked.filter((id) => !previously.has(id));
  return { progression: next, unlocked, newUnlocks };
}

const meets = (progression, requirement) =>
  Object.entries(requirement ?? {}).every(([key, target]) => number(progression[key]) >= target);

/** Ids of every cosmetic the progression qualifies for. */
export function unlockedIds(progression) {
  const profile = { ...DEFAULT_PROGRESSION, ...(progression ?? {}) };
  return UNLOCKS.filter((unlock) => meets(profile, unlock.requirement)).map((unlock) => unlock.id);
}

/**
 * Every unlock with its current state and how far along the locked ones are.
 * @returns {{ unlock: object, unlocked: boolean, progress: number, current: number, target: number }[]}
 */
export function unlockStatus(progression) {
  const profile = { ...DEFAULT_PROGRESSION, ...(progression ?? {}) };
  return UNLOCKS.map((unlock) => {
    const entries = Object.entries(unlock.requirement ?? {});
    const [key, target] = entries[0] ?? ['totalRuns', 0];
    const current = number(profile[key]);
    return {
      unlock,
      unlocked: meets(profile, unlock.requirement),
      current,
      target,
      progress: target > 0 ? Math.min(1, current / target) : 1,
    };
  });
}

/** The highest title the profile has earned, or null. */
export function currentTitle(progression) {
  const unlocked = new Set(unlockedIds(progression));
  const titles = UNLOCKS.filter((u) => u.kind === 'title' && unlocked.has(u.id));
  return titles.length ? titles[titles.length - 1].value : null;
}

/**
 * Keeps the selected cosmetic legal: a selection whose unlock has not been
 * earned falls back to the default instead of being applied.
 */
export function reconcileSelection(progression) {
  const profile = { ...DEFAULT_PROGRESSION, ...(progression ?? {}) };
  const unlocked = new Set(unlockedIds(profile));
  const fallback = (kind, current, fallbackValue) => {
    const unlock = UNLOCKS.find((u) => u.kind === kind && u.value === current);
    if (!unlock) return fallbackValue === current || kind !== 'ghostSkin' ? current : fallbackValue;
    return unlocked.has(unlock.id) ? current : fallbackValue;
  };
  return {
    ...profile,
    selectedTheme: fallback('theme', profile.selectedTheme, 'standard'),
    selectedGhostSkin: fallback('ghostSkin', profile.selectedGhostSkin, 'cyan'),
  };
}
