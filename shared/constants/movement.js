// Movement, stamina and body sizes, in one place.
//
// These values used to live inside the client Player. Phase 9 runs the same
// movement rules on the server, so they moved here: the authoritative server
// and the client now agree by construction instead of by copy-paste.

export const MOVEMENT = {
  baseSpeed: 160,
  sprintSpeed: 260,
  staminaMax: 100,
  staminaDrainPerSecond: 28,
  staminaRegenPerSecond: 16,
  staminaMinToSprint: 5,
  playerSize: 20,
  hunterSize: 22,
  /** How close a Hunter must be to catch a survivor, in pixels. */
  catchRadius: 22,
};

export const BASE_SPEED = MOVEMENT.baseSpeed;
export const SPRINT_SPEED = MOVEMENT.sprintSpeed;
export const STAMINA_MAX = MOVEMENT.staminaMax;
export const STAMINA_DRAIN_PER_SEC = MOVEMENT.staminaDrainPerSecond;
export const STAMINA_REGEN_PER_SEC = MOVEMENT.staminaRegenPerSecond;
export const STAMINA_MIN_TO_SPRINT = MOVEMENT.staminaMinToSprint;
export const PLAYER_SIZE = MOVEMENT.playerSize;
