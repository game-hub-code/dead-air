import Phaser from 'phaser';
import { LAYERS } from '../../../../shared/constants/layers.js';
import { COLORS } from '../../../../shared/constants/colors.js';
import { HUNTER_STATE, HUNTER_CONFIG } from '../../../../shared/constants/hunter.js';
import { computePerception, evaluateNoise } from '../ai/Perception.js';
import { findPath, isDirectlyWalkable } from '../ai/Pathfinding.js';
import { pixelToTile, tileCenter } from '../world/GridMath.js';

const BODY_SIZE = 22;
const WORLD_DEPTH = LAYERS.HUNTER;

/**
 * THE HUNTER, as a Phaser entity (Phase 5).
 *
 * Rendering, physics and path following live here. All decision-making lives
 * in ai/HunterStateMachine.js, and all knowledge comes from ai/Perception.js.
 * This class is the only place that measures the player's position, and it
 * passes the Hunter nothing but the validated perception verdict.
 */
export class Hunter {
  /**
   * @param {Phaser.Scene} scene
   * @param {object} options
   * @param {object} options.brain HunterBrain
   * @param {object} options.grid facility grid
   * @param {() => Set<string>} options.getBlockedTiles closed door tiles
   */
  constructor(scene, options) {
    this.scene = scene;
    this.grid = options.grid;
    this.tileSize = options.tileSize ?? 32;
    this.brain = options.brain;
    this.config = { ...HUNTER_CONFIG, ...(options.config ?? {}) };
    this.getBlockedTiles = options.getBlockedTiles ?? (() => new Set());
    this.audio = options.audio ?? null;
    this.rng = options.rng ?? Math.random;

    const { x, y } = options.startPixel ?? { x: 0, y: 0 };

    this.pendingSignals = {};
    this.path = [];
    this.navTarget = null;
    this.lastPathAt = -Infinity;
    this.stuckTime = 0;
    this.active = true;
    this.caught = false;

    this.lastPerception = { visible: false, distance: Infinity };
    this.nextVisionCheck = 0;
    this.noiseQueue = [];
    this.facing = 0;
    this.lastState = null;
    this.stateEvents = [];

    // Invisible physics body; the container below is the look.
    this.sprite = scene.add.rectangle(x, y, BODY_SIZE, BODY_SIZE, 0x000000, 0).setDepth(WORLD_DEPTH);
    scene.physics.add.existing(this.sprite);
    this.sprite.body.setCollideWorldBounds(true);
    this.sprite.body.setSize(BODY_SIZE, BODY_SIZE);

    this.buildVisuals(x, y);
  }

  get x() {
    return this.sprite.x;
  }

  get y() {
    return this.sprite.y;
  }

  get state() {
    return this.brain.state;
  }

  /** Corrupted security unit: hex shell, scanning ring, red eye, faint cone. */
  buildVisuals(x, y) {
    const scene = this.scene;
    this.container = scene.add.container(x, y).setDepth(WORLD_DEPTH + 1);

    this.aura = scene.add.circle(0, 0, 26, COLORS.emergencyRed, 0.05);

    this.cone = scene.add.graphics();
    const half = Phaser.Math.DegToRad(this.config.visionHalfAngleDeg);
    const radius = this.config.visionRadius;
    this.cone.fillStyle(COLORS.emergencyRed, 0.05);
    this.cone.beginPath();
    this.cone.moveTo(0, 0);
    for (let i = 0; i <= 14; i++) {
      const a = -half + 2 * half * (i / 14);
      this.cone.lineTo(Math.cos(a) * radius, Math.sin(a) * radius);
    }
    this.cone.closePath();
    this.cone.fillPath();

    const hex = [];
    for (let i = 0; i < 6; i++) {
      const a = (Math.PI / 3) * i + Math.PI / 6;
      hex.push(new Phaser.Geom.Point(Math.cos(a) * 13, Math.sin(a) * 13));
    }
    this.shell = scene.add.polygon(0, 0, hex, 0x0d0f14).setStrokeStyle(2, COLORS.emergencyRed, 0.9);

    this.ring = scene.add.circle(0, 0, 17).setStrokeStyle(1, COLORS.emergencyRed, 0.35);
    // Two scan marks make the ring's rotation legible.
    this.scanMarks = [
      scene.add.rectangle(17, 0, 4, 2, COLORS.emergencyRed, 0.8),
      scene.add.rectangle(-17, 0, 4, 2, COLORS.emergencyRed, 0.8),
    ];
    this.eye = scene.add.rectangle(8, 0, 9, 3, COLORS.emergencyRed, 1);

    this.container.add([this.cone, this.aura, this.ring, this.shell, ...this.scanMarks, this.eye]);
  }

  /** Queues a discrete noise event (footstep, door, terminal) for evaluation. */
  queueNoise(event) {
    if (event && event.pixel) this.noiseQueue.push(event);
  }

  /** Reads and clears the "caught the player" flag. */
  consumeCaught() {
    if (!this.caught) return false;
    this.caught = false;
    return true;
  }

  drainStateEvents() {
    const out = this.stateEvents;
    this.stateEvents = [];
    return out;
  }

  setActive(active) {
    this.active = Boolean(active);
    if (!this.active) this.sprite.body.setVelocity(0, 0);
  }

  /**
   * @param {number} deltaSeconds
   * @param {{playerPixel: {x:number,y:number}, playerVisibleHint?: boolean}} context
   */
  update(deltaSeconds, context = {}) {
    if (!this.active) return;

    const dt = Number.isFinite(deltaSeconds) && deltaSeconds > 0 ? Math.min(deltaSeconds, 0.25) : 0;
    const now = this.scene.time.now;
    const blockedTiles = this.getBlockedTiles();
    const playerPixel = context.playerPixel ?? null;
    // Signal Cloak: shrinks the distance at which the player can be seen. It
    // never stops the Hunter hearing or feeling them at close range.
    const stealthVisibility = context.stealth?.visibilityMultiplier ?? 1;

    this.brain.setPosition(this.sprite.x, this.sprite.y);

    // --- perception, gated to its own interval (spec §13) ---
    if (now >= this.nextVisionCheck) {
      this.lastPerception = playerPixel
        ? computePerception({
            hunterPixel: { x: this.sprite.x, y: this.sprite.y },
            facingAngle: this.facing,
            playerPixel,
            grid: this.grid,
            blockedTiles,
            tileSize: this.tileSize,
            config: this.config,
            visionMultiplier: this.brain.visionMultiplier * stealthVisibility,
          })
        : { visible: false, distance: Infinity, reason: 'no-target' };
      this.nextVisionCheck = now + this.config.visionCheckIntervalMs;
    }

    // --- discrete noise events, each evaluated exactly once ---
    const heard = [];
    for (const event of this.noiseQueue) {
      const result = evaluateNoise({
        event,
        hunterPixel: { x: this.sprite.x, y: this.sprite.y },
        grid: this.grid,
        blockedTiles,
        tileSize: this.tileSize,
        config: this.config,
        hearingMultiplier: this.brain.hearingMultiplier,
        rng: this.rng,
      });
      if (result.heard) heard.push({ kind: event.kind, pixel: result.position, strength: event.strength });
    }
    this.noiseQueue.length = 0;

    // --- decide ---
    const perceptionForBrain = this.lastPerception.visible
      ? { visible: true, distance: this.lastPerception.distance, playerPixel }
      : { visible: false };

    const out = this.brain.update(dt, {
      perception: perceptionForBrain,
      heard,
      signals: this.pendingSignals,
    });
    this.pendingSignals = {};

    for (const event of this.brain.drainEvents()) {
      if (event.type === 'catch') this.caught = true;
      if (event.type === 'state-change') {
        this.stateEvents.push(event);
        this.onStateChanged(event.to);
      }
    }

    // --- move ---
    this.followTarget(out.target, dt, blockedTiles, now);
    this.applyStateVisuals(out, now);
  }

  onStateChanged(state) {
    if (state === HUNTER_STATE.CHASE) this.audio?.play('hunter-chase');
    else if (state === HUNTER_STATE.INVESTIGATE) this.audio?.play('hunter-alert');
    else if (state === HUNTER_STATE.ADAPTIVE_SEARCH || state === HUNTER_STATE.SEARCH) {
      this.audio?.play('hunter-search');
    }
  }

  followTarget(target, dt, blockedTiles, now) {
    const body = this.sprite.body;

    if (!target) {
      body.setVelocity(0, 0);
      this.path = [];
      this.navTarget = null;
      this.stuckTime = 0;
      return;
    }

    const distanceToTarget = Math.hypot(target.x - this.sprite.x, target.y - this.sprite.y);
    if (distanceToTarget <= this.config.waypointTolerance) {
      body.setVelocity(0, 0);
      this.path = [];
      this.navTarget = null;
      this.pendingSignals.targetReached = true;
      return;
    }

    const isChase = this.brain.state === HUNTER_STATE.CHASE;
    const recalcInterval = isChase
      ? this.config.pathRecalcIntervalChaseMs
      : this.config.pathRecalcIntervalMs;

    const targetMoved = !this.navTarget || Math.hypot(target.x - this.navTarget.x, target.y - this.navTarget.y) > 8;
    const shouldRecalc = targetMoved || this.path.length === 0;

    if (shouldRecalc && now - this.lastPathAt >= recalcInterval) {
      this.lastPathAt = now;
      this.navTarget = { x: target.x, y: target.y };

      const myTile = pixelToTile({ x: this.sprite.x, y: this.sprite.y }, this.tileSize);
      const targetTile = pixelToTile(target, this.tileSize);

      if (isDirectlyWalkable(this.grid, myTile, targetTile, blockedTiles)) {
        this.path = [targetTile];
      } else {
        const result = findPath(this.grid, myTile, targetTile, {
          blockedTiles,
          maxNodes: this.config.maxPathNodes,
        });
        if (result.found) {
          this.path = result.path;
        } else {
          this.path = [];
          this.pendingSignals.targetUnreachable = true;
          body.setVelocity(0, 0);
          return;
        }
      }
    }

    // Follow the current waypoint (tile centre), advancing when close.
    while (this.path.length > 0) {
      const next = this.path[0];
      const centre = tileCenter(next, this.tileSize);
      const d = Math.hypot(centre.x - this.sprite.x, centre.y - this.sprite.y);
      if (d <= 6) {
        this.path.shift();
        continue;
      }
      const angle = Math.atan2(centre.y - this.sprite.y, centre.x - this.sprite.x);
      body.setVelocity(Math.cos(angle) * this.brain.speed, Math.sin(angle) * this.brain.speed);
      this.facing = angle;
      break;
    }

    if (this.path.length === 0 && distanceToTarget > this.config.waypointTolerance) {
      // Nothing left to follow but not there yet: steer straight at it and let
      // the next recalc take over.
      const angle = Math.atan2(target.y - this.sprite.y, target.x - this.sprite.x);
      body.setVelocity(Math.cos(angle) * this.brain.speed, Math.sin(angle) * this.brain.speed);
      this.facing = angle;
    }

    // Stuck detection: pushing a wall for too long forces a fresh path.
    const speed = Math.hypot(body.velocity.x, body.velocity.y);
    if (speed < 4) {
      this.stuckTime += dt;
      if (this.stuckTime > 1.2) {
        this.stuckTime = 0;
        this.lastPathAt = -Infinity;
        this.path = [];
        if (this.navTarget) {
          const myTile = pixelToTile({ x: this.sprite.x, y: this.sprite.y }, this.tileSize);
          const targetTile = pixelToTile(this.navTarget, this.tileSize);
          const retry = findPath(this.grid, myTile, targetTile, {
            blockedTiles,
            maxNodes: this.config.maxPathNodes,
          });
          if (!retry.found) this.pendingSignals.targetUnreachable = true;
        }
      }
    } else {
      this.stuckTime = 0;
    }
  }

  applyStateVisuals(out, now) {
    this.container.setPosition(this.sprite.x, this.sprite.y);

    if (out.facingTarget) {
      const wanted = Math.atan2(out.facingTarget.y - this.sprite.y, out.facingTarget.x - this.sprite.x);
      let delta = wanted - this.facing;
      while (delta > Math.PI) delta -= Math.PI * 2;
      while (delta < -Math.PI) delta += Math.PI * 2;
      this.facing += delta * 0.2;
    }
    this.container.setRotation(this.facing);

    const state = this.brain.state;
    let ringAlpha = 0.3;
    let auraAlpha = 0.04;

    switch (state) {
      case HUNTER_STATE.CHASE:
        ringAlpha = 1;
        auraAlpha = 0.1 + 0.06 * Math.sin(now / 110);
        break;
      case HUNTER_STATE.INVESTIGATE:
        ringAlpha = 0.7;
        auraAlpha = 0.07;
        break;
      case HUNTER_STATE.SEARCH:
      case HUNTER_STATE.SEARCH_LAST_KNOWN:
      case HUNTER_STATE.ADAPTIVE_SEARCH:
        ringAlpha = 0.55;
        auraAlpha = 0.06;
        break;
      case HUNTER_STATE.RETURN_TO_PATROL:
        ringAlpha = 0.3;
        auraAlpha = 0.03;
        break;
      default:
        ringAlpha = 0.35;
        auraAlpha = 0.04;
    }

    this.ring.setStrokeStyle(1, COLORS.emergencyRed, ringAlpha);
    this.aura.setFillStyle(COLORS.emergencyRed, Math.max(0.02, auraAlpha));
    this.eye.setFillStyle(state === HUNTER_STATE.CHASE ? 0xffffff : COLORS.emergencyRed, 1);
    this.cone.setAlpha(state === HUNTER_STATE.CHASE ? 1 : 0.7);

    // Slow rotation of the scan marks, faster when hunting.
    const spin = now / (state === HUNTER_STATE.CHASE ? 240 : 900);
    this.scanMarks[0].setPosition(Math.cos(spin) * 17, Math.sin(spin) * 17);
    this.scanMarks[1].setPosition(Math.cos(spin + Math.PI) * 17, Math.sin(spin + Math.PI) * 17);
  }

  destroy() {
    this.container?.destroy(true);
    this.sprite?.destroy();
  }
}
