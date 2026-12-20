import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_SETTINGS,
  SETTINGS_STORAGE_KEY,
} from '../../shared/constants/equipment.js';
import {
  sanitizeSettings,
  loadSettings,
  saveSettings,
  effectiveVolume,
  createMemoryStorage,
} from '../../client/src/game/systems/Settings.js';

test('with nothing stored, loading gives the documented defaults', () => {
  const { settings, repaired } = loadSettings(createMemoryStorage());
  assert.deepEqual(settings, DEFAULT_SETTINGS);
  assert.ok(repaired.length > 0, 'a fresh profile reports what it defaulted');
});

test('settings round-trip through storage', () => {
  const storage = createMemoryStorage();
  const custom = {
    ...DEFAULT_SETTINGS,
    masterVolume: 0.35,
    musicVolume: 0.1,
    ambientVolume: 0.9,
    sfxVolume: 0.55,
    muted: true,
    screenShake: false,
    effectsIntensity: 'reduced',
    graphicsQuality: 'low',
  };
  assert.equal(saveSettings(custom, storage), true);
  const { settings, repaired } = loadSettings(storage);
  assert.deepEqual(settings, custom);
  assert.deepEqual(repaired, [], 'a valid stored profile needs no repair');
});

test('corrupted JSON falls back to defaults instead of throwing', () => {
  const storage = createMemoryStorage({ [SETTINGS_STORAGE_KEY]: '{not json' });
  const { settings, repaired } = loadSettings(storage);
  assert.deepEqual(settings, DEFAULT_SETTINGS);
  assert.ok(repaired.includes('storage'));
});

test('out-of-range volumes are clamped, not rejected', () => {
  const { settings, repaired } = sanitizeSettings({ ...DEFAULT_SETTINGS, masterVolume: 4, sfxVolume: -2 });
  assert.equal(settings.masterVolume, 1);
  assert.equal(settings.sfxVolume, 0);
  assert.ok(repaired.includes('masterVolume'));
  assert.ok(repaired.includes('sfxVolume'));
});

test('wrong types are replaced with defaults', () => {
  const { settings, repaired } = sanitizeSettings({
    ...DEFAULT_SETTINGS,
    masterVolume: 'loud',
    muted: 'yes',
    screenShake: 1,
  });
  assert.equal(settings.masterVolume, DEFAULT_SETTINGS.masterVolume);
  assert.equal(settings.muted, DEFAULT_SETTINGS.muted);
  assert.equal(settings.screenShake, DEFAULT_SETTINGS.screenShake);
  assert.ok(repaired.includes('masterVolume') && repaired.includes('muted') && repaired.includes('screenShake'));
});

test('an unknown enum value falls back to the default', () => {
  const { settings, repaired } = sanitizeSettings({ ...DEFAULT_SETTINGS, effectsIntensity: 'ultra', graphicsQuality: 'insane' });
  assert.equal(settings.effectsIntensity, DEFAULT_SETTINGS.effectsIntensity);
  assert.equal(settings.graphicsQuality, DEFAULT_SETTINGS.graphicsQuality);
  assert.ok(repaired.includes('effectsIntensity'));
});

test('NaN and Infinity never reach the game', () => {
  const { settings } = sanitizeSettings({ ...DEFAULT_SETTINGS, masterVolume: NaN, ambientVolume: Infinity });
  assert.equal(settings.masterVolume, DEFAULT_SETTINGS.masterVolume);
  assert.equal(settings.ambientVolume, DEFAULT_SETTINGS.ambientVolume);
  assert.ok(Number.isFinite(settings.masterVolume) && Number.isFinite(settings.ambientVolume));
});

test('a non-object payload is treated as empty settings', () => {
  const { settings, repaired } = sanitizeSettings(null);
  assert.deepEqual(settings, DEFAULT_SETTINGS);
  assert.deepEqual(repaired, ['all']);
});

test('effective volume respects master, bus and mute', () => {
  const settings = { ...DEFAULT_SETTINGS, masterVolume: 0.5, sfxVolume: 0.5 };
  assert.equal(effectiveVolume(settings, 'sfx'), 0.25);
  assert.equal(effectiveVolume({ ...settings, muted: true }, 'sfx'), 0);
});

test('a storage that throws is handled without losing the game', () => {
  const hostile = {
    getItem() {
      throw new Error('blocked');
    },
    setItem() {
      throw new Error('quota');
    },
  };
  const loaded = loadSettings(hostile);
  assert.deepEqual(loaded.settings, DEFAULT_SETTINGS);
  assert.equal(saveSettings(DEFAULT_SETTINGS, hostile), false);
});

test('the touch settings are validated and persisted', () => {
  const storage = createMemoryStorage();
  const { settings } = loadSettings(storage);
  assert.equal(settings.touchControls, 'auto');
  assert.equal(settings.touchSensitivity, 1);
  assert.equal(settings.joystickSize, 'medium');
  assert.equal(settings.hudScale, 'normal');
  assert.equal(settings.abilityLayout, 'right');

  saveSettings({ ...settings, touchControls: 'on', joystickSize: 'large', touchSensitivity: 1.3 }, storage);
  const reloaded = loadSettings(storage).settings;
  assert.equal(reloaded.touchControls, 'on');
  assert.equal(reloaded.joystickSize, 'large');
  assert.equal(reloaded.touchSensitivity, 1.3);
});

test('a hand-edited touch setting is repaired instead of breaking the controls', () => {
  const storage = createMemoryStorage();
  const base = loadSettings(createMemoryStorage()).settings;
  storage.setItem('deadair.settings.v1', JSON.stringify({ ...base, touchControls: 'maybe', joystickSize: 'huge', touchSensitivity: 99 }));
  const { settings, repaired } = loadSettings(storage);
  assert.equal(settings.touchControls, 'auto');
  assert.equal(settings.joystickSize, 'medium');
  assert.equal(settings.touchSensitivity, 1.5, 'the value is clamped to the allowed range');
  assert.ok(repaired.includes('touchControls'));
  assert.ok(repaired.includes('joystickSize'));
});
