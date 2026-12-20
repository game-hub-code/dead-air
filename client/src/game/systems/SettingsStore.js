// Phase 6: the settings store.
//
// One process-wide settings object, loaded once from storage and written back
// on every change. Scenes read `settingsStore.get()`; the settings screen
// writes through `settingsStore.set()`. Nothing else touches localStorage.

import { DEFAULT_SETTINGS } from '../../../../shared/constants/equipment.js';
import { loadSettings, saveSettings, sanitizeSettings, defaultStorage } from './Settings.js';

export class SettingsStore {
  constructor(storage = defaultStorage()) {
    this.storage = storage;
    const { settings, repaired } = loadSettings(storage);
    this.settings = settings;
    this.repaired = repaired;
    this.listeners = new Set();
  }

  get() {
    return this.settings;
  }

  /** Merges a patch, re-validates it and persists. Returns the new settings. */
  set(patch) {
    const merged = { ...this.settings, ...patch };
    const { settings } = sanitizeSettings(merged);
    this.settings = settings;
    saveSettings(this.settings, this.storage);
    for (const listener of this.listeners) {
      try {
        listener(this.settings);
      } catch {
        /* a bad listener must not break settings */
      }
    }
    return this.settings;
  }

  onChange(listener) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  reset() {
    return this.set({ ...DEFAULT_SETTINGS });
  }
}

/** Shared instance used by the scenes. */
export const settingsStore = new SettingsStore();
