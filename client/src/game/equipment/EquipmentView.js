import Phaser from 'phaser';
import { COLORS } from '../../../../shared/constants/colors.js';
import { ABILITY_DEFS, ABILITY_ID } from '../../../../shared/constants/equipment.js';
import { computeThrowTarget, computeFirewallTiles, firewallBlockKeys, Decoy } from './EffectRules.js';

const DEPTH = { WORLD_EFFECT: 3, OVERLAY: 4 };

/**
 * Phase 6: the Phaser side of the equipment.
 *
 * Owns the short-lived world objects the abilities create (bomb ping, decoy,
 * firewall, cloak shimmer), keeps them in sync with their timers, and cleans
 * every one of them up on expiry. All the rules live in EffectRules.js and
 * EquipmentSystem.js.
 */
export class EquipmentView {
  constructor(scene, options = {}) {
    this.scene = scene;
    this.grid = options.grid;
    this.tileSize = options.tileSize ?? 32;
    this.audio = options.audio ?? null;

    /** @type {{decoy: Decoy, visual: Phaser.GameObjects.Container, dissolveAt: number}[]} */
    this.decoys = [];
    /** @type {{tiles: object[], visual: Phaser.GameObjects.Rectangle, remaining: number, expired: boolean}[]} */
    this.firewalls = [];
    this.pulses = [];
    this.cloakVisual = null;
  }

  // ------------------------------------------------------------ pulse scanner

  pulseScan(pixel, range) {
    for (let i = 0; i < 2; i++) {
      const ring = this.scene.add
        .circle(pixel.x, pixel.y, range, COLORS.cyan, 0)
        .setStrokeStyle(2, COLORS.cyan, 0.5)
        .setDepth(DEPTH.WORLD_EFFECT)
        .setScale(0.15);
      this.scene.tweens.add({
        targets: ring,
        scale: 1,
        alpha: 0,
        delay: i * 180,
        duration: 620,
        onComplete: () => ring.destroy(),
      });
      this.pulses.push(ring);
    }
  }

  // -------------------------------------------------------------- noise bomb

  /** Resolves the landing point and draws the throw + ping. Returns the landing pixel. */
  throwBomb(playerPixel, facingAngle, blockedTiles = new Set()) {
    const def = ABILITY_DEFS[ABILITY_ID.NOISE_BOMB];
    const { pixel, tile } = computeThrowTarget(playerPixel, facingAngle, def.throwRange, this.grid, this.tileSize, blockedTiles);

    const dot = this.scene.add
      .circle(playerPixel.x, playerPixel.y, 4, COLORS.emergencyRed, 1)
      .setDepth(DEPTH.WORLD_EFFECT);
    this.scene.tweens.add({
      targets: dot,
      x: pixel.x,
      y: pixel.y,
      duration: 240,
      ease: 'Quad.easeOut',
      onComplete: () => {
        dot.destroy();
        const ping = this.scene.add
          .circle(pixel.x, pixel.y, 18, COLORS.emergencyRed, 0.25)
          .setDepth(DEPTH.WORLD_EFFECT);
        this.scene.tweens.add({
          targets: ping,
          radius: 96,
          alpha: 0,
          duration: 520,
          onComplete: () => ping.destroy(),
        });
      },
    });

    return { pixel, tile };
  }

  // -------------------------------------------------------------- ghost decoy

  deployDecoy(pixel, options = {}) {
    const def = ABILITY_DEFS[ABILITY_ID.GHOST_DECOY];
    const decoy = new Decoy({
      pixel,
      lifetimeSeconds: def.durationSeconds,
      noiseIntervalSeconds: def.noiseIntervalSeconds,
      noiseStrength: def.noiseStrength,
      identifyRadius: def.identifyRadius,
      wanderRadius: def.wanderRadius,
      rng: options.rng,
    });

    const body = this.scene.add
      .rectangle(0, 0, 14, 14, COLORS.cyan, 0.16)
      .setStrokeStyle(1, COLORS.cyan, 0.8);
    const ring = this.scene.add.circle(0, 0, 13).setStrokeStyle(1, COLORS.cyan, 0.35);
    const container = this.scene.add.container(pixel.x, pixel.y, [ring, body]).setDepth(DEPTH.WORLD_EFFECT);
    this.scene.tweens.add({ targets: body, alpha: { from: 0.16, to: 0.4 }, duration: 520, yoyo: true, repeat: -1 });

    this.decoys.push({ decoy, visual: container, dissolveAt: 0 });
    return decoy;
  }

  // ----------------------------------------------------------------- firewall

  deployFirewall(playerPixel, facingAngle, blockedTiles = new Set()) {
    const def = ABILITY_DEFS[ABILITY_ID.FIREWALL];
    const tiles = computeFirewallTiles(playerPixel, facingAngle, {
      grid: this.grid,
      tileSize: this.tileSize,
      spanTiles: def.spanTiles,
      deployDistance: def.deployDistance,
      blockedTiles,
    });
    if (tiles.length === 0) return null;

    const xs = tiles.map((t) => t.x);
    const ys = tiles.map((t) => t.y);
    const minX = Math.min(...xs);
    const minY = Math.min(...ys);
    const maxX = Math.max(...xs);
    const maxY = Math.max(...ys);
    const width = (maxX - minX + 1) * this.tileSize;
    const height = (maxY - minY + 1) * this.tileSize;

    const visual = this.scene.add
      .rectangle(
        (minX * this.tileSize) + width / 2,
        (minY * this.tileSize) + height / 2,
        width,
        height,
        COLORS.emergencyRed,
        0.22
      )
      .setStrokeStyle(2, COLORS.emergencyRed, 0.9)
      .setDepth(DEPTH.WORLD_EFFECT);
    this.scene.tweens.add({ targets: visual, alpha: { from: 0.8, to: 1 }, duration: 160, yoyo: true, repeat: -1 });

    const wall = { tiles, visual, remaining: def.durationSeconds, expired: false };
    this.firewalls.push(wall);
    return wall;
  }

  // -------------------------------------------------------------------- cloak

  setCloaked(active, playerSprite) {
    if (!playerSprite) return;
    if (active) {
      playerSprite.setAlpha(0.55);
      if (!this.cloakVisual) {
        this.cloakVisual = this.scene.add
          .circle(playerSprite.x, playerSprite.y, 20)
          .setStrokeStyle(1, COLORS.cyan, 0.55)
          .setDepth(DEPTH.OVERLAY);
      }
    } else {
      playerSprite.setAlpha(1);
      this.cloakVisual?.destroy();
      this.cloakVisual = null;
    }
  }

  // ------------------------------------------------------------------- update

  /**
   * Ticks decoys and firewalls.
   * @returns {{noiseEvents: object[], identified: object[]}}
   */
  update(deltaSeconds, context = {}) {
    const dt = Number.isFinite(deltaSeconds) && deltaSeconds > 0 ? Math.min(deltaSeconds, 0.25) : 0;
    const noiseEvents = [];
    const identified = [];

    for (let i = this.decoys.length - 1; i >= 0; i--) {
      const entry = this.decoys[i];
      const out = entry.decoy.update(dt, { hunterPixel: context.hunterPixel ?? null });
      entry.visual.setPosition(out.position.x, out.position.y);
      for (const event of out.noiseEvents) noiseEvents.push(event);

      if (out.expired) {
        if (out.identified) identified.push({ ...out.position });
        entry.visual.destroy();
        this.decoys.splice(i, 1);
      }
    }

    for (let i = this.firewalls.length - 1; i >= 0; i--) {
      const wall = this.firewalls[i];
      wall.remaining -= dt;
      if (wall.remaining <= 0) {
        wall.expired = true;
        wall.visual.destroy();
        this.firewalls.splice(i, 1);
      }
    }

    if (this.cloakVisual && context.playerPixel) {
      this.cloakVisual.setPosition(context.playerPixel.x, context.playerPixel.y);
    }

    return { noiseEvents, identified };
  }

  /** Tiles the Hunter cannot path through because of live firewalls. */
  firewallBlockKeys() {
    return firewallBlockKeys(this.firewalls);
  }

  destroy() {
    for (const entry of this.decoys) entry.visual.destroy();
    for (const wall of this.firewalls) wall.visual.destroy();
    this.decoys = [];
    this.firewalls = [];
    this.cloakVisual?.destroy();
    this.cloakVisual = null;
  }
}
