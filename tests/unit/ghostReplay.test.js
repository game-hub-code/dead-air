import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sampleAt, isCompatible, compatibleRecordings, durationMs, GhostPlayback, createGhosts } from '../../client/src/game/replay/GhostPlayer.js';

const rec = (seed, samples, extra = {}) => ({
  version: 1,
  id: `rec-${seed}`,
  seed,
  outcome: 'failed',
  durationSeconds: 1,
  samples,
  events: [],
  ...extra
});

const straight = () => rec(42, [
  { t: 0, x: 0, y: 0, f: 0, m: 1, s: 0 },
  { t: 100, x: 100, y: 0, f: 0, m: 1, s: 1 },
  { t: 200, x: 200, y: 100, f: 1.5, m: 0, s: 0 }
]);

test('a recording only replays on the seed it was recorded on', () => {
  assert.equal(isCompatible(straight(), 42), true);
  assert.equal(isCompatible(straight(), 43), false, 'a different layout must be refused');
  assert.equal(isCompatible({ seed: 42, samples: [] }, 42), false, 'an empty recording is not replayable');
  assert.equal(isCompatible(null, 42), false);
});

test('compatible recordings are capped and keep the newest first', () => {
  const list = [rec(7, [{ t: 0, x: 0, y: 0 }], { id: 'a' }), rec(7, [{ t: 0, x: 1, y: 1 }], { id: 'b' }), rec(8, [{ t: 0, x: 2, y: 2 }], { id: 'c' })];
  const picked = compatibleRecordings(list, 7, 1);
  assert.equal(picked.length, 1);
  assert.equal(picked[0].id, 'a');
  assert.equal(compatibleRecordings(list, 9, 2).length, 0);
});

test('sampling interpolates between samples instead of stepping', () => {
  const mid = sampleAt(straight(), 50);
  assert.equal(mid.x, 50);
  assert.equal(mid.y, 0);
  const threeQuarter = sampleAt(straight(), 150);
  assert.equal(threeQuarter.x, 150);
  assert.equal(threeQuarter.y, 50);
  assert.equal(Math.round(threeQuarter.facing * 100) / 100, 0.75);
});

test('sampling clamps before the first and after the last sample', () => {
  const before = sampleAt(straight(), -50);
  assert.deepEqual([before.x, before.y], [0, 0]);
  const after = sampleAt(straight(), 10_000);
  assert.deepEqual([after.x, after.y], [200, 100]);
  assert.equal(after.moving, false, 'a finished ghost is not moving');
});

test('sampling a malformed recording returns null rather than throwing', () => {
  assert.equal(sampleAt(null, 10), null);
  assert.equal(sampleAt({ samples: [] }, 10), null);
  assert.equal(durationMs({ samples: [] }), 0);
});

test('playback advances with delta time and finishes at the end', () => {
  const ghost = new GhostPlayback(straight());
  assert.equal(ghost.lengthMs, 200);
  ghost.advance(100);
  assert.equal(Math.round(ghost.state().x), 100);
  ghost.advance(500);
  assert.equal(ghost.finished, true);
  assert.deepEqual([ghost.state().x, ghost.state().y], [200, 100]);
});

test('playback ignores nonsense deltas and clamps a huge one', () => {
  const ghost = new GhostPlayback(straight());
  ghost.advance(NaN);
  ghost.advance(-100);
  assert.equal(ghost.elapsedMs, 0);
  const second = new GhostPlayback(straight());
  second.advance(10_000);
  assert.equal(second.elapsedMs, 200, 'a hitch cannot skip past the recording');
});

test('a looping ghost wraps instead of ending', () => {
  const ghost = new GhostPlayback(straight(), { loop: true });
  ghost.advance(250);
  assert.equal(ghost.finished, false);
  assert.equal(ghost.elapsedMs, 50);
});

test('events between two times are reported once', () => {
  const recording = rec(42, [{ t: 0, x: 0, y: 0 }, { t: 200, x: 20, y: 0 }], { events: [{ t: 50, type: 'pulse', d: {} }, { t: 150, type: 'pickup', d: {} }] });
  const ghost = new GhostPlayback(recording);
  ghost.advance(100);
  assert.deepEqual(ghost.eventsSince(0).map((e) => e.type), ['pulse']);
  ghost.advance(100);
  assert.deepEqual(ghost.eventsSince(100).map((e) => e.type), ['pickup']);
});

test('createGhosts builds at most the configured number of ghosts for the seed', () => {
  const list = [rec(5, [{ t: 0, x: 0, y: 0 }], { id: 'a' }), rec(5, [{ t: 0, x: 1, y: 0 }], { id: 'b' }), rec(5, [{ t: 0, x: 2, y: 0 }], { id: 'c' })];
  assert.equal(createGhosts(list, 5, { max: 2 }).length, 2);
  assert.equal(createGhosts(list, 6, { max: 2 }).length, 0);
});
