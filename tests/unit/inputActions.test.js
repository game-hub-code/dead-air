import { test } from 'node:test';
import assert from 'node:assert/strict';
import { InputActions } from '../../client/src/game/input/InputActions.js';

test('keyboard intent is used when no finger is on the stick', () => {
  const input = new InputActions();
  input.setKeyboardIntent({ moveX: 1, moveY: 0, sprint: true });
  assert.deepEqual(input.intent, { moveX: 1, moveY: 0, sprint: true });
});

test('a finger on the stick overrides the keyboard, and lifting it hands control back', () => {
  const input = new InputActions();
  input.setKeyboardIntent({ moveX: -1, moveY: 0, sprint: false });
  input.setTouchIntent({ moveX: 0.5, moveY: -0.5, sprint: true, active: true });
  assert.deepEqual(input.intent, { moveX: 0.5, moveY: -0.5, sprint: true });
  input.setTouchIntent({ active: false });
  assert.deepEqual(input.intent, { moveX: -1, moveY: 0, sprint: false });
});

test('a lifted thumb never leaves the player walking', () => {
  const input = new InputActions();
  input.setTouchIntent({ moveX: 1, moveY: 0, active: true });
  input.setTouchIntent({ active: false });
  assert.deepEqual(input.intent, { moveX: 0, moveY: 0, sprint: false });
});

test('out of range intent values are clamped', () => {
  const input = new InputActions();
  input.setTouchIntent({ moveX: 9, moveY: -9, active: true });
  assert.deepEqual(input.intent, { moveX: 1, moveY: -1, sprint: false });
});

test('interaction is held by either source', () => {
  const input = new InputActions();
  assert.equal(input.interactHeld, false);
  input.setInteractHeld('keyboard', true);
  assert.equal(input.interactHeld, true);
  input.setInteractHeld('keyboard', false);
  input.setInteractHeld('touch', true);
  assert.equal(input.interactHeld, true);
  input.setInteractHeld('touch', false);
  assert.equal(input.interactHeld, false);
});

test('an interaction tap is consumed exactly once', () => {
  const input = new InputActions();
  input.pressInteract();
  assert.equal(input.consumeInteract(), true);
  assert.equal(input.consumeInteract(), false, 'a single tap must not interact twice');
});

test('two taps queue two interactions', () => {
  const input = new InputActions();
  input.pressInteract();
  input.pressInteract();
  assert.equal(input.consumeInteract(), true);
  assert.equal(input.consumeInteract(), true);
  assert.equal(input.consumeInteract(), false);
});

test('ability presses queue in order and drain together', () => {
  const input = new InputActions();
  input.pressAbility('pulse');
  input.pressAbility('cloak');
  assert.deepEqual(input.consumeAbilities(), ['pulse', 'cloak']);
  assert.deepEqual(input.consumeAbilities(), []);
});

test('an invalid ability id is ignored', () => {
  const input = new InputActions();
  input.pressAbility('');
  input.pressAbility(null);
  assert.deepEqual(input.consumeAbilities(), []);
});

test('reset clears held movement, held interaction and the queues', () => {
  const input = new InputActions();
  input.setTouchIntent({ moveX: 1, moveY: 1, sprint: true, active: true });
  input.setInteractHeld('touch', true);
  input.pressInteract();
  input.pressAbility('bomb');
  input.reset();
  assert.deepEqual(input.intent, { moveX: 0, moveY: 0, sprint: false });
  assert.equal(input.interactHeld, false);
  assert.equal(input.consumeInteract(), false);
  assert.deepEqual(input.consumeAbilities(), []);
});

test('listeners are told about resets so the UI can drop its held state', () => {
  const input = new InputActions();
  const seen = [];
  const off = input.onChange((kind) => seen.push(kind));
  input.pressInteract();
  input.reset();
  assert.deepEqual(seen, ['interact', 'reset']);
  off();
  input.pressInteract();
  assert.deepEqual(seen, ['interact', 'reset'], 'the listener was removed');
});

test('a listener that throws cannot break input', () => {
  const input = new InputActions();
  input.onChange(() => {
    throw new Error('boom');
  });
  assert.doesNotThrow(() => input.pressInteract());
  assert.equal(input.consumeInteract(), true);
});
