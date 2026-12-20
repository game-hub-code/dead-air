// Phase 7: the save file.
//
// One versioned JSON document in localStorage holds everything that outlives a
// run: progression totals, the ghost recordings, and the run history. Rules
// this file enforces so a bad save can never break the game:
//
// - Anything unreadable, hand-edited or from a future version is repaired or
//   rejected rather than trusted. Repairs are reported so the UI can say so.
// - Recordings are capped by count and by serialised size; when the quota is
//   hit the oldest recordings are dropped and the save is written again.
// - A failed write never loses the in-memory profile: the store keeps working
//   and reports `degraded` so the player is told persistence is off.

import {
  SAVE_VERSION,
  SAVE_STORAGE_KEY,
  RECORDING_LIMITS,
  DEFAULT_PROGRESSION,
} from '../../../../shared/constants/progression.js';
import { validateRecording } from './GhostRecorder.js';
import { createMemoryStorage, defaultStorage } from '../systems/Settings.js';

export function createSaveData() {
  return {
    version: SAVE_VERSION,
    progression: { ...DEFAULT_PROGRESSION },
    recordings: [],
    history: [],
  };
}

const isFiniteNumber = (n) => typeof n === 'number' && Number.isFinite(n);

/** Progressions from older builds may miss keys; fill them, keep valid ones. */
function sanitizeProgression(raw, repaired) {
  const progression = { ...DEFAULT_PROGRESSION };
  if (!raw || typeof raw !== 'object') {
    if (raw !== undefined) repaired.push('progression');
    return progression;
  }
  for (const [key, fallback] of Object.entries(DEFAULT_PROGRESSION)) {
    const value = raw[key];
    if (typeof fallback === 'number') {
      if (isFiniteNumber(value) && value >= 0) progression[key] = value;
      else if (value !== undefined) repaired.push(`progression.${key}`);
    } else if (typeof fallback === 'string') {
      if (typeof value === 'string' && value.length > 0) progression[key] = value;
      else if (value !== undefined) repaired.push(`progression.${key}`);
    } else if (fallback && typeof fallback === 'object') {
      if (value && typeof value === 'object' && !Array.isArray(value)) {
        progression[key] = { ...fallback, ...value };
      } else if (value !== undefined) repaired.push(`progression.${key}`);
    }
  }
  return progression;
}

function sanitizeHistory(raw, repaired) {
  if (!Array.isArray(raw)) {
    if (raw !== undefined) repaired.push('history');
    return [];
  }
  const rows = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') continue;
    if (typeof entry.outcome !== 'string') continue;
    if (!isFiniteNumber(entry.survivedSeconds)) continue;
    rows.push({
      id: typeof entry.id === 'string' ? entry.id : `run-${rows.length}`,
      at: typeof entry.at === 'string' ? entry.at : new Date(0).toISOString(),
      outcome: entry.outcome === 'extracted' ? 'extracted' : 'failed',
      seed: isFiniteNumber(entry.seed) ? entry.seed : 0,
      survivedSeconds: entry.survivedSeconds,
      fragments: isFiniteNumber(entry.fragments) ? entry.fragments : 0,
      requiredFragments: isFiniteNumber(entry.requiredFragments) ? entry.requiredFragments : 0,
      cause: typeof entry.cause === 'string' ? entry.cause : null,
      distance: isFiniteNumber(entry.distance) ? entry.distance : 0,
    });
  }
  return rows.slice(0, RECORDING_LIMITS.maxHistoryEntries);
}

function sanitizeRecordings(raw, repaired) {
  if (!Array.isArray(raw)) {
    if (raw !== undefined) repaired.push('recordings');
    return [];
  }
  const kept = [];
  for (const recording of raw) {
    const check = validateRecording(recording, RECORDING_LIMITS);
    if (!check.valid) {
      repaired.push('recording');
      continue;
    }
    if (GhostStore.sizeOf(recording) > RECORDING_LIMITS.maxBytesPerRecording) {
      repaired.push('recording-too-large');
      continue;
    }
    kept.push(recording);
    if (kept.length >= RECORDING_LIMITS.maxRecordings) break;
  }
  return kept;
}

/**
 * Turns raw storage text into a usable save.
 * @returns {{ save: object, repaired: string[], discarded: boolean }}
 */
export function parseSave(text) {
  if (!text) return { save: createSaveData(), repaired: [], discarded: false };
  let raw;
  try {
    raw = JSON.parse(text);
  } catch {
    return { save: createSaveData(), repaired: ['unreadable'], discarded: true };
  }
  if (!raw || typeof raw !== 'object') {
    return { save: createSaveData(), repaired: ['unreadable'], discarded: true };
  }
  if (isFiniteNumber(raw.version) && raw.version > SAVE_VERSION) {
    // A newer build wrote this; do not guess at its shape.
    return { save: createSaveData(), repaired: ['future-version'], discarded: true };
  }

  const repaired = [];
  const save = createSaveData();
  save.progression = sanitizeProgression(raw.progression, repaired);
  save.recordings = sanitizeRecordings(raw.recordings, repaired);
  save.history = sanitizeHistory(raw.history, repaired);
  if (raw.version !== SAVE_VERSION) repaired.push('migrated');
  return { save, repaired, discarded: false };
}

export class GhostStore {
  constructor(storage = defaultStorage()) {
    this.storage = storage;
    this.listeners = new Set();
    this.degraded = false;
    const text = (() => {
      try {
        return storage.getItem(SAVE_STORAGE_KEY);
      } catch {
        return null;
      }
    })();
    const { save, repaired, discarded } = parseSave(text);
    this.save = save;
    this.repaired = repaired;
    this.discarded = discarded;
    // Rewrite immediately so a repaired or migrated save is stored clean.
    this.persist();
  }

  static sizeOf(recording) {
    try {
      return JSON.stringify(recording).length;
    } catch {
      return Infinity;
    }
  }

  get progression() {
    return this.save.progression;
  }

  get recordings() {
    return this.save.recordings;
  }

  get history() {
    return this.save.history;
  }

  onChange(listener) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  notify() {
    for (const listener of this.listeners) {
      try {
        listener(this.save);
      } catch {
        /* a bad listener must not break the save */
      }
    }
  }

  /**
   * Writes the save. On a quota error the oldest recordings are dropped and it
   * retries; if it still fails the store keeps the data in memory and marks
   * itself degraded instead of throwing into the game loop.
   * @returns {boolean} whether the write landed
   */
  persist() {
    for (let attempt = 0; attempt < 4; attempt += 1) {
      try {
        this.storage.setItem(SAVE_STORAGE_KEY, JSON.stringify(this.save));
        this.degraded = false;
        return true;
      } catch {
        // Free space by dropping the oldest recording, then the oldest history.
        if (this.save.recordings.length > 0) this.save.recordings.pop();
        else if (this.save.history.length > 0) this.save.history.pop();
        else break;
      }
    }
    this.degraded = true;
    return false;
  }

  /** Stores a finished recording, keeping the newest within the caps. */
  addRecording(recording) {
    if (!recording) return false;
    const check = validateRecording(recording, RECORDING_LIMITS);
    if (!check.valid) return false;
    if (GhostStore.sizeOf(recording) > RECORDING_LIMITS.maxBytesPerRecording) return false;
    this.save.recordings = [recording, ...this.save.recordings].slice(0, RECORDING_LIMITS.maxRecordings);
    this.persist();
    this.notify();
    return true;
  }

  removeRecording(id) {
    const before = this.save.recordings.length;
    this.save.recordings = this.save.recordings.filter((r) => r.id !== id);
    if (this.save.recordings.length === before) return false;
    this.persist();
    this.notify();
    return true;
  }

  addHistory(entry) {
    if (!entry) return false;
    this.save.history = [entry, ...this.save.history].slice(0, RECORDING_LIMITS.maxHistoryEntries);
    this.persist();
    this.notify();
    return true;
  }

  setProgression(progression) {
    this.save.progression = progression;
    this.persist();
    this.notify();
  }

  /** Wipes the profile, the ghosts and the history. Used by the reset button. */
  reset() {
    this.save = createSaveData();
    this.repaired = [];
    this.discarded = false;
    this.persist();
    this.notify();
    return this.save;
  }
}

/** Shared instance used by the scenes. */
export const ghostStore = new GhostStore();

export { createMemoryStorage };
