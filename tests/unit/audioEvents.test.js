import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AudioEvents, AUDIO_CUE } from '../../client/src/game/systems/AudioEvents.js';

// Phase 5 requires the audio-event interface to fall back safely: no audio
// assets, no Web Audio, or a context that throws must never crash the game.

test('a missing audio context is a silent no-op, not a crash', () => {
  const audio = new AudioEvents({ contextFactory: () => null });
  assert.doesNotThrow(() => audio.play(AUDIO_CUE.HUNTER_CHASE));
  assert.equal(audio.play(AUDIO_CUE.HUNTER_CHASE), false);
  assert.equal(audio.contextFailed, true);
});

test('a context factory that throws is caught', () => {
  const audio = new AudioEvents({
    contextFactory: () => {
      throw new Error('autoplay blocked');
    },
  });
  assert.doesNotThrow(() => audio.play(AUDIO_CUE.CAUGHT));
  assert.equal(audio.play(AUDIO_CUE.CAUGHT), false);
});

test('unknown cues and disabled audio never throw', () => {
  const audio = new AudioEvents({ contextFactory: () => null });
  assert.equal(audio.play('not-a-real-cue'), false);
  audio.setEnabled(false);
  assert.equal(audio.play(AUDIO_CUE.HUNTER_ALERT), false);
});

test('a working context receives the cue without throwing', () => {
  const calls = [];
  const fakeContext = {
    currentTime: 0,
    destination: {},
    createOscillator: () => ({
      type: '',
      frequency: { setValueAtTime() {}, exponentialRampToValueAtTime() {} },
      connect() {},
      start() {
        calls.push('start');
      },
      stop() {},
    }),
    createGain: () => ({
      gain: { setValueAtTime() {}, exponentialRampToValueAtTime() {} },
      connect() {},
    }),
  };
  const audio = new AudioEvents({ contextFactory: () => fakeContext });
  assert.equal(audio.play(AUDIO_CUE.HUNTER_ALERT), true);
  assert.deepEqual(calls, ['start']);
});

test('every play call is recorded for debugging, even when silent', () => {
  const audio = new AudioEvents({ contextFactory: () => null });
  audio.play(AUDIO_CUE.HUNTER_SEARCH);
  assert.deepEqual(audio.played, [AUDIO_CUE.HUNTER_SEARCH]);
});
