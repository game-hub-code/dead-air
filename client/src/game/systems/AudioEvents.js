// Audio-event interface (Phase 5 placeholder).
//
// Full audio design is Phase 6. This is only the cue plumbing the Hunter
// needs, with safe fallbacks: if the browser has no Web Audio, or the context
// refuses to start (autoplay policy, headless, permissions), every call is a
// silent no-op. Nothing here can throw into the game loop or crash a scene.

export const AUDIO_CUE = {
  // Hunter
  HUNTER_ALERT: 'hunter-alert',
  HUNTER_SEARCH: 'hunter-search',
  HUNTER_CHASE: 'hunter-chase',
  HUNTER_PRESENCE: 'hunter-presence',
  CAUGHT: 'caught',
  // Player / world
  STEP: 'step',
  SPRINT_STEP: 'sprint-step',
  INTERACT: 'interact',
  TERMINAL: 'terminal',
  DOOR: 'door',
  EXTRACT: 'extract',
  // Equipment
  SCAN: 'scan',
  BOMB: 'bomb',
  DECOY: 'decoy',
  WALL: 'wall',
  CLOAK: 'cloak',
  ABILITY_FAIL: 'ability-fail',
};

/** Short synthesised cues: frequency (Hz), duration (s), wave, gain. */
const CUE_TABLE = {
  [AUDIO_CUE.HUNTER_ALERT]: { freq: 220, endFreq: 180, duration: 0.28, type: 'square', gain: 0.05 },
  [AUDIO_CUE.HUNTER_SEARCH]: { freq: 150, endFreq: 140, duration: 0.18, type: 'triangle', gain: 0.04 },
  [AUDIO_CUE.HUNTER_CHASE]: { freq: 320, endFreq: 120, duration: 0.5, type: 'sawtooth', gain: 0.07 },
  [AUDIO_CUE.HUNTER_PRESENCE]: { freq: 70, endFreq: 62, duration: 1.4, type: 'sine', gain: 0.05 },
  [AUDIO_CUE.CAUGHT]: { freq: 90, endFreq: 40, duration: 0.9, type: 'sawtooth', gain: 0.09 },

  [AUDIO_CUE.STEP]: { freq: 130, endFreq: 90, duration: 0.09, type: 'triangle', gain: 0.035 },
  [AUDIO_CUE.SPRINT_STEP]: { freq: 160, endFreq: 100, duration: 0.08, type: 'triangle', gain: 0.05 },
  [AUDIO_CUE.INTERACT]: { freq: 520, endFreq: 620, duration: 0.1, type: 'square', gain: 0.03 },
  [AUDIO_CUE.TERMINAL]: { freq: 660, endFreq: 880, duration: 0.22, type: 'sine', gain: 0.045 },
  [AUDIO_CUE.DOOR]: { freq: 200, endFreq: 90, duration: 0.35, type: 'square', gain: 0.05 },
  [AUDIO_CUE.EXTRACT]: { freq: 440, endFreq: 880, duration: 0.6, type: 'sine', gain: 0.05 },

  [AUDIO_CUE.SCAN]: { freq: 900, endFreq: 1500, duration: 0.35, type: 'sine', gain: 0.04 },
  [AUDIO_CUE.BOMB]: { freq: 320, endFreq: 70, duration: 0.3, type: 'square', gain: 0.06 },
  [AUDIO_CUE.DECOY]: { freq: 480, endFreq: 360, duration: 0.2, type: 'triangle', gain: 0.04 },
  [AUDIO_CUE.WALL]: { freq: 120, endFreq: 260, duration: 0.3, type: 'sawtooth', gain: 0.05 },
  [AUDIO_CUE.CLOAK]: { freq: 600, endFreq: 240, duration: 0.4, type: 'sine', gain: 0.04 },
  [AUDIO_CUE.ABILITY_FAIL]: { freq: 110, endFreq: 90, duration: 0.12, type: 'square', gain: 0.03 },
};

export class AudioEvents {
  /**
   * @param {object} [options]
   * @param {boolean} [options.enabled]
   * @param {() => any} [options.contextFactory] injectable for tests
   */
  constructor(options = {}) {
    this.enabled = options.enabled !== false;
    this.contextFactory =
      options.contextFactory ??
      (() => {
        const Ctor = typeof window !== 'undefined' ? window.AudioContext || window.webkitAudioContext : null;
        return Ctor ? new Ctor() : null;
      });
    this.context = null;
    this.contextFailed = false;
    this.played = [];
  }

  ensureContext() {
    if (this.context || this.contextFailed) return this.context;
    try {
      this.context = this.contextFactory();
    } catch {
      this.contextFailed = true;
      this.context = null;
    }
    if (!this.context) this.contextFailed = true;
    return this.context;
  }

  setEnabled(enabled) {
    this.enabled = Boolean(enabled);
  }

  /**
   * Plays a cue. Always safe: unknown cues, a missing context, or a context
   * that throws are ignored rather than surfaced.
   */
  play(cue, gainScale = 1) {
    this.played.push(cue);
    if (!this.enabled) return false;
    const spec = CUE_TABLE[cue];
    if (!spec) return false;
    const scaledGain = spec.gain * Math.min(1, Math.max(0, gainScale));
    if (scaledGain <= 0.0001) return false;

    try {
      const ctx = this.ensureContext();
      if (!ctx) return false;
      const now = ctx.currentTime ?? 0;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = spec.type;
      osc.frequency.setValueAtTime(spec.freq, now);
      if (typeof osc.frequency.exponentialRampToValueAtTime === 'function' && spec.endFreq) {
        osc.frequency.exponentialRampToValueAtTime(Math.max(1, spec.endFreq), now + spec.duration);
      }
      gain.gain.setValueAtTime(scaledGain, now);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + spec.duration);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + spec.duration);
      return true;
    } catch {
      return false;
    }
  }

  destroy() {
    try {
      this.context?.close?.();
    } catch {
      /* nothing to clean up */
    }
    this.context = null;
  }
}
