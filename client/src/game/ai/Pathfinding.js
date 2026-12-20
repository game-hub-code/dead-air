// A* pathfinding over the facility tile grid (Phase 5).
//
// Pure: no Phaser, no entities. The caller passes the grid and the set of
// blocked tiles (closed doors), so the Hunter navigates exactly the world the
// player can walk through, and an opened door immediately makes its tiles
// passable again.

import { neighbors4 } from '../world/GridMath.js';

/** Tiny binary min-heap keyed by numeric score. */
class MinHeap {
  constructor() {
    this.items = [];
  }

  get size() {
    return this.items.length;
  }

  push(node) {
    this.items.push(node);
    let i = this.items.length - 1;
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (this.items[parent].score <= this.items[i].score) break;
      [this.items[parent], this.items[i]] = [this.items[i], this.items[parent]];
      i = parent;
    }
  }

  pop() {
    const top = this.items[0];
    const last = this.items.pop();
    if (this.items.length > 0) {
      this.items[0] = last;
      let i = 0;
      for (;;) {
        const l = i * 2 + 1;
        const r = l + 1;
        let smallest = i;
        if (l < this.items.length && this.items[l].score < this.items[smallest].score) smallest = l;
        if (r < this.items.length && this.items[r].score < this.items[smallest].score) smallest = r;
        if (smallest === i) break;
        [this.items[smallest], this.items[i]] = [this.items[i], this.items[smallest]];
        i = smallest;
      }
    }
    return top;
  }
}

function key(x, y) {
  return `${x},${y}`;
}

/**
 * Breadth-first search out from `tile` for the closest walkable tile, used
 * when a target lands on a wall or a closed door.
 */
export function nearestWalkableTile(grid, tile, blockedTiles = new Set(), maxRadius = 12) {
  if (grid.isFloor(tile.x, tile.y) && !blockedTiles.has(key(tile.x, tile.y))) {
    return { x: tile.x, y: tile.y };
  }
  const seen = new Set([key(tile.x, tile.y)]);
  let frontier = [{ x: tile.x, y: tile.y, depth: 0 }];
  while (frontier.length > 0) {
    const next = [];
    for (const node of frontier) {
      if (node.depth >= maxRadius) continue;
      for (const n of neighbors4(node.x, node.y)) {
        if (!grid.inBounds(n.x, n.y)) continue;
        const k = key(n.x, n.y);
        if (seen.has(k)) continue;
        seen.add(k);
        if (grid.isFloor(n.x, n.y) && !blockedTiles.has(k)) return { x: n.x, y: n.y };
        next.push({ x: n.x, y: n.y, depth: node.depth + 1 });
      }
    }
    frontier = next;
  }
  return null;
}

/**
 * A* from `start` to `goal`. 4-directional (no corner cutting), Manhattan
 * heuristic, bounded by `maxNodes` so a pathological request cannot stall a
 * frame.
 *
 * @returns {{ found: boolean, path: {x:number,y:number}[], goal: {x:number,y:number}|null, reason?: string, expanded?: number }}
 */
export function findPath(grid, start, goal, options = {}) {
  const { blockedTiles = new Set(), maxNodes = 4000 } = options;

  const startWalkable = nearestWalkableTile(grid, start, blockedTiles, 4);
  if (!startWalkable) return { found: false, path: [], goal: null, reason: 'start is not walkable' };

  const goalWalkable = nearestWalkableTile(grid, goal, blockedTiles, 10);
  if (!goalWalkable) return { found: false, path: [], goal: null, reason: 'goal is unreachable' };

  if (startWalkable.x === goalWalkable.x && startWalkable.y === goalWalkable.y) {
    return { found: true, path: [], goal: goalWalkable, expanded: 0 };
  }

  const h = (x, y) => Math.abs(x - goalWalkable.x) + Math.abs(y - goalWalkable.y);
  const open = new MinHeap();
  const cameFrom = new Map();
  const gScore = new Map();
  const closed = new Set();

  const startKey = key(startWalkable.x, startWalkable.y);
  gScore.set(startKey, 0);
  open.push({ x: startWalkable.x, y: startWalkable.y, g: 0, score: h(startWalkable.x, startWalkable.y) });

  let expanded = 0;

  while (open.size > 0) {
    const current = open.pop();
    const currentKey = key(current.x, current.y);
    if (closed.has(currentKey)) continue;
    closed.add(currentKey);
    expanded++;

    if (current.x === goalWalkable.x && current.y === goalWalkable.y) {
      const path = [];
      let cursor = currentKey;
      while (cursor && cursor !== startKey) {
        const [cx, cy] = cursor.split(',').map(Number);
        path.push({ x: cx, y: cy });
        cursor = cameFrom.get(cursor);
      }
      path.reverse();
      return { found: true, path, goal: goalWalkable, expanded };
    }

    if (expanded > maxNodes) {
      return { found: false, path: [], goal: goalWalkable, reason: 'search limit reached', expanded };
    }

    for (const n of neighbors4(current.x, current.y)) {
      if (!grid.inBounds(n.x, n.y)) continue;
      const nk = key(n.x, n.y);
      if (closed.has(nk)) continue;
      if (!grid.isFloor(n.x, n.y)) continue;
      if (blockedTiles.has(nk)) continue;
      const tentative = current.g + 1;
      const known = gScore.get(nk);
      if (known !== undefined && tentative >= known) continue;
      gScore.set(nk, tentative);
      cameFrom.set(nk, currentKey);
      open.push({ x: n.x, y: n.y, g: tentative, score: tentative + h(n.x, n.y) });
    }
  }

  return { found: false, path: [], goal: goalWalkable, reason: 'no route', expanded };
}

/**
 * Straight-line walkability between two tiles — used to skip A* when the
 * Hunter already has a clear shot down a corridor.
 */
export function isDirectlyWalkable(grid, from, to, blockedTiles = new Set()) {
  const steps = Math.max(Math.abs(to.x - from.x), Math.abs(to.y - from.y));
  if (steps === 0) return true;
  const dx = (to.x - from.x) / steps;
  const dy = (to.y - from.y) / steps;
  for (let i = 1; i < steps; i++) {
    const x = Math.round(from.x + dx * i);
    const y = Math.round(from.y + dy * i);
    if (!grid.isFloor(x, y) || blockedTiles.has(key(x, y))) return false;
  }
  return true;
}
