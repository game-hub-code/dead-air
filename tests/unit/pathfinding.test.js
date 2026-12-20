import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Grid, TILE_WALL, TILE_FLOOR } from '../../client/src/game/world/FacilityGenerator.js';
import { findPath, nearestWalkableTile, isDirectlyWalkable } from '../../client/src/game/ai/Pathfinding.js';

/** Builds a grid from ASCII rows: '#' wall, '.' floor. */
function gridFromRows(rows) {
  const grid = new Grid(rows[0].length, rows.length, TILE_WALL);
  rows.forEach((row, y) => {
    [...row].forEach((ch, x) => {
      if (ch === '.') grid.set(x, y, TILE_FLOOR);
    });
  });
  return grid;
}

test('a straight corridor produces a direct path', () => {
  const grid = gridFromRows([
    '##########',
    '#........#',
    '##########',
  ]);
  const result = findPath(grid, { x: 1, y: 1 }, { x: 8, y: 1 });
  assert.equal(result.found, true);
  assert.equal(result.path.length, 7, 'seven steps from x=1 to x=8');
  assert.deepEqual(result.path[result.path.length - 1], { x: 8, y: 1 });
});

test('the path routes around a wall instead of through it', () => {
  // A wall column splits the room; the only way through is along the bottom row.
  const grid = gridFromRows([
    '##########',
    '#....#...#',
    '#....#...#',
    '#....#...#',
    '#........#',
    '##########',
  ]);
  const result = findPath(grid, { x: 1, y: 1 }, { x: 7, y: 1 });
  assert.equal(result.found, true);
  for (const tile of result.path) {
    assert.ok(grid.isFloor(tile.x, tile.y), `path tile ${tile.x},${tile.y} must be floor`);
  }
  // Straight-line Manhattan distance is 6; going around the wall costs 12.
  assert.equal(result.path.length, 12, 'the path must detour around the wall');
});

test('a sealed-off goal is reported as unreachable rather than faked', () => {
  const grid = gridFromRows([
    '#######',
    '#..#..#',
    '#..#..#',
    '#######',
  ]);
  const result = findPath(grid, { x: 1, y: 1 }, { x: 5, y: 1 });
  assert.equal(result.found, false);
  assert.equal(result.path.length, 0);
  assert.ok(result.reason);
});

test('a closed door blocks the route and opening it clears the route', () => {
  const grid = gridFromRows([
    '#########',
    '#...#...#',
    '#...#...#',
    '#########',
  ]);
  // Only opening between the two halves is at (4,2)? No: the wall column at x=4
  // is solid, so first carve a doorway and then treat it as a closed door.
  grid.set(4, 1, TILE_FLOOR);

  const closed = new Set(['4,1']);
  const blockedPath = findPath(grid, { x: 1, y: 1 }, { x: 7, y: 1 }, { blockedTiles: closed });
  assert.equal(blockedPath.found, false, 'a closed door must make the doorway impassable');

  const openedPath = findPath(grid, { x: 1, y: 1 }, { x: 7, y: 1 }, { blockedTiles: new Set() });
  assert.equal(openedPath.found, true);
  assert.ok(openedPath.path.some((t) => t.x === 4 && t.y === 1), 'the route goes through the opened doorway');
});

test('a goal inside a wall resolves to the nearest walkable tile', () => {
  const grid = gridFromRows([
    '#####',
    '#...#',
    '#.#.#',
    '#...#',
    '#####',
  ]);
  const nearest = nearestWalkableTile(grid, { x: 2, y: 2 });
  assert.ok(nearest);
  assert.ok(grid.isFloor(nearest.x, nearest.y));
  assert.ok(Math.abs(nearest.x - 2) + Math.abs(nearest.y - 2) === 1, 'the nearest walkable tile is one step away');
});

test('the search limit stops an impossible request instead of hanging', () => {
  const grid = gridFromRows([
    '##########',
    '#........#',
    '#........#',
    '#........#',
    '#........#',
    '##########',
  ]);
  const result = findPath(grid, { x: 1, y: 1 }, { x: 8, y: 4 }, { maxNodes: 3 });
  assert.equal(result.found, false);
  assert.equal(result.reason, 'search limit reached');
});

test('isDirectlyWalkable is true down an open corridor and false through a wall', () => {
  const grid = gridFromRows([
    '##########',
    '#....#...#',
    '##########',
  ]);
  assert.equal(isDirectlyWalkable(grid, { x: 1, y: 1 }, { x: 4, y: 1 }), true);
  assert.equal(isDirectlyWalkable(grid, { x: 1, y: 1 }, { x: 8, y: 1 }), false);
});

test('pathfinding is deterministic for the same request', () => {
  const grid = gridFromRows([
    '###########',
    '#.........#',
    '#..#####..#',
    '#.........#',
    '#..#####..#',
    '#.........#',
    '###########',
  ]);
  const a = findPath(grid, { x: 1, y: 1 }, { x: 9, y: 5 });
  const b = findPath(grid, { x: 1, y: 1 }, { x: 9, y: 5 });
  assert.deepEqual(a.path, b.path);
});
