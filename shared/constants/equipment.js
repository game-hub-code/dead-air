// Phase 6: every equipment tunable in one place, plus the settings defaults.
// Framework-free so the client, the tests and a future server share one source
// of truth. Balance notes are inline.

import { DEFAULT_TOUCH_SETTINGS } from './controls.js';

export const ABILITY_ID = {
  PULSE_SCANNER: 'pulse-scanner',
  NOISE_BOMB: 'noise-bomb',
  GHOST_DECOY: 'ghost-decoy',
  FIREWALL: 'firewall',
  SIGNAL_CLOAK: 'signal-cloak',
};

/**
 * Ability definitions. `key` is the number key that fires it.
 * Charges: `null` means unlimited (cooldown is the only limit).
 */
export const ABILITY_DEFS = {
  [ABILITY_ID.PULSE_SCANNER]: {
    id: ABILITY_ID.PULSE_SCANNER,
    label: 'PULSE',
    name: 'Pulse Scanner',
    key: '1',
    cooldownSeconds: 12,
    charges: null,
    durationSeconds: 4,
    range: 320,
    // Reveals through walls (that is its purpose), but the Hunter is only
    // revealed when within range AND in line of sight.
    revealsThroughWalls: true,
    revealsHunterRequiresLos: true,
    noiseStrength: 0.35,
    description: 'Ping the area. Objects show through walls; the Hunter only if you can see it.',
  },

  [ABILITY_ID.NOISE_BOMB]: {
    id: ABILITY_ID.NOISE_BOMB,
    label: 'BOMB',
    name: 'Noise Bomb',
    key: '2',
    cooldownSeconds: 16,
    charges: 3,
    durationSeconds: 0,
    throwRange: 260,
    // Louder than a sprint step (1.0) so it pulls the Hunter away.
    noiseStrength: 1.6,
    description: 'Throw a noise emitter. The Hunter investigates the sound, not you.',
  },

  [ABILITY_ID.GHOST_DECOY]: {
    id: ABILITY_ID.GHOST_DECOY,
    label: 'DECOY',
    name: 'Ghost Decoy',
    key: '3',
    cooldownSeconds: 24,
    charges: 2,
    durationSeconds: 10,
    deployRange: 140,
    // Footstep noise the decoy emits while it runs.
    noiseStrength: 0.75,
    noiseIntervalSeconds: 0.7,
    // When the Hunter gets this close the decoy is identified and dispelled.
    identifyRadius: 56,
    // The decoy drifts between nearby points so it reads as movement.
    wanderRadius: 72,
    description: 'Deploy a false signature. It buys seconds, not safety.',
  },

  [ABILITY_ID.FIREWALL]: {
    id: ABILITY_ID.FIREWALL,
    label: 'WALL',
    name: 'Firewall',
    key: '4',
    cooldownSeconds: 26,
    charges: 2,
    durationSeconds: 8,
    // Barrier is placed this far in front of the player, spanning 2 tiles.
    deployDistance: 40,
    spanTiles: 2,
    // The barrier blocks the Hunter only. The player's own field passes
    // through it, so it can never trap the player.
    blocksPlayer: false,
    blocksHunter: true,
    noiseStrength: 0.5,
    description: 'Seal a corridor behind you. Blocks the Hunter, never you.',
  },

  [ABILITY_ID.SIGNAL_CLOAK]: {
    id: ABILITY_ID.SIGNAL_CLOAK,
    label: 'CLOAK',
    name: 'Signal Cloak',
    key: '5',
    cooldownSeconds: 20,
    charges: 2,
    durationSeconds: 6,
    // Multipliers while active. Never zero: the Hunter can still hear a sprint
    // or see you at close range.
    noiseMultiplier: 0.25,
    visibilityMultiplier: 0.55,
    noiseStrength: 0.2,
    description: 'Damp your signal. Quieter and harder to see, never invisible.',
  },
};

/** Settings defaults. Anything missing or invalid falls back to these. */
export const DEFAULT_SETTINGS = {
  masterVolume: 0.8,
  musicVolume: 0.5,
  ambientVolume: 0.7,
  sfxVolume: 0.8,
  muted: false,
  screenShake: true,
  effectsIntensity: 'normal', // 'normal' | 'reduced'
  graphicsQuality: 'high', // 'high' | 'low'
  // Phase 8 touch settings live in their own module but are part of the same
  // persisted settings object.
  ...DEFAULT_TOUCH_SETTINGS,
};

export const SETTINGS_STORAGE_KEY = 'deadair.settings.v1';

/** Atmosphere tuning. */
export const ATMOSPHERE_CONFIG = {
  darknessAlpha: 0.55, // max darkness at the edges of the light
  playerLightRadius: 240,
  playerLightFlicker: 0.06,
  lightRefreshIntervalMs: 60, // the light mask is redrawn ~16 times a second
  emergencyLightRadius: 120,
  emergencyLightFlickerChance: 0.02, // per refresh tick, per light
  anomalyIntervalRange: [18, 42], // seconds between visual anomalies
  anomalyDurationMs: 900,
  dangerVignetteAlpha: 0.22,
  dangerPulseSpeed: 3.2,
};
