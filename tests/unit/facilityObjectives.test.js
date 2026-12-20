import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateFacility, floodFillReachable, DEFAULT_GENERATION_CONFIG } from '../../client/src/game/world/FacilityGenerator.js';
import { planObjectives, findRoomDoorways } from '../../client/src/game/world/FacilityObjectives.js';
import { DEFAULT_OBJECTIVE_CONFIG, INTERACTABLE_TYPE } from '../../shared/constants/gameplay.js';

/** Generates a facility and plans its objectives in one step. */
function build(seed, options = {}) {
  const facility = generateFacility({ ...DEFAULT_GENERATION_CONFIG, seed });
  assert.equal(facility.success, true, `facility generation failed for seed ${seed}`);
  const plan = planObjectives(facility, options);
  return { facility, plan };
}

const SEEDS = [1, 2, 3, 7, 42, 99, 1234, 77777, 'dead-air', 'phase-four'];

test('objectives are placed successfully for a range of seeds', () => {
  for (const seed of SEEDS) {
    const { plan } = build(seed);
    assert.equal(plan.success, true, `placement failed for seed ${seed}: ${plan.reason}`);
    assert.ok(plan.interactables.length > 0);
    assert.ok(plan.doors.length >= 1, 'there must be at least one security door');
  }
});

test('every placed object sits on a walkable, reachable tile', () => {
  for (const seed of SEEDS) {
    const { facility, plan } = build(seed);
    const { grid, startTile } = facility;
    const { visited } = floodFillReachable(grid, startTile.x, startTile.y);
    for (const obj of plan.interactables) {
      assert.ok(grid.isFloor(obj.tile.x, obj.tile.y), `${obj.id} is on a wall tile (seed ${seed})`);
      assert.ok(
        visited[obj.tile.y * grid.width + obj.tile.x],
        `${obj.id} is unreachable from the start (seed ${seed})`
      );
    }
    for (const door of plan.doors) {
      for (const tile of door.tiles) {
        assert.ok(grid.isFloor(tile.x, tile.y), `${door.id} covers a wall tile (seed ${seed})`);
      }
    }
  }
});

test('no two objects share a tile', () => {
  for (const seed of SEEDS) {
    const { plan } = build(seed);
    const seen = new Set();
    for (const obj of plan.interactables) {
      const key = `${obj.tile.x},${obj.tile.y}`;
      assert.ok(!seen.has(key), `two objects placed on tile ${key} (seed ${seed})`);
      seen.add(key);
    }
  }
});

test('nothing is placed in the starting room, so exploration is not trivialised', () => {
  for (const seed of SEEDS) {
    const { plan } = build(seed);
    for (const obj of plan.interactables) {
      assert.notEqual(obj.roomIndex, plan.startRoomIndex, `${obj.id} was placed in the start room (seed ${seed})`);
    }
  }
});

test('the extraction terminal sits in the extraction room, away from the start', () => {
  for (const seed of SEEDS) {
    const { plan, facility } = build(seed);
    const terminal = plan.interactables.find((o) => o.type === INTERACTABLE_TYPE.EXTRACTION);
    assert.ok(terminal, 'an extraction terminal must exist');
    assert.equal(terminal.roomIndex, plan.extractionRoomIndex);
    assert.notEqual(plan.extractionRoomIndex, plan.startRoomIndex);
    const room = facility.rooms[plan.extractionRoomIndex];
    assert.ok(terminal.tile.x >= room.x && terminal.tile.x < room.x + room.w);
    assert.ok(terminal.tile.y >= room.y && terminal.tile.y < room.y + room.h);
  }
});

test('fragments and the access panel are outside the gated extraction room', () => {
  for (const seed of SEEDS) {
    const { plan } = build(seed);
    for (const obj of plan.interactables) {
      if (obj.type === INTERACTABLE_TYPE.EXTRACTION) continue;
      assert.notEqual(
        obj.roomIndex,
        plan.extractionRoomIndex,
        `${obj.id} would require the door to be open before it can be collected (seed ${seed})`
      );
    }
  }
});

test('the extraction room is fully gated: its only openings are doorways covered by doors', () => {
  for (const seed of SEEDS) {
    const { facility, plan } = build(seed);
    const room = facility.rooms[plan.extractionRoomIndex];
    const doorways = findRoomDoorways(facility.grid, room);
    assert.ok(doorways.length >= 1, 'the extraction room must have at least one doorway');
    assert.equal(
      plan.doors.length,
      doorways.length,
      `every doorway into the extraction room needs a door (seed ${seed})`
    );

    // With the closed doors treated as walls, the extraction room must be
    // sealed off — proving the gate cannot be walked around.
    const doorTiles = new Set(plan.doors.flatMap((d) => d.tiles.map((t) => `${t.x},${t.y}`)));
    const { grid, startTile } = facility;
    const visited = new Uint8Array(grid.width * grid.height);
    const stack = [[startTile.x, startTile.y]];
    visited[startTile.y * grid.width + startTile.x] = 1;
    while (stack.length) {
      const [x, y] = stack.pop();
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const nx = x + dx;
        const ny = y + dy;
        if (!grid.isFloor(nx, ny)) continue;
        if (doorTiles.has(`${nx},${ny}`)) continue;
        const idx = ny * grid.width + nx;
        if (visited[idx]) continue;
        visited[idx] = 1;
        stack.push([nx, ny]);
      }
    }
    const terminal = plan.interactables.find((o) => o.type === INTERACTABLE_TYPE.EXTRACTION);
    assert.equal(
      visited[terminal.tile.y * grid.width + terminal.tile.x],
      0,
      `the extraction terminal must not be reachable while the doors are closed (seed ${seed})`
    );
  }
});

test('placement is reproducible from the map seed', () => {
  const a = build(4242);
  const b = build(4242);
  assert.deepEqual(a.plan.interactables, b.plan.interactables, 'same seed must place the same objects');
  assert.deepEqual(a.plan.doors, b.plan.doors);
});

test('different seeds place objectives differently', () => {
  const a = build(11);
  const b = build(12);
  const key = (plan) => plan.interactables.map((o) => `${o.type}@${o.tile.x},${o.tile.y}`).join('|');
  assert.notEqual(key(a.plan), key(b.plan), 'different seeds should not produce an identical plan');
});

test('the objective count is configurable and the placement follows it', () => {
  const two = build('configurable-two', { requiredFragments: 2, totalFragments: 2 });
  const twoFragments = two.plan.interactables.filter((o) => o.type === INTERACTABLE_TYPE.FRAGMENT);
  assert.equal(twoFragments.length, 2);

  const five = build('configurable-five', { requiredFragments: 5, totalFragments: 6 });
  const fiveFragments = five.plan.interactables.filter((o) => o.type === INTERACTABLE_TYPE.FRAGMENT);
  assert.equal(fiveFragments.length, 6);
  assert.equal(five.plan.requiredFragments, 5);
});

test('the door threshold never exceeds the required fragment count', () => {
  const { plan } = build('threshold-check', { requiredFragments: 1, totalFragments: 2, doorFragmentThreshold: 2 });
  for (const door of plan.doors) {
    assert.ok(
      door.rule.minFragments <= 1,
      'a door must never ask for more fragments than the objective itself requires'
    );
  }
});

test('placement does not depend on the number of rooms in the map', () => {
  const small = generateFacility({ ...DEFAULT_GENERATION_CONFIG, seed: 'rooms-small', roomCount: 6 });
  const large = generateFacility({ ...DEFAULT_GENERATION_CONFIG, seed: 'rooms-large', roomCount: 14 });
  assert.equal(small.success, true);
  assert.equal(large.success, true);
  const smallPlan = planObjectives(small, DEFAULT_OBJECTIVE_CONFIG);
  const largePlan = planObjectives(large, DEFAULT_OBJECTIVE_CONFIG);
  assert.equal(smallPlan.success, true, smallPlan.reason);
  assert.equal(largePlan.success, true, largePlan.reason);
  assert.equal(smallPlan.interactables.filter((o) => o.type === INTERACTABLE_TYPE.FRAGMENT).length, DEFAULT_OBJECTIVE_CONFIG.totalFragments);
});
