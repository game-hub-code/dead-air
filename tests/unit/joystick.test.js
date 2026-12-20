import { test } from 'node:test';
import assert from 'node:assert/strict';
import { clampToCircle, stickVector, thumbPosition, isWithinStick } from '../../client/src/game/input/JoystickMath.js';

const RADIUS = 62;

test('a finger inside the stick reports its own displacement', () => {
  const clamped = clampToCircle(10, -20, RADIUS);
  assert.equal(clamped.x, 10);
  assert.equal(clamped.y, -20);
  assert.equal(Math.round(clamped.distance), 22);
});

test('a finger dragged past the rim is clamped to the circle, keeping its direction', () => {
  const clamped = clampToCircle(300, 400, RADIUS);
  assert.equal(Math.round(clamped.distance), RADIUS);
  const angle = Math.atan2(clamped.y, clamped.x);
  assert.equal(Math.round(angle * 100), Math.round(Math.atan2(400, 300) * 100));
});

test('the centre and tiny movements inside the dead zone produce no movement', () => {
  assert.deepEqual(stickVector(0, 0, RADIUS), { moveX: 0, moveY: 0, magnitude: 0 });
  const tiny = stickVector(0, -5, RADIUS);
  assert.equal(tiny.magnitude, 0, '5px of 62 is inside the dead zone');
});

test('full deflection is full speed in the pushed direction', () => {
  const up = stickVector(0, -RADIUS, RADIUS);
  assert.equal(up.magnitude, 1);
  assert.equal(up.moveX, 0);
  assert.equal(Math.round(up.moveY), -1);
  const right = stickVector(RADIUS, 0, RADIUS);
  assert.equal(right.moveX, 1);
});

test('half deflection walks at about half speed', () => {
  const half = stickVector(0, -RADIUS / 2, RADIUS);
  assert.ok(half.magnitude > 0.3 && half.magnitude < 0.7, `magnitude was ${half.magnitude}`);
});

test('a diagonal is normalised: the vector never exceeds unit length', () => {
  const diagonal = stickVector(RADIUS * 0.7, RADIUS * 0.7, RADIUS);
  const length = Math.hypot(diagonal.moveX, diagonal.moveY);
  assert.ok(length <= 1.0001, `length was ${length}`);
  assert.equal(Math.round(diagonal.moveX * 100), Math.round(diagonal.moveY * 100), 'both axes equal on a 45 degree push');
});

test('sensitivity scales travel but can never exceed full speed', () => {
  const gentle = stickVector(0, -RADIUS, RADIUS, { sensitivity: 0.5 });
  const hard = stickVector(0, -RADIUS, RADIUS, { sensitivity: 1.5 });
  assert.equal(gentle.magnitude, 0.5);
  assert.equal(hard.magnitude, 1, 'a high sensitivity is clamped to full speed');
});

test('nonsense input is treated as no movement rather than NaN', () => {
  for (const [dx, dy, r] of [[NaN, 0, RADIUS], [0, Infinity, RADIUS], [10, 10, 0], [undefined, undefined, undefined]]) {
    const vector = stickVector(dx, dy, r);
    assert.ok(Number.isFinite(vector.moveX) && Number.isFinite(vector.moveY));
    assert.equal(vector.magnitude >= 0, true);
  }
});

test('the thumb is drawn inside the base', () => {
  const centre = { x: 100, y: 400 };
  const thumb = thumbPosition(centre, 999, 0, RADIUS);
  assert.equal(Math.round(thumb.x), 100 + RADIUS);
  assert.equal(thumb.y, 400);
});

test('a pointer only grabs the stick when it lands near it', () => {
  const centre = { x: 100, y: 400 };
  assert.equal(isWithinStick({ x: 110, y: 410 }, centre, RADIUS), true);
  assert.equal(isWithinStick({ x: 800, y: 100 }, centre, RADIUS), false);
  assert.equal(isWithinStick(null, centre, RADIUS), false);
});
