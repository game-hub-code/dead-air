// Phase 8: safe-area insets.
//
// Phones with a notch or a home indicator report their unusable edges through
// CSS env(safe-area-inset-*), which is only non-zero when the page's viewport
// meta says viewport-fit=cover. There is no JavaScript API for it, so the only
// way to read it is to let CSS resolve it on a throwaway element and measure
// that element.
//
// The values come back in CSS pixels; the game draws in logical pixels that
// Scale.FIT may have shrunk, so callers pass the ratio between the two.

const ZERO = { insetTop: 0, insetRight: 0, insetBottom: 0, insetLeft: 0 };
let cached = null;

/**
 * @param {Document} [doc]
 * @returns {{ insetTop: number, insetRight: number, insetBottom: number, insetLeft: number }}
 */
export function readSafeAreaInsets(doc) {
  const d = doc ?? (typeof document !== 'undefined' ? document : null);
  if (!d || !d.body || typeof d.createElement !== 'function') return { ...ZERO };
  try {
    const probe = d.createElement('div');
    probe.setAttribute('aria-hidden', 'true');
    probe.style.cssText =
      'position:fixed;top:0;left:0;width:0;height:0;visibility:hidden;pointer-events:none;' +
      'padding:env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left);';
    d.body.appendChild(probe);
    const computed = d.defaultView.getComputedStyle(probe);
    const number = (value) => {
      const parsed = Number.parseFloat(value);
      return Number.isFinite(parsed) ? parsed : 0;
    };
    const insets = {
      insetTop: number(computed.paddingTop),
      insetRight: number(computed.paddingRight),
      insetBottom: number(computed.paddingBottom),
      insetLeft: number(computed.paddingLeft),
    };
    probe.remove();
    return insets;
  } catch {
    return { ...ZERO };
  }
}

/**
 * Cached insets, converted from CSS pixels into the game's logical pixels.
 * @param {number} [cssToLogical] ratio of logical pixels to CSS pixels
 */
export function safeAreaInsets(cssToLogical = 1) {
  if (!cached) cached = readSafeAreaInsets();
  const ratio = Number.isFinite(cssToLogical) && cssToLogical > 0 ? cssToLogical : 1;
  return {
    insetTop: Math.round(cached.insetTop * ratio),
    insetRight: Math.round(cached.insetRight * ratio),
    insetBottom: Math.round(cached.insetBottom * ratio),
    insetLeft: Math.round(cached.insetLeft * ratio),
  };
}

/** Clears the cache; used by the tests and after an orientation change. */
export function resetSafeAreaCache() {
  cached = null;
}
