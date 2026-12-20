// Tile-grid maths shared by the interaction layer and the Hunter AI:
// pixel/tile conversion, line of sight, and wall counting for sound.
// Pure, no Phaser.

/** Converts a pixel position to the tile it sits on. */
export function pixelToTile(pixel, tileSize) {
  return { x: Math.floor(pixel.x / tileSize), y: Math.floor(pixel.y / tileSize) };
}

/** Centre of a tile in pixels. */
export function tileCenter(tile, tileSize) {
  return { x: (tile.x + 0.5) * tileSize, y: (tile.y + 0.5) * tileSize };
}

export function tileDistance(a, b) {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

/**
 * Bresenham line of sight between two tiles. Intermediate tiles must be
 * floor, and any tile in `blockedTiles` (closed doors) blocks sight. The two
 * endpoints are never treated as blockers.
 */
export function hasLineOfSight(grid, from, to, blockedTiles = new Set()) {
  let x0 = from.x;
  let y0 = from.y;
  const x1 = to.x;
  const y1 = to.y;
  const dx = Math.abs(x1 - x0);
  const dy = Math.abs(y1 - y0);
  const sx = x0 < x1 ? 1 : -1;
  const sy = y0 < y1 ? 1 : -1;
  let err = dx - dy;

  let guard = 0;
  const guardLimit = grid.width + grid.height + 4;

  while (guard++ < guardLimit) {
    if (x0 === x1 && y0 === y1) return true;
    const e2 = 2 * err;
    if (e2 > -dy) {
      err -= dy;
      x0 += sx;
    }
    if (e2 < dx) {
      err += dx;
      y0 += sy;
    }
    if (x0 === x1 && y0 === y1) return true;
    if (!grid.isFloor(x0, y0)) return false;
    if (blockedTiles.has(`${x0},${y0}`)) return false;
  }
  return false;
}

/**
 * Counts how many wall tiles a straight line between two tiles passes
 * through (endpoints excluded). Used to attenuate sound: a shout through
 * three walls should not carry like one down an open corridor.
 */
export function countWallCrossings(grid, from, to, blockedTiles = new Set()) {
  let x0 = from.x;
  let y0 = from.y;
  const x1 = to.x;
  const y1 = to.y;
  const dx = Math.abs(x1 - x0);
  const dy = Math.abs(y1 - y0);
  const sx = x0 < x1 ? 1 : -1;
  const sy = y0 < y1 ? 1 : -1;
  let err = dx - dy;
  let walls = 0;

  let guard = 0;
  const guardLimit = grid.width + grid.height + 4;

  while (guard++ < guardLimit) {
    if (x0 === x1 && y0 === y1) break;
    const e2 = 2 * err;
    if (e2 > -dy) {
      err -= dy;
      x0 += sx;
    }
    if (e2 < dx) {
      err += dx;
      y0 += sy;
    }
    if (x0 === x1 && y0 === y1) break;
    if (!grid.isFloor(x0, y0) || blockedTiles.has(`${x0},${y0}`)) walls++;
  }
  return walls;
}

/** True when a tile can be walked on: floor and not behind a closed door. */
export function isTileWalkable(grid, x, y, blockedTiles = new Set()) {
  return grid.isFloor(x, y) && !blockedTiles.has(`${x},${y}`);
}

/** 4-directional neighbours of a tile. */
export function neighbors4(x, y) {
  return [
    { x: x + 1, y },
    { x: x - 1, y },
    { x, y: y + 1 },
    { x, y: y - 1 },
  ];
}

/** Angle in radians from one pixel position to another. */
export function angleTo(from, to) {
  return Math.atan2(to.y - from.y, to.x - from.x);
}

/** Smallest signed difference between two angles, in radians. */
export function angleDelta(a, b) {
  let d = a - b;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return d;
}

/**
 * BFS walking distance (in tiles) from a start tile to every reachable tile.
 * Used for spawn selection: straight-line distance lies about how far away
 * something actually is in a corridor maze.
 *
 * @returns {Int32Array} distances indexed like Grid.cells, -1 when unreachable
 */
export function bfsDistances(grid, startTile, blockedTiles = new Set()) {
  const distances = new Int32Array(grid.width * grid.height).fill(-1);
  if (!grid.isFloor(startTile.x, startTile.y)) return distances;

  const startIndex = startTile.y * grid.width + startTile.x;
  distances[startIndex] = 0;
  const queue = [startTile];
  let head = 0;

  while (head < queue.length) {
    const current = queue[head++];
    const currentDistance = distances[current.y * grid.width + current.x];
    for (const next of neighbors4(current.x, current.y)) {
      if (!grid.inBounds(next.x, next.y)) continue;
      const index = next.y * grid.width + next.x;
      if (distances[index] !== -1) continue;
      if (!grid.isFloor(next.x, next.y)) continue;
      if (blockedTiles.has(`${next.x},${next.y}`)) continue;
      distances[index] = currentDistance + 1;
      queue.push(next);
    }
  }
  return distances;
}
