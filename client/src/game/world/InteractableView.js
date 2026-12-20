import Phaser from 'phaser';
import { COLORS } from '../../../../shared/constants/colors.js';
import { INTERACTABLE_TYPE } from '../../../../shared/constants/gameplay.js';
import { LAYERS } from '../../../../shared/constants/layers.js';

/**
 * Phase 4: the Phaser side of the interactables. Renders each placed object,
 * gives the security doors real collision, and keeps the visuals in step with
 * GameState. All the interaction *rules* live in systems/InteractionSystem.js
 * and state/GameState.js — this file only draws and moves bodies.
 */
// Above the atmosphere darkness layer: a powered terminal or a data fragment
// must stay discoverable in an unlit corner, which is exactly what the Phase 6
// darkness broke. The depth contract lives in shared/constants/layers.js.
const ABOVE_DARKNESS = LAYERS.INTERACTABLE;

export class InteractableView {
  /**
   * @param {Phaser.Scene} scene
   * @param {{ interactables: object[], doors: object[] }} plan
   * @param {number} tileSize
   */
  constructor(scene, plan, tileSize = 32) {
    this.scene = scene;
    this.tileSize = tileSize;
    this.entries = new Map();
    this.doorsGroup = scene.physics.add.staticGroup();

    plan.doors.forEach((door) => this.createDoor(door));
    plan.interactables.forEach((obj) => this.createObject(obj));
  }

  /** Plain descriptors consumed by the pure interaction system. */
  getInteractables() {
    return [...this.entries.values()].map((entry) => entry.object);
  }

  getDoors() {
    return [...this.entries.values()].filter((e) => e.object.type === INTERACTABLE_TYPE.SECURITY_DOOR).map((e) => e.object);
  }

  createObject(obj) {
    const { x, y } = obj.pixel;
    let visual;
    let label = null;

    switch (obj.type) {
      case INTERACTABLE_TYPE.FRAGMENT:
        visual = this.scene.add
          .rectangle(x, y, 12, 12, COLORS.cyan)
          .setStrokeStyle(1, 0xffffff, 0.8);
        // A slow pulse so a small pickup still reads at a glance. The floor
        // stays high (0.7) because a fragment in an unlit corner is the one
        // thing a player must never walk past: at 0.45 it disappeared.
        this.scene.tweens.add({
          targets: visual,
          alpha: { from: 1, to: 0.7 },
          duration: 900,
          yoyo: true,
          repeat: -1,
        });
        break;

      case INTERACTABLE_TYPE.DATA_TERMINAL:
        visual = this.scene.add
          .rectangle(x, y, 26, 18, COLORS.surfaceSecondary)
          .setStrokeStyle(2, COLORS.cyan, 0.9);
        break;

      case INTERACTABLE_TYPE.ACCESS_PANEL:
        visual = this.scene.add
          .rectangle(x, y, 20, 20, COLORS.surfaceSecondary)
          .setStrokeStyle(2, COLORS.emergencyRed, 0.9);
        break;

      case INTERACTABLE_TYPE.EXTRACTION:
        visual = this.scene.add
          .rectangle(x, y, 34, 34, COLORS.surfaceDark)
          .setStrokeStyle(2, COLORS.emergencyRed, 1);
        label = this.scene.add
          .text(x, y - 30, 'EXTRACTION', {
            fontFamily: 'monospace',
            fontSize: '9px',
            color: '#ff304f',
          })
          .setOrigin(0.5)
          .setDepth(LAYERS.GROUND);
        break;

      default:
        visual = this.scene.add.rectangle(x, y, 16, 16, COLORS.mutedText);
    }

    visual.setDepth(ABOVE_DARKNESS);
    if (label) label.setDepth(LAYERS.INTERACTABLE_LABEL);
    this.entries.set(obj.id, { object: obj, visual, label });
  }

  createDoor(door) {
    const { rect, pixel } = door;
    const t = this.tileSize;
    const visual = this.scene.add
      .rectangle(pixel.x, pixel.y, rect.w * t, rect.h * t, COLORS.emergencyRed, 0.35)
      .setStrokeStyle(2, COLORS.emergencyRed, 1);

    this.scene.physics.add.existing(visual, true);
    this.doorsGroup.add(visual);

    const label = this.scene.add
      .text(pixel.x, pixel.y - (rect.h * t) / 2 - 9, 'LOCKED', {
        fontFamily: 'monospace',
        fontSize: '9px',
        color: '#ff304f',
      })
      .setOrigin(0.5)
      .setDepth(LAYERS.GROUND);

    visual.setDepth(ABOVE_DARKNESS);
    label.setDepth(LAYERS.INTERACTABLE_LABEL);
    this.entries.set(door.id, { object: door, visual, label, body: visual.body });
  }

  /**
   * Pulse Scanner reveal (Phase 6). While active, interactables inside the
   * scan radius are drawn at full strength regardless of distance, so the
   * scanner shows through walls; everything outside the radius is left as it
   * was. Passing false restores normal rendering.
   */
  setReveal(active, range = 0, origin = null) {
    if (!active) {
      if (this.revealRings) {
        for (const ring of this.revealRings) ring.destroy();
        this.revealRings = null;
      }
      for (const entry of this.entries.values()) {
        entry.visual.setAlpha(1);
      }
      return;
    }
    if (!origin) return;

    for (const entry of this.entries.values()) {
      const dx = entry.object.pixel.x - origin.x;
      const dy = entry.object.pixel.y - origin.y;
      const inRange = Math.hypot(dx, dy) <= range;
      entry.visual.setAlpha(inRange ? 1 : 0.35);
      if (inRange && entry.label) entry.label.setAlpha(1);
    }

    // A ring showing the scanned area, redrawn only while the scan is live.
    if (!this.revealRings) this.revealRings = [];
    for (const ring of this.revealRings) ring.destroy();
    this.revealRings = [
      this.scene.add.circle(origin.x, origin.y, range, COLORS.cyan, 0).setStrokeStyle(1, COLORS.cyan, 0.18).setDepth(2),
    ];
  }

  /**
   * Applies game state to the visuals: collected fragments disappear, used
   * terminals read as active, open doors lose their collision and their
   * LOCKED label.
   */
  syncState(gameState) {
    for (const entry of this.entries.values()) {
      const { object, visual, label, body } = entry;

      switch (object.type) {
        case INTERACTABLE_TYPE.FRAGMENT:
          if (gameState.isFragmentCollected(object.id) && visual.visible) {
            visual.setVisible(false);
            this.scene.tweens.killTweensOf(visual);
          }
          break;

        case INTERACTABLE_TYPE.DATA_TERMINAL:
        case INTERACTABLE_TYPE.ACCESS_PANEL:
          if (gameState.isTerminalActive(object.id)) {
            visual.setFillStyle(COLORS.cyan, 0.55);
            visual.setStrokeStyle(2, COLORS.cyan, 1);
          }
          break;

        case INTERACTABLE_TYPE.SECURITY_DOOR: {
          const open = gameState.isDoorOpen(object.id);
          if (open && body && body.enable) {
            body.enable = false;
            visual.setFillStyle(COLORS.surfaceDark, 0.25);
            visual.setStrokeStyle(1, COLORS.cyan, 0.4);
            if (label) label.setText('OPEN').setColor('#35d9e8').setAlpha(0.6);
          } else if (!open && body && !body.enable) {
            // Doors never re-lock in Phase 4; kept for symmetry so a future
            // closing door cannot silently keep a stale disabled body.
            body.enable = true;
            visual.setFillStyle(COLORS.emergencyRed, 0.35);
            visual.setStrokeStyle(2, COLORS.emergencyRed, 1);
            if (label) label.setText('LOCKED').setColor('#ff304f').setAlpha(1);
          }
          break;
        }

        case INTERACTABLE_TYPE.EXTRACTION: {
          if (gameState.missionComplete) {
            visual.setFillStyle(COLORS.cyan, 0.8);
            visual.setStrokeStyle(2, COLORS.cyan, 1);
            if (label) label.setText('EXTRACTED').setColor('#35d9e8');
          } else if (gameState.extractionState === 'in-progress') {
            visual.setStrokeStyle(3, COLORS.cyan, 1);
          } else if (gameState.canExtract().ok) {
            visual.setStrokeStyle(3, COLORS.cyan, 0.9);
            if (label) label.setText('READY').setColor('#35d9e8');
          } else {
            visual.setStrokeStyle(2, COLORS.emergencyRed, 1);
            if (label) label.setText('LOCKED').setColor('#ff304f');
          }
          break;
        }

        default:
          break;
      }
    }
  }
}
