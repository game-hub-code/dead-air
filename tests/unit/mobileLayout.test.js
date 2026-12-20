import { test } from 'node:test';
import assert from 'node:assert/strict';
import { computeLayout, layoutFits } from '../../client/src/game/input/MobileLayout.js';

const phones = [
  { name: 'iPhone SE portrait', width: 375, height: 667 },
  { name: 'iPhone SE landscape', width: 667, height: 375 },
  { name: 'iPhone 14 portrait', width: 390, height: 844 },
  { name: 'iPhone 14 landscape', width: 844, height: 390 },
  { name: 'Pixel 7 portrait', width: 412, height: 915 },
  { name: 'Pixel 7 landscape', width: 915, height: 412 },
  { name: 'iPad portrait', width: 768, height: 1024 },
  { name: 'iPad landscape', width: 1024, height: 768 },
  { name: 'desktop', width: 1280, height: 720 }
];

test('every common phone and tablet size produces a usable layout', () => {
  for (const device of phones) {
    const layout = computeLayout(device);
    assert.ok(layoutFits(layout), `${device.name} layout did not fit`);
  }
});

test('orientation is read from the viewport', () => {
  assert.equal(computeLayout({ width: 390, height: 844 }).portrait, true);
  assert.equal(computeLayout({ width: 844, height: 390 }).portrait, false);
});

test('the joystick sits bottom-left and the interaction button bottom-right', () => {
  const layout = computeLayout({ width: 844, height: 390 });
  assert.ok(layout.joystick.x < layout.screen.width * 0.35, 'joystick is on the left');
  assert.ok(layout.joystick.y > layout.screen.height * 0.6, 'joystick is at the bottom');
  assert.ok(layout.interact.x > layout.screen.width * 0.75, 'interact is on the right');
  assert.ok(layout.interact.y > layout.screen.height * 0.6, 'interact is at the bottom');
});

test('the sprint button sits within thumb reach of the joystick', () => {
  const layout = computeLayout({ width: 844, height: 390 });
  const reach = Math.hypot(layout.sprint.x - layout.joystick.x, layout.sprint.y - layout.joystick.y);
  assert.ok(reach < layout.joystick.radius * 3, `sprint was ${Math.round(reach)}px away`);
  assert.ok(reach > layout.joystick.radius, 'sprint must not sit on top of the stick');
});

test('no two controls overlap', () => {
  for (const device of phones) {
    const layout = computeLayout(device);
    const controls = [layout.joystick, layout.sprint, layout.interact, ...layout.abilities];
    for (let i = 0; i < controls.length; i += 1) {
      for (let j = i + 1; j < controls.length; j += 1) {
        const a = controls[i];
        const b = controls[j];
        const distance = Math.hypot(a.x - b.x, a.y - b.y);
        const minimum = (a.radius ?? 20) + (b.radius ?? 20);
        assert.ok(distance >= minimum * 0.98, `${device.name}: controls ${i} and ${j} overlap (${Math.round(distance)} < ${Math.round(minimum)})`);
      }
    }
  }
});

test('controls stay inside the viewport, including safe-area insets', () => {
  const layout = computeLayout({ width: 390, height: 844, insetTop: 47, insetBottom: 34, insetLeft: 0, insetRight: 0 });
  for (const control of [layout.joystick, layout.sprint, layout.interact, ...layout.abilities]) {
    assert.ok(control.x - control.radius >= 0, 'a control is off the left edge');
    assert.ok(control.x + control.radius <= 390, 'a control is off the right edge');
    assert.ok(control.y - control.radius >= 47, 'a control is under the notch');
    assert.ok(control.y + control.radius <= 844 - 34, 'a control is under the home indicator');
  }
});

test('a larger joystick setting makes the stick bigger, not the play area smaller', () => {
  const medium = computeLayout({ width: 844, height: 390 }, { joystickSize: 'medium' });
  const large = computeLayout({ width: 844, height: 390 }, { joystickSize: 'large' });
  assert.ok(large.joystick.radius > medium.joystick.radius);
  assert.ok(large.playArea.left > medium.playArea.left);
});

test('the ability column can be moved to the left side', () => {
  const right = computeLayout({ width: 390, height: 844 }, { abilityLayout: 'right' });
  const left = computeLayout({ width: 390, height: 844 }, { abilityLayout: 'left' });
  assert.ok(right.abilities[0].x > left.abilities[0].x, 'the left layout must place the abilities further left');
  assert.ok(right.abilities[0].x > right.screen.width * 0.6);
  assert.ok(left.abilities[0].x < right.screen.width * 0.3);
});

test('the middle of the screen stays clear of controls', () => {
  for (const device of phones) {
    const layout = computeLayout(device);
    const centre = { x: device.width / 2, y: device.height / 2 };
    for (const control of [layout.joystick, layout.sprint, layout.interact, ...layout.abilities]) {
      const distance = Math.hypot(control.x - centre.x, control.y - centre.y);
      assert.ok(distance > control.radius + 20, `${device.name}: a control covers the player`);
    }
  }
});

test('a tiny viewport still returns finite numbers rather than crashing', () => {
  const layout = computeLayout({ width: 1, height: 1 });
  for (const control of [layout.joystick, layout.sprint, layout.interact]) {
    assert.ok(Number.isFinite(control.x) && Number.isFinite(control.y) && Number.isFinite(control.radius));
  }
});

test('on a landscape phone the five abilities sit in a bottom row clear of the stick and the interaction button', () => {
  const layout = computeLayout({ width: 667, height: 375 });
  assert.equal(layout.abilities.length, 5);
  const first = layout.abilities[0];
  const last = layout.abilities[layout.abilities.length - 1];
  assert.ok(first.x - first.radius > layout.joystick.x + layout.joystick.radius, 'the row runs into the joystick');
  assert.ok(last.x + last.radius < layout.interact.x - layout.interact.radius, 'the row runs into the interaction button');
  for (const ability of layout.abilities) {
    assert.ok(ability.y + ability.radius < 375, 'an ability button is off the bottom edge');
  }
});

test('portrait puts the abilities in a column that clears the seed panel', () => {
  const layout = computeLayout({ width: 390, height: 844 });
  const first = layout.abilities[0];
  assert.ok(first.y - first.radius > 84, 'the ability column runs into the seed panel');
  assert.ok(layout.abilities[4].y + layout.abilities[4].radius < layout.interact.y - layout.interact.radius, 'the column runs into the interaction button');
});
