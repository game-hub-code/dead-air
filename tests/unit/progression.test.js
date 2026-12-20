import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyRunResult, unlockedIds, unlockStatus, reconcileSelection, currentTitle } from '../../client/src/game/state/Progression.js';
import { summarize, historyEntry, historyRows } from '../../client/src/game/state/Statistics.js';
import { DEFAULT_PROGRESSION, UNLOCKS } from '../../shared/constants/progression.js';

const run = (overrides = {}) => ({ outcome: 'failed', survivedSeconds: 30, fragments: 1, requiredFragments: 3, distance: 500, ...overrides });

test('a failed run counts as a run and resets the extraction streak', () => {
  const start = { ...DEFAULT_PROGRESSION, totalRuns: 2, successfulExtractions: 2, extractionStreak: 2, bestExtractionStreak: 2 };
  const { progression } = applyRunResult(start, run());
  assert.equal(progression.totalRuns, 3);
  assert.equal(progression.failedRuns, 1);
  assert.equal(progression.successfulExtractions, 2);
  assert.equal(progression.extractionStreak, 0);
  assert.equal(progression.bestExtractionStreak, 2, 'the best streak is kept');
});

test('an extraction extends the streak and records the best', () => {
  let progression = DEFAULT_PROGRESSION;
  for (let i = 0; i < 3; i += 1) progression = applyRunResult(progression, run({ outcome: 'extracted', fragments: 3 })).progression;
  assert.equal(progression.extractionStreak, 3);
  assert.equal(progression.bestExtractionStreak, 3);
  assert.equal(progression.successfulExtractions, 3);
});

test('totals, longest survival and best fragment count accumulate', () => {
  let progression = DEFAULT_PROGRESSION;
  progression = applyRunResult(progression, run({ survivedSeconds: 40, fragments: 1 })).progression;
  progression = applyRunResult(progression, run({ survivedSeconds: 95, fragments: 3 })).progression;
  assert.equal(progression.totalSurvivedSeconds, 135);
  assert.equal(progression.longestSurvivalSeconds, 95);
  assert.equal(progression.totalFragments, 4);
  assert.equal(progression.bestFragmentsInRun, 3);
  assert.equal(progression.distanceTravelled, 1000);
});

test('ability uses are summed per ability', () => {
  const { progression } = applyRunResult(DEFAULT_PROGRESSION, run({ abilityUses: { pulse: 2, cloak: 1 } }));
  const second = applyRunResult(progression, run({ abilityUses: { pulse: 3 } })).progression;
  assert.deepEqual(second.abilityUses, { pulse: 5, cloak: 1 });
});

test('nonsense numbers in a run cannot corrupt the profile', () => {
  const { progression } = applyRunResult(DEFAULT_PROGRESSION, run({ survivedSeconds: NaN, fragments: -4, distance: Infinity }));
  assert.equal(progression.totalSurvivedSeconds, 0);
  assert.equal(progression.totalFragments, 0);
  assert.equal(progression.distanceTravelled, 0);
});

test('unlocks are earned by their requirement and nothing else', () => {
  assert.deepEqual(unlockedIds(DEFAULT_PROGRESSION), []);
  const first = applyRunResult(DEFAULT_PROGRESSION, run({ outcome: 'extracted', fragments: 3 }));
  assert.ok(first.newUnlocks.includes('title-survivor'));
  assert.ok(first.newUnlocks.includes('ghost-skin-prism'));
  assert.ok(!first.unlocked.includes('title-veteran'), 'five extractions are needed for Veteran');
});

test('every unlock is reachable and has a requirement', () => {
  const everything = { ...DEFAULT_PROGRESSION, totalRuns: 100, successfulExtractions: 100, totalFragments: 300 };
  const ids = unlockedIds(everything);
  assert.equal(ids.length, UNLOCKS.length);
  for (const unlock of UNLOCKS) assert.ok(Object.keys(unlock.requirement).length > 0);
});

test('unlock status reports progress towards a locked cosmetic', () => {
  const status = unlockStatus({ ...DEFAULT_PROGRESSION, totalRuns: 4 });
  const amber = status.find((s) => s.unlock.id === 'theme-amber');
  assert.equal(amber.unlocked, false);
  assert.equal(amber.current, 4);
  assert.equal(amber.target, 5);
  assert.equal(Math.round(amber.progress * 100), 80);
});

test('a cosmetic that was never earned cannot stay selected', () => {
  const reconciled = reconcileSelection({ ...DEFAULT_PROGRESSION, selectedTheme: 'red', selectedGhostSkin: 'prism' });
  assert.equal(reconciled.selectedTheme, 'standard');
  assert.equal(reconciled.selectedGhostSkin, 'cyan');
  const earned = reconcileSelection({ ...DEFAULT_PROGRESSION, successfulExtractions: 3, selectedTheme: 'red' });
  assert.equal(earned.selectedTheme, 'red');
});

test('statistics summarise a profile without dividing by zero', () => {
  const empty = summarize({ progression: DEFAULT_PROGRESSION, history: [] });
  assert.equal(empty.successRate, 0);
  assert.equal(empty.averageSurvivalSeconds, 0);
  assert.equal(empty.mostUsedAbility, null);
  assert.equal(empty.historyCount, 0);
});

test('statistics reflect the saved progression and history', () => {
  let progression = DEFAULT_PROGRESSION;
  progression = applyRunResult(progression, run({ outcome: 'extracted', survivedSeconds: 60, fragments: 3, abilityUses: { pulse: 1 } })).progression;
  progression = applyRunResult(progression, run({ outcome: 'failed', survivedSeconds: 120, fragments: 2, abilityUses: { cloak: 4 } })).progression;
  const history = [historyEntry(run({ outcome: 'failed', survivedSeconds: 120 })), historyEntry(run({ outcome: 'extracted', survivedSeconds: 60 }))];
  const stats = summarize({ progression, history });
  assert.equal(stats.totalRuns, 2);
  assert.equal(stats.successRate, 0.5);
  assert.equal(stats.averageSurvivalSeconds, 90);
  assert.equal(stats.longestSurvivalLabel, '2:00');
  assert.equal(stats.mostUsedAbility.ability, 'cloak');
  assert.equal(stats.historyCount, 2);
});

test('history rows are formatted for the history screen', () => {
  const rows = historyRows({ history: [historyEntry(run({ outcome: 'extracted', survivedSeconds: 75, fragments: 3 }))] });
  assert.equal(rows.length, 1);
  assert.equal(rows[0].result, 'EXTRACTED');
  assert.equal(rows[0].survivedLabel, '1:15');
  assert.equal(rows[0].fragmentsLabel, '3/3');
});

test('the title badge shows the highest title earned', () => {
  assert.equal(currentTitle(DEFAULT_PROGRESSION), null);
  assert.equal(currentTitle({ ...DEFAULT_PROGRESSION, successfulExtractions: 1 }), 'Survivor');
  assert.equal(currentTitle({ ...DEFAULT_PROGRESSION, successfulExtractions: 5 }), 'Veteran');
  assert.equal(currentTitle({ ...DEFAULT_PROGRESSION, totalRuns: 10, successfulExtractions: 5 }), 'Ghost');
});
