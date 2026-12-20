import { test } from 'node:test';
import assert from 'node:assert/strict';
import { computeHudLayout } from '../../client/src/game/ui/hudLayout.js';

const sizes = [
  { name: 'desktop 1280x720', width: 1280, height: 720 },
  { name: 'desktop 960x540', width: 960, height: 540 },
  { name: 'phone portrait 390x844', width: 390, height: 844 },
  { name: 'phone landscape 844x390', width: 844, height: 390 },
  { name: 'small landscape 667x375', width: 667, height: 375 },
  { name: 'tablet 768x1024', width: 768, height: 1024 }
];

test('the HUD stays inside the viewport at every size', () => {
  for (const size of sizes) {
    const layout = computeHudLayout(size);
    assert.ok(layout.column.x >= 0 && layout.column.x + layout.column.w <= size.width, `${size.name}: left column off screen`);
    assert.ok(layout.seedPanel.x + layout.seedPanel.w <= size.width, `${size.name}: seed panel off screen`);
    assert.ok(layout.seedPanel.y >= 0, `${size.name}: seed panel above the top edge`);
    if (layout.abilityPanel) {
      assert.ok(layout.abilityPanel.x + layout.abilityPanel.w <= size.width, `${size.name}: ability panel off screen`);
      assert.ok(layout.abilityPanel.y + layout.abilityPanel.h <= size.height, `${size.name}: ability panel runs off the bottom`);
    }
  }
});

test('the left column never overlaps the right-hand panels', () => {
  for (const size of sizes) {
    const layout = computeHudLayout(size);
    const right = layout.abilityPanel ? layout.abilityPanel.x : layout.seedPanel.x;
    assert.ok(layout.column.x + layout.column.w < right, `${size.name}: HUD panels overlap`);
  }
});

test('the seed panel and the ability panel do not overlap', () => {
  const layout = computeHudLayout({ width: 960, height: 540 });
  assert.ok(layout.abilityPanel.y >= layout.seedPanel.y + layout.seedPanel.h, 'ability panel starts inside the seed panel');
});

test('the interaction prompt sits above the bottom edge and clears touch controls', () => {
  const plain = computeHudLayout({ width: 960, height: 540 });
  const touch = computeHudLayout({ width: 412, height: 915, touch: true, insetBottom: 34 });
  assert.ok(plain.prompt.y < 540 && plain.prompt.y > 400);
  assert.ok(touch.prompt.y < 915 - 34, 'prompt must not sit under the home indicator');
  assert.ok(touch.prompt.y < plain.prompt.y + 915 - 540, 'prompt moves up when touch controls are present');
});

test('on touch layouts the desktop ability readout is dropped', () => {
  const layout = computeHudLayout({ width: 412, height: 915, touch: true });
  assert.equal(layout.abilityPanel, null, 'the on-screen buttons replace it');
});

test('safe-area insets push the HUD clear of the notch', () => {
  const layout = computeHudLayout({ width: 390, height: 844, insetTop: 47, insetBottom: 34, touch: true });
  assert.equal(layout.column.y, 6 + 47);
  assert.equal(layout.seedPanel.y, 6 + 47);
  assert.ok(layout.prompt.y <= 844 - 34);
});

test('a compact screen uses a shorter column', () => {
  const compact = computeHudLayout({ width: 667, height: 375 });
  const roomy = computeHudLayout({ width: 1280, height: 720 });
  assert.equal(compact.compact, true);
  assert.ok(compact.column.h < roomy.column.h);
});

test('message rows fit inside the column', () => {
  for (const size of sizes) {
    const layout = computeHudLayout(size);
    const lastMessage = layout.rows.messageTop + layout.rows.messageRow;
    assert.ok(lastMessage + 20 <= layout.column.y + layout.column.h, `${size.name}: messages spill out of the panel`);
    assert.ok(layout.rows.messageWidth > 120, `${size.name}: message column too narrow`);
  }
});
