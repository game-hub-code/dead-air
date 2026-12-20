import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generatePlayableFacility } from '../../client/src/game/world/PlayableFacility.js';
import { DEFAULT_GENERATION_CONFIG } from '../../client/src/game/world/FacilityGenerator.js';
import { INTERACTABLE_TYPE } from '../../shared/constants/gameplay.js';

test('a playable facility is generated in one call', () => {
  const result = generatePlayableFacility({ seed: 'playable-1' });
  assert.equal(result.success, true, result.reason);
  assert.equal(result.placementAttempts, 1);
  assert.ok(result.facility.success);
  assert.ok(result.plan.success);
  assert.equal(typeof result.seed, 'number');
});

test('the same seed produces the same facility and the same object placement', () => {
  const a = generatePlayableFacility({ seed: 'playable-repro' });
  const b = generatePlayableFacility({ seed: 'playable-repro' });
  assert.deepEqual(a.plan.interactables, b.plan.interactables);
  assert.deepEqual(Array.from(a.facility.grid.cells), Array.from(b.facility.grid.cells));
});

test('an objective count passed in is honoured end to end', () => {
  const result = generatePlayableFacility({ seed: 'playable-count', objectives: { requiredFragments: 5, totalFragments: 5 } });
  assert.equal(result.success, true, result.reason);
  const fragments = result.plan.interactables.filter((o) => o.type === INTERACTABLE_TYPE.FRAGMENT);
  assert.equal(fragments.length, 5);
  assert.equal(result.objectiveConfig.requiredFragments, 5);
});

test('an impossible map reports failure instead of returning a broken run', () => {
  const result = generatePlayableFacility({
    seed: 'impossible',
    widthTiles: 10,
    heightTiles: 10,
    roomCount: 20,
    minRoomSize: 8,
    maxRoomSize: 9,
    maxRetries: 2,
    maxPlacementAttempts: 2,
  });
  assert.equal(result.success, false);
  assert.match(result.reason, /facility generation failed|objective placement failed/);
  assert.equal(result.placementAttempts, 2);
});

test('the shipped defaults are a valid generation config', () => {
  assert.ok(DEFAULT_GENERATION_CONFIG.roomCount >= 8);
});
