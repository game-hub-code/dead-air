// Phase 4: places gameplay objects (fragments, terminals, access panel,
// security doors, extraction terminal) onto a generated facility.
//
// Pure: no Phaser import, so it is unit-testable and so the same placement
// can later run server-side. Everything is derived from the map seed, so a
// seed reproduces both the layout and the object placement.

import { createSeededRandom, randInt } from './Random.js';
import { DEFAULT_OBJECTIVE_CONFIG, INTERACTABLE_TYPE } from '../../../../shared/constants/gameplay.js';
import { floodFillReachable } from './FacilityGenerator.js';

function roomCenterTile(room) {
  return { x: Math.floor(room.x + room.w / 2), y: Math.floor(room.y + room.h / 2) };
}

function tileDistance(a, b) {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

/** Fisher-Yates with a seeded rng, so placement order is reproducible. */
function shuffle(rng, items) {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = randInt(rng, 0, i);
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

function runLength(run) {
  return run.to - run.from + 1;
}

/**
 * Finds the room's "doorways": contiguous runs of floor tiles immediately
 * outside the room's rectangle, on each of the four sides. Because rooms are
 * never placed touching each other (minSpacing), any such run is where a
 * corridor opens into the room.
 *
 * @returns {{ side: string, from: number, to: number, tiles: {x:number,y:number}[], rect: {x,y,w,h} }[]}
 */
export function findRoomDoorways(grid, room) {
  const doorways = [];

  const scan = (side, length, tileAt) => {
    let runStart = null;
    for (let i = 0; i <= length; i++) {
      const t = i < length ? tileAt(i) : null;
      const isOpen = t !== null && grid.isFloor(t.x, t.y);
      if (isOpen && runStart === null) {
        runStart = i;
      } else if (!isOpen && runStart !== null) {
        const tiles = [];
        for (let j = runStart; j < i; j++) {
          const t = tileAt(j);
          tiles.push({ x: t.x, y: t.y });
        }
        doorways.push({
          side,
          from: runStart,
          to: i - 1,
          tiles,
          rect: rectFromTiles(tiles),
        });
        runStart = null;
      }
    }
  };

  const { x, y, w, h } = room;
  scan('left', h, (i) => ({ x: x - 1, y: y + i }));
  scan('right', h, (i) => ({ x: x + w, y: y + i }));
  scan('top', w, (i) => ({ x: x + i, y: y - 1 }));
  scan('bottom', w, (i) => ({ x: x + i, y: y + h }));

  return doorways;
}

function rectFromTiles(tiles) {
  const xs = tiles.map((t) => t.x);
  const ys = tiles.map((t) => t.y);
  const minX = Math.min(...xs);
  const minY = Math.min(...ys);
  return {
    x: minX,
    y: minY,
    w: Math.max(...xs) - minX + 1,
    h: Math.max(...ys) - minY + 1,
  };
}

/** Picks a random walkable tile inside a room, inset from its walls. */
function randomInteriorTile(rng, grid, room) {
  const minX = room.x + 1;
  const maxX = room.x + room.w - 2;
  const minY = room.y + 1;
  const maxY = room.y + room.h - 2;
  if (maxX < minX || maxY < minY) {
    const c = roomCenterTile(room);
    return grid.isFloor(c.x, c.y) ? c : null;
  }
  for (let attempt = 0; attempt < 24; attempt++) {
    const tile = { x: randInt(rng, minX, maxX), y: randInt(rng, minY, maxY) };
    if (grid.isFloor(tile.x, tile.y)) return tile;
  }
  return null;
}

/**
 * Chooses a tile for an object inside a room that is walkable, clear of the
 * start tile, and at least `minSeparation` tiles from every object already
 * placed. Returns null when the room cannot host another object at that
 * separation.
 */
function chooseObjectTile(rng, facility, room, placed, options) {
  const { minSeparation } = options;
  const { grid, startTile } = facility;
  const isFree = (tile) => {
    if (!tile) return false;
    if (tile.x === startTile.x && tile.y === startTile.y) return false;
    return placed.every((p) => tileDistance(p.tile, tile) >= minSeparation);
  };

  for (let attempt = 0; attempt < 20; attempt++) {
    const tile = randomInteriorTile(rng, grid, room);
    if (isFree(tile)) return tile;
  }
  return null;
}

function toPixel(tile, tileSize) {
  return { x: (tile.x + 0.5) * tileSize, y: (tile.y + 0.5) * tileSize };
}

/**
 * Plans and validates gameplay-object placement for a generated facility.
 *
 * @param {object} facility result of generateFacility() (success === true)
 * @param {Partial<typeof DEFAULT_OBJECTIVE_CONFIG>} [userOptions]
 * @returns {{ success: boolean, reason?: string, interactables?: object[], doors?: object[], extractionRoomIndex?: number }}
 */
export function planObjectives(facility, userOptions = {}) {
  const options = {
    ...DEFAULT_OBJECTIVE_CONFIG,
    ...userOptions,
    minSeparation: userOptions.minObjectSeparationTiles ?? DEFAULT_OBJECTIVE_CONFIG.minObjectSeparationTiles,
  };
  const { grid, rooms, config, startRoomIndex, startTile } = facility;
  const tileSize = config.tileSize;
  const rngState = createSeededRandom(`${facility.seed}:objectives`);
  const rng = rngState.next;

  if (!rooms || rooms.length < 3) {
    return { success: false, reason: 'facility has too few rooms for objectives' };
  }

  // --- 1. Extraction room: the reachable room farthest from the start that
  // has one or two clean, narrow doorways we can gate with a security door.
  const startCenter = roomCenterTile(rooms[startRoomIndex]);
  const gatedCandidates = [];
  rooms.forEach((room, index) => {
    if (index === startRoomIndex) return;
    const doorways = findRoomDoorways(grid, room);
    // Only a room whose every opening is a normal doorway can be gated
    // completely — a room with one wide opening next to one narrow one would
    // let the player walk around a single door.
    if (doorways.length === 0) return;
    if (!doorways.every((d) => runLength(d) <= config.corridorWidth + 1)) return;
    gatedCandidates.push({
      index,
      room,
      doorways,
      distance: tileDistance(startCenter, roomCenterTile(room)),
    });
  });

  if (gatedCandidates.length === 0) {
    return { success: false, reason: 'no room with a gated doorway available for the extraction room' };
  }

  // Prefer a single doorway (one door to open), then the farthest room.
  gatedCandidates.sort((a, b) => {
    const aSingle = a.doorways.length === 1 ? 0 : 1;
    const bSingle = b.doorways.length === 1 ? 0 : 1;
    if (aSingle !== bSingle) return aSingle - bSingle;
    return b.distance - a.distance;
  });
  const extraction = gatedCandidates[0];

  // --- 2. Candidate rooms for the rest of the objects: everything except
  // the start room and the gated extraction room.
  const openRoomIndices = shuffle(
    rng,
    rooms.map((_, i) => i).filter((i) => i !== startRoomIndex && i !== extraction.index)
  );

  /** @type {{ id: string, type: string, tile: {x:number,y:number}, roomIndex: number }[]} */
  const placed = [];
  const usedRooms = new Set();
  let relaxed = false;

  const placeOne = (type, id, extra = {}) => {
    // First pass: a room that has not hosted anything yet.
    for (const roomIndex of openRoomIndices) {
      if (usedRooms.has(roomIndex)) continue;
      const tile = chooseObjectTile(rng, facility, rooms[roomIndex], placed, options);
      if (tile) {
        placed.push({ id, type, tile, roomIndex, ...extra });
        usedRooms.add(roomIndex);
        return true;
      }
    }
    // Second pass: any open room, with a relaxed separation (still no two
    // objects on the same tile) so a small map can still be completed.
    relaxed = true;
    for (const roomIndex of openRoomIndices) {
      const tile = chooseObjectTile(rng, facility, rooms[roomIndex], placed, { ...options, minSeparation: 1.5 });
      if (tile) {
        placed.push({ id, type, tile, roomIndex, ...extra });
        return true;
      }
    }
    return false;
  };

  const totalFragments = Math.max(
    Math.max(1, Math.floor(options.requiredFragments)),
    Math.floor(options.totalFragments)
  );
  for (let i = 1; i <= totalFragments; i++) {
    if (!placeOne(INTERACTABLE_TYPE.FRAGMENT, `fragment-${i}`)) {
      return { success: false, reason: `could not place fragment-${i} in a valid room` };
    }
  }

  const accessPanelId = 'access-panel-1';
  if (options.accessPanelCount > 0 && !placeOne(INTERACTABLE_TYPE.ACCESS_PANEL, accessPanelId)) {
    return { success: false, reason: 'could not place the access panel' };
  }

  for (let i = 1; i <= options.dataTerminalCount; i++) {
    // Data terminals are flavour only; a map too small to hold them still plays.
    if (!placeOne(INTERACTABLE_TYPE.DATA_TERMINAL, `data-terminal-${i}`)) break;
  }

  // --- 3. Security doors on every doorway into the extraction room, so the
  // gate cannot be walked around.
  const doors = extraction.doorways.map((doorway, i) => ({
    id: `security-door-${i + 1}`,
    type: INTERACTABLE_TYPE.SECURITY_DOOR,
    tiles: doorway.tiles,
    rect: doorway.rect,
    pixel: {
      x: (doorway.rect.x + doorway.rect.w / 2) * tileSize,
      y: (doorway.rect.y + doorway.rect.h / 2) * tileSize,
    },
    roomIndex: extraction.index,
    rule: {
      minFragments: Math.min(options.doorFragmentThreshold, options.requiredFragments),
      alternativeTerminalId: options.accessPanelCount > 0 ? accessPanelId : null,
    },
  }));

  // --- 4. Extraction terminal at the extraction room's centre.
  const extractionTile = roomCenterTile(extraction.room);
  if (!grid.isFloor(extractionTile.x, extractionTile.y)) {
    return { success: false, reason: 'extraction room centre is not walkable' };
  }

  const interactables = placed.map((p) => ({
    id: p.id,
    type: p.type,
    tile: p.tile,
    pixel: toPixel(p.tile, tileSize),
    roomIndex: p.roomIndex,
  }));
  interactables.push({
    id: 'extraction-1',
    type: INTERACTABLE_TYPE.EXTRACTION,
    tile: extractionTile,
    pixel: toPixel(extractionTile, tileSize),
    roomIndex: extraction.index,
  });

  // --- 5. Validation: every object must be on a walkable tile reachable from
  // the start, and no two objects may share a tile.
  const { visited } = floodFillReachable(grid, startTile.x, startTile.y);
  const seenTiles = new Set();
  for (const obj of [...interactables, ...doors.flatMap((d) => d.tiles.map((tile) => ({ ...tile, id: d.id })))]) {
    if (!grid.isFloor(obj.tile ? obj.tile.x : obj.x, obj.tile ? obj.tile.y : obj.y)) {
      return { success: false, reason: `object ${obj.id} was placed on a non-walkable tile` };
    }
    const key = obj.tile ? `${obj.tile.x},${obj.tile.y}` : `${obj.x},${obj.y}`;
    if (seenTiles.has(key)) {
      return { success: false, reason: `two objects share tile ${key}` };
    }
    seenTiles.add(key);
  }
  for (const obj of interactables) {
    if (!visited[obj.tile.y * grid.width + obj.tile.x]) {
      return { success: false, reason: `object ${obj.id} is not reachable from the start` };
    }
  }

  return {
    success: true,
    interactables,
    doors,
    extractionRoomIndex: extraction.index,
    startRoomIndex,
    relaxedSeparation: relaxed,
    fragmentCount: totalFragments,
    requiredFragments: options.requiredFragments,
    placementSeed: rngState.seed,
  };
}
