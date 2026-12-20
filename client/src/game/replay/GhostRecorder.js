// Phase 7: the ghost recorder.
//
// Records a run at a fixed interval (10 samples a second by default), plus the
// discrete events worth replaying: ability use, interactions, objective
// progress and how the run ended. Pure — it never touches Phaser, storage or
// the scene; it is fed plain state objects and produces a plain recording.
//
// The format is deliberately compact: short keys, rounded numbers, and one
// sample per interval rather than one per frame.

import { RECORD_INTERVAL_MS, RECORDING_LIMITS } from '../../../../shared/constants/progression.js';

const round = (value, places) => {
  const factor = 10 ** places;
  return Math.round(value * factor) / factor;
};

export function validateRecording(recording, limits = RECORDING_LIMITS) {
  if (!recording || typeof recording !== 'object') return { valid: false, reason: 'not an object' };
  if (typeof recording.seed !== 'number' || !Number.isFinite(recording.seed)) {
    return { valid: false, reason: 'missing seed' };
  }
  if (!Array.isArray(recording.samples) || recording.samples.length === 0) {
    return { valid: false, reason: 'no samples' };
  }
  if (recording.samples.length > limits.maxSamples) return { valid: false, reason: 'too many samples' };
  if (Array.isArray(recording.events) && recording.events.length > limits.maxEvents) {
    return { valid: false, reason: 'too many events' };
  }
  if (!Number.isFinite(recording.durationSeconds) || recording.durationSeconds < 0) {
    return { valid: false, reason: 'bad duration' };
  }
  if (recording.outcome !== 'extracted' && recording.outcome !== 'failed') {
    return { valid: false, reason: 'bad outcome' };
  }

  let previous = -1;
  for (const sample of recording.samples) {
    if (!Number.isFinite(sample.t) || !Number.isFinite(sample.x) || !Number.isFinite(sample.y)) {
      return { valid: false, reason: 'non-finite sample' };
    }
    if (sample.t < previous) return { valid: false, reason: 'timestamps out of order' };
    previous = sample.t;
  }
  return { valid: true };
}

export class GhostRecorder {
  /**
   * @param {object} options
   * @param {number} options.seed map seed this run uses
   * @param {number} [options.intervalMs]
   */
  constructor(options = {}) {
    this.seed = options.seed;
    this.intervalMs = options.intervalMs ?? RECORD_INTERVAL_MS;
    this.limits = options.limits ?? RECORDING_LIMITS;
    this.recording = false;

    this.samples = [];
    this.events = [];
    this.startedAt = 0;
    this.lastSampleAt = -Infinity;
    this.droppedSamples = 0;
    this.elapsedMs = 0;
  }

  start(startedAtMs = 0) {
    this.recording = true;
    this.samples = [];
    this.events = [];
    this.startedAt = startedAtMs;
    this.elapsedMs = 0;
    this.lastSampleAt = -Infinity;
    this.droppedSamples = 0;
    return this;
  }

  /**
   * Offers a state sample. Only stored when the interval has elapsed, so the
   * caller can call this every frame without bloating the recording.
   *
   * @returns {boolean} whether a sample was stored
   */
  sample(state, elapsedMs) {
    if (!this.recording) return false;
    if (!state || !Number.isFinite(state.x) || !Number.isFinite(state.y)) return false;
    if (!Number.isFinite(elapsedMs)) return false;

    this.elapsedMs = elapsedMs;
    if (elapsedMs - this.lastSampleAt < this.intervalMs) return false;
    if (this.samples.length >= this.limits.maxSamples) {
      this.droppedSamples += 1;
      return false;
    }

    this.lastSampleAt = elapsedMs;
    this.samples.push({
      t: Math.round(elapsedMs),
      x: round(state.x, 1),
      y: round(state.y, 1),
      f: round(state.facing ?? 0, 2),
      m: state.moving ? 1 : 0,
      s: state.sprinting ? 1 : 0,
    });
    return true;
  }

  /** Records a discrete event (ability, interaction, objective, outcome). */
  recordEvent(type, data = {}, elapsedMs = this.elapsedMs) {
    if (!this.recording) return false;
    if (this.events.length >= this.limits.maxEvents) return false;
    this.events.push({ t: Math.round(elapsedMs), type, d: data });
    return true;
  }

  /**
   * Ends the recording.
   * @param {{outcome: 'extracted'|'failed', cause?: string, collected?: number, required?: number, durationSeconds?: number, id?: string}} result
   * @returns {object|null} a validated recording, or null when there is nothing usable
   */
  stop(result = {}) {
    this.recording = false;
    if (this.samples.length === 0) return null;

    const recording = {
      version: 1,
      id: result.id ?? `run-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
      seed: this.seed,
      startedAt: new Date().toISOString(),
      durationSeconds: round(result.durationSeconds ?? this.elapsedMs / 1000, 1),
      outcome: result.outcome === 'extracted' ? 'extracted' : 'failed',
      cause: result.cause ?? null,
      fragments: { collected: result.collected ?? 0, required: result.required ?? 0 },
      intervalMs: this.intervalMs,
      samples: this.samples,
      events: this.events,
    };

    const check = validateRecording(recording, this.limits);
    if (!check.valid) return null;

    // Drop the buffers so a stopped recorder cannot hold memory.
    const out = recording;
    this.samples = [];
    this.events = [];
    return out;
  }

  /** Byte size of the serialised recording, used for the storage cap. */
  static sizeOf(recording) {
    try {
      return JSON.stringify(recording).length;
    } catch {
      return Infinity;
    }
  }
}
