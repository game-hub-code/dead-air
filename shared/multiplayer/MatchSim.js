// Phase 9: the authoritative match simulation.
//
// This is the only place a match changes state. Clients send intents and
// requests; the server applies them here, at a fixed tick, and sends back
// snapshots. Nothing a client sends is used as a position, a speed, a
// collected count or a result.
//
// Pure: no sockets, no timers, no I/O. The server feeds it inputs and calls
// step(); the tests call exactly the same methods with a seeded RNG.

import { generatePlayableFacility } from '../../client/src/game/world/PlayableFacility.js';
import { chooseHunterSpawn, patrolOrderFor } from '../../client/src/game/world/HunterSpawn.js';
import { isTileWalkable, hasLineOfSight, pixelToTile, tileCenter } from '../../client/src/game/world/GridMath.js';
import { findPath } from '../../client/src/game/ai/Pathfinding.js';
import { MOVEMENT } from '../constants/movement.js';
import { GAME_MODE, LIMITS } from './protocol.js';
import { ROLE } from './RoomManager.js';

const INTERACT_RANGE = 72;
const EXTRACTION_SECONDS = 5;
const CATCH_COOLDOWN_MS = 900;
const FIREWALL_LIFETIME_MS = 9000;
const CLOAK_SECONDS = 6;
const DECOY_LIFETIME_MS = 8000;

const ABILITY = {
  PULSE: 'pulse-scanner',
  BOMB: 'noise-bomb',
  DECOY: 'ghost-decoy',
  WALL: 'firewall',
  CLOAK: 'signal-cloak',
};

const ABILITY_RULES = {
  [ABILITY.PULSE]: { cooldown: 1, charges: null },
  [ABILITY.BOMB]: { cooldown: 6, charges: 3 },
  [ABILITY.DECOY]: { cooldown: 12, charges: 2 },
  [ABILITY.WALL]: { cooldown: 14, charges: 2 },
  [ABILITY.CLOAK]: { cooldown: 18, charges: 2 },
};

const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

export class MatchSim {
  /**
   * @param {object} options
   * @param {number} options.seed server-chosen map seed
   * @param {string} options.mode 'coop' | 'hunter'
   * @param {{ id: string, role: string, name?: string }[]} options.players
   * @param {() => number} [options.rng]
   */
  constructor(options = {}) {
    const { seed, mode, players } = options;
    this.seed = Number.isFinite(seed) ? seed : 1;
    this.mode = mode === GAME_MODE.HUNTER ? GAME_MODE.HUNTER : GAME_MODE.COOP;
    this.rng = options.rng ?? Math.random;

    const generated = generatePlayableFacility({ seed: this.seed });
    if (!generated.success) throw new Error(`facility generation failed: ${generated.reason}`);
    this.facility = generated.facility;
    this.plan = generated.plan;
    this.tileSize = this.facility.config.tileSize;
    this.grid = this.facility.grid;

    this.elapsedSeconds = 0;
    this.tick = 0;
    this.outcome = null;
    this.events = [];
    this.doorsOpen = new Set();
    this.collected = new Set();
    this.terminals = new Set();
    this.decoys = [];
    this.firewalls = [];
    this.noiseEvents = [];
    this.extractionProgress = 0;

    const startPixel = this.facility.startPixel;
    this.players = new Map();
    const survivors = (players ?? []).filter((p) => p.role !== ROLE.HUNTER);
    survivors.forEach((player, index) => {
      // Spread the survivors around the start room so two players never spawn
      // inside each other.
      const offsetX = (index % 2 === 0 ? -1 : 1) * 26;
      const offsetY = (index < 2 ? -1 : 1) * 26;
      this.players.set(player.id, {
        id: player.id,
        name: player.name ?? 'SURVIVOR',
        role: ROLE.SURVIVOR,
        x: startPixel.x + offsetX,
        y: startPixel.y + offsetY,
        facing: 0,
        stamina: MOVEMENT.staminaMax,
        alive: true,
        connected: true,
        sprinting: false,
        moving: false,
        cloakUntil: 0,
        lastCaughtAt: -Infinity,
        intent: { moveX: 0, moveY: 0, sprint: false },
        abilities: Object.fromEntries(
          Object.entries(ABILITY_RULES).map(([id, rule]) => [id, { charges: rule.charges, cooldownUntil: 0 }])
        ),
      });
    });

    const hunterSpawn = chooseHunterSpawn(this.facility, this.plan);
    this.hunter = {
      x: hunterSpawn.tile ? tileCenter(hunterSpawn.tile, this.tileSize).x : startPixel.x + 400,
      y: hunterSpawn.tile ? tileCenter(hunterSpawn.tile, this.tileSize).y : startPixel.y,
      facing: 0,
      state: 'patrol',
      intent: { moveX: 0, moveY: 0, sprint: false },
      controller: this.mode === GAME_MODE.HUNTER ? 'player' : 'server',
      hunterId: (players ?? []).find((p) => p.role === ROLE.HUNTER)?.id ?? null,
      waypoints: patrolOrderFor(
        this.plan.interactables.map((o) => o.pixel).slice(0, 6),
        { x: startPixel.x, y: startPixel.y }
      ),
      waypointIndex: 0,
      target: null,
      path: [],
      pathGoalTile: null,
      lastSeenAt: -Infinity,
      spawnNote: hunterSpawn.note ?? null,
    };
    this.hunterSpawnPixel = { x: this.hunter.x, y: this.hunter.y };
  }

  // ------------------------------------------------------------- helpers

  get survivors() {
    return [...this.players.values()];
  }

  aliveSurvivors() {
    return this.survivors.filter((p) => p.alive);
  }

  blockedTiles() {
    const blocked = new Set();
    for (const door of this.plan.doors) {
      if (this.doorsOpen.has(door.id)) continue;
      for (const tile of door.tiles) blocked.add(`${tile.x},${tile.y}`);
    }
    for (const wall of this.firewalls) {
      if (this.elapsedSeconds * 1000 > wall.until) continue;
      for (const key of wall.tiles) blocked.add(key);
    }
    return blocked;
  }

  walkable(x, y, blocked = this.blockedTiles()) {
    const tile = pixelToTile({ x, y }, this.tileSize);
    return isTileWalkable(this.grid, tile.x, tile.y, blocked);
  }

  /** Axis-separated movement so a body slides along a wall instead of sticking. */
  moveEntity(entity, dx, dy, blocked) {
    const size = MOVEMENT.playerSize / 2;
    const tryX = entity.x + dx;
    if (this.walkable(tryX + Math.sign(dx) * size, entity.y, blocked)) entity.x = tryX;
    const tryY = entity.y + dy;
    if (this.walkable(entity.x, tryY + Math.sign(dy) * size, blocked)) entity.y = tryY;
  }

  pushEvent(type, data = {}) {
    this.events.push({ t: Number(this.elapsedSeconds.toFixed(2)), type, ...data });
    if (this.events.length > 400) this.events.shift();
  }

  // -------------------------------------------------------------- inputs

  /** Stores a validated movement intent. Roles are enforced here. */
  setIntent(playerId, intent, options = {}) {
    const player = this.players.get(playerId);
    if (player) {
      if (!player.alive) return false;
      player.intent = intent;
      return true;
    }
    // The Hunter player moves the Hunter, and only in asymmetric mode.
    if (this.mode === GAME_MODE.HUNTER && this.hunter.hunterId === playerId) {
      this.hunter.intent = intent;
      return true;
    }
    return false;
  }

  /**
   * A validated interaction request. The server decides whether it happened.
   * @returns {{ ok: boolean, reason?: string, event?: object }}
   */
  interact(playerId, targetId) {
    const player = this.players.get(playerId);
    if (!player || !player.alive) return { ok: false, reason: 'not-a-survivor' };
    const target = this.plan.interactables.find((o) => o.id === targetId) ?? this.plan.doors.find((d) => d.id === targetId);
    if (!target) return { ok: false, reason: 'no-such-target' };

    const distance = Math.hypot(target.pixel.x - player.x, target.pixel.y - player.y);
    if (distance > INTERACT_RANGE) return { ok: false, reason: 'out-of-range' };

    const from = pixelToTile({ x: player.x, y: player.y }, this.tileSize);
    const to = target.tile ?? pixelToTile(target.pixel, this.tileSize);
    if (!hasLineOfSight(this.grid, from, to, this.blockedTiles())) return { ok: false, reason: 'no-line-of-sight' };

    if (target.type === 'fragment') {
      if (this.collected.has(target.id)) return { ok: false, reason: 'already-collected' };
      this.collected.add(target.id);
      this.pushEvent('fragment', { id: target.id, by: playerId, count: this.collected.size });
      return { ok: true, event: { type: 'fragment', id: target.id } };
    }

    if (target.type === 'data-terminal' || target.type === 'access-panel') {
      if (this.terminals.has(target.id)) return { ok: false, reason: 'already-active' };
      this.terminals.add(target.id);
      this.pushEvent('terminal', { id: target.id, by: playerId });
      return { ok: true, event: { type: 'terminal', id: target.id } };
    }

    if (target.type === 'security-door') {
      if (this.doorsOpen.has(target.id)) return { ok: false, reason: 'already-open' };
      const minFragments = target.rule?.minFragments ?? 0;
      const alternative = target.rule?.alternativeTerminalId;
      const satisfied = this.collected.size >= minFragments || (alternative && this.terminals.has(alternative));
      if (!satisfied) return { ok: false, reason: 'locked' };
      this.doorsOpen.add(target.id);
      this.pushEvent('door', { id: target.id, by: playerId });
      return { ok: true, event: { type: 'door', id: target.id } };
    }

    if (target.type === 'extraction') {
      return { ok: true, event: { type: 'extraction-request' } };
    }

    return { ok: false, reason: 'not-interactable' };
  }

  /**
   * A validated ability request: role, charges and cooldown are all checked
   * here, so a client cannot fire an ability it does not have.
   */
  useAbility(playerId, abilityId) {
    const player = this.players.get(playerId);
    if (!player || !player.alive) return { ok: false, reason: 'not-a-survivor' };
    const rule = ABILITY_RULES[abilityId];
    const state = player.abilities[abilityId];
    if (!rule || !state) return { ok: false, reason: 'unknown-ability' };
    if (this.elapsedSeconds < state.cooldownUntil) return { ok: false, reason: 'cooling-down' };
    if (state.charges !== null && state.charges <= 0) return { ok: false, reason: 'no-charges' };

    state.cooldownUntil = this.elapsedSeconds + rule.cooldown;
    if (state.charges !== null) state.charges -= 1;

    if (abilityId === ABILITY.CLOAK) player.cloakUntil = this.elapsedSeconds + CLOAK_SECONDS;
    if (abilityId === ABILITY.BOMB) {
      this.noiseEvents.push({ x: player.x, y: player.y, at: this.elapsedSeconds, strength: 1 });
      this.hunter.target = { x: player.x, y: player.y };
      this.hunter.state = 'investigate';
    }
    if (abilityId === ABILITY.DECOY) {
      this.decoys.push({ x: player.x, y: player.y, until: this.elapsedSeconds * 1000 + DECOY_LIFETIME_MS, by: playerId });
    }
    if (abilityId === ABILITY.WALL) {
      const tile = pixelToTile({ x: player.x, y: player.y }, this.tileSize);
      const tiles = [`${tile.x},${tile.y}`, `${tile.x + 1},${tile.y}`, `${tile.x},${tile.y + 1}`];
      this.firewalls.push({ tiles, until: this.elapsedSeconds * 1000 + FIREWALL_LIFETIME_MS, by: playerId });
    }

    this.pushEvent('ability', { id: abilityId, by: playerId, x: Math.round(player.x), y: Math.round(player.y) });
    return { ok: true };
  }

  // ---------------------------------------------------------------- step

  /** Advances the match by one authoritative tick. */
  step(dtSeconds) {
    if (this.outcome) return this.outcome;
    const dt = clamp(Number.isFinite(dtSeconds) ? dtSeconds : 0, 0, LIMITS.maxStepSeconds);
    if (dt === 0) return null;
    this.elapsedSeconds += dt;
    this.tick += 1;

    const blocked = this.blockedTiles();
    for (const player of this.players.values()) {
      if (!player.alive) continue;
      this.stepSurvivor(player, dt, blocked);
    }

    if (this.mode === GAME_MODE.HUNTER) this.stepPlayerHunter(dt, blocked);
    else this.stepAiHunter(dt, blocked);

    this.checkCatches();
    this.stepExtraction(dt);

    // Expire decoys and firewalls so the world does not grow forever.
    const nowMs = this.elapsedSeconds * 1000;
    this.decoys = this.decoys.filter((d) => d.until > nowMs);
    this.firewalls = this.firewalls.filter((w) => w.until > nowMs);
    this.noiseEvents = this.noiseEvents.filter((n) => this.elapsedSeconds - n.at < 5);

    return this.outcome;
  }

  stepSurvivor(player, dt, blocked) {
    const { moveX, moveY, sprint } = player.intent;
    const magnitude = Math.min(1, Math.hypot(moveX, moveY));
    const moving = magnitude > 0.12;
    const canSprint = player.stamina > MOVEMENT.staminaMinToSprint;
    player.sprinting = sprint && moving && canSprint;
    player.moving = moving;

    if (player.sprinting) player.stamina = Math.max(0, player.stamina - MOVEMENT.staminaDrainPerSecond * dt);
    else player.stamina = Math.min(MOVEMENT.staminaMax, player.stamina + MOVEMENT.staminaRegenPerSecond * dt);

    if (!moving) return;
    const speed = (player.sprinting ? MOVEMENT.sprintSpeed : MOVEMENT.baseSpeed) * magnitude;
    const length = Math.hypot(moveX, moveY) || 1;
    const dx = (moveX / length) * speed * dt;
    const dy = (moveY / length) * speed * dt;
    player.facing = Math.atan2(dy, dx);
    this.moveEntity(player, dx, dy, blocked);
  }

  /** Co-op: the server drives the Hunter. */
  stepAiHunter(dt, blocked) {
    const hunter = this.hunter;
    const target = this.pickHunterTarget();
    const speed = 190; // faster than a walk, slower than a sprint

    if (target) {
      hunter.target = { x: target.x, y: target.y };
      hunter.lastSeenAt = this.elapsedSeconds;
      hunter.state = 'chase';
    } else if (hunter.target && this.elapsedSeconds - hunter.lastSeenAt < 8) {
      hunter.state = 'investigate';
    } else {
      hunter.state = 'patrol';
      hunter.target = this.nextWaypoint();
    }

    if (hunter.target) this.moveHunterTowards(hunter.target, speed, dt, blocked);
  }

  /** Asymmetric: the Hunter player drives it, under the same collision rules. */
  stepPlayerHunter(dt, blocked) {
    const hunter = this.hunter;
    const { moveX, moveY } = hunter.intent;
    const magnitude = Math.min(1, Math.hypot(moveX, moveY));
    if (magnitude <= 0.12) return;
    const speed = 210;
    const length = Math.hypot(moveX, moveY) || 1;
    hunter.facing = Math.atan2(moveY, moveX);
    this.moveEntity(hunter, (moveX / length) * speed * dt, (moveY / length) * speed * dt, blocked);
    hunter.state = 'hunting';
  }

  nextWaypoint() {
    const hunter = this.hunter;
    if (!hunter.waypoints || hunter.waypoints.length === 0) return null;
    const point = hunter.waypoints[hunter.waypointIndex % hunter.waypoints.length];
    const tile = pixelToTile(point, this.tileSize);
    const hunterTile = pixelToTile({ x: hunter.x, y: hunter.y }, this.tileSize);
    if (Math.abs(tile.x - hunterTile.x) + Math.abs(tile.y - hunterTile.y) <= 1) hunter.waypointIndex += 1;
    return point;
  }

  /** Nearest visible, non-cloaked survivor. Cloaked survivors are much harder to see. */
  pickHunterTarget() {
    let best = null;
    let bestDistance = Infinity;
    for (const player of this.players.values()) {
      if (!player.alive) continue;
      const distance = Math.hypot(player.x - this.hunter.x, player.y - this.hunter.y);
      const cloaked = this.elapsedSeconds < player.cloakUntil;
      const vision = cloaked ? 90 : 420;
      if (distance > vision) continue;
      if (cloaked && distance > 90) continue;
      const from = pixelToTile({ x: this.hunter.x, y: this.hunter.y }, this.tileSize);
      const to = pixelToTile({ x: player.x, y: player.y }, this.tileSize);
      if (!hasLineOfSight(this.grid, from, to, this.blockedTiles())) continue;
      // A decoy pulls the Hunter off a distant player.
      if (this.decoys.length > 0 && distance > 120) continue;
      if (distance < bestDistance) {
        bestDistance = distance;
        best = player;
      }
    }
    if (!best && this.decoys.length > 0) return this.decoys[0];
    return best;
  }

  moveHunterTowards(point, speed, dt, blocked) {
    const hunter = this.hunter;
    const hunterTile = pixelToTile({ x: hunter.x, y: hunter.y }, this.tileSize);
    const goalTile = pixelToTile(point, this.tileSize);
    if (!hunter.path.length || !hunter.pathGoalTile || hunter.pathGoalTile.x !== goalTile.x || hunter.pathGoalTile.y !== goalTile.y) {
      const result = findPath(this.grid, hunterTile, goalTile, { blockedTiles: blocked });
      hunter.path = result.found ? result.path : [];
      hunter.pathGoalTile = goalTile;
    }
    const step = hunter.path[0];
    const target = step ? tileCenter(step, this.tileSize) : point;
    const dx = target.x - hunter.x;
    const dy = target.y - hunter.y;
    const distance = Math.hypot(dx, dy);
    if (distance < 6 && hunter.path.length > 1) hunter.path.shift();
    if (distance === 0) return;
    this.moveEntity(hunter, (dx / distance) * speed * dt, (dy / distance) * speed * dt, blocked);
  }

  checkCatches() {
    const nowMs = this.elapsedSeconds * 1000;
    for (const player of this.players.values()) {
      if (!player.alive) continue;
      if (nowMs - player.lastCaughtAt < CATCH_COOLDOWN_MS) continue;
      const distance = Math.hypot(player.x - this.hunter.x, player.y - this.hunter.y);
      if (distance > MOVEMENT.catchRadius) continue;
      player.alive = false;
      player.lastCaughtAt = nowMs;
      this.pushEvent('caught', { id: player.id, by: 'hunter' });
    }
    if (this.aliveSurvivors().length === 0) this.finish('hunter', 'all-survivors-caught');
  }

  stepExtraction(dt) {
    const extraction = this.plan.interactables.find((o) => o.type === 'extraction');
    if (!extraction) return;
    const ready = this.collected.size >= this.plan.requiredFragments;
    const someoneThere = this.aliveSurvivors().some(
      (p) => Math.hypot(p.x - extraction.pixel.x, p.y - extraction.pixel.y) <= INTERACT_RANGE
    );
    if (ready && someoneThere) {
      this.extractionProgress = Math.min(EXTRACTION_SECONDS, this.extractionProgress + dt);
      if (this.extractionProgress >= EXTRACTION_SECONDS) this.finish('survivors', 'extracted');
    } else {
      this.extractionProgress = Math.max(0, this.extractionProgress - dt * 2);
    }
  }

  finish(winner, reason) {
    if (this.outcome) return this.outcome;
    this.outcome = { winner, reason, at: Number(this.elapsedSeconds.toFixed(2)) };
    this.pushEvent('match-end', { winner, reason });
    return this.outcome;
  }

  /** Marks a player as gone. Their body stays out of the simulation. */
  disconnect(playerId) {
    const player = this.players.get(playerId);
    if (player) {
      player.connected = false;
      player.intent = { moveX: 0, moveY: 0, sprint: false };
      return true;
    }
    if (this.hunter.hunterId === playerId) {
      this.hunter.intent = { moveX: 0, moveY: 0, sprint: false };
      return true;
    }
    return false;
  }

  // ------------------------------------------------------------ snapshot

  /** Compact authoritative state. Sent at snapshotHz, never per frame. */
  /**
   * One player's own equipment state. Sent only to that player, so nobody can
   * read another player's cooldowns out of the broadcast snapshot.
   */
  abilityState(playerId) {
    const player = this.players.get(playerId);
    if (!player) return null;
    return Object.entries(player.abilities).map(([id, state]) => ({
      id,
      charges: state.charges,
      cooldownRemaining: Math.max(0, Number((state.cooldownUntil - this.elapsedSeconds).toFixed(1))),
    }));
  }

  snapshot() {
    return {
      tick: this.tick,
      t: Number(this.elapsedSeconds.toFixed(2)),
      players: this.survivors.map((p) => [
        p.id,
        Math.round(p.x),
        Math.round(p.y),
        Math.round((p.facing ?? 0) * 100) / 100,
        p.alive ? 1 : 0,
        Math.round(p.stamina),
        p.connected ? 1 : 0,
      ]),
      hunter: [Math.round(this.hunter.x), Math.round(this.hunter.y), this.hunter.state],
      objectives: {
        collected: [...this.collected],
        terminals: [...this.terminals],
        doors: [...this.doorsOpen],
        required: this.plan.requiredFragments,
        extraction: Number(this.extractionProgress.toFixed(1)),
      },
      outcome: this.outcome,
    };
  }

  /** Everything the clients should replay as a one-off effect. */
  drainEvents() {
    const events = this.events;
    this.events = [];
    return events;
  }
}

export { ABILITY_RULES, ABILITY, EXTRACTION_SECONDS, INTERACT_RANGE };
