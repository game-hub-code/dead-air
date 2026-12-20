// Phase 8: the on-screen controls.
//
// One virtual joystick, a sprint button, an interaction button and one button
// per ability. Everything here only writes into InputActions; the player and
// the equipment never see a pointer.
//
// Pointer handling is deliberately manual rather than per-object interactive
// sprites: every control keeps the id of the pointer that grabbed it, so two
// thumbs can move and fire an ability at the same time, and a finger that
// lifts off the edge of the screen still releases cleanly.

import Phaser from 'phaser';
import { COLORS } from '../../../../shared/constants/colors.js';
import { LAYERS } from '../../../../shared/constants/layers.js';
import { computeLayout } from './MobileLayout.js';
import { stickVector, thumbPosition, isWithinStick } from './JoystickMath.js';

const DEPTH = { BASE: LAYERS.HUD, LABEL: LAYERS.HUD + 2 };

const shortLabel = (label, name) => {
  const source = label || name || '';
  return source.split(/\s+/)[0].slice(0, 6).toUpperCase();
};

export class TouchControls {
  /**
   * @param {Phaser.Scene} scene
   * @param {import('./InputActions.js').InputActions} actions
   * @param {object} [options]
   * @param {object} [options.settings] the touch settings
   * @param {number} [options.abilityCount]
   * @param {string} [options.accentCss]
   */
  constructor(scene, actions, options = {}) {
    this.scene = scene;
    this.actions = actions;
    this.settings = options.settings ?? {};
    this.accentCss = options.accentCss ?? '#35d9e8';
    this.accent = Number.parseInt(this.accentCss.replace('#', ''), 16);
    this.abilityCount = options.abilityCount ?? 5;
    this.destroyed = false;

    /** pointer id -> 'joystick' | 'sprint' | 'interact' | `ability:<id>` */
    this.grabs = new Map();
    this.stickCentre = { x: 0, y: 0 };
    this.layout = null;
    this.prompt = null;
    this.abilityState = [];

    // Room for two thumbs plus the mouse pointer.
    scene.input.addPointer(3);

    this.build();
    this.layoutNow();
    this.bindPointerEvents();
  }

  // ------------------------------------------------------------------ build

  build() {
    const scene = this.scene;
    const fixed = (object) => object.setScrollFactor(0).setDepth(DEPTH.BASE);

    this.baseRing = fixed(scene.add.circle(0, 0, 60, COLORS.surfaceDark, 0.35).setStrokeStyle(2, this.accent, 0.55));
    this.thumb = fixed(scene.add.circle(0, 0, 26, this.accent, 0.75));

    this.sprintButton = fixed(scene.add.circle(0, 0, 34, COLORS.surfaceDark, 0.45).setStrokeStyle(2, this.accent, 0.6));
    this.sprintLabel = fixed(
      scene.add.text(0, 0, 'RUN', { fontFamily: 'monospace', fontSize: '12px', color: this.accentCss }).setOrigin(0.5)
    ).setDepth(DEPTH.LABEL);

    this.interactButton = fixed(scene.add.circle(0, 0, 38, COLORS.surfaceDark, 0.5).setStrokeStyle(2, COLORS.cyan, 0.9));
    this.interactLabel = fixed(
      scene.add.text(0, 0, 'USE', { fontFamily: 'monospace', fontSize: '10px', color: '#f0f2f5' }).setOrigin(0.5)
    ).setDepth(DEPTH.LABEL);
    this.setPrompt(null);

    this.abilityButtons = [];
    for (let i = 0; i < this.abilityCount; i += 1) {
      const circle = fixed(scene.add.circle(0, 0, 26, COLORS.surfaceDark, 0.5).setStrokeStyle(2, COLORS.mutedText, 0.8));
      const label = fixed(
        scene.add.text(0, 0, '', { fontFamily: 'monospace', fontSize: '10px', color: '#c8cdd6' }).setOrigin(0.5)
      ).setDepth(DEPTH.LABEL);
      const charges = fixed(
        scene.add.text(0, 0, '', { fontFamily: 'monospace', fontSize: '9px', color: this.accentCss }).setOrigin(0.5)
      ).setDepth(DEPTH.LABEL);
      this.abilityButtons.push({ circle, label, charges, id: null });
    }
  }

  /** The display objects that belong to the controls (for the UI camera). */
  collectObjects() {
    const objects = [this.baseRing, this.thumb, this.sprintButton, this.sprintLabel, this.interactButton, this.interactLabel];
    for (const button of this.abilityButtons) objects.push(button.circle, button.label, button.charges);
    return objects;
  }

  // ----------------------------------------------------------------- layout

  /** Recomputes the layout for the current viewport (also used on rotate). */
  layoutNow(viewport = {}) {
    const scene = this.scene;
    const layout = computeLayout(
      {
        width: viewport.width ?? scene.scale.width,
        height: viewport.height ?? scene.scale.height,
        insetTop: viewport.insetTop ?? this.settings.insetTop ?? 0,
        insetBottom: viewport.insetBottom ?? this.settings.insetBottom ?? 0,
        insetLeft: viewport.insetLeft ?? 0,
        insetRight: viewport.insetRight ?? 0,
      },
      {
        joystickSize: this.settings.joystickSize,
        hudScale: this.settings.hudScale,
        abilityLayout: this.settings.abilityLayout,
        abilityCount: this.abilityCount,
      }
    );
    this.layout = layout;
    this.stickCentre = { x: layout.joystick.x, y: layout.joystick.y };

    this.baseRing.setPosition(layout.joystick.x, layout.joystick.y).setRadius(layout.joystick.radius);
    this.thumb.setPosition(layout.joystick.x, layout.joystick.y).setRadius(layout.joystick.thumbRadius);

    this.sprintButton.setPosition(layout.sprint.x, layout.sprint.y).setRadius(layout.sprint.radius);
    this.sprintLabel.setPosition(layout.sprint.x, layout.sprint.y);

    this.interactButton.setPosition(layout.interact.x, layout.interact.y).setRadius(layout.interact.radius);
    this.interactLabel.setPosition(layout.interact.x, layout.interact.y);

    this.abilityButtons.forEach((button, i) => {
      const slot = layout.abilities[i];
      if (!slot) return;
      button.circle.setPosition(slot.x, slot.y).setRadius(slot.radius);
      button.label.setPosition(slot.x, slot.y - 5);
      button.charges.setPosition(slot.x, slot.y + 8);
    });

    // A finger that was mid-drag keeps its control; drop everything else so a
    // rotation cannot leave a button stuck down.
    this.actions.setTouchIntent({ active: false });
    this.actions.setInteractHeld('touch', false);
    this.grabs.clear();
    return layout;
  }

  // ---------------------------------------------------------------- pointer

  bindPointerEvents() {
    this.handlers = {
      down: (pointer) => this.onDown(pointer),
      move: (pointer) => this.onMove(pointer),
      up: (pointer) => this.onUp(pointer),
    };
    this.scene.input.on('pointerdown', this.handlers.down);
    this.scene.input.on('pointermove', this.handlers.move);
    this.scene.input.on('pointerup', this.handlers.up);
    this.scene.input.on('pointerupoutside', this.handlers.up);
    this.scene.game.events.on(Phaser.Core.Events.BLUR, this.handlers.up);
  }

  /** Which control, if any, a pointer position lands on. */
  controlAt(x, y) {
    const layout = this.layout;
    if (!layout) return null;
    for (const button of this.abilityButtons) {
      if (!button.id) continue;
      const centre = { x: button.circle.x, y: button.circle.y };
      if (Math.hypot(x - centre.x, y - centre.y) <= button.circle.radius * 1.15) return `ability:${button.id}`;
    }
    if (Math.hypot(x - layout.interact.x, y - layout.interact.y) <= layout.interact.radius * 1.15) return 'interact';
    if (Math.hypot(x - layout.sprint.x, y - layout.sprint.y) <= layout.sprint.radius * 1.15) return 'sprint';
    if (isWithinStick({ x, y }, this.stickCentre, layout.joystick.radius)) return 'joystick';
    return null;
  }

  onDown(pointer) {
    if (this.destroyed) return;
    const control = this.controlAt(pointer.x, pointer.y);
    if (!control) return;
    // One pointer per control: a second finger on the same button is ignored
    // rather than stealing the first.
    for (const existing of this.grabs.values()) {
      if (existing === control) return;
    }
    this.grabs.set(pointer.id, control);

    if (control === 'joystick') {
      this.updateStick(pointer);
    } else if (control === 'sprint') {
      this.actions.setTouchIntent({ ...this.actions.touchIntent, sprint: true, active: this.grabs.has(this.stickPointerId()) });
      this.sprintButton.setFillStyle(this.accent, 0.5);
    } else if (control === 'interact') {
      this.actions.setInteractHeld('touch', true);
      this.actions.pressInteract();
      this.interactButton.setFillStyle(COLORS.cyan, 0.35);
    } else if (control.startsWith('ability:')) {
      const id = control.slice('ability:'.length);
      this.actions.pressAbility(id);
      const button = this.abilityButtons.find((b) => b.id === id);
      button?.circle.setFillStyle(this.accent, 0.45);
    }
  }

  stickPointerId() {
    for (const [id, control] of this.grabs.entries()) if (control === 'joystick') return id;
    return null;
  }

  updateStick(pointer) {
    const layout = this.layout;
    const vector = stickVector(pointer.x - this.stickCentre.x, pointer.y - this.stickCentre.y, layout.joystick.radius, {
      sensitivity: this.settings.touchSensitivity,
    });
    const thumb = thumbPosition(this.stickCentre, pointer.x - this.stickCentre.x, pointer.y - this.stickCentre.y, layout.joystick.radius);
    this.thumb.setPosition(thumb.x, thumb.y);
    const sprintHeld = [...this.grabs.values()].includes('sprint');
    this.actions.setTouchIntent({ moveX: vector.moveX, moveY: vector.moveY, sprint: sprintHeld, active: vector.magnitude > 0 });
  }

  onMove(pointer) {
    if (this.destroyed) return;
    const control = this.grabs.get(pointer.id);
    if (control === 'joystick') this.updateStick(pointer);
  }

  onUp(pointer) {
    if (this.destroyed) return;
    const control = this.grabs.get(pointer?.id);
    if (!control) return;
    this.grabs.delete(pointer.id);

    if (control === 'joystick') {
      this.actions.setTouchIntent({ active: false });
      this.thumb.setPosition(this.stickCentre.x, this.stickCentre.y);
    } else if (control === 'sprint') {
      const stillOnStick = this.stickPointerId() !== null;
      this.actions.setTouchIntent({ ...this.actions.touchIntent, sprint: false, active: stillOnStick });
      this.sprintButton.setFillStyle(COLORS.surfaceDark, 0.45);
    } else if (control === 'interact') {
      this.actions.setInteractHeld('touch', false);
      this.interactButton.setFillStyle(COLORS.surfaceDark, 0.5);
    } else if (control.startsWith('ability:')) {
      const button = this.abilityButtons.find((b) => `ability:${b.id}` === control);
      button?.circle.setFillStyle(COLORS.surfaceDark, 0.5);
    }
  }

  // ------------------------------------------------------------------ state

  /** Shows or hides the interaction button for the current prompt. */
  setPrompt(prompt) {
    this.prompt = prompt ?? null;
    const available = Boolean(this.prompt);
    this.interactButton?.setVisible(available);
    this.interactLabel?.setVisible(available);
    if (available) {
      const text = String(this.prompt.label ?? 'USE').replace(/^\[E\]\s*/, '').toUpperCase();
      // Keep the label inside the circle: the button is a fixed size.
      this.interactLabel.setText(text.length > 8 ? `${text.slice(0, 7)}…` : text);
    }
    if (!available && this.actions) {
      this.actions.setInteractHeld('touch', false);
    }
  }

  /** Mirrors the equipment state onto the ability buttons. */
  setAbilityState(slots = []) {
    this.abilityState = slots;
    this.abilityButtons.forEach((button, i) => {
      const slot = slots[i];
      if (!slot) {
        button.id = null;
        button.circle.setVisible(false).setAlpha(0);
        button.label.setText('');
        button.charges.setText('');
        return;
      }
      button.id = slot.id;
      button.circle.setVisible(true);
      button.label.setText(shortLabel(slot.label, slot.name));
      const charges = slot.charges === null ? '∞' : String(slot.charges);
      button.charges.setText(slot.ready ? charges : slot.active ? 'ON' : `${Math.ceil(slot.cooldownRemaining)}`);
      button.circle.setStrokeStyle(2, slot.ready ? this.accent : COLORS.mutedText, slot.ready ? 0.95 : 0.6);
      button.circle.setFillStyle(slot.ready ? COLORS.surfaceDark : COLORS.surfaceSecondary, slot.ready ? 0.55 : 0.75);
      button.label.setColor(slot.ready ? '#f0f2f5' : '#89919f');
    });
  }

  /** True when a pointer is currently on any control (used to hide the mouse hint). */
  get active() {
    return this.grabs.size > 0;
  }

  destroy() {
    this.destroyed = true;
    if (this.handlers) {
      this.scene.input.off('pointerdown', this.handlers.down);
      this.scene.input.off('pointermove', this.handlers.move);
      this.scene.input.off('pointerup', this.handlers.up);
      this.scene.input.off('pointerupoutside', this.handlers.up);
      this.scene.game.events.off(Phaser.Core.Events.BLUR, this.handlers.up);
    }
    this.grabs.clear();
    for (const object of [this.baseRing, this.thumb, this.sprintButton, this.sprintLabel, this.interactButton, this.interactLabel]) {
      object?.destroy();
    }
    for (const button of this.abilityButtons) {
      button.circle.destroy();
      button.label.destroy();
      button.charges.destroy();
    }
    this.abilityButtons = [];
  }
}
