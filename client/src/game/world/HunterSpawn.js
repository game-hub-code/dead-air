// Phase 7 fix: where THE HUNTER is allowed to start.
//
// Phase 5 chose "the farthest room in a straight line", which can be a room
// across a corridor with a clear line of sight — the player then opens the run
// staring at the Hunter, or the Hunter walks straight to them. This module
// picks the spawn using the walking graph instead:
//
//   1. never the player's start room, never the gated extraction room;
//   2. never with a clear line of sight to the player's spawn;
//   3. maximise the walking distance (BFS), with straight-line distance only
//      as a tie-breaker;
//   4. if no room satisfies all of it, relax in a fixed order and report which
//      rule was relaxed, so the caller can log it rather than pretend.
//
// Pure: no Phaser.

import { bfsDistances, hasLineOfSight, pixelToTile } from './GridMath.js';

export const DEFAULT_SPAWN_RULES = {
  minPathDistanceTiles: 26, // ~830px of corridor, roughly 9s of Hunter walking
  minStraightDistancePx: 640,
};

/**
 * @param {object} facility result of generateFacility()
 * @param {{extractionRoomIndex: number}} plan
 * @param {object} [rules]
 * @returns {{ pixel: {x:number,y:number}, tile: {x:number,y:number}, roomIndex: number,
 *             pathDistance: number, straightDistance: number, hasLineOfSight: boolean,
 *             relaxed: string|null }}
 */
export function chooseHunterSpawn(facility, plan, rules = {}) {
  const config = { ...DEFAULT_SPAWN_RULES, ...rules };
  const { grid, rooms, config: genConfig, startRoomIndex, startTile, startPixel } = facility;
  const tileSize = genConfig.tileSize;

  const distances = bfsDistances(grid, startTile);
  const playerTile = startTile;

  const candidates = rooms
    .map((room, index) => {
      const tile = { x: Math.floor(room.x + room.w / 2), y: Math.floor(room.y + room.h / 2) };
      if (!grid.isFloor(tile.x, tile.y)) return null;
      if (index === startRoomIndex) return null;
      if (index === plan.extractionRoomIndex) return null;
      const pathDistance = distances[tile.y * grid.width + tile.x];
      if (pathDistance < 0) return null;
      const pixel = { x: (tile.x + 0.5) * tileSize, y: (tile.y + 0.5) * tileSize };
      return {
        index,
        tile,
        pixel,
        pathDistance,
        straightDistance: Math.hypot(pixel.x - startPixel.x, pixel.y - startPixel.y),
        hasLineOfSight: hasLineOfSight(grid, tile, playerTile),
      };
    })
    .filter(Boolean);

  if (candidates.length === 0) {
    // Degenerate facility: fall back to the player's own room centre offset by
    // two tiles, which at least keeps the Hunter inside the map.
    const fallbackTile = { x: startTile.x + 2, y: startTile.y };
    return {
      pixel: { x: (fallbackTile.x + 0.5) * tileSize, y: (fallbackTile.y + 0.5) * tileSize },
      tile: fallbackTile,
      roomIndex: startRoomIndex,
      pathDistance: 2,
      straightDistance: 2 * tileSize,
      hasLineOfSight: false,
      relaxed: 'no-candidates',
    };
  }

  const byQuality = (a, b) => {
    if (b.pathDistance !== a.pathDistance) return b.pathDistance - a.pathDistance;
    return b.straightDistance - a.straightDistance;
  };

  // 1. Strictest: far by walking distance AND no line of sight.
  const strict = candidates
    .filter((c) => !c.hasLineOfSight)
    .filter((c) => c.pathDistance >= config.minPathDistanceTiles && c.straightDistance >= config.minStraightDistancePx)
    .sort(byQuality);
  if (strict.length > 0) return { ...strict[0], roomIndex: strict[0].index, relaxed: null };

  // 2. Drop the distance floor, keep "no line of sight".
  const noSight = candidates.filter((c) => !c.hasLineOfSight).sort(byQuality);
  if (noSight.length > 0) {
    return { ...noSight[0], roomIndex: noSight[0].index, relaxed: 'distance' };
  }

  // 3. Everything is visible from the player's spawn: take the farthest.
  const farthest = [...candidates].sort(byQuality)[0];
  return { ...farthest, roomIndex: farthest.index, relaxed: 'line-of-sight' };
}

/**
 * Patrol order for a spawn: start at the waypoint nearest the Hunter, not at
 * the player's room, so the first thing it does is not walk straight at you.
 */
export function patrolOrderFor(waypoints, spawnPixel) {
  if (!Array.isArray(waypoints) || waypoints.length === 0) return [];
  let nearest = 0;
  let bestDistance = Infinity;
  waypoints.forEach((w, i) => {
    const d = Math.hypot(w.x - spawnPixel.x, w.y - spawnPixel.y);
    if (d < bestDistance) {
      bestDistance = d;
      nearest = i;
    }
  });
  return [...waypoints.slice(nearest), ...waypoints.slice(0, nearest)];
}
