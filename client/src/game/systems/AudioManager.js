// Phase 6: the audio manager.
//
// One place that owns every sound: three buses (music / ambient / sfx) behind
// a master gain, per-cue throttling so nothing fires every frame, an ambient
// drone bed, and a hard rule that no audio failure can reach the game loop.
//
// There are no audio files in this project (see "Missing assets" in
// BUILD_STATUS.md): every cue is synthesised by AudioEvents. The manager is
// the layer that would play real files once they exist — `play()` is the only
// call site the game uses, so swapping the source is a one-file change.

import { AudioEvents, AUDIO_CUE } from './AudioEvents.js';
import { effectiveVolume } from './Settings.js';

export const AUDIO_BUS = { MUSIC: 'music', AMBIENT: 'ambient', SFX: 'sfx' };

/** Which bus each cue belongs to. Unknown cues default to SFX. */
const CUE_BUS = {
  [AUDIO_CUE.HUNTER_ALERT]: AUDIO_BUS.SFX,
  [AUDIO_CUE.HUNTER_SEARCH]: AUDIO_BUS.SFX,
  [AUDIO_CUE.HUNTER_CHASE]: AUDIO_BUS.SFX,
  [AUDIO_CUE.HUNTER_PRESENCE]: AUDIO_BUS.AMBIENT,
  [AUDIO_CUE.CAUGHT]: AUDIO_BUS.SFX,
  [AUDIO_CUE.STEP]: AUDIO_BUS.SFX,
  [AUDIO_CUE.SPRINT_STEP]: AUDIO_BUS.SFX,
  [AUDIO_CUE.INTERACT]: AUDIO_BUS.SFX,
  [AUDIO_CUE.TERMINAL]: AUDIO_BUS.SFX,
  [AUDIO_CUE.DOOR]: AUDIO_BUS.SFX,
  [AUDIO_CUE.EXTRACT]: AUDIO_BUS.SFX,
  [AUDIO_CUE.SCAN]: AUDIO_BUS.SFX,
  [AUDIO_CUE.BOMB]: AUDIO_BUS.SFX,
  [AUDIO_CUE.DECOY]: AUDIO_BUS.SFX,
  [AUDIO_CUE.WALL]: AUDIO_BUS.SFX,
  [AUDIO_CUE.CLOAK]: AUDIO_BUS.SFX,
  [AUDIO_CUE.ABILITY_FAIL]: AUDIO_BUS.SFX,
};

/** Default minimum gap between repeats of the same cue, in ms. */
const DEFAULT_THROTTLE_MS = 40;
const THROTTLE_MS = {
  [AUDIO_CUE.STEP]: 260,
  [AUDIO_CUE.SPRINT_STEP]: 200,
  [AUDIO_CUE.HUNTER_PRESENCE]: 4000,
  [AUDIO_CUE.HUNTER_CHASE]: 900,
  [AUDIO_CUE.ABILITY_FAIL]: 250,
};

export class AudioManager {
  /**
   * @param {object} [options]
   * @param {object} [options.settings] sanitised settings object
   * @param {() => number} [options.now] injectable clock (tests)
   */
  constructor(options = {}) {
    this.settings = options.settings ?? null;
    this.now = options.now ?? (() => (typeof performance !== 'undefined' ? performance.now() : Date.now()));
    this.synth = new AudioEvents({ enabled: true });
    this.unlocked = false;
    this.lastPlayed = new Map();
    this.playedCount = 0;
    this.suppressedCount = 0;
    this.ambience = null;
    this.destroyed = false;
  }

  setSettings(settings) {
    this.settings = settings;
    if (this.ambience) this.applyAmbienceVolume();
  }

  /** Called on the first real user gesture; browsers block audio before that. */
  unlock() {
    if (this.unlocked) return true;
    try {
      const ctx = this.synth.ensureContext();
      if (ctx && typeof ctx.resume === 'function' && ctx.state === 'suspended') ctx.resume();
      this.unlocked = true;
      return true;
    } catch {
      return false;
    }
  }

  busGain(bus) {
    if (!this.settings) return 1;
    return effectiveVolume(this.settings, bus);
  }

  /**
   * Plays a cue on its bus, throttled.
   * @returns {boolean} whether a sound was actually produced
   */
  play(cue, options = {}) {
    if (this.destroyed) return false;
    const bus = options.bus ?? CUE_BUS[cue] ?? AUDIO_BUS.SFX;
    const gain = this.busGain(bus);
    if (gain <= 0) return false;

    const throttle = options.throttleMs ?? THROTTLE_MS[cue] ?? DEFAULT_THROTTLE_MS;
    const t = this.now();
    const last = this.lastPlayed.get(cue);
    if (last !== undefined && t - last < throttle) {
      this.suppressedCount += 1;
      return false;
    }
    this.lastPlayed.set(cue, t);

    const ok = this.synth.play(cue, gain);
    if (ok) this.playedCount += 1;
    return ok;
  }

  /** Starts the ambient drone bed (idempotent). */
  startAmbience() {
    if (this.ambience || this.destroyed) return false;
    try {
      const ctx = this.synth.ensureContext();
      if (!ctx) return false;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(52, ctx.currentTime ?? 0);
      gain.gain.setValueAtTime(0.0001, ctx.currentTime ?? 0);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start();
      this.ambience = { osc, gain };
      this.applyAmbienceVolume();
      return true;
    } catch {
      this.ambience = null;
      return false;
    }
  }

  applyAmbienceVolume() {
    if (!this.ambience) return;
    try {
      const ctx = this.synth.context;
      const target = this.busGain(AUDIO_BUS.AMBIENT) * 0.06;
      this.ambience.gain.gain.setValueAtTime(target, ctx?.currentTime ?? 0);
    } catch {
      /* the bed simply stays quiet */
    }
  }

  stopAmbience() {
    if (!this.ambience) return;
    try {
      this.ambience.osc.stop();
      this.ambience.osc.disconnect();
      this.ambience.gain.disconnect();
    } catch {
      /* already gone */
    }
    this.ambience = null;
  }

  /** Stops everything and releases the context. Safe to call twice. */
  destroy() {
    if (this.destroyed) return;
    this.destroyed = true;
    this.stopAmbience();
    this.synth.destroy();
    this.lastPlayed.clear();
  }
}
