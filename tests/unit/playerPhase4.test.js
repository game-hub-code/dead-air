import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Player } from '../../client/src/game/entities/Player.js';

// Phase 4 additions to the player contract: arrow-key movement and the
// depleted-stamina flag the HUD reads. The original player.test.js is left
// exactly as it was.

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
          setVelocity(vx, vy) {
            this.vx = vx;
            this.vy = vy;
          },
        },
        destroy() {},
      }),
    },
    physics: { add: { existing: () => {} } },
  };
}

const keys = (overrides) => ({
  w: { isDown: false },
  a: { isDown: false },
  s: { isDown: false },
  d: { isDown: false },
  up: { isDown: false },
  down: { isDown: false },
  left: { isDown: false },
  right: { isDown: false },
  shift: { isDown: false },
  ...overrides,
});

test('arrow keys move the player exactly like WASD', () => {
  const viaWasd = new Player(makeFakeScene(), 0, 0);
  const viaArrows = new Player(makeFakeScene(), 0, 0);
  viaWasd.update(keys({ d: { isDown: true }, s: { isDown: true } }), 1 / 60);
  viaArrows.update(keys({ right: { isDown: true }, down: { isDown: true } }), 1 / 60);
  assert.equal(viaArrows.sprite.body.vx, viaWasd.sprite.body.vx);
  assert.equal(viaArrows.sprite.body.vy, viaWasd.sprite.body.vy);
});

test('a single arrow key moves at base speed in that direction', () => {
  const player = new Player(makeFakeScene(), 0, 0);
  player.update(keys({ up: { isDown: true } }), 1 / 60);
  assert.equal(player.sprite.body.vx, 0);
  assert.equal(player.sprite.body.vy, -160);
});

test('holding an arrow key plus Shift sprints', () => {
  const player = new Player(makeFakeScene(), 0, 0);
  player.update(keys({ left: { isDown: true }, shift: { isDown: true } }), 1 / 60);
  assert.equal(player.isSprinting, true);
  assert.equal(player.sprite.body.vx, -260);
});

test('the depleted-stamina flag tracks whether sprinting is still possible', () => {
  const player = new Player(makeFakeScene(), 0, 0);
  assert.equal(player.staminaDepleted, false, 'a fresh player is not depleted');
  player.stamina = 4; // below STAMINA_MIN_TO_SPRINT (5)
  player.update(keys(), 1 / 60);
  assert.equal(player.staminaDepleted, true, 'stamina below the sprint threshold reads as depleted');
  player.stamina = 60;
  player.update(keys(), 1 / 60);
  assert.equal(player.staminaDepleted, false, 'recovering stamina clears the depleted flag');
});
