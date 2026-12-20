/**
 * Render-depth contract for the whole game, in one place.
 *
 * Phase 6 added a full-screen darkness layer; Phase 7 shipped a bug where a
 * data fragment sitting in an unlit corner was drawn *under* that layer and
 * faded into the floor. Rather than sprinkle magic numbers through the scenes,
 * every renderer takes its depth from here, and the ordering is asserted in
 * tests/unit/layers.test.js. If you add something the player must be able to
 * find, give it a depth above DARKNESS.
 */
export const LAYERS = {
  /** Floors, walls, decoration. */
  GROUND: 1,
  /** The Hunter and its light cone: dimmed by darkness on purpose. */
  HUNTER: 2,
  /** Full-screen darkness render texture (Atmosphere). */
  DARKNESS: 60,
  /** Red danger vignette while the Hunter is hunting. */
  DANGER: 62,
  /** Occasional scan-sweep anomaly. */
  ANOMALY: 63,
  /** Fragments, terminals, access panels, doors: never dimmed. */
  INTERACTABLE: 64,
  /** Labels that sit just above their interactable. */
  INTERACTABLE_LABEL: 66,
  /** The player, above interactables so it is never hidden behind one. */
  PLAYER: 70,
  /** Everything in the HUD; world sprites must stay below this. */
  HUD: 98
};
