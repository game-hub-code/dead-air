import { createSeededRandom, randInt } from './Random.js';

export const TILE_WALL = 0;
export const TILE_FLOOR = 1;

/**
 * Centralized generation parameters (spec §8: "centralized rather than
 * scattering unexplained values"). All sizes are in tiles, not pixels.
 */
export const DEFAULT_GENERATION_CONFIG = {
  widthTiles: 60,
  heightTiles: 40,
  tileSize: 32,
  roomCount: 10,
  minRoomSize: 4,
  maxRoomSize: 9,
  minSpacing: 2, // min tile gap enforced between rooms
  corridorWidth: 2,
  maxRetries: 40,
  maxRoomPlacementAttempts: 60, // per-room placement attempts before giving up on that room
  extraConnectionChance: 0.15, // chance of adding a non-MST edge, for loops/branching
  extraConnectionMaxDistance: 40, // tile distance cap on those extra edges
  // A generation attempt is rejected (and retried) if fewer than this
  // fraction of the requested rooms could be placed.
  minAcceptableRoomFraction: 0.7,
};

/** Minimal 2D tile grid backed by a flat Uint8Array. */
export class Grid {
  constructor(widthTiles, heightTiles, fill = TILE_WALL) {
    this.width = widthTiles;
    this.height = heightTiles;
    this.cells = new Uint8Array(widthTiles * heightTiles).fill(fill);
  }

  inBounds(x, y) {
    return x >= 0 && y >= 0 && x < this.width && y < this.height;
  }

  get(x, y) {
    if (!this.inBounds(x, y)) return TILE_WALL;
    return this.cells[y * this.width + x];
  }

  set(x, y, value) {
    if (!this.inBounds(x, y)) return;
    this.cells[y * this.width + x] = value;
  }

  isFloor(x, y) {
    return this.get(x, y) === TILE_FLOOR;
  }
}

function rectsIntersect(a, b) {
  return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
}

function overlapsAny(candidate, rooms, spacing) {
  for (const room of rooms) {
    const expanded = {
      x: room.x - spacing,
      y: room.y - spacing,
      w: room.w + spacing * 2,
      h: room.h + spacing * 2,
    };
    if (rectsIntersect(candidate, expanded)) return true;
  }
  return false;
}

function placeRooms(rng, config) {
  const rooms = [];
  for (let i = 0; i < config.roomCount; i++) {
    for (let attempt = 0; attempt < config.maxRoomPlacementAttempts; attempt++) {
      const w = randInt(rng, config.minRoomSize, config.maxRoomSize);
      const h = randInt(rng, config.minRoomSize, config.maxRoomSize);
      const maxX = config.widthTiles - w - 1;
      const maxY = config.heightTiles - h - 1;
      if (maxX < 1 || maxY < 1) break; // room too big for map, stop trying this room
      const x = randInt(rng, 1, maxX);
      const y = randInt(rng, 1, maxY);
      const candidate = { x, y, w, h };
      if (!overlapsAny(candidate, rooms, config.minSpacing)) {
        rooms.push(candidate);
        break;
      }
    }
  }
  return rooms;
}

function carveRoom(grid, room) {
  for (let x = room.x; x < room.x + room.w; x++) {
    for (let y = room.y; y < room.y + room.h; y++) {
      grid.set(x, y, TILE_FLOOR);
    }
  }
}

function roomCenterTile(room) {
  return { x: Math.floor(room.x + room.w / 2), y: Math.floor(room.y + room.h / 2) };
}

function dist(a, b) {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

/** Prim's-style MST over room centers: guarantees every room is connected. */
function buildMST(rooms) {
  const edges = [];
  if (rooms.length <= 1) return edges;
  const centers = rooms.map(roomCenterTile);
  const inTree = new Set([0]);
  while (inTree.size < rooms.length) {
    let best = null;
    for (const i of inTree) {
      for (let j = 0; j < rooms.length; j++) {
        if (inTree.has(j)) continue;
        const d = dist(centers[i], centers[j]);
        if (!best || d < best.d) best = { i, j, d };
      }
    }
    if (!best) break; // disconnected graph shouldn't happen, but never loop forever
    edges.push([best.i, best.j]);
    inTree.add(best.j);
  }
  return edges;
}

function addExtraEdges(rng, rooms, mstEdges, config) {
  const existing = new Set(mstEdges.map(([i, j]) => `${Math.min(i, j)}-${Math.max(i, j)}`));
  const centers = rooms.map(roomCenterTile);
  const extra = [];
  for (let i = 0; i < rooms.length; i++) {
    for (let j = i + 1; j < rooms.length; j++) {
      const key = `${i}-${j}`;
      if (existing.has(key)) continue;
      if (dist(centers[i], centers[j]) > config.extraConnectionMaxDistance) continue;
      if (rng() < config.extraConnectionChance) {
        extra.push([i, j]);
      }
    }
  }
  return extra;
}

/** Carves a width-wide horizontal corridor segment; returns the carved rect (tile coords). */
function carveHLine(grid, y, x1, x2, width) {
  const xMin = Math.min(x1, x2);
  const xMax = Math.max(x1, x2);
  const half = Math.floor(width / 2);
  const yStart = Math.max(1, Math.min(y - half, grid.height - 2));
  const yEnd = Math.max(1, Math.min(yStart + width - 1, grid.height - 2));
  for (let x = xMin; x <= xMax; x++) {
    for (let yy = yStart; yy <= yEnd; yy++) grid.set(x, yy, TILE_FLOOR);
  }
  return { x: xMin, y: yStart, w: xMax - xMin + 1, h: yEnd - yStart + 1 };
}

/** Carves a width-wide vertical corridor segment; returns the carved rect (tile coords). */
function carveVLine(grid, x, y1, y2, width) {
  const yMin = Math.min(y1, y2);
  const yMax = Math.max(y1, y2);
  const half = Math.floor(width / 2);
  const xStart = Math.max(1, Math.min(x - half, grid.width - 2));
  const xEnd = Math.max(1, Math.min(xStart + width - 1, grid.width - 2));
  for (let y = yMin; y <= yMax; y++) {
    for (let xx = xStart; xx <= xEnd; xx++) grid.set(xx, y, TILE_FLOOR);
  }
  return { x: xStart, y: yMin, w: xEnd - xStart + 1, h: yMax - yMin + 1 };
}

function carveCorridor(grid, rng, roomA, roomB, width, segmentsOut) {
  const a = roomCenterTile(roomA);
  const b = roomCenterTile(roomB);
  const horizontalFirst = rng() < 0.5;
  if (horizontalFirst) {
    segmentsOut.push(carveHLine(grid, a.y, a.x, b.x, width));
    segmentsOut.push(carveVLine(grid, b.x, a.y, b.y, width));
  } else {
    segmentsOut.push(carveVLine(grid, a.x, a.y, b.y, width));
    segmentsOut.push(carveHLine(grid, b.y, a.x, b.x, width));
  }
}

/**
 * 4-directional flood fill from (startX, startY) over floor tiles.
 * Returns a boolean Uint8Array (same indexing as Grid.cells) marking
 * every reachable floor tile, plus the count reached.
 */
export function floodFillReachable(grid, startX, startY) {
  const visited = new Uint8Array(grid.width * grid.height);
  if (!grid.isFloor(startX, startY)) {
    return { visited, count: 0 };
  }
  const stack = [[startX, startY]];
  visited[startY * grid.width + startX] = 1;
  let count = 1;
  const dirs = [
    [1, 0],
    [-1, 0],
    [0, 1],
    [0, -1],
  ];
  while (stack.length > 0) {
    const [x, y] = stack.pop();
    for (const [dx, dy] of dirs) {
      const nx = x + dx;
      const ny = y + dy;
      if (!grid.inBounds(nx, ny)) continue;
      const idx = ny * grid.width + nx;
      if (visited[idx]) continue;
      if (!grid.isFloor(nx, ny)) continue;
      visited[idx] = 1;
      count++;
      stack.push([nx, ny]);
    }
  }
  return { visited, count };
}

function countFloorTiles(grid) {
  let n = 0;
  for (let i = 0; i < grid.cells.length; i++) if (grid.cells[i] === TILE_FLOOR) n++;
  return n;
}

function boundaryIsWall(grid) {
  for (let x = 0; x < grid.width; x++) {
    if (grid.get(x, 0) !== TILE_WALL) return false;
    if (grid.get(x, grid.height - 1) !== TILE_WALL) return false;
  }
  for (let y = 0; y < grid.height; y++) {
    if (grid.get(0, y) !== TILE_WALL) return false;
    if (grid.get(grid.width - 1, y) !== TILE_WALL) return false;
  }
  return true;
}

/**
 * Validates a generated grid: a valid start exists and is walkable, every
 * room is reachable from it, there are no isolated walkable regions, and
 * the map boundary is intact. (spec §4)
 */
export function validateFacility(grid, startTile, rooms) {
  if (!grid.isFloor(startTile.x, startTile.y)) {
    return { valid: false, reason: 'start position is not walkable' };
  }
  const { visited, count } = floodFillReachable(grid, startTile.x, startTile.y);
  const totalFloor = countFloorTiles(grid);
  if (count !== totalFloor) {
    return { valid: false, reason: `isolated walkable region(s) present (${totalFloor - count} unreachable floor tiles)` };
  }
  for (const room of rooms) {
    const c = roomCenterTile(room);
    if (!visited[c.y * grid.width + c.x]) {
      return { valid: false, reason: 'a room is unreachable from the start position' };
    }
  }
  if (!boundaryIsWall(grid)) {
    return { valid: false, reason: 'map boundary is not fully enclosed' };
  }
  return { valid: true };
}

/**
 * Generates a procedural facility. Deterministic for a given seed + config.
 * Retries (bounded by config.maxRetries) until a layout passes
 * validateFacility(), then returns it. Never returns an invalid map
 * silently — on exhausting retries it returns { success: false, reason }.
 *
 * @param {Partial<typeof DEFAULT_GENERATION_CONFIG> & { seed?: number|string }} userConfig
 */
export function generateFacility(userConfig = {}) {
  const config = { ...DEFAULT_GENERATION_CONFIG, ...userConfig };
  const rngState = createSeededRandom(userConfig.seed);
  const rng = rngState.next;
  const minAcceptableRooms = Math.max(3, Math.ceil(config.roomCount * config.minAcceptableRoomFraction));

  for (let attempt = 1; attempt <= config.maxRetries; attempt++) {
    const grid = new Grid(config.widthTiles, config.heightTiles);
    const rooms = placeRooms(rng, config);
    if (rooms.length < minAcceptableRooms) continue;

    rooms.forEach((room) => carveRoom(grid, room));

    const corridorSegments = [];
    const mstEdges = buildMST(rooms);
    mstEdges.forEach(([i, j]) => carveCorridor(grid, rng, rooms[i], rooms[j], config.corridorWidth, corridorSegments));
    const extraEdges = addExtraEdges(rng, rooms, mstEdges, config);
    extraEdges.forEach(([i, j]) => carveCorridor(grid, rng, rooms[i], rooms[j], config.corridorWidth, corridorSegments));

    const startRoomIndex = 0;
    const startTile = roomCenterTile(rooms[startRoomIndex]);
    const result = validateFacility(grid, startTile, rooms);

    if (result.valid) {
      return {
        success: true,
        seed: rngState.seed,
        attempts: attempt,
        config,
        grid,
        rooms,
        corridorSegments,
        edges: [...mstEdges, ...extraEdges],
        startRoomIndex,
        startTile,
        startPixel: {
          x: (startTile.x + 0.5) * config.tileSize,
          y: (startTile.y + 0.5) * config.tileSize,
        },
      };
    }
  }

  return {
    success: false,
    seed: rngState.seed,
    attempts: config.maxRetries,
    reason: `failed to generate a valid facility within ${config.maxRetries} attempts`,
  };
}
