import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  generateFacility,
  validateFacility,
  floodFillReachable,
  DEFAULT_GENERATION_CONFIG,
} from '../../client/src/game/world/FacilityGenerator.js';

const SMALL_CONFIG = {
  widthTiles: 30,
  heightTiles: 20,
  roomCount: 6,
  minRoomSize: 3,
  maxRoomSize: 6,
};

test('same seed produces the same layout', () => {
  const a = generateFacility({ ...SMALL_CONFIG, seed: 'reproduce-me' });
  const b = generateFacility({ ...SMALL_CONFIG, seed: 'reproduce-me' });
  assert.ok(a.success && b.success, 'both generations should succeed');
  assert.deepEqual(Array.from(a.grid.cells), Array.from(b.grid.cells), 'grids should be identical');
  assert.deepEqual(a.rooms, b.rooms, 'room layouts should be identical');
  assert.equal(a.seed, b.seed);
});

test('different seeds can produce different layouts', () => {
  const a = generateFacility({ ...SMALL_CONFIG, seed: 'seed-one' });
  const b = generateFacility({ ...SMALL_CONFIG, seed: 'seed-two' });
  assert.ok(a.success && b.success);
  const identical = Array.from(a.grid.cells).every((v, i) => v === b.grid.cells[i]);
  assert.ok(!identical, 'different seeds should (normally) produce different grids');
});

test('an unspecified seed is still reported for later reproduction', () => {
  const result = generateFacility(SMALL_CONFIG);
  assert.ok(result.success);
  assert.equal(typeof result.seed, 'number');
  const replay = generateFacility({ ...SMALL_CONFIG, seed: result.seed });
  assert.deepEqual(Array.from(replay.grid.cells), Array.from(result.grid.cells));
});

test('rooms remain within map boundaries', () => {
  const result = generateFacility({ ...SMALL_CONFIG, seed: 'bounds-check' });
  assert.ok(result.success);
  for (const room of result.rooms) {
    assert.ok(room.x >= 0 && room.y >= 0, 'room origin within bounds');
    assert.ok(room.x + room.w <= result.config.widthTiles, 'room right edge within bounds');
    assert.ok(room.y + room.h <= result.config.heightTiles, 'room bottom edge within bounds');
  }
});

test('rooms do not overlap unintentionally', () => {
  const result = generateFacility({ ...SMALL_CONFIG, seed: 'overlap-check' });
  assert.ok(result.success);
  const { rooms } = result;
  for (let i = 0; i < rooms.length; i++) {
    for (let j = i + 1; j < rooms.length; j++) {
      const a = rooms[i];
      const b = rooms[j];
      const intersects = a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
      assert.ok(!intersects, `rooms ${i} and ${j} should not overlap`);
    }
  }
});

test('corridors connect intended rooms and all rooms are reachable', () => {
  const result = generateFacility({ ...SMALL_CONFIG, seed: 'reachability-check' });
  assert.ok(result.success);
  const { visited } = floodFillReachable(result.grid, result.startTile.x, result.startTile.y);
  for (const room of result.rooms) {
    const cx = Math.floor(room.x + room.w / 2);
    const cy = Math.floor(room.y + room.h / 2);
    assert.ok(visited[cy * result.grid.width + cx], 'every room center should be reachable from the start');
  }
});

test('starting position is valid and walkable', () => {
  const result = generateFacility({ ...SMALL_CONFIG, seed: 'start-check' });
  assert.ok(result.success);
  assert.ok(result.grid.isFloor(result.startTile.x, result.startTile.y), 'start tile should be floor');
  assert.ok(
    result.startPixel.x >= 0 && result.startPixel.y >= 0,
    'start pixel position should be non-negative'
  );
});

test('generated maps pass connectivity validation', () => {
  const result = generateFacility({ ...SMALL_CONFIG, seed: 'validation-check' });
  assert.ok(result.success);
  const validation = validateFacility(result.grid, result.startTile, result.rooms);
  assert.ok(validation.valid, validation.reason);
});

test('map boundary is fully enclosed by walls', () => {
  const result = generateFacility({ ...SMALL_CONFIG, seed: 'boundary-check' });
  assert.ok(result.success);
  const { grid } = result;
  for (let x = 0; x < grid.width; x++) {
    assert.ok(!grid.isFloor(x, 0), 'top boundary row should be wall');
    assert.ok(!grid.isFloor(x, grid.height - 1), 'bottom boundary row should be wall');
  }
  for (let y = 0; y < grid.height; y++) {
    assert.ok(!grid.isFloor(0, y), 'left boundary column should be wall');
    assert.ok(!grid.isFloor(grid.width - 1, y), 'right boundary column should be wall');
  }
});

test('generation fails safely after the retry limit instead of returning an invalid map', () => {
  // Impossible configuration: rooms far larger than the map, with a high
  // required count, forces every attempt to fall short of the acceptable
  // room count, so generation must report failure rather than fabricate
  // a map.
  const result = generateFacility({
    widthTiles: 10,
    heightTiles: 10,
    roomCount: 20,
    minRoomSize: 8,
    maxRoomSize: 9,
    maxRetries: 5,
    seed: 'impossible-config',
  });
  assert.equal(result.success, false);
  assert.equal(result.attempts, 5);
  assert.equal(typeof result.reason, 'string');
  assert.ok(result.reason.length > 0);
});

test('default config produces a valid facility (sanity check on shipped defaults)', () => {
  const result = generateFacility({ seed: 'defaults-sanity' });
  assert.ok(result.success);
  assert.ok(result.rooms.length >= Math.ceil(DEFAULT_GENERATION_CONFIG.roomCount * 0.7));
});
