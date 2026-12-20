import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Player } from '../../client/src/game/entities/Player.js';

// Minimal fake Phaser scene — just enough surface for Player to run against,
// so this stamina/sprint logic is checked without needing a real browser.
function makeFakeScene() {
  return {
    add: {
      rectangle: () => ({
        x: 0,
        y: 0,
        depth: 0,
        setDepth(value) { this.depth = value; return this; },
        body: {
          setCollideWorldBounds() {},
          setSize() {},
          setVelocity(vx, vy) { this.vx = vx; this.vy = vy; }
        },
        destroy() {}
      })
    },
    physics: {
      add: { existing: () => {} }
    }
  };
}

const keys = (overrides) => ({
  w: { isDown: false }, a: { isDown: false }, s: { isDown: false }, d: { isDown: false },
  shift: { isDown: false }, ...overrides
});

test('sprinting drains stamina and moving stops when blocked by zero input', () => {
  const player = new Player(makeFakeScene(), 0, 0);
  player.update(keys({ d: { isDown: true }, shift: { isDown: true } }), 1); // 1 second of sprint
  assert.ok(player.stamina < player.maxStamina, 'stamina should drain while sprinting');
  assert.equal(player.isSprinting, true);
  assert.equal(player.noiseLevel, 1, 'sprinting should be max noise');
});

test('stamina regenerates when not sprinting', () => {
  const player = new Player(makeFakeScene(), 0, 0);
  player.stamina = 50;
  player.update(keys(), 1); // idle, 1 second
  assert.ok(player.stamina > 50, 'stamina should regenerate when idle');
  assert.equal(player.noiseLevel, 0, 'idle should be zero noise');
});

test('cannot sprint below the minimum stamina threshold', () => {
  const player = new Player(makeFakeScene(), 0, 0);
  player.stamina = 2; // below STAMINA_MIN_TO_SPRINT (5)
  player.update(keys({ d: { isDown: true }, shift: { isDown: true } }), 0.1);
  assert.equal(player.isSprinting, false, 'should not be allowed to sprint with insufficient stamina');
});

// --- Added in foundation-hardening pass ---

test('normal (non-diagonal) movement sets velocity at base speed in the input direction', () => {
  const player = new Player(makeFakeScene(), 0, 0);
  player.update(keys({ d: { isDown: true } }), 1 / 60);
  assert.equal(player.sprite.body.vx, 160, 'moving right at base speed should set vx = BASE_SPEED');
  assert.equal(player.sprite.body.vy, 0);
});

test('diagonal movement is normalized to the same speed as cardinal movement', () => {
  const player = new Player(makeFakeScene(), 0, 0);
  player.update(keys({ d: { isDown: true }, s: { isDown: true } }), 1 / 60);
  const { vx, vy } = player.sprite.body;
  const magnitude = Math.hypot(vx, vy);
  assert.ok(Math.abs(magnitude - 160) < 1e-9, `diagonal speed should equal BASE_SPEED (160), got ${magnitude}`);
  assert.ok(vx > 0 && vy > 0, 'both components should be positive for down-right movement');
});

test('releasing all movement input stops the player (zero velocity, no sprint, no noise)', () => {
  const player = new Player(makeFakeScene(), 0, 0);
  player.update(keys({ d: { isDown: true }, shift: { isDown: true } }), 1 / 60); // moving first
  player.update(keys(), 1 / 60); // then release everything
  assert.equal(player.sprite.body.vx, 0);
  assert.equal(player.sprite.body.vy, 0);
  assert.equal(player.isSprinting, false);
  assert.equal(player.noiseLevel, 0);
});

test('sprinting moves at SPRINT_SPEED rather than BASE_SPEED', () => {
  const player = new Player(makeFakeScene(), 0, 0);
  player.update(keys({ d: { isDown: true }, shift: { isDown: true } }), 1 / 60);
  assert.equal(player.sprite.body.vx, 260, 'sprinting right should set vx = SPRINT_SPEED');
});

test('stamina never goes negative even after an extended sprint', () => {
  const player = new Player(makeFakeScene(), 0, 0);
  // Many real update steps (each delta itself valid and well under the
  // clamp), simulating a genuinely long sprint-input-held session. Note:
  // once stamina drops to STAMINA_MIN_TO_SPRINT (5) the player can no
  // longer sprint, so drain stops and regen takes over — stamina does
  // not settle at exactly 0 by design, but it must never dip below it.
  let minObserved = player.stamina;
  for (let i = 0; i < 60; i++) {
    player.update(keys({ d: { isDown: true }, shift: { isDown: true } }), 0.1);
    minObserved = Math.min(minObserved, player.stamina);
  }
  assert.ok(minObserved >= 0, `stamina should never go negative, lowest observed was ${minObserved}`);
});

test('stamina never exceeds maxStamina even after a long regen period', () => {
  const player = new Player(makeFakeScene(), 0, 0);
  player.stamina = 90;
  for (let i = 0; i < 60; i++) {
    player.update(keys(), 0.1); // idle, many steps
  }
  assert.equal(player.stamina, player.maxStamina, 'stamina should clamp at maxStamina, never exceed it');
});

test('walking (non-sprint movement) produces partial noise, between idle and sprint levels', () => {
  const player = new Player(makeFakeScene(), 0, 0);
  player.update(keys({ d: { isDown: true } }), 1 / 60); // moving, not sprinting
  assert.equal(player.noiseLevel, 0.35, 'walking should produce the documented partial noise value');
  assert.ok(player.noiseLevel > 0 && player.noiseLevel < 1, 'walking noise should sit strictly between idle and sprint noise');
});

test('invalid deltaSeconds values (NaN, negative, zero) are treated as a no-op step, not a crash or corruption', () => {
  const player = new Player(makeFakeScene(), 0, 0);
  const staminaBefore = player.stamina;

  player.update(keys({ d: { isDown: true }, shift: { isDown: true } }), NaN);
  assert.equal(player.stamina, staminaBefore, 'NaN delta should not change stamina');
  assert.ok(Number.isFinite(player.stamina), 'stamina must remain a finite number after a NaN delta');

  player.update(keys({ d: { isDown: true }, shift: { isDown: true } }), -1);
  assert.equal(player.stamina, staminaBefore, 'negative delta should not change stamina');

  player.update(keys(), 0);
  assert.equal(player.stamina, staminaBefore, 'zero delta should not change stamina');

  // Movement/velocity intent should still be evaluated even with an invalid
  // delta — only the stamina time-integration is a no-op.
  assert.equal(player.sprite.body.vx, 0, 'with no input held, vx should be 0 regardless of delta validity');
});

test('an abnormally large deltaSeconds (e.g. a tab-backgrounding hitch) is clamped to MAX_DELTA_SECONDS, not applied raw', () => {
  const player = new Player(makeFakeScene(), 0, 0);
  player.stamina = 100;
  player.update(keys({ d: { isDown: true }, shift: { isDown: true } }), 5); // 5 real seconds in one step
  // Drain rate is 28/sec. If the raw 5s delta were applied, stamina would
  // drop straight to 0 (100 - 140, clamped). If the delta is correctly
  // capped at MAX_DELTA_SECONDS (0.25s) before being used, stamina should
  // instead drop by exactly 28 * 0.25 = 7, landing at 93.
  assert.equal(player.stamina, 93, 'a 5-second delta should be capped to 0.25s worth of drain (7), not applied raw');
});
