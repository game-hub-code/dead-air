// Phase 8: where the touch controls go, for any screen.
//
// Pure geometry: given a viewport, the safe-area insets and the player's
// settings, it returns the centre and radius of every control. Keeping this
// out of the Phaser objects is what makes "does the layout still work in
// portrait on a small phone" a unit test instead of a screenshot argument.
//
// Rules the layout follows:
// - the joystick and the sprint button sit bottom-left, where a left thumb is;
// - the interaction button sits bottom-right, where a right thumb is;
// - the ability column runs up the right edge above it, so a right thumb can
//   reach an ability without leaving the movement stick;
// - nothing is placed in the middle band of the screen, where the player and
//   the room they are standing in are drawn.

import { TOUCH_LAYOUT, JOYSTICK_SIZE_SCALE } from '../../../../shared/constants/controls.js';

const finite = (value, fallback = 0) => (typeof value === 'number' && Number.isFinite(value) ? value : fallback);

/**
 * @param {object} viewport
 * @param {number} viewport.width logical width
 * @param {number} viewport.height logical height
 * @param {number} [viewport.insetTop] safe-area insets in logical pixels
 * @param {number} [viewport.insetBottom]
 * @param {number} [viewport.insetLeft]
 * @param {number} [viewport.insetRight]
 * @param {string} [joystickSize] 'small' | 'medium' | 'large'
 * @param {string} [hudScale] 'normal' | 'large'
 * @param {string} [abilityLayout] 'right' | 'left'
 * @param {number} [abilityCount]
 */
export function computeLayout(viewport = {}, options = {}) {
  const width = Math.max(240, finite(viewport.width, 960));
  const height = Math.max(240, finite(viewport.height, 540));
  const insetTop = Math.max(0, finite(viewport.insetTop));
  const insetBottom = Math.max(0, finite(viewport.insetBottom));
  const insetLeft = Math.max(0, finite(viewport.insetLeft));
  const insetRight = Math.max(0, finite(viewport.insetRight));

  const portrait = height > width;
  const compact = height < TOUCH_LAYOUT.compactHeight || width < 560;
  const sizeScale = JOYSTICK_SIZE_SCALE[options.joystickSize] ?? JOYSTICK_SIZE_SCALE.medium;
  const hudScale = options.hudScale === 'large' ? 1.2 : 1;
  // A short screen needs slightly smaller controls or they eat the play area.
  const fit = compact ? 0.86 : 1;
  const scale = sizeScale * fit;

  const margin = TOUCH_LAYOUT.joystickMargin + (compact ? 4 : 0);
  const stickRadius = TOUCH_LAYOUT.joystickRadius * scale;
  const thumbRadius = TOUCH_LAYOUT.joystickThumbRadius * scale;

  const joystick = {
    x: insetLeft + margin + stickRadius,
    y: height - insetBottom - margin - stickRadius,
    radius: stickRadius,
    thumbRadius,
  };

  const sprint = {
    x: joystick.x + stickRadius * 2.05,
    y: joystick.y - stickRadius * 0.15,
    radius: TOUCH_LAYOUT.sprintRadius * scale,
  };

  const interact = {
    x: width - insetRight - margin - TOUCH_LAYOUT.interactRadius * scale,
    y: height - insetBottom - margin - TOUCH_LAYOUT.interactRadius * scale,
    radius: TOUCH_LAYOUT.interactRadius * scale,
  };

  const abilityCount = Math.max(1, Math.min(6, Math.round(finite(options.abilityCount, 5))));
  const baseAbilityRadius = TOUCH_LAYOUT.abilityRadius * scale;
  const onLeft = options.abilityLayout === 'left';
  const abilities = [];

  if (portrait) {
    // Portrait: a column up the right edge, under the seed panel, above the
    // interaction button — a right thumb reaches them without leaving the
    // stick. If five do not fit they shrink rather than overlap.
    const gapMin = 6;
    // Start below the seed panel (6 + 78 tall) with room for the first button.
    const topLimit = insetTop + 84 + baseAbilityRadius + 6;
    const bottomLimit = interact.y - interact.radius - baseAbilityRadius - 10;
    const available = Math.max(0, bottomLimit - topLimit);
    const fitRadius = abilityCount > 1 ? (available - gapMin * (abilityCount - 1)) / (2 * abilityCount) : baseAbilityRadius;
    const radius = Math.max(14, Math.min(baseAbilityRadius, fitRadius));
    const step = abilityCount > 1 ? Math.min(radius * 2 + gapMin, Math.max(gapMin, (available - radius * 2) / (abilityCount - 1))) : 0;
    const columnX = onLeft ? insetLeft + margin + radius : width - insetRight - margin - radius;
    for (let i = 0; i < abilityCount; i += 1) {
      abilities.push({ x: columnX, y: topLimit + i * step, radius });
    }
  } else {
    // Landscape: a row along the bottom, between the stick and the interaction
    // button. A column would have to squeeze into a short screen; the bottom
    // band is wide and already thumb height.
    const leftLimit = joystick.x + joystick.radius + 24;
    const rightLimit = interact.x - interact.radius - 12;
    const span = Math.max(0, rightLimit - leftLimit);
    const gapMin = 8;
    const fitRadius = abilityCount > 0 ? (span - gapMin * (abilityCount - 1)) / (2 * abilityCount) : baseAbilityRadius;
    const radius = Math.max(14, Math.min(baseAbilityRadius, fitRadius));
    const step = abilityCount > 1 ? Math.min(radius * 2 + gapMin, span / (abilityCount - 1)) : 0;
    const rowWidth = radius * 2 + step * (abilityCount - 1);
    const startX = onLeft ? leftLimit + radius : leftLimit + radius + Math.max(0, (span - rowWidth) / 2);
    const rowY = height - insetBottom - margin - radius;
    for (let i = 0; i < abilityCount; i += 1) {
      abilities.push({ x: startX + i * step, y: rowY, radius });
    }
  }

  return {
    portrait,
    compact,
    hudScale,
    joystick,
    sprint,
    interact,
    abilities,
    /** The band of the screen the controls must never cover. */
    playArea: {
      left: joystick.x + joystick.radius + 12,
      right: portrait
        ? Math.min(...abilities.map((a) => a.x - a.radius - 8), interact.x - interact.radius - 12)
        : interact.x - interact.radius - 12,
      top: insetTop + (compact ? 54 : 86),
      bottom: portrait ? height - insetBottom - margin : Math.min(...abilities.map((a) => a.y - a.radius - 8)),
    },
    screen: { width, height },
  };
}

/** True when the layout has room for the full control set. */
export function layoutFits(layout) {
  if (!layout) return false;
  const { playArea, screen } = layout;
  return playArea.right > playArea.left + 80 && playArea.bottom > playArea.top + 80 && screen.width >= 240;
}
