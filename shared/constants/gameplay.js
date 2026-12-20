// Gameplay tuning constants (Phase 4). Kept framework-free so the client,
// the unit tests, and a future authoritative server can all import the same
// values. Nothing here touches Phaser.

/** Every interactable kind the facility can contain. */
export const INTERACTABLE_TYPE = {
  FRAGMENT: 'fragment',
  DATA_TERMINAL: 'data-terminal',
  ACCESS_PANEL: 'access-panel',
  SECURITY_DOOR: 'security-door',
  EXTRACTION: 'extraction',
};

/**
 * Interaction range in pixels, per object type. Read as "how close the
 * player's centre must be to the object's centre to interact". Doors are
 * large objects that sit in a doorway the player walks up to, so they get a
 * slightly longer reach than a floor pickup.
 */
export const INTERACTION_RANGE = {
  [INTERACTABLE_TYPE.FRAGMENT]: 48,
  [INTERACTABLE_TYPE.DATA_TERMINAL]: 64,
  [INTERACTABLE_TYPE.ACCESS_PANEL]: 56,
  [INTERACTABLE_TYPE.SECURITY_DOOR]: 76,
  [INTERACTABLE_TYPE.EXTRACTION]: 80,
};

/** Objective / placement defaults. Overridable per run (spec §4: configurable count). */
export const DEFAULT_OBJECTIVE_CONFIG = {
  requiredFragments: 3, // fragments the player must collect before extraction
  totalFragments: 4, // fragments actually placed (>= requiredFragments)
  dataTerminalCount: 2, // flavour/log terminals (non-essential)
  accessPanelCount: 1, // powers the security doors as an alternative to fragments
  doorFragmentThreshold: 2, // fragments that also open the security doors
  minObjectSeparationTiles: 2, // keeps important objects from stacking up
  extractionDurationSeconds: 2.5, // extraction hold time once started
  maxPlacementAttempts: 25, // seed bumps allowed before placement reports failure
};

/** Pixels per tile fallback; the real value comes from the generation config. */
export const DEFAULT_TILE_SIZE = 32;
