import { test } from 'node:test';
import assert from 'node:assert/strict';
import { GhostStore, parseSave, createSaveData } from '../../client/src/game/replay/GhostStore.js';
import { createMemoryStorage } from '../../client/src/game/systems/Settings.js';
import { SAVE_STORAGE_KEY, RECORDING_LIMITS } from '../../shared/constants/progression.js';

const recording = (id, seed = 1) => ({
  version: 1,
  id,
  seed,
  startedAt: new Date(0).toISOString(),
  durationSeconds: 1,
  outcome: 'failed',
  samples: [{ t: 0, x: 0, y: 0, f: 0, m: 0, s: 0 }, { t: 100, x: 10, y: 0, f: 0, m: 1, s: 0 }],
  events: []
});

test('an empty store starts from the default profile', () => {
  const store = new GhostStore(createMemoryStorage());
  assert.equal(store.progression.totalRuns, 0);
  assert.deepEqual(store.recordings, []);
  assert.deepEqual(store.history, []);
  assert.equal(store.degraded, false);
});

test('an unreadable save is discarded rather than trusted', () => {
  const storage = createMemoryStorage({ [SAVE_STORAGE_KEY]: '{not json' });
  const store = new GhostStore(storage);
  assert.equal(store.discarded, true);
  assert.deepEqual(store.repaired, ['unreadable']);
  assert.equal(store.progression.totalRuns, 0);
  // It rewrites a clean save straight away.
  assert.doesNotThrow(() => JSON.parse(storage.getItem(SAVE_STORAGE_KEY)));
});

test('a save from a newer build is not guessed at', () => {
  const storage = createMemoryStorage({ [SAVE_STORAGE_KEY]: JSON.stringify({ version: 99, progression: { totalRuns: 5 } }) });
  const store = new GhostStore(storage);
  assert.equal(store.discarded, true);
  assert.equal(store.progression.totalRuns, 0);
});

test('an older save is migrated and missing keys are filled', () => {
  const raw = { version: 0, progression: { totalRuns: 4, successfulExtractions: 1, nonsense: true }, recordings: [], history: [] };
  const { save, repaired } = parseSave(JSON.stringify(raw));
  assert.ok(repaired.includes('migrated'));
  assert.equal(save.progression.totalRuns, 4);
  assert.equal(save.progression.failedRuns, 0, 'a missing counter is filled with the default');
  assert.equal(save.progression.nonsense, undefined);
  assert.equal(save.version, 1);
});

test('corrupt progression values are repaired, valid ones kept', () => {
  const raw = { version: 1, progression: { totalRuns: -3, successfulExtractions: 2, totalFragments: 'lots' }, recordings: [], history: [] };
  const { save, repaired } = parseSave(JSON.stringify(raw));
  assert.equal(save.progression.totalRuns, 0);
  assert.equal(save.progression.totalFragments, 0);
  assert.equal(save.progression.successfulExtractions, 2);
  assert.ok(repaired.includes('progression.totalRuns'));
});

test('recordings are validated, capped and ordered newest first', () => {
  const store = new GhostStore(createMemoryStorage());
  for (let i = 0; i < RECORDING_LIMITS.maxRecordings + 3; i += 1) store.addRecording(recording(`r${i}`));
  assert.equal(store.recordings.length, RECORDING_LIMITS.maxRecordings);
  assert.equal(store.recordings[0].id, `r${RECORDING_LIMITS.maxRecordings + 2}`, 'the newest recording is first');
  assert.equal(store.addRecording({ id: 'bad', seed: 1, samples: [] }), false, 'an invalid recording is refused');
});

test('a recording can be removed by id', () => {
  const store = new GhostStore(createMemoryStorage());
  store.addRecording(recording('keep'));
  store.addRecording(recording('drop'));
  assert.equal(store.removeRecording('drop'), true);
  assert.deepEqual(store.recordings.map((r) => r.id), ['keep']);
  assert.equal(store.removeRecording('drop'), false);
});

test('history keeps the newest entries and drops the oldest', () => {
  const store = new GhostStore(createMemoryStorage());
  for (let i = 0; i < RECORDING_LIMITS.maxHistoryEntries + 5; i += 1) {
    store.addHistory({ id: `h${i}`, outcome: 'failed', survivedSeconds: i });
  }
  assert.equal(store.history.length, RECORDING_LIMITS.maxHistoryEntries);
  assert.equal(store.history[0].id, `h${RECORDING_LIMITS.maxHistoryEntries + 4}`);
});

test('a full quota drops the oldest recording instead of losing the profile', () => {
  const base = createMemoryStorage();
  let writes = 0;
  const tight = {
    getItem: (key) => base.getItem(key),
    removeItem: (key) => base.removeItem(key),
    setItem: (key, value) => {
      writes += 1;
      // Refuse anything past the first successful write of the recording.
      if (writes > 3) throw new Error('QuotaExceededError');
      base.setItem(key, value);
    }
  };
  const store = new GhostStore(tight);
  store.addRecording(recording('a'));
  store.addRecording(recording('b'));
  store.addRecording(recording('c'));
  assert.equal(store.degraded, true);
  assert.ok(store.progression, 'the profile is still in memory after a failed write');
});

test('reset clears the profile, the ghosts and the history', () => {
  const storage = createMemoryStorage();
  const store = new GhostStore(storage);
  store.addRecording(recording('a'));
  store.addHistory({ id: 'h1', outcome: 'extracted', survivedSeconds: 40 });
  store.reset();
  assert.deepEqual(store.recordings, []);
  assert.deepEqual(store.history, []);
  assert.equal(store.progression.totalRuns, 0);
  const reread = new GhostStore(storage);
  assert.deepEqual(reread.recordings, []);
});

test('the save survives a reload', () => {
  const storage = createMemoryStorage();
  const store = new GhostStore(storage);
  store.addRecording(recording('persisted', 77));
  store.addHistory({ id: 'h1', outcome: 'extracted', survivedSeconds: 12, seed: 77, fragments: 3, requiredFragments: 3 });
  store.setProgression({ ...store.progression, totalRuns: 2, successfulExtractions: 1 });

  const reloaded = new GhostStore(storage);
  assert.equal(reloaded.recordings.length, 1);
  assert.equal(reloaded.recordings[0].id, 'persisted');
  assert.equal(reloaded.history.length, 1);
  assert.equal(reloaded.progression.totalRuns, 2);
});

test('createSaveData is a fresh object each time', () => {
  const a = createSaveData();
  const b = createSaveData();
  a.progression.totalRuns = 9;
  assert.equal(b.progression.totalRuns, 0);
  assert.notEqual(a.recordings, b.recordings);
});
