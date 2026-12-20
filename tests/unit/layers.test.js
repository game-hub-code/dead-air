import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LAYERS } from '../../shared/constants/layers.js';

// Regression guard for the Phase 7 corner-visibility bug: a fragment or
// terminal in an unlit corner was drawn under the darkness layer and became
// invisible. The depth contract is now one table, so the ordering can be
// asserted instead of trusted.
test('interactables and the player draw above the atmosphere darkness layer', () => {
  assert.ok(LAYERS.INTERACTABLE > LAYERS.DARKNESS);
  assert.ok(LAYERS.INTERACTABLE_LABEL > LAYERS.INTERACTABLE);
  assert.ok(LAYERS.PLAYER > LAYERS.INTERACTABLE, 'the player must not hide behind a terminal');
});

test('the darkness layer sits above the ground and the Hunter', () => {
  assert.ok(LAYERS.DARKNESS > LAYERS.HUNTER);
  assert.ok(LAYERS.DARKNESS > LAYERS.GROUND);
});

test('the HUD stays above every world layer', () => {
  const world = [LAYERS.GROUND, LAYERS.HUNTER, LAYERS.DARKNESS, LAYERS.DANGER, LAYERS.ANOMALY, LAYERS.INTERACTABLE, LAYERS.INTERACTABLE_LABEL, LAYERS.PLAYER];
  for (const depth of world) assert.ok(LAYERS.HUD > depth, `HUD must be above depth ${depth}`);
});

test('the danger vignette and anomaly sit below interactables, so they never hide one', () => {
  assert.ok(LAYERS.DANGER < LAYERS.INTERACTABLE);
  assert.ok(LAYERS.ANOMALY < LAYERS.INTERACTABLE);
});
