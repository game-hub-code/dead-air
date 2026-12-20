// Phase 8: the virtual joystick's maths, with no Phaser in sight.
//
// A stick is a centre, a radius and a finger. Everything that can go wrong
// with one (a finger that wanders outside the base, a dead zone that eats
// small movements, a sensitivity setting that makes diagonals faster) is
// decided here and tested directly.

import { STICK_DEADZONE } from '../../../../shared/constants/controls.js';

const finite = (value) => (typeof value === 'number' && Number.isFinite(value) ? value : 0);
const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

/**
 * Clamps a displacement to the stick's circle.
 * @returns {{ x: number, y: number, distance: number }}
 */
export function clampToCircle(dx, dy, radius) {
  const r = Math.max(1, finite(radius));
  const x = finite(dx);
  const y = finite(dy);
  const distance = Math.hypot(x, y);
  if (distance <= r) return { x, y, distance };
  const scale = r / distance;
  return { x: x * scale, y: y * scale, distance: r };
}

/**
 * Turns a finger displacement into a movement intent.
 *
 * The result is normalised direction times a 0..1 magnitude, so pushing the
 * stick half way walks at half speed and a diagonal is never faster than a
 * straight line.
 *
 * @param {number} dx finger x minus centre x
 * @param {number} dy finger y minus centre y
 * @param {number} radius stick radius in pixels
 * @param {{ deadzone?: number, sensitivity?: number }} [options]
 * @returns {{ moveX: number, moveY: number, magnitude: number }}
 */
export function stickVector(dx, dy, radius, options = {}) {
  const deadzone = clamp(finite(options.deadzone ?? STICK_DEADZONE), 0, 0.9);
  const sensitivity = clamp(finite(options.sensitivity ?? 1) || 1, 0.5, 1.5);
  const clamped = clampToCircle(dx, dy, radius);
  if (clamped.distance === 0) return { moveX: 0, moveY: 0, magnitude: 0 };

  const travel = clamped.distance / Math.max(1, finite(radius));
  if (travel <= deadzone) return { moveX: 0, moveY: 0, magnitude: 0 };

  // Rescale so movement starts at 0 just past the dead zone instead of jumping
  // straight to a walking pace.
  const magnitude = clamp(((travel - deadzone) / (1 - deadzone)) * sensitivity, 0, 1);
  if (magnitude === 0) return { moveX: 0, moveY: 0, magnitude: 0 };

  return {
    moveX: (clamped.x / clamped.distance) * magnitude,
    moveY: (clamped.y / clamped.distance) * magnitude,
    magnitude,
  };
}

/** Where the thumb should be drawn for a finger position. */
export function thumbPosition(centre, dx, dy, radius) {
  const clamped = clampToCircle(dx, dy, radius);
  return { x: finite(centre?.x) + clamped.x, y: finite(centre?.y) + clamped.y };
}

/** True when a pointer that started elsewhere counts as a stick grab. */
export function isWithinStick(pointer, centre, radius, slack = 1.4) {
  if (!pointer || !centre) return false;
  return Math.hypot(finite(pointer.x) - finite(centre.x), finite(pointer.y) - finite(centre.y)) <= Math.max(1, radius) * slack;
}
