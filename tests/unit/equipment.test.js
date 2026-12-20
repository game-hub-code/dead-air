import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EquipmentSystem } from '../../client/src/game/equipment/EquipmentSystem.js';
import { ABILITY_DEFS, ABILITY_ID, DEFAULT_SETTINGS } from '../../shared/constants/equipment.js';

const makeSystem = () => new EquipmentSystem();

test('all five abilities exist with unique keys and a label', () => {
  const system = makeSystem();
  const ids = system.ids;
  assert.equal(ids.length, 5);
  const keys = ids.map((id) => system.getSlot(id).def.key);
  assert.deepEqual([...new Set(keys)].sort(), ['1', '2', '3', '4', '5']);
  for (const id of ids) {
    assert.ok(system.getSlot(id).def.label.length > 0);
    assert.ok(system.getSlot(id).def.name.length > 0);
  }
  assert.deepEqual(ids, [
    ABILITY_ID.PULSE_SCANNER,
    ABILITY_ID.NOISE_BOMB,
    ABILITY_ID.GHOST_DECOY,
    ABILITY_ID.FIREWALL,
    ABILITY_ID.SIGNAL_CLOAK,
  ]);
});

test('activating an ability starts its cooldown and returns an effect', () => {
  const system = makeSystem();
  const result = system.activate(ABILITY_ID.NOISE_BOMB);
  assert.equal(result.ok, true);
  assert.equal(result.effect.id, ABILITY_ID.NOISE_BOMB);
  assert.ok(result.effect.throwRange > 0);
  assert.equal(system.getSlot(ABILITY_ID.NOISE_BOMB).cooldown, ABILITY_DEFS[ABILITY_ID.NOISE_BOMB].cooldownSeconds);
});

test('a second activation during the cooldown is refused with the remaining time', () => {
  const system = makeSystem();
  system.activate(ABILITY_ID.PULSE_SCANNER);
  const second = system.activate(ABILITY_ID.PULSE_SCANNER);
  assert.equal(second.ok, false);
  assert.equal(second.reason, 'cooldown');
  assert.ok(second.remaining > 0);
  assert.equal(system.activations, 1);
});

test('the cooldown runs down and the ability becomes ready again', () => {
  const system = makeSystem();
  system.activate(ABILITY_ID.PULSE_SCANNER);
  for (let i = 0; i < 130; i++) system.update(0.1); // 13s > 12s cooldown
  assert.equal(system.getSlot(ABILITY_ID.PULSE_SCANNER).cooldown, 0);
  assert.equal(system.activate(ABILITY_ID.PULSE_SCANNER).ok, true);
});

test('charges are consumed and then refuse further use', () => {
  const system = makeSystem();
  const def = ABILITY_DEFS[ABILITY_ID.NOISE_BOMB];
  for (let i = 0; i < def.charges; i++) {
    const result = system.activate(ABILITY_ID.NOISE_BOMB);
    assert.equal(result.ok, true, `activation ${i + 1} should succeed`);
    // Clear the cooldown so only charges limit the next attempt.
    system.getSlot(ABILITY_ID.NOISE_BOMB).cooldown = 0;
  }
  assert.equal(system.getSlot(ABILITY_ID.NOISE_BOMB).charges, 0);
  const refused = system.activate(ABILITY_ID.NOISE_BOMB);
  assert.equal(refused.ok, false);
  assert.equal(refused.reason, 'no-charges');
});

test('a duration ability cannot be stacked while it is already running', () => {
  const system = makeSystem();
  assert.equal(system.activate(ABILITY_ID.SIGNAL_CLOAK).ok, true);
  system.getSlot(ABILITY_ID.SIGNAL_CLOAK).cooldown = 0; // ignore cooldown for this check
  const stacked = system.activate(ABILITY_ID.SIGNAL_CLOAK);
  assert.equal(stacked.ok, false);
  assert.equal(stacked.reason, 'already-active');
});

test('a duration ability expires and reports it exactly once', () => {
  const system = makeSystem();
  system.activate(ABILITY_ID.SIGNAL_CLOAK);
  const duration = ABILITY_DEFS[ABILITY_ID.SIGNAL_CLOAK].durationSeconds;

  let expiredEvents = 0;
  for (let i = 0; i < Math.ceil(duration / 0.1) + 5; i++) {
    expiredEvents += system.update(0.1).filter((e) => e.type === 'expired' && e.id === ABILITY_ID.SIGNAL_CLOAK).length;
  }
  assert.equal(expiredEvents, 1, 'expiry must fire once, not every tick');
  assert.equal(system.isActive(ABILITY_ID.SIGNAL_CLOAK), false);
});

test('the Signal Cloak damps noise and visibility while active, and only then', () => {
  const system = makeSystem();
  assert.deepEqual(system.getModifiers(), { noiseMultiplier: 1, visibilityMultiplier: 1 });

  system.activate(ABILITY_ID.SIGNAL_CLOAK);
  const active = system.getModifiers();
  assert.ok(active.noiseMultiplier > 0 && active.noiseMultiplier < 1, 'noise must drop but never to zero');
  assert.ok(active.visibilityMultiplier > 0 && active.visibilityMultiplier < 1, 'visibility must drop but never to zero');

  for (let i = 0; i < 100; i++) system.update(0.1);
  assert.deepEqual(system.getModifiers(), { noiseMultiplier: 1, visibilityMultiplier: 1 });
});

test('other abilities do not change the stealth modifiers', () => {
  const system = makeSystem();
  system.activate(ABILITY_ID.FIREWALL);
  assert.deepEqual(system.getModifiers(), { noiseMultiplier: 1, visibilityMultiplier: 1 });
});

test('the HUD state exposes cooldown, charges and active duration', () => {
  const system = makeSystem();
  system.activate(ABILITY_ID.GHOST_DECOY);
  const state = system.getState();
  const decoy = state.find((s) => s.id === ABILITY_ID.GHOST_DECOY);
  assert.equal(decoy.ready, false);
  assert.ok(decoy.cooldownFraction > 0 && decoy.cooldownFraction <= 1);
  assert.equal(decoy.charges, ABILITY_DEFS[ABILITY_ID.GHOST_DECOY].charges - 1);
  assert.equal(decoy.active, true);
  assert.ok(decoy.activeFraction > 0);

  const scanner = state.find((s) => s.id === ABILITY_ID.PULSE_SCANNER);
  assert.equal(scanner.charges, null, 'the scanner is unlimited, limited only by cooldown');
  assert.equal(scanner.ready, true);
});

test('unknown abilities and invalid deltas are handled safely', () => {
  const system = makeSystem();
  assert.equal(system.activate('teleporter').ok, false);
  assert.deepEqual(system.update(NaN), []);
  assert.deepEqual(system.update(-2), []);
  assert.equal(system.activate(ABILITY_ID.PULSE_SCANNER).ok, true);
});

test('reset restores charges, cooldowns and durations for a new run', () => {
  const system = makeSystem();
  system.activate(ABILITY_ID.NOISE_BOMB);
  system.activate(ABILITY_ID.SIGNAL_CLOAK);
  system.reset();
  const state = system.getState();
  for (const slot of state) {
    assert.equal(slot.cooldownRemaining, 0);
    assert.equal(slot.active, false);
    assert.equal(slot.charges, ABILITY_DEFS[slot.id].charges);
  }
});

test('ability parameters are centralised and sane', () => {
  for (const def of Object.values(ABILITY_DEFS)) {
    assert.ok(def.cooldownSeconds >= 8, `${def.id} cooldown should not allow spam`);
    assert.ok(def.description.length > 0);
  }
  // Nothing may grant total invisibility or infinite safety.
  assert.ok(ABILITY_DEFS[ABILITY_ID.SIGNAL_CLOAK].noiseMultiplier > 0);
  assert.ok(ABILITY_DEFS[ABILITY_ID.SIGNAL_CLOAK].visibilityMultiplier > 0);
  assert.ok(ABILITY_DEFS[ABILITY_ID.FIREWALL].durationSeconds < 20);
  assert.equal(DEFAULT_SETTINGS.muted, false);
});
