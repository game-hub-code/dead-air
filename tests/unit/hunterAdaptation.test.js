import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AdaptationModel } from '../../client/src/game/ai/Adaptation.js';
import { HUNTER_CONFIG } from '../../shared/constants/hunter.js';

const LIMITS = HUNTER_CONFIG.adaptation;

/** Runs `seconds` of updates at 0.1s steps. */
function advance(model, seconds, step = 0.1) {
  const steps = Math.round(seconds / step);
  for (let i = 0; i < steps; i++) model.update(step);
}

test('a fresh model starts neutral and knows nothing', () => {
  const model = new AdaptationModel();
  const snapshot = model.getSnapshot();
  assert.equal(snapshot.sprintSeconds, 0);
  assert.equal(snapshot.routeSamples, 0);
  assert.equal(snapshot.modifiers.hearingMultiplier, 1);
  assert.equal(snapshot.modifiers.visionMultiplier, 1);
  assert.equal(snapshot.modifiers.searchDurationMultiplier, 1);
});

test('sprinting a lot raises hearing sensitivity, gradually', () => {
  const model = new AdaptationModel();
  for (let i = 0; i < 300; i++) model.recordSprint(0.1); // 30s of sprinting
  model.update(0.1);
  const afterOneTick = model.modifiers.hearingMultiplier;
  assert.ok(afterOneTick > 1, 'the first tick should already move the modifier');
  assert.ok(afterOneTick < 1.05, `adaptation must be gradual, got ${afterOneTick}`);

  advance(model, 180);
  assert.ok(model.modifiers.hearingMultiplier > 1.2, 'sustained sprinting should noticeably raise hearing');
});

test('hearing sensitivity never exceeds its configured cap', () => {
  const model = new AdaptationModel();
  for (let i = 0; i < 2000; i++) model.recordSprint(0.2); // far more than enough
  advance(model, 600);
  assert.ok(model.modifiers.hearingMultiplier <= LIMITS.maxHearingMultiplier + 1e-9);
});

test('very little sprinting is not enough evidence to adapt', () => {
  const model = new AdaptationModel();
  for (let i = 0; i < LIMITS.minSprintSecondsToAdapt * 10 - 5; i++) model.recordSprint(0.1);
  advance(model, 60);
  assert.equal(model.modifiers.hearingMultiplier, 1, 'below the evidence threshold nothing should change');
});

test('standing still raises the search-duration multiplier within its cap', () => {
  const model = new AdaptationModel();
  for (let i = 0; i < 900; i++) model.recordIdle(0.1, false); // 90s idle
  advance(model, 240);
  assert.ok(model.modifiers.searchDurationMultiplier > 1.2);
  assert.ok(model.modifiers.searchDurationMultiplier <= LIMITS.maxSearchDurationMultiplier + 1e-9);
});

test('reusing the same rooms raises vision slightly, inside its cap', () => {
  const model = new AdaptationModel();
  for (let i = 0; i < 300; i++) model.recordRoomVisit(3);
  advance(model, 300);
  assert.ok(model.modifiers.visionMultiplier > 1.05, 'predictable routes should sharpen the Hunter a little');
  assert.ok(model.modifiers.visionMultiplier <= LIMITS.maxVisionMultiplier + 1e-9);
});

test('frequent terminal use raises terminal attention', () => {
  const model = new AdaptationModel();
  for (let i = 0; i < 10; i++) model.recordInteraction('terminal');
  advance(model, 120);
  assert.ok(model.modifiers.terminalAttention > 1.1);
  assert.ok(model.modifiers.terminalAttention <= 1.5 + 1e-9);
});

test('hotspot weights favour the rooms the player lives in, bounded', () => {
  const model = new AdaptationModel();
  for (let i = 0; i < 80; i++) model.recordRoomVisit(2);
  for (let i = 0; i < 20; i++) model.recordRoomVisit(5);
  advance(model, 240);
  const weights = model.hotspotWeights;
  assert.ok(weights.get(2) > weights.get(5), 'the busiest room must carry the heaviest weight');
  assert.ok(weights.get(2) <= 1 + LIMITS.maxHotspotBias + 1e-9);
});

test('modifiers stay at neutral when the player does nothing', () => {
  const model = new AdaptationModel();
  advance(model, 120);
  assert.equal(model.modifiers.hearingMultiplier, 1);
  assert.equal(model.modifiers.searchDurationMultiplier, 1);
  assert.equal(model.modifiers.visionMultiplier, 1);
});

test('the snapshot is JSON-safe and contains no player positions', () => {
  const model = new AdaptationModel();
  model.recordSprint(3);
  model.recordRoomVisit(1);
  model.recordInteraction('terminal');
  advance(model, 10);
  const snapshot = model.getSnapshot();
  assert.doesNotThrow(() => JSON.stringify(snapshot));
  const serialised = JSON.stringify(snapshot);
  assert.ok(!/"x":|"y":|pixel|position/i.test(serialised), 'adaptation must never store coordinates');
});

test('invalid delta values do not corrupt the model', () => {
  const model = new AdaptationModel();
  model.recordSprint(5);
  const before = model.modifiers.hearingMultiplier;
  model.update(NaN);
  model.update(-1);
  model.update(0);
  assert.equal(model.modifiers.hearingMultiplier, before);
  assert.ok(Number.isFinite(model.elapsedSeconds));
});
