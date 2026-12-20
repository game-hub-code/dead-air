// Deterministic seeded PRNG (mulberry32) + seed normalization.
// Kept free of Phaser and of any gameplay/generation logic so randomness
// stays testable and swappable on its own (spec §5: "keep random
// generation separate from gameplay logic").

/**
 * mulberry32: small, fast, decent-quality PRNG. Same internal state
 * always produces the same output sequence — this is what makes
 * seed-based reproduction possible.
 * @param {number} a - uint32 internal state seed.
 * @returns {() => number} function returning a float in [0, 1).
 */
function mulberry32(a) {
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** FNV-1a string hash -> uint32, so string seeds are supported too. */
function hashStringToUint32(str) {
  let hash = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    hash ^= str.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

/**
 * Normalizes any seed input (number, numeric string, arbitrary string,
 * or undefined) into a uint32 the PRNG can use.
 */
export function normalizeSeed(seed) {
  if (typeof seed === 'number' && Number.isFinite(seed)) {
    return seed >>> 0;
  }
  if (typeof seed === 'string' && seed.length > 0) {
    if (/^-?\d+$/.test(seed)) {
      return Number(seed) >>> 0;
    }
    return hashStringToUint32(seed);
  }
  // No seed provided: derive one from current time so every call without
  // an explicit seed still returns the numeric seed it used, for display
  // and later reproduction.
  return (Date.now() ^ Math.floor(Math.random() * 0xffffffff)) >>> 0;
}

/**
 * @param {number|string|undefined} seed
 * @returns {{ seed: number, next: () => number }}
 */
export function createSeededRandom(seed) {
  const numericSeed = normalizeSeed(seed);
  return { seed: numericSeed, next: mulberry32(numericSeed) };
}

/** Inclusive random integer in [min, max], using the given rng() in [0,1). */
export function randInt(rng, min, max) {
  if (max < min) return min;
  return Math.floor(rng() * (max - min + 1)) + min;
}
