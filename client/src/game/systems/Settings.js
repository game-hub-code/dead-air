// Phase 6: settings with local persistence.
//
// Everything is validated on the way in: a corrupted or hand-edited
// localStorage entry, a value from an older build, or a missing key can never
// break the game. Invalid values are replaced with the default and reported as
// `repaired` so the settings screen can tell the player what it fixed.

import { DEFAULT_SETTINGS, SETTINGS_STORAGE_KEY } from '../../../../shared/constants/equipment.js';
import { TOUCH_ENUMS } from '../../../../shared/constants/controls.js';

const VOLUME_KEYS = ['masterVolume', 'musicVolume', 'ambientVolume', 'sfxVolume'];
const ENUMS = {
  effectsIntensity: ['normal', 'reduced'],
  graphicsQuality: ['high', 'low'],
  ...TOUCH_ENUMS,
};
const BOOLEANS = ['muted', 'screenShake'];
const RANGES = { touchSensitivity: { min: 0.5, max: 1.5 } };

const clamp01 = (n) => Math.min(1, Math.max(0, n));

/** Memory storage used when localStorage is unavailable (private mode, tests). */
export function createMemoryStorage(initial = {}) {
  const data = { ...initial };
  return {
    getItem: (key) => (key in data ? data[key] : null),
    setItem: (key, value) => {
      data[key] = String(value);
    },
    removeItem: (key) => {
      delete data[key];
    },
    dump: () => ({ ...data }),
  };
}

/** localStorage when it works, memory storage when it does not. */
export function defaultStorage() {
  try {
    if (typeof localStorage !== 'undefined') {
      const probe = '__deadair_probe__';
      localStorage.setItem(probe, '1');
      localStorage.removeItem(probe);
      return localStorage;
    }
  } catch {
    /* blocked or unavailable */
  }
  return createMemoryStorage();
}

/**
 * Validates a raw settings object against the defaults.
 * @returns {{ settings: object, repaired: string[] }}
 */
export function sanitizeSettings(raw) {
  const repaired = [];
  const settings = { ...DEFAULT_SETTINGS };

  if (!raw || typeof raw !== 'object') {
    return { settings, repaired: ['all'] };
  }

  for (const key of VOLUME_KEYS) {
    if (!(key in raw)) {
      repaired.push(key);
      continue;
    }
    const value = raw[key];
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      repaired.push(key);
      continue;
    }
    const clamped = clamp01(value);
    if (clamped !== value) repaired.push(key);
    settings[key] = clamped;
  }

  for (const key of BOOLEANS) {
    if (!(key in raw)) {
      repaired.push(key);
      continue;
    }
    if (typeof raw[key] !== 'boolean') {
      repaired.push(key);
      continue;
    }
    settings[key] = raw[key];
  }

  for (const [key, range] of Object.entries(RANGES)) {
    if (!(key in raw)) {
      repaired.push(key);
      continue;
    }
    const value = raw[key];
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      repaired.push(key);
      continue;
    }
    const clamped = Math.min(range.max, Math.max(range.min, value));
    if (clamped !== value) repaired.push(key);
    settings[key] = clamped;
  }

  for (const [key, allowed] of Object.entries(ENUMS)) {
    if (!(key in raw) || !allowed.includes(raw[key])) {
      repaired.push(key);
      continue;
    }
    settings[key] = raw[key];
  }

  return { settings, repaired };
}

/** Reads and sanitises the stored settings. Never throws. */
export function loadSettings(storage = defaultStorage()) {
  let raw = null;
  try {
    const text = storage.getItem(SETTINGS_STORAGE_KEY);
    if (text) raw = JSON.parse(text);
  } catch {
    return { settings: { ...DEFAULT_SETTINGS }, repaired: ['storage'] };
  }
  return sanitizeSettings(raw);
}

/** Writes settings. Returns false when storage refuses (quota, private mode). */
export function saveSettings(settings, storage = defaultStorage()) {
  const { settings: clean } = sanitizeSettings(settings);
  try {
    storage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(clean));
    return true;
  } catch {
    return false;
  }
}

/** Effective linear volume for a bus, after master and mute. */
export function effectiveVolume(settings, bus) {
  if (!settings || settings.muted) return 0;
  const master = clamp01(settings.masterVolume ?? DEFAULT_SETTINGS.masterVolume);
  const key = `${bus}Volume`;
  const busVolume = clamp01(settings[key] ?? DEFAULT_SETTINGS[key] ?? 1);
  return master * busVolume;
}
