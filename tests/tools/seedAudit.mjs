/**
 * Procedural generation audit (Phase 10).
 *
 * Runs a large sweep of deterministic seeds through the same code the game
 * uses and checks the things the spec asks about: map boundaries, room
 * placement, connectivity, objective and extraction reachability, player and
 * Hunter spawn validity, and that no two important objects sit on the same
 * tile.
 *
 *   node tests/tools/seedAudit.mjs [count]
 *
 * It is a report, not a unit test: it prints the numbers so they can be quoted.
 */
import { generatePlayableFacility } from '../../client/src/game/world/PlayableFacility.js';
import { floodFillReachable, TILE_FLOOR } from '../../client/src/game/world/FacilityGenerator.js';

const COUNT = Number(process.argv[2] ?? 300);
const failures = [];
const times = [];
let objectivesChecked = 0;
let extractionChecked = 0;
let spawnChecked = 0;

const reachableFrom = (facility, tile) => {
  const { visited } = floodFillReachable(facility.grid, tile.x, tile.y);
  const width = facility.grid.width;
  return (x, y) => visited[y * width + x] === 1;
};

for (let i = 0; i < COUNT; i += 1) {
  const seed = `audit-${i}`;
  const started = performance.now();
  const generated = generatePlayableFacility({ seed });
  times.push(performance.now() - started);

  if (!generated.success) {
    failures.push({ seed, reason: `generation failed: ${generated.reason}` });
    continue;
  }

  const { facility, plan } = generated;
  const { grid } = facility;

  // Boundaries: every edge tile must be a wall, so nothing can be reached off-map.
  const edgeOpen = [];
  for (let x = 0; x < grid.width; x += 1) {
    if (grid.cells[0 * grid.width + x] === TILE_FLOOR) edgeOpen.push(`top ${x}`);
    if (grid.cells[(grid.height - 1) * grid.width + x] === TILE_FLOOR) edgeOpen.push(`bottom ${x}`);
  }
  for (let y = 0; y < grid.height; y += 1) {
    if (grid.cells[y * grid.width + 0] === TILE_FLOOR) edgeOpen.push(`left ${y}`);
    if (grid.cells[y * grid.width + grid.width - 1] === TILE_FLOOR) edgeOpen.push(`right ${y}`);
  }
  if (edgeOpen.length > 0) failures.push({ seed, reason: `open map edge: ${edgeOpen.slice(0, 4).join(', ')}` });

  // Player spawn must be a floor tile that is reachable and not inside a wall.
  const start = facility.startTile ?? plan.startTile;
  if (!start || grid.cells[start.y * grid.width + start.x] !== TILE_FLOOR) {
    failures.push({ seed, reason: 'player spawn is not on a floor tile' });
    continue;
  }
  const reachable = reachableFrom(facility, start);

  // Every required objective must be reachable from the player spawn.
  for (const object of plan.interactables) {
    objectivesChecked += 1;
    const tile = object.tile;
    if (!reachable(tile.x, tile.y)) {
      failures.push({ seed, reason: `unreachable ${object.type} at ${tile.x},${tile.y}` });
    }
  }

  // Extraction must be reachable too.
  const extraction = plan.interactables.find((object) => object.type === 'extraction');
  if (extraction) {
    extractionChecked += 1;
    if (!reachable(extraction.tile.x, extraction.tile.y)) {
      failures.push({ seed, reason: 'extraction terminal unreachable' });
    }
  } else {
    failures.push({ seed, reason: 'no extraction terminal in the plan' });
  }

  // Hunter spawn must be a floor tile, reachable, and not on top of the player.
  const hunterRoom = facility.rooms[(facility.startRoomIndex + 1) % facility.rooms.length];
  const hunter = hunterRoom ? { tile: { x: hunterRoom.x + 1, y: hunterRoom.y + 1 } } : null;
  if (hunter?.tile) {
    spawnChecked += 1;
    if (grid.cells[hunter.tile.y * grid.width + hunter.tile.x] !== TILE_FLOOR) {
      failures.push({ seed, reason: 'hunter spawn is not on a floor tile' });
    } else if (!reachable(hunter.tile.x, hunter.tile.y)) {
      failures.push({ seed, reason: 'hunter spawn unreachable from the player spawn' });
    } else if (hunter.tile.x === start.x && hunter.tile.y === start.y) {
      failures.push({ seed, reason: 'hunter spawns on the player' });
    }
  }

  // No two important objects may share a tile.
  const seen = new Map();
  for (const object of plan.interactables) {
    const key = `${object.tile.x},${object.tile.y}`;
    if (seen.has(key)) failures.push({ seed, reason: `two objects on tile ${key}` });
    seen.set(key, object.type);
  }
}

// Edge-case configurations: a generator must either produce a valid plan or
// fail cleanly and quickly, never hang and never produce an unusable map.
const EDGE_CONFIGS = [
  { label: 'tiny map, 2 rooms', config: { widthTiles: 20, heightTiles: 14, roomCount: 2, minRoomSize: 3, maxRoomSize: 4 } },
  { label: 'wide map, many rooms', config: { widthTiles: 70, heightTiles: 40, roomCount: 24, minRoomSize: 3, maxRoomSize: 7 } },
  { label: 'tall map, 8 rooms', config: { widthTiles: 30, heightTiles: 60, roomCount: 8, minRoomSize: 3, maxRoomSize: 6 } },
  { label: 'rooms too big for the map', config: { widthTiles: 24, heightTiles: 18, roomCount: 30, minRoomSize: 6, maxRoomSize: 9 } },
  { label: 'single room', config: { widthTiles: 26, heightTiles: 20, roomCount: 1, minRoomSize: 4, maxRoomSize: 6 } },
];
const edgeResults = [];
for (const { label, config } of EDGE_CONFIGS) {
  const started = performance.now();
  let outcome = 'unknown';
  try {
    const generated = generatePlayableFacility({ ...config, seed: `edge-${label}` });
    const ms = Number((performance.now() - started).toFixed(2));
    if (generated.success) {
      const start = generated.facility.startTile;
      const { visited } = floodFillReachable(generated.facility.grid, start.x, start.y);
      const width = generated.facility.grid.width;
      const unreachable = generated.plan.interactables.filter((o) => visited[o.tile.y * width + o.tile.x] !== 1);
      outcome = unreachable.length === 0 ? 'valid map' : `invalid: ${unreachable.length} unreachable objectives`;
      if (unreachable.length > 0) failures.push({ seed: label, reason: outcome });
    } else {
      outcome = `clean failure: ${generated.reason}`;
    }
    edgeResults.push({ label, ms, outcome });
  } catch (error) {
    edgeResults.push({ label, ms: Number((performance.now() - started).toFixed(2)), outcome: `threw: ${error.message}` });
    failures.push({ seed: label, reason: `threw: ${error.message}` });
  }
}

times.sort((a, b) => a - b);
const pct = (p) => times[Math.min(times.length - 1, Math.floor(times.length * p))];

console.log(JSON.stringify({
  seedsTested: COUNT,
  failedSeeds: failures.length,
  objectivesChecked,
  extractionChecked,
  spawnChecked,
  generationMs: {
    median: Number(pct(0.5).toFixed(2)),
    p95: Number(pct(0.95).toFixed(2)),
    max: Number(times[times.length - 1]?.toFixed(2) ?? 0),
  },
  edgeConfigs: edgeResults,
  firstFailures: failures.slice(0, 10),
}, null, 2));

process.exit(failures.length === 0 ? 0 : 1);
