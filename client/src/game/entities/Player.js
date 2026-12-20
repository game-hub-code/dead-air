import { COLORS } from '../../../../shared/constants/colors.js';
import { LAYERS } from '../../../../shared/constants/layers.js';

// Phase 9: the movement numbers live in shared/constants/movement.js so the
// authoritative server runs exactly the same rules as the client.
import {
  BASE_SPEED,
  SPRINT_SPEED,
  STAMINA_MAX,
  STAMINA_DRAIN_PER_SEC,
  STAMINA_REGEN_PER_SEC,
  STAMINA_MIN_TO_SPRINT,
  PLAYER_SIZE,
} from '../../../../shared/constants/movement.js';

// Upper bound on a single update's deltaSeconds. Protects the stamina
// drain/regen math (the only place this delta is used as a multiplier —
// velocity itself is a rate set via setVelocity and is not scaled by this
// delta) from spikes caused by a backgrounded tab, a debugger pause, or
// any caller passing an unusually large or malformed delta. 250ms is well
// above a normal frame (16.6ms at 60fps) but small enough to be
// unnoticeable during real play.
const MOVE_DEADZONE = 0.12;
/** How far the stick must travel for a walk to be at full loudness. */
const WALK_FULL_PRESS = 0.6;

const clampAxis = (value) => {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 0;
  return Math.max(-1, Math.min(1, value));
};

const MAX_DELTA_SECONDS = 0.25;

/**
 * Returns a safe, clamped deltaSeconds: NaN/undefined/negative values
 * become 0 (no simulation step), and anything above MAX_DELTA_SECONDS is
 * clamped down. This keeps stamina and movement math deterministic even
 * if the caller ever passes a malformed or extreme delta.
 */
function sanitizeDelta(deltaSeconds) {
  if (typeof deltaSeconds !== 'number' || !Number.isFinite(deltaSeconds) || deltaSeconds <= 0) {
    return 0;
  }
  return Math.min(deltaSeconds, MAX_DELTA_SECONDS);
}

/**
 * Player entity: arcade-physics body + attributes required by spec §7.
 * Rendered as a placeholder rectangle until real art exists (§2.1: never
 * fake a system, but placeholder art != fake functionality).
 */
export class Player {
  constructor(scene, x, y) {
    this.scene = scene;

    this.sprite = scene.add.rectangle(x, y, PLAYER_SIZE, PLAYER_SIZE, COLORS.cyan);
    // Above the atmosphere darkness layer, so the player is visible in any
    // corner of any room (Phase 7 fix for "things in corners are not visible").
    this.sprite.setDepth(LAYERS.PLAYER);
    scene.physics.add.existing(this.sprite);
    this.sprite.body.setCollideWorldBounds(true);
    this.sprite.body.setSize(PLAYER_SIZE, PLAYER_SIZE);

    this.health = 100;
    this.maxHealth = 100;
    this.stamina = STAMINA_MAX;
    this.maxStamina = STAMINA_MAX;
    this.isSprinting = false;
    this.staminaDepleted = false; // true while stamina is too low to sprint (HUD feedback)
    this.noiseLevel = 0; // 0..1, consumed by Hunter perception systems later
    this.interacting = false;
  }

  get x() { return this.sprite.x; }
  get y() { return this.sprite.y; }

  /**
   * Keyboard entry point, kept for the existing callers and tests: it turns
   * key states into the same intent object touch input produces and hands it
   * to applyIntent(). Keyboard and touch therefore share one movement path.
   *
   * @param {Phaser.Types.Input.Keyboard.CursorKeys & {w:any,a:any,s:any,d:any,shift:any}} keys
   * @param {number} deltaSeconds
   */
  update(keys, deltaSeconds) {
    // WASD and the arrow keys are equivalent (Phase 4 controls). The arrow
    // bindings are optional so a caller that only supplies WASD still works.
    let moveX = 0;
    let moveY = 0;
    if (keys.a?.isDown || keys.left?.isDown) moveX -= 1;
    if (keys.d?.isDown || keys.right?.isDown) moveX += 1;
    if (keys.w?.isDown || keys.up?.isDown) moveY -= 1;
    if (keys.s?.isDown || keys.down?.isDown) moveY += 1;
    return this.applyIntent({ moveX, moveY, sprint: keys.shift?.isDown === true }, deltaSeconds);
  }

  /**
   * The single movement path. `intent` is analog: moveX/moveY in [-1, 1] (a
   * virtual joystick can be pushed halfway) and a sprint flag. The direction
   * is normalised so a diagonal is never faster than a straight line, while
   * the magnitude still scales speed, which is what makes a thumbstick feel
   * like a thumbstick rather than a d-pad.
   *
   * @param {{ moveX?: number, moveY?: number, sprint?: boolean }} intent
   * @param {number} deltaSeconds
   */
  applyIntent(intent = {}, deltaSeconds) {
    const body = this.sprite.body;
    const dt = sanitizeDelta(deltaSeconds);

    const rawX = clampAxis(intent.moveX);
    const rawY = clampAxis(intent.moveY);
    const rawLength = Math.hypot(rawX, rawY);
    const magnitude = Math.min(1, rawLength);
    const isMoving = magnitude > MOVE_DEADZONE;

    const wantsSprint = intent.sprint === true && isMoving;
    const canSprint = this.stamina > STAMINA_MIN_TO_SPRINT;
    this.isSprinting = wantsSprint && canSprint;

    // Stamina drain/regen (spec §7 Sprinting requirements).
    if (this.isSprinting) {
      this.stamina = Math.max(0, this.stamina - STAMINA_DRAIN_PER_SEC * dt);
    } else {
      this.stamina = Math.min(this.maxStamina, this.stamina + STAMINA_REGEN_PER_SEC * dt);
    }

    this.staminaDepleted = this.stamina <= STAMINA_MIN_TO_SPRINT;

    const speed = (this.isSprinting ? SPRINT_SPEED : BASE_SPEED) * (isMoving ? magnitude : 0);

    if (isMoving) {
      body.setVelocity((rawX / rawLength) * speed, (rawY / rawLength) * speed);
    } else {
      body.setVelocity(0, 0);
    }

    // Noise model: 0 when idle, scales with sprint and with how hard the stick
    // is pushed, so creeping on a phone is genuinely quieter than running.
    this.noiseLevel = !isMoving ? 0 : this.isSprinting ? 1 : 0.35 * Math.min(1, magnitude / WALK_FULL_PRESS);
  }

  destroy() {
    this.sprite.destroy();
  }
}
