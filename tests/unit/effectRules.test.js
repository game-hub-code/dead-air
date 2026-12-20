import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Grid, TILE_WALL, TILE_FLOOR } from '../../client/src/game/world/FacilityGenerator.js';
import {
  computeThrowTarget,
  computeFirewallTiles,
  firewallBlockKeys,
  Decoy,
} from '../../client/src/game/equipment/EffectRules.js';
import { ABILITY_DEFS, ABILITY_ID } from '../../shared/constants/equipment.js';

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

const ROOM = gridFromRows([
  '##############',
  '#............#',
  '#............#',
  '#............#',
  '##############',
]);

// ------------------------------------------------------------------ throwing

test('a thrown device lands inside its range, in front of the player', () => {
  const target = computeThrowTarget(px(2, 2), 0, 3 * TILE, ROOM, TILE);
  assert.ok(target.tile.x > 2, 'the landing tile is ahead of the player');
  const distance = Math.hypot(target.pixel.x - px(2, 2).x, target.pixel.y - px(2, 2).y);
  assert.ok(distance <= 3 * TILE + 1, `landing distance ${distance} must stay inside the throw range`);
});

test('a throw into a wall stops at the last walkable tile', () => {
  const target = computeThrowTarget(px(10, 2), 0, 5 * TILE, ROOM, TILE);
  assert.equal(target.tile.x, 12, 'the device stops at the last floor tile before the wall');
});

test('a thrown device never lands on a closed door', () => {
  const target = computeThrowTarget(px(2, 2), 0, 5 * TILE, ROOM, TILE, new Set(['5,2']));
  assert.ok(target.tile.x < 5, `landing tile ${target.tile.x} must be before the closed door`);
});

// ----------------------------------------------------------------- firewall

test('a firewall covers walkable tiles in front of the player', () => {
  const tiles = computeFirewallTiles(px(6, 2), 0, { grid: ROOM, tileSize: TILE, spanTiles: 2, deployDistance: 40 });
  assert.ok(tiles.length >= 1);
  for (const tile of tiles) {
    assert.ok(ROOM.isFloor(tile.x, tile.y), 'barrier tiles must be walkable floor');
    assert.ok(tile.x > 6, 'the barrier sits in front of the player, not on top of them');
  }
});

test('a firewall never lands inside a wall', () => {
  const tiles = computeFirewallTiles(px(12, 2), 0, { grid: ROOM, tileSize: TILE, spanTiles: 2, deployDistance: 40 });
  for (const tile of tiles) {
    assert.ok(ROOM.isFloor(tile.x, tile.y));
  }
});

test('firewall block keys expose live tiles only', () => {
  const walls = [
    { tiles: [{ x: 3, y: 3 }, { x: 3, y: 4 }], expired: false },
    { tiles: [{ x: 9, y: 9 }], expired: true },
  ];
  const keys = firewallBlockKeys(walls);
  assert.equal(keys.size, 2);
  assert.ok(keys.has('3,3'));
  assert.ok(!keys.has('9,9'), 'an expired barrier must stop blocking');
});

test('the firewall configuration can never trap the player', () => {
  const def = ABILITY_DEFS[ABILITY_ID.FIREWALL];
  assert.equal(def.blocksPlayer, false, 'the barrier must not block the player');
  assert.equal(def.blocksHunter, true);
  assert.ok(def.durationSeconds > 0 && def.durationSeconds <= 15, 'and it must expire');
});

// -------------------------------------------------------------------- decoy

function makeDecoy(overrides = {}) {
  let seed = 0.3;
  const rng = () => {
    seed = (seed * 9301 + 49297) % 233280;
    return seed / 233280;
  };
  return new Decoy({
    pixel: px(6, 2),
    lifetimeSeconds: 10,
    noiseIntervalSeconds: 0.7,
    noiseStrength: 0.75,
    identifyRadius: 56,
    wanderRadius: 72,
    rng,
    ...overrides,
  });
}

test('a decoy emits noise on an interval, not every frame', () => {
  const decoy = makeDecoy();
  let events = 0;
  for (let i = 0; i < 10; i++) events += decoy.update(1 / 60).noiseEvents.length; // 10 frames
  assert.equal(events, 0, 'no footstep within the first tenth of a second');

  for (let i = 0; i < 60; i++) events += decoy.update(1 / 60).noiseEvents.length; // ~1 second
  assert.ok(events >= 1 && events <= 3, `expected one or two footsteps in a second, got ${events}`);
});

test('a decoy drifts, so it reads as movement rather than a static dot', () => {
  const decoy = makeDecoy();
  const start = { ...decoy.position };
  for (let i = 0; i < 60; i++) decoy.update(0.05);
  const moved = Math.hypot(decoy.position.x - start.x, decoy.position.y - start.y);
  assert.ok(moved > 5, `the decoy should move, moved ${moved.toFixed(1)}px`);
  assert.ok(moved < 200, 'but it must stay near where it was deployed');
});

test('a decoy expires after its lifetime', () => {
  const decoy = makeDecoy({ lifetimeSeconds: 1 });
  let expired = false;
  for (let i = 0; i < 30 && !expired; i++) expired = decoy.update(0.1).expired;
  assert.equal(expired, true);
  const after = decoy.update(0.1);
  assert.equal(after.noiseEvents.length, 0, 'an expired decoy makes no noise');
});

test('the Hunter can identify a decoy by getting close to it', () => {
  const decoy = makeDecoy();
  const far = decoy.update(0.1, { hunterPixel: { x: decoy.position.x + 300, y: decoy.position.y } });
  assert.equal(far.identified, false);

  const near = decoy.update(0.1, { hunterPixel: { x: decoy.position.x + 20, y: decoy.position.y } });
  assert.equal(near.identified, true);
  assert.equal(near.expired, true, 'an identified decoy is dispelled');
});

test('decoy noise carries a source tag so the scene can tell it apart from the player', () => {
  const decoy = makeDecoy();
  let event = null;
  for (let i = 0; i < 100 && !event; i++) {
    const out = decoy.update(0.05);
    if (out.noiseEvents.length) event = out.noiseEvents[0];
  }
  assert.ok(event);
  assert.equal(event.source, 'decoy');
  assert.ok(event.strength > 0 && event.strength < 1, 'a decoy is quieter than a real sprint');
});
