import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generatePlayableFacility } from '../../client/src/game/world/PlayableFacility.js';
import { chooseHunterSpawn, patrolOrderFor, DEFAULT_SPAWN_RULES } from '../../client/src/game/world/HunterSpawn.js';
import { hasLineOfSight, pixelToTile } from '../../client/src/game/world/GridMath.js';

// Phase 7 regression: a run must never start with the Hunter next to the
// player. These tests sweep many seeds rather than checking one lucky layout.

const SEED_COUNT = 60;

function build(seed) {
  const playable = generatePlayableFacility({ seed });
  assert.equal(playable.success, true, `facility generation failed for ${seed}`);
  return playable;
}

test('the Hunter never spawns in the player room or the gated extraction room', () => {
  for (let i = 0; i < SEED_COUNT; i++) {
    const seed = `spawn-room-${i}`;
    const { facility, plan } = build(seed);
    const spawn = chooseHunterSpawn(facility, plan);
    assert.notEqual(spawn.roomIndex, facility.startRoomIndex, `${seed}: Hunter spawned in the player room`);
    assert.notEqual(spawn.roomIndex, plan.extractionRoomIndex, `${seed}: Hunter spawned in the gated room`);
  }
});

test('the Hunter never has a clear line of sight to the player at spawn', () => {
  for (let i = 0; i < SEED_COUNT; i++) {
    const seed = `spawn-los-${i}`;
    const { facility, plan } = build(seed);
    const spawn = chooseHunterSpawn(facility, plan);
    const ts = facility.config.tileSize;
    const los = hasLineOfSight(
      facility.grid,
      pixelToTile(spawn.pixel, ts),
      pixelToTile(facility.startPixel, ts)
    );
    assert.equal(los, false, `${seed}: Hunter can see the player spawn`);
  }
});

test('spawn separation is measured in walking distance, not straight lines', () => {
  let minPath = Infinity;
  for (let i = 0; i < SEED_COUNT; i++) {
    const { facility, plan } = build(`spawn-path-${i}`);
    const spawn = chooseHunterSpawn(facility, plan);
    minPath = Math.min(minPath, spawn.pathDistance);
    assert.ok(
      spawn.straightDistance >= DEFAULT_SPAWN_RULES.minStraightDistancePx * 0.9,
      `spawn-path-${i}: straight distance ${Math.round(spawn.straightDistance)}px is too close`
    );
  }
  assert.ok(minPath >= 20, `the closest spawn over ${SEED_COUNT} seeds was ${minPath} tiles of corridor`);
});

test('a cramped facility relaxes a rule but still avoids line of sight', () => {
  // A tiny map cannot satisfy the distance floor; the function must say so
  // rather than silently returning a bad spawn.
  const playable = build('spawn-cramped');
  const spawn = chooseHunterSpawn(playable.facility, playable.plan, {
    minPathDistanceTiles: 10_000,
    minStraightDistancePx: 10_000,
  });
  assert.equal(spawn.relaxed, 'distance');
  assert.equal(spawn.hasLineOfSight, false);
});

test('spawn selection is deterministic for a seed', () => {
  const a = build('spawn-deterministic');
  const b = build('spawn-deterministic');
  assert.deepEqual(
    chooseHunterSpawn(a.facility, a.plan).pixel,
    chooseHunterSpawn(b.facility, b.plan).pixel
  );
});

test('the patrol starts at the Hunter, not at the player room', () => {
  const waypoints = [
    { x: 0, y: 0 },
    { x: 100, y: 0 },
    { x: 200, y: 0 },
    { x: 300, y: 0 },
  ];
  const ordered = patrolOrderFor(waypoints, { x: 290, y: 0 });
  assert.deepEqual(ordered[0], { x: 300, y: 0 }, 'the nearest waypoint comes first');
  assert.equal(ordered.length, waypoints.length, 'every waypoint is kept');
  assert.deepEqual(patrolOrderFor([], { x: 0, y: 0 }), []);
});

test('a degenerate facility still returns a usable spawn instead of throwing', () => {
  const playable = build('spawn-degenerate');
  const facility = {
    ...playable.facility,
    rooms: [playable.facility.rooms[playable.facility.startRoomIndex]],
  };
  const spawn = chooseHunterSpawn(facility, playable.plan);
  assert.ok(Number.isFinite(spawn.pixel.x) && Number.isFinite(spawn.pixel.y));
  assert.equal(spawn.relaxed, 'no-candidates');
});
