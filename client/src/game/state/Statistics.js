// Phase 7: run statistics and history.
//
// Derived numbers only — everything here is computed from the saved
// progression and history, so there is a single source of truth and the
// statistics screen cannot drift from the run history.

const number = (value) => (typeof value === 'number' && Number.isFinite(value) ? value : 0);

/** One history row from a finished run. */
export function historyEntry(run = {}, options = {}) {
  return {
    id: options.id ?? `run-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
    at: options.at ?? new Date().toISOString(),
    outcome: run.outcome === 'extracted' ? 'extracted' : 'failed',
    seed: number(run.seed),
    survivedSeconds: number(run.survivedSeconds),
    fragments: number(run.fragments),
    requiredFragments: number(run.requiredFragments),
    cause: typeof run.cause === 'string' ? run.cause : null,
    distance: number(run.distance),
  };
}

const formatClock = (seconds) => {
  const total = Math.max(0, Math.round(seconds));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
};

/**
 * Everything the statistics screen shows.
 * @param {object} save the persisted save ({ progression, history })
 */
export function summarize(save = {}) {
  const p = save.progression ?? {};
  const history = Array.isArray(save.history) ? save.history : [];
  const totalRuns = number(p.totalRuns);
  const extracted = number(p.successfulExtractions);
  const failed = number(p.failedRuns);
  const attempts = totalRuns > 0 ? totalRuns : extracted + failed;

  const abilityEntries = Object.entries(p.abilityUses ?? {}).filter(([, count]) => number(count) > 0);
  const mostUsedAbility = abilityEntries.length
    ? abilityEntries.reduce((best, entry) => (number(entry[1]) > number(best[1]) ? entry : best))
    : null;

  const averageSurvivalSeconds = attempts > 0 ? number(p.totalSurvivedSeconds) / attempts : 0;

  return {
    totalRuns,
    successfulExtractions: extracted,
    failedRuns: failed,
    successRate: attempts > 0 ? extracted / attempts : 0,
    totalFragments: number(p.totalFragments),
    averageFragments: attempts > 0 ? number(p.totalFragments) / attempts : 0,
    bestFragmentsInRun: number(p.bestFragmentsInRun),
    totalSurvivedSeconds: number(p.totalSurvivedSeconds),
    totalSurvivedLabel: formatClock(number(p.totalSurvivedSeconds)),
    longestSurvivalSeconds: number(p.longestSurvivalSeconds),
    longestSurvivalLabel: formatClock(number(p.longestSurvivalSeconds)),
    averageSurvivalSeconds,
    averageSurvivalLabel: formatClock(averageSurvivalSeconds),
    hunterEncounters: number(p.hunterEncounters),
    distanceTravelled: number(p.distanceTravelled),
    extractionStreak: number(p.extractionStreak),
    bestExtractionStreak: number(p.bestExtractionStreak),
    mostUsedAbility: mostUsedAbility ? { ability: mostUsedAbility[0], uses: number(mostUsedAbility[1]) } : null,
    history,
    historyCount: history.length,
    recentOutcomes: history.slice(0, 10).map((entry) => entry.outcome),
  };
}

/** Rows for the run history screen, newest first, already formatted. */
export function historyRows(save = {}, limit = 20) {
  const history = Array.isArray(save.history) ? save.history : [];
  return history.slice(0, limit).map((entry, index) => ({
    ...entry,
    index: index + 1,
    when: typeof entry.at === 'string' ? entry.at.replace('T', ' ').slice(0, 16) : '',
    survivedLabel: formatClock(number(entry.survivedSeconds)),
    result: entry.outcome === 'extracted' ? 'EXTRACTED' : 'LOST',
    fragmentsLabel: `${number(entry.fragments)}/${number(entry.requiredFragments)}`,
  }));
}
