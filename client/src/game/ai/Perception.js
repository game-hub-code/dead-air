// Hunter perception (Phase 5): vision and hearing, as pure functions.
//
// Everything the Hunter is allowed to know comes out of this module. There is
// deliberately no way to ask "where is the player?" — only "can the Hunter
// see or hear this?" — which is what keeps the AI fair (spec §4, §6).

import {
  hasLineOfSight,
  countWallCrossings,
  pixelToTile,
  angleTo,
  angleDelta,
} from '../world/GridMath.js';
import { HUNTER_CONFIG, NOISE_STRENGTH } from '../../../../shared/constants/hunter.js';

/** Builds a discrete noise event for the Hunter to consider. */
export function makeNoiseEvent(kind, pixel, strength = NOISE_STRENGTH[kind] ?? 0.5) {
  return { kind, pixel: { x: pixel.x, y: pixel.y }, strength };
}

/**
 * Vision check. The Hunter sees the player only when all of these hold:
 * within vision radius, inside the field of view (or very close), and with an
 * unobstructed line of sight. Walls and closed doors block it.
 *
 * @returns {{ visible: boolean, distance: number, reason: string, inFov: boolean, losClear: boolean }}
 */
export function computePerception(params) {
  const {
    hunterPixel,
    facingAngle = 0,
    playerPixel,
    grid,
    blockedTiles = new Set(),
    tileSize = 32,
    config = HUNTER_CONFIG,
    visionMultiplier = 1,
  } = params;

  const distance = Math.hypot(playerPixel.x - hunterPixel.x, playerPixel.y - hunterPixel.y);
  const radius = config.visionRadius * visionMultiplier;

  if (distance > radius) {
    return { visible: false, distance, reason: 'out-of-range', inFov: false, losClear: false };
  }

  const angle = angleTo(hunterPixel, playerPixel);
  const halfFov = (config.visionHalfAngleDeg * Math.PI) / 180;
  const withinFov = Math.abs(angleDelta(angle, facingAngle)) <= halfFov;
  const inFov = withinFov || distance <= config.closeSenseRadius;

  if (!inFov) {
    return { visible: false, distance, reason: 'outside-fov', inFov: false, losClear: false };
  }

  const losClear = hasLineOfSight(
    grid,
    pixelToTile(hunterPixel, tileSize),
    pixelToTile(playerPixel, tileSize),
    blockedTiles
  );

  if (!losClear) {
    return { visible: false, distance, reason: 'blocked', inFov, losClear: false };
  }

  return { visible: true, distance, reason: 'visible', inFov, losClear: true };
}

/**
 * Hearing check. Sound travels a radius that scales with the event's strength
 * and the Hunter's (adapted) sensitivity, and loses strength for every wall
 * between the source and the Hunter. A heard event yields an approximate
 * position — never the player's exact coordinates — so the Hunter investigates
 * an area, not a person.
 *
 * @returns {{ heard: boolean, distance: number, walls: number, effectiveStrength: number, position?: {x:number,y:number} }}
 */
export function evaluateNoise(params) {
  const {
    event,
    hunterPixel,
    grid,
    blockedTiles = new Set(),
    tileSize = 32,
    config = HUNTER_CONFIG,
    hearingMultiplier = 1,
    rng = Math.random,
  } = params;

  const distance = Math.hypot(event.pixel.x - hunterPixel.x, event.pixel.y - hunterPixel.y);
  const walls = countWallCrossings(
    grid,
    pixelToTile(event.pixel, tileSize),
    pixelToTile(hunterPixel, tileSize),
    blockedTiles
  );

  const effectiveStrength = event.strength * Math.pow(config.wallAttenuation, walls);
  const radius = config.hearingBaseRadius * effectiveStrength * hearingMultiplier;
  const heard = effectiveStrength >= config.hearingMinStrength && distance <= radius;

  if (!heard) {
    return { heard: false, distance, walls, effectiveStrength };
  }

  // Positional uncertainty: a heard sound is a rough direction, not a fix.
  const error = config.noisePositionError;
  const jitterAngle = rng() * Math.PI * 2;
  const jitterRadius = rng() * error;
  return {
    heard: true,
    distance,
    walls,
    effectiveStrength,
    position: {
      x: event.pixel.x + Math.cos(jitterAngle) * jitterRadius,
      y: event.pixel.y + Math.sin(jitterAngle) * jitterRadius,
    },
  };
}

/**
 * Cheap distance gate used before doing any real perception work, so the AI
 * does not run a line-of-sight check for a player on the other side of the
 * facility.
 */
export function isWithinPerceptionEnvelope(hunterPixel, playerPixel, config = HUNTER_CONFIG, visionMultiplier = 1) {
  const maxRadius = Math.max(config.visionRadius * visionMultiplier, config.hearingBaseRadius);
  return Math.hypot(playerPixel.x - hunterPixel.x, playerPixel.y - hunterPixel.y) <= maxRadius;
}
