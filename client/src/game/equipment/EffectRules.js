// Phase 6: the world-effect rules behind the abilities.
//
// Pure — no Phaser. The scene asks these functions where a thrown device lands,
// which tiles a Firewall covers, and what a Decoy is doing this tick. Keeping
// them here means the behaviour is unit-testable and the Phaser layer stays a
// drawing/animation layer.

import { pixelToTile, tileCenter, isTileWalkable } from '../world/GridMath.js';

const clampToRange = (from, to, maxDistance) => {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const distance = Math.hypot(dx, dy);
  if (distance <= maxDistance || distance === 0) return { x: to.x, y: to.y };
  const scale = maxDistance / distance;
  return { x: from.x + dx * scale, y: from.y + dy * scale };
};

/**
 * Where a thrown device lands: along the player's facing, up to `range`,
 * pulled back to the last walkable tile so it never lands inside a wall.
 */
export function computeThrowTarget(playerPixel, facingAngle, range, grid, tileSize, blockedTiles = new Set()) {
  const desired = {
    x: playerPixel.x + Math.cos(facingAngle) * range,
    y: playerPixel.y + Math.sin(facingAngle) * range,
  };
  const clamped = clampToRange(playerPixel, desired, range);

  const startTile = pixelToTile(playerPixel, tileSize);
  const endTile = pixelToTile(clamped, tileSize);
  const steps = Math.max(Math.abs(endTile.x - startTile.x), Math.abs(endTile.y - startTile.y));
  let lastWalkable = startTile;

  for (let i = 1; i <= steps; i++) {
    const x = Math.round(startTile.x + ((endTile.x - startTile.x) * i) / steps);
    const y = Math.round(startTile.y + ((endTile.y - startTile.y) * i) / steps);
    if (!isTileWalkable(grid, x, y, blockedTiles)) break;
    lastWalkable = { x, y };
  }

  return { pixel: tileCenter(lastWalkable, tileSize), tile: lastWalkable };
}

/**
 * Tiles a Firewall covers: a short line perpendicular to the player's facing,
 * `deployDistance` in front of them. Only walkable tiles are returned, so the
 * barrier always sits in a corridor the Hunter could otherwise use.
 */
export function computeFirewallTiles(playerPixel, facingAngle, options) {
  const { grid, tileSize, spanTiles = 2, deployDistance = 40, blockedTiles = new Set() } = options;
  const front = {
    x: playerPixel.x + Math.cos(facingAngle) * deployDistance,
    y: playerPixel.y + Math.sin(facingAngle) * deployDistance,
  };
  const centre = pixelToTile(front, tileSize);
  const perpendicular = facingAngle + Math.PI / 2;
  const tiles = [];

  const half = Math.floor(spanTiles / 2);
  for (let i = -half; i <= half && tiles.length < spanTiles; i++) {
    const px = front.x + Math.cos(perpendicular) * i * tileSize;
    const py = front.y + Math.sin(perpendicular) * i * tileSize;
    const tile = pixelToTile({ x: px, y: py }, tileSize);
    if (!isTileWalkable(grid, tile.x, tile.y, blockedTiles)) continue;
    if (tiles.some((t) => t.x === tile.x && t.y === tile.y)) continue;
    tiles.push(tile);
  }

  if (tiles.length === 0 && isTileWalkable(grid, centre.x, centre.y, blockedTiles)) {
    tiles.push(centre);
  }
  return tiles;
}

/** Keys of the tiles a live Firewall blocks, for the Hunter's pathfinding. */
export function firewallBlockKeys(firewalls) {
  const keys = new Set();
  for (const wall of firewalls) {
    if (wall.expired) continue;
    for (const tile of wall.tiles) keys.add(`${tile.x},${tile.y}`);
  }
  return keys;
}

/**
 * The Ghost Decoy: a moving signature that emits footsteps and can be
 * identified by the Hunter getting close to it.
 */
export class Decoy {
  constructor(options = {}) {
    this.origin = { ...(options.pixel ?? { x: 0, y: 0 }) };
    this.position = { ...this.origin };
    this.lifetime = options.lifetimeSeconds ?? 10;
    this.maxLifetime = this.lifetime;
    this.noiseInterval = options.noiseIntervalSeconds ?? 0.7;
    this.noiseStrength = options.noiseStrength ?? 0.75;
    this.identifyRadius = options.identifyRadius ?? 56;
    this.wanderRadius = options.wanderRadius ?? 72;
    this.speed = options.speed ?? 70;
    this.rng = options.rng ?? Math.random;

    this.age = 0;
    this.noiseTimer = 0;
    this.expired = false;
    this.identified = false;
    this.target = this.pickTarget();
    this.emittedNoise = 0;
  }

  pickTarget() {
    const angle = this.rng() * Math.PI * 2;
    const radius = this.wanderRadius * (0.4 + this.rng() * 0.6);
    return {
      x: this.origin.x + Math.cos(angle) * radius,
      y: this.origin.y + Math.sin(angle) * radius,
    };
  }

  /**
   * @param {number} deltaSeconds
   * @param {{hunterPixel?: {x:number,y:number}|null}} context
   * @returns {{noiseEvents: object[], expired: boolean, identified: boolean, position: {x:number,y:number}}}
   */
  update(deltaSeconds, context = {}) {
    const dt = Number.isFinite(deltaSeconds) && deltaSeconds > 0 ? Math.min(deltaSeconds, 0.25) : 0;
    const noiseEvents = [];
    if (this.expired) return { noiseEvents, expired: true, identified: this.identified, position: { ...this.position } };

    this.age += dt;
    this.lifetime -= dt;

    // Drift toward the current wander point so it reads as movement.
    const dx = this.target.x - this.position.x;
    const dy = this.target.y - this.position.y;
    const distance = Math.hypot(dx, dy);
    if (distance < 4) {
      this.target = this.pickTarget();
    } else if (dt > 0) {
      const step = Math.min(distance, this.speed * dt);
      this.position.x += (dx / distance) * step;
      this.position.y += (dy / distance) * step;
    }

    // Footsteps, on an interval — never per frame.
    this.noiseTimer += dt;
    if (this.noiseTimer >= this.noiseInterval) {
      this.noiseTimer = 0;
      noiseEvents.push({
        kind: 'decoy-step',
        pixel: { ...this.position },
        strength: this.noiseStrength,
        source: 'decoy',
      });
      this.emittedNoise += 1;
    }

    // The Hunter can identify it up close: a decoy is a signature, not a body.
    const hunter = context.hunterPixel;
    if (hunter) {
      const d = Math.hypot(hunter.x - this.position.x, hunter.y - this.position.y);
      if (d <= this.identifyRadius) {
        this.identified = true;
        this.expired = true;
      }
    }

    if (this.lifetime <= 0) this.expired = true;

    return { noiseEvents, expired: this.expired, identified: this.identified, position: { ...this.position } };
  }
}
