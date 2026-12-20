import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AudioManager, AUDIO_BUS } from '../../client/src/game/systems/AudioManager.js';
import { AUDIO_CUE } from '../../client/src/game/systems/AudioEvents.js';
import { DEFAULT_SETTINGS } from '../../shared/constants/equipment.js';

/** A fake Web Audio context good enough for the synth to run against. */
function fakeContext() {
  const starts = [];
  return {
    starts,
    currentTime: 0,
    destination: {},
    state: 'running',
    resume() {},
    close() {},
    createOscillator: () => ({
      type: '',
      frequency: { setValueAtTime() {}, exponentialRampToValueAtTime() {} },
      connect() {},
      disconnect() {},
      start() {
        starts.push('start');
      },
      stop() {},
    }),
    createGain: () => ({
      gain: { setValueAtTime() {}, exponentialRampToValueAtTime() {} },
      connect() {},
      disconnect() {},
    }),
  };
}

function makeManager(settings = DEFAULT_SETTINGS, now = { t: 0 }) {
  const audio = new AudioManager({ settings, now: () => now.t });
  const ctx = fakeContext();
  audio.synth.context = ctx;
  audio.synth.contextFailed = false;
  return { audio, ctx, now };
}

test('a cue plays when its bus has volume', () => {
  const { audio, ctx } = makeManager();
  assert.equal(audio.play(AUDIO_CUE.SCAN), true);
  assert.equal(ctx.starts.length, 1);
});

test('muting silences every bus without throwing', () => {
  const { audio, ctx } = makeManager({ ...DEFAULT_SETTINGS, muted: true });
  assert.equal(audio.play(AUDIO_CUE.SCAN), false);
  assert.equal(ctx.starts.length, 0);
  assert.equal(audio.play(AUDIO_CUE.HUNTER_CHASE), false);
});

test('a zero bus volume silences only that bus', () => {
  const { audio } = makeManager({ ...DEFAULT_SETTINGS, masterVolume: 1, sfxVolume: 0, ambientVolume: 1 });
  assert.equal(audio.play(AUDIO_CUE.SCAN), false, 'sfx is muted');
  assert.equal(audio.play(AUDIO_CUE.HUNTER_PRESENCE), true, 'ambient still plays');
});

test('repeat cues are throttled so nothing fires every frame', () => {
  const now = { t: 0 };
  const { audio } = makeManager(DEFAULT_SETTINGS, now);
  assert.equal(audio.play(AUDIO_CUE.STEP), true);
  now.t = 100;
  assert.equal(audio.play(AUDIO_CUE.STEP), false, 'inside the 260ms step throttle');
  now.t = 400;
  assert.equal(audio.play(AUDIO_CUE.STEP), true, 'after the throttle window it plays again');
  assert.ok(audio.suppressedCount >= 1);
});

test('different cues do not throttle each other', () => {
  const now = { t: 0 };
  const { audio } = makeManager(DEFAULT_SETTINGS, now);
  assert.equal(audio.play(AUDIO_CUE.STEP), true);
  assert.equal(audio.play(AUDIO_CUE.SPRINT_STEP), true);
});

test('unknown cues are ignored safely', () => {
  const { audio } = makeManager();
  assert.doesNotThrow(() => audio.play('does-not-exist'));
  assert.equal(audio.play('does-not-exist'), false);
});

test('with no audio device at all, every call is a silent no-op', () => {
  const audio = new AudioManager({ settings: DEFAULT_SETTINGS });
  audio.synth.contextFailed = true;
  audio.synth.context = null;
  assert.doesNotThrow(() => audio.play(AUDIO_CUE.CAUGHT));
  assert.equal(audio.play(AUDIO_CUE.CAUGHT), false);
  assert.doesNotThrow(() => audio.startAmbience());
  assert.doesNotThrow(() => audio.stopAmbience());
  assert.doesNotThrow(() => audio.destroy());
});

test('ambience starts once, and stops cleanly', () => {
  const { audio } = makeManager();
  assert.equal(audio.startAmbience(), true);
  assert.equal(audio.startAmbience(), false, 'starting twice is a no-op');
  assert.ok(audio.ambience);
  audio.stopAmbience();
  assert.equal(audio.ambience, null);
});

test('destroy is idempotent and blocks later playback', () => {
  const { audio } = makeManager();
  audio.destroy();
  assert.doesNotThrow(() => audio.destroy());
  assert.equal(audio.play(AUDIO_CUE.SCAN), false);
});

test('settings can change at runtime and take effect immediately', () => {
  const now = { t: 0 };
  const { audio } = makeManager(DEFAULT_SETTINGS, now);
  audio.setSettings({ ...DEFAULT_SETTINGS, muted: true });
  assert.equal(audio.play(AUDIO_CUE.BOMB), false);
  audio.setSettings({ ...DEFAULT_SETTINGS, muted: false });
  now.t = 5000;
  assert.equal(audio.play(AUDIO_CUE.BOMB), true);
});

test('the bus for a cue is what its volume is read from', () => {
  const { audio } = makeManager();
  assert.equal(audio.busGain(AUDIO_BUS.SFX), DEFAULT_SETTINGS.masterVolume * DEFAULT_SETTINGS.sfxVolume);
  assert.equal(audio.busGain(AUDIO_BUS.AMBIENT), DEFAULT_SETTINGS.masterVolume * DEFAULT_SETTINGS.ambientVolume);
});
