import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Grid, TILE_WALL, TILE_FLOOR } from '../../client/src/game/world/FacilityGenerator.js';
import { computePerception, evaluateNoise, makeNoiseEvent, isWithinPerceptionEnvelope } from '../../client/src/game/ai/Perception.js';
import { HUNTER_CONFIG, NOISE_EVENT, NOISE_STRENGTH } from '../../shared/constants/hunter.js';

const TILE = 32;
const px = (x, y) => ({ x: (x + 0.5) * TILE, y: (y + 0.5) * TILE });

function gridFromRows(rows) {
  const grid = new Grid(rows[0].length, rows.length, TILE_WALL);
  rows.forEach((row, y) => {
    [...row].forEach((ch, x) => {
      if (ch === '.') grid.set(x, y, TILE_FLOOR);
    });
  });
  return grid;
}

const OPEN_ROOM = gridFromRows([
  '##############',
  '#............#',
  '#............#',
  '#............#',
  '##############',
]);

// ---------------------------------------------------------------- vision

test('the player is visible inside range, inside the field of view, with a clear line', () => {
  const result = computePerception({
    hunterPixel: px(2, 2),
    facingAngle: 0, // facing +x
    playerPixel: px(5, 2),
    grid: OPEN_ROOM,
    tileSize: TILE,
  });
  assert.equal(result.visible, true);
  assert.equal(result.reason, 'visible');
  assert.ok(result.distance > 0);
});

test('the player is not visible beyond the vision radius', () => {
  const result = computePerception({
    hunterPixel: px(1, 1),
    facingAngle: 0,
    playerPixel: px(1 + Math.ceil(HUNTER_CONFIG.visionRadius / TILE) + 1, 1),
    grid: OPEN_ROOM,
    tileSize: TILE,
  });
  assert.equal(result.visible, false);
  assert.equal(result.reason, 'out-of-range');
});

test('the player behind the Hunter is not visible', () => {
  const result = computePerception({
    hunterPixel: px(6, 2),
    facingAngle: 0, // looking +x, player is at -x
    playerPixel: px(3, 2),
    grid: OPEN_ROOM,
    tileSize: TILE,
  });
  assert.equal(result.visible, false);
  assert.equal(result.reason, 'outside-fov');
});

test('a wall between the Hunter and the player blocks vision', () => {
  const grid = gridFromRows([
    '##############',
    '#.....#......#',
    '#.....#......#',
    '##############',
  ]);
  const result = computePerception({
    hunterPixel: px(2, 1),
    facingAngle: 0,
    playerPixel: px(9, 1),
    grid,
    tileSize: TILE,
  });
  assert.equal(result.visible, false);
  assert.equal(result.reason, 'blocked');
  assert.equal(result.losClear, false);
});

test('a closed door blocks vision and an open one does not', () => {
  const grid = gridFromRows([
    '##############',
    '#............#',
    '##############',
  ]);
  const blockedTiles = new Set(['6,1']);
  const closed = computePerception({
    hunterPixel: px(2, 1),
    facingAngle: 0,
    playerPixel: px(9, 1),
    grid,
    blockedTiles,
    tileSize: TILE,
  });
  assert.equal(closed.visible, false, 'a closed door must block sight');

  const opened = computePerception({
    hunterPixel: px(2, 1),
    facingAngle: 0,
    playerPixel: px(9, 1),
    grid,
    blockedTiles: new Set(),
    tileSize: TILE,
  });
  assert.equal(opened.visible, true);
});

test('a player right next to the Hunter is felt even outside the field of view', () => {
  const result = computePerception({
    hunterPixel: px(6, 2),
    facingAngle: 0,
    playerPixel: { x: px(6, 2).x - 20, y: px(6, 2).y }, // 20px behind, inside closeSenseRadius
    grid: OPEN_ROOM,
    tileSize: TILE,
  });
  assert.equal(result.visible, true);
  assert.equal(result.inFov, true);
});

test('the vision multiplier widens the radius but stays inside its cap', () => {
  const far = px(2 + Math.ceil(HUNTER_CONFIG.visionRadius / TILE), 2);
  const base = computePerception({ hunterPixel: px(2, 2), facingAngle: 0, playerPixel: far, grid: OPEN_ROOM, tileSize: TILE });
  const widened = computePerception({
    hunterPixel: px(2, 2),
    facingAngle: 0,
    playerPixel: far,
    grid: OPEN_ROOM,
    tileSize: TILE,
    visionMultiplier: 1.15,
  });
  assert.equal(base.visible, false);
  assert.equal(widened.visible, true);
});

// ---------------------------------------------------------------- hearing

test('a sprint step close by is heard', () => {
  const event = makeNoiseEvent(NOISE_EVENT.SPRINT_STEP, px(4, 2));
  const result = evaluateNoise({ event, hunterPixel: px(2, 2), grid: OPEN_ROOM, tileSize: TILE });
  assert.equal(result.heard, true);
  assert.ok(result.effectiveStrength > HUNTER_CONFIG.hearingMinStrength);
});

test('a walking step far away is not heard', () => {
  const event = makeNoiseEvent(NOISE_EVENT.WALK_STEP, px(12, 2));
  const result = evaluateNoise({ event, hunterPixel: px(1, 2), grid: OPEN_ROOM, tileSize: TILE });
  assert.equal(result.heard, false);
});

test('walls attenuate a sound below the hearing threshold', () => {
  const grid = gridFromRows([
    '##############',
    '#.....#......#',
    '#.....#......#',
    '##############',
  ]);
  const event = makeNoiseEvent(NOISE_EVENT.SPRINT_STEP, px(9, 1));
  const open = evaluateNoise({ event, hunterPixel: px(2, 1), grid, tileSize: TILE, config: { ...HUNTER_CONFIG } });
  // The wall column at x=6 sits between them, so strength drops by the
  // attenuation factor per wall crossed.
  assert.ok(open.walls >= 1, 'the line crosses at least one wall');
  assert.ok(open.effectiveStrength < event.strength, 'a wall must reduce the effective strength');
});

test('a heard sound yields an approximate position, not the exact source', () => {
  const event = makeNoiseEvent(NOISE_EVENT.SPRINT_STEP, px(4, 2));
  let seed = 0.42;
  const rng = () => {
    seed = (seed * 9301 + 49297) % 233280;
    return seed / 233280;
  };
  const result = evaluateNoise({ event, hunterPixel: px(2, 2), grid: OPEN_ROOM, tileSize: TILE, rng });
  assert.equal(result.heard, true);
  const error = Math.hypot(result.position.x - event.pixel.x, result.position.y - event.pixel.y);
  assert.ok(error <= HUNTER_CONFIG.noisePositionError + 1e-6, `position error ${error} must stay inside the configured radius`);
  assert.ok(error > 0, 'the reported position should carry some uncertainty');
});

test('a louder adapted Hunter hears further, but the multiplier is the only lever', () => {
  // Six tiles away (192px): beyond a normal Hunter's hearing for a walk step
  // (420 * 0.4 = 168px) but inside an adapted one's (420 * 0.4 * 1.45 = 243px).
  const event = makeNoiseEvent(NOISE_EVENT.WALK_STEP, px(7, 2));
  const normal = evaluateNoise({ event, hunterPixel: px(1, 2), grid: OPEN_ROOM, tileSize: TILE, hearingMultiplier: 1 });
  const attentive = evaluateNoise({ event, hunterPixel: px(1, 2), grid: OPEN_ROOM, tileSize: TILE, hearingMultiplier: 1.45 });
  assert.equal(normal.heard, false);
  assert.equal(attentive.heard, true);
});

test('noise strengths differ per action', () => {
  assert.ok(NOISE_STRENGTH[NOISE_EVENT.SPRINT_STEP] > NOISE_STRENGTH[NOISE_EVENT.WALK_STEP]);
  assert.ok(NOISE_STRENGTH[NOISE_EVENT.EXTRACTION] > NOISE_STRENGTH[NOISE_EVENT.INTERACT]);
  assert.equal(makeNoiseEvent(NOISE_EVENT.INTERACT, px(1, 1)).strength, NOISE_STRENGTH[NOISE_EVENT.INTERACT]);
});

test('the perception envelope rejects far-away players cheaply', () => {
  assert.equal(isWithinPerceptionEnvelope(px(1, 1), px(3, 1)), true);
  assert.equal(isWithinPerceptionEnvelope(px(1, 1), { x: 5000, y: 5000 }), false);
});
