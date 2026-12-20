// THE HUNTER tuning (Phase 5). Framework-free, imported by the client, the
// AI modules and the tests.
//
// Balance intent:
//   player walk 160 px/s, player sprint 260 px/s
//   hunter patrol 95, investigate 125, search 115, chase 190
// The Hunter is faster than a walking player and slower than a sprinting one,
// so escaping costs stamina but is always possible. Nothing here lets the
// Hunter exceed the player's sprint speed.

export const HUNTER_STATE = {
  PATROL: 'PATROL',
  INVESTIGATE: 'INVESTIGATE',
  SEARCH: 'SEARCH',
  CHASE: 'CHASE',
  SEARCH_LAST_KNOWN: 'SEARCH_LAST_KNOWN',
  ADAPTIVE_SEARCH: 'ADAPTIVE_SEARCH',
  RETURN_TO_PATROL: 'RETURN_TO_PATROL',
};

export const HUNTER_CONFIG = {
  // --- movement (px/s) ---
  patrolSpeed: 95,
  investigateSpeed: 125,
  searchSpeed: 115,
  chaseSpeed: 190,
  catchDistance: 22, // px; only while chasing
  waypointTolerance: 10, // px to count a waypoint as reached

  // --- vision ---
  visionRadius: 240, // px (~7.5 tiles at 32px)
  visionHalfAngleDeg: 52, // total FOV = 104 degrees
  visionCheckIntervalMs: 100,
  closeSenseRadius: 34, // can be felt at this range even behind the FOV edge

  // --- hearing ---
  hearingBaseRadius: 420, // px at noise strength 1.0
  hearingMinStrength: 0.18, // quieter than this is never heard
  wallAttenuation: 0.62, // effective strength multiplier per wall crossed
  noisePositionError: 48, // px of positional uncertainty applied to a heard sound

  // --- state timings (seconds) ---
  investigateDuration: 2.6, // look-around time once the source is reached
  searchDuration: 18, // SEARCH budget before giving up
  adaptiveSearchDuration: 22,
  patrolDwellDuration: 1.8, // pause at a patrol waypoint
  returnToPatrolTimeout: 25,
  lostSightGrace: 1.2, // keep chasing this long after losing sight

  // --- navigation ---
  pathRecalcIntervalMs: 320,
  pathRecalcIntervalChaseMs: 220,
  maxPathNodes: 4000,

  // --- adaptation ---
  adaptation: {
    // How quickly modifiers drift toward their targets, per second.
    lerpRate: 0.06,
    // Hard caps. The Hunter can never become omniscient.
    maxHearingMultiplier: 1.45,
    maxVisionMultiplier: 1.15,
    maxSearchDurationMultiplier: 1.6,
    maxHotspotBias: 2.5,
    // Behaviour thresholds used to build targets.
    sprintSecondsForMaxHearing: 45,
    idleSecondsForMaxSearch: 60,
    interactionsForMaxTerminalAttention: 6,
    routeSamplesForMaxVision: 120,
    // Minimum evidence before any adaptation starts.
    minSprintSecondsToAdapt: 6,
    minInteractionsToAdapt: 3,
  },

  // --- feedback ---
  threatPulseIntervalMs: 900,
};

/** Noise strengths emitted by discrete gameplay events. */
export const NOISE_EVENT = {
  WALK_STEP: 'walk-step',
  SPRINT_STEP: 'sprint-step',
  INTERACT: 'interact',
  DOOR_OPEN: 'door-open',
  TERMINAL: 'terminal',
  EXTRACTION: 'extraction',
  FRAGMENT: 'fragment',
};

export const NOISE_STRENGTH = {
  [NOISE_EVENT.WALK_STEP]: 0.4,
  [NOISE_EVENT.SPRINT_STEP]: 1.0,
  [NOISE_EVENT.INTERACT]: 0.55,
  [NOISE_EVENT.DOOR_OPEN]: 1.0,
  [NOISE_EVENT.TERMINAL]: 0.8,
  [NOISE_EVENT.EXTRACTION]: 1.2,
  [NOISE_EVENT.FRAGMENT]: 0.5,
};
