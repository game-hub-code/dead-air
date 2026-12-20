// Phase 7: ghost playback maths.
//
// A ghost is a recording of an earlier run replayed on the map that run was
// recorded on. Two rules drive everything here:
//
// 1. A recording is only valid on the seed it was recorded on. Positions are
//    absolute pixels, so replaying a run from another layout would draw a
//    ghost walking through walls. `isCompatible()` gates that.
// 2. Playback is time-based and interpolated, so a ghost glides smoothly at
//    any frame rate instead of stepping ten times a second.
//
// Pure: no Phaser, no storage.

import { MAX_ACTIVE_GHOSTS } from '../../../../shared/constants/progression.js';

/** A recording can only be replayed on the map it was recorded on. */
export function isCompatible(recording, seed) {
  if (!recording || typeof recording !== 'object') return false;
  if (!Array.isArray(recording.samples) || recording.samples.length === 0) return false;
  return recording.seed === seed;
}

/** Recordings that may be replayed on this seed, newest first. */
export function compatibleRecordings(recordings, seed, max = MAX_ACTIVE_GHOSTS) {
  if (!Array.isArray(recordings)) return [];
  return recordings.filter((r) => isCompatible(r, seed)).slice(0, Math.max(0, max));
}

const lerp = (a, b, t) => a + (b - a) * t;

/**
 * Interpolated ghost state at `elapsedMs` into the recording.
 * @returns {{x:number,y:number,facing:number,moving:boolean,sprinting:boolean,index:number}|null}
 */
export function sampleAt(recording, elapsedMs) {
  const samples = recording?.samples;
  if (!Array.isArray(samples) || samples.length === 0) return null;
  if (!Number.isFinite(elapsedMs) || elapsedMs <= samples[0].t) {
    const first = samples[0];
    return { x: first.x, y: first.y, facing: first.f ?? 0, moving: Boolean(first.m), sprinting: Boolean(first.s), index: 0 };
  }

  const last = samples[samples.length - 1];
  if (elapsedMs >= last.t) {
    return { x: last.x, y: last.y, facing: last.f ?? 0, moving: false, sprinting: false, index: samples.length - 1 };
  }

  // Binary search for the sample at or before elapsedMs.
  let low = 0;
  let high = samples.length - 1;
  while (low + 1 < high) {
    const mid = (low + high) >> 1;
    if (samples[mid].t <= elapsedMs) low = mid;
    else high = mid;
  }

  const a = samples[low];
  const b = samples[high];
  const span = b.t - a.t;
  const t = span > 0 ? (elapsedMs - a.t) / span : 0;
  return {
    x: lerp(a.x, b.x, t),
    y: lerp(a.y, b.y, t),
    facing: lerp(a.f ?? 0, b.f ?? 0, t),
    moving: Boolean(a.m),
    sprinting: Boolean(a.s),
    index: low,
  };
}

/** Total length of a recording in milliseconds. */
export function durationMs(recording) {
  const samples = recording?.samples;
  if (!Array.isArray(samples) || samples.length === 0) return 0;
  return samples[samples.length - 1].t;
}

/**
 * One ghost playing back. Advance it with the scene's delta; it reports its
 * own position and whether it has reached the end of the recording.
 */
export class GhostPlayback {
  constructor(recording, options = {}) {
    this.recording = recording;
    this.elapsedMs = options.startAtMs ?? 0;
    this.loop = options.loop ?? false;
    this.lengthMs = durationMs(recording);
    this.finished = false;
  }

  advance(deltaMs) {
    if (this.finished) return this.state();
    const dt = Number.isFinite(deltaMs) && deltaMs > 0 ? Math.min(deltaMs, 250) : 0;
    this.elapsedMs += dt;
    if (this.elapsedMs >= this.lengthMs) {
      if (this.loop && this.lengthMs > 0) this.elapsedMs %= this.lengthMs;
      else {
        this.elapsedMs = this.lengthMs;
        this.finished = true;
      }
    }
    return this.state();
  }

  state() {
    return sampleAt(this.recording, this.elapsedMs);
  }

  /** Discrete events crossed since the previous call, for HUD cues. */
  eventsSince(previousMs) {
    const events = this.recording?.events ?? [];
    return events.filter((e) => e.t > previousMs && e.t <= this.elapsedMs);
  }
}

/** Builds the playbacks for a seed, newest recording first. */
export function createGhosts(recordings, seed, options = {}) {
  const max = options.max ?? MAX_ACTIVE_GHOSTS;
  return compatibleRecordings(recordings, seed, max).map((recording) => new GhostPlayback(recording, options));
}
