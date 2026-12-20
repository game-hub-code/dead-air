// Phase 6: the equipment system.
//
// Pure: cooldowns, charges, durations and the stealth modifiers they grant.
// It never touches Phaser or the world — `activate()` returns a plain effect
// object that the scene turns into a pulse, a bomb, a decoy or a wall.
//
// One rule that matters for balance: an ability is refused while its cooldown
// is running, while it has no charges, and while the same duration ability is
// already active. Nothing here can be spammed by holding a key.

import { ABILITY_DEFS, ABILITY_ID } from '../../../../shared/constants/equipment.js';

const NEUTRAL_MODIFIERS = { noiseMultiplier: 1, visibilityMultiplier: 1 };

export class EquipmentSystem {
  /**
   * @param {object} [options]
   * @param {object} [options.defs] ability definitions (defaults to ABILITY_DEFS)
   */
  constructor(options = {}) {
    this.defs = options.defs ?? ABILITY_DEFS;
    /** @type {Map<string, {def: object, cooldown: number, charges: number|null, active: number}>} */
    this.slots = new Map();

    for (const def of Object.values(this.defs)) {
      this.slots.set(def.id, {
        def,
        cooldown: 0,
        charges: def.charges,
        active: 0,
      });
    }

    this.activations = 0;
    this.failures = 0;
  }

  /** Ids in a stable, display-friendly order (by key). */
  get ids() {
    return [...this.slots.keys()].sort((a, b) => this.slots.get(a).def.key.localeCompare(this.slots.get(b).def.key));
  }

  getSlot(id) {
    return this.slots.get(id) ?? null;
  }

  isActive(id) {
    const slot = this.slots.get(id);
    return Boolean(slot && slot.active > 0);
  }

  /**
   * Attempts to use an ability.
   *
   * @returns {{ ok: boolean, reason?: string, remaining?: number, effect?: object }}
   */
  activate(id) {
    const slot = this.slots.get(id);
    if (!slot) return this.fail('unknown-ability');

    if (slot.cooldown > 0) {
      return this.fail('cooldown', { remaining: Number(slot.cooldown.toFixed(2)) });
    }
    if (slot.charges !== null && slot.charges <= 0) {
      return this.fail('no-charges');
    }
    if (slot.def.durationSeconds > 0 && slot.active > 0) {
      return this.fail('already-active', { remaining: Number(slot.active.toFixed(2)) });
    }

    slot.cooldown = slot.def.cooldownSeconds;
    if (slot.charges !== null) slot.charges -= 1;
    if (slot.def.durationSeconds > 0) slot.active = slot.def.durationSeconds;

    this.activations += 1;
    return {
      ok: true,
      effect: {
        id: slot.def.id,
        name: slot.def.name,
        durationSeconds: slot.def.durationSeconds,
        range: slot.def.range,
        throwRange: slot.def.throwRange,
        deployRange: slot.def.deployRange,
        deployDistance: slot.def.deployDistance,
        spanTiles: slot.def.spanTiles,
        noiseStrength: slot.def.noiseStrength,
      },
    };
  }

  fail(reason, extra = {}) {
    this.failures += 1;
    return { ok: false, reason, ...extra };
  }

  /**
   * Advances cooldowns and active durations.
   * @returns {{type: string, id: string}[]} expiry events, one per ability that just ended
   */
  update(deltaSeconds) {
    const dt = Number.isFinite(deltaSeconds) && deltaSeconds > 0 ? Math.min(deltaSeconds, 0.25) : 0;
    const expired = [];
    if (dt === 0) return expired;

    for (const [id, slot] of this.slots) {
      if (slot.cooldown > 0) slot.cooldown = Math.max(0, slot.cooldown - dt);
      if (slot.active > 0) {
        slot.active = Math.max(0, slot.active - dt);
        if (slot.active === 0) expired.push({ type: 'expired', id });
      }
    }
    return expired;
  }

  /**
   * Stealth modifiers from any active ability. Never zero: the Signal Cloak
   * damps the player, it does not erase them.
   */
  getModifiers() {
    const cloak = this.slots.get(ABILITY_ID.SIGNAL_CLOAK);
    if (cloak && cloak.active > 0) {
      return {
        noiseMultiplier: cloak.def.noiseMultiplier,
        visibilityMultiplier: cloak.def.visibilityMultiplier,
      };
    }
    return { ...NEUTRAL_MODIFIERS };
  }

  /** HUD-ready view of every slot. */
  getState() {
    return this.ids.map((id) => {
      const slot = this.slots.get(id);
      const { def } = slot;
      const cooldownFraction = def.cooldownSeconds > 0 ? slot.cooldown / def.cooldownSeconds : 0;
      return {
        id,
        label: def.label,
        name: def.name,
        key: def.key,
        cooldownRemaining: Number(slot.cooldown.toFixed(1)),
        cooldownFraction: Number(cooldownFraction.toFixed(3)),
        charges: slot.charges,
        maxCharges: def.charges,
        activeRemaining: Number(slot.active.toFixed(1)),
        activeFraction:
          def.durationSeconds > 0 ? Number((slot.active / def.durationSeconds).toFixed(3)) : 0,
        active: slot.active > 0,
        ready: slot.cooldown === 0 && (slot.charges === null || slot.charges > 0) && !(def.durationSeconds > 0 && slot.active > 0),
      };
    });
  }

  /** Restores every ability to its starting state (new run). */
  reset() {
    for (const slot of this.slots.values()) {
      slot.cooldown = 0;
      slot.charges = slot.def.charges;
      slot.active = 0;
    }
    this.activations = 0;
    this.failures = 0;
  }
}
