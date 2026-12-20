// Phase 7: ghost replay, progression and save-data constants.
// Framework-free; imported by the client, the tests and the stores.

/** Sampling interval for ghost recordings (ms). 100ms = 10 samples/second. */
export const RECORD_INTERVAL_MS = 100;

export const RECORDING_LIMITS = {
  maxSamples: 3600, // 6 minutes of movement at 10Hz
  maxEvents: 400,
  maxRecordings: 8, // stored ghost recordings
  maxHistoryEntries: 20, // run history rows
  maxBytesPerRecording: 220_000, // hard cap on one serialised recording
};

/** Version of the persisted save shape. Bumped when the structure changes. */
export const SAVE_VERSION = 1;
export const SAVE_STORAGE_KEY = 'deadair.save';

/** Everything a fresh profile starts with. */
export const DEFAULT_PROGRESSION = {
  totalRuns: 0,
  successfulExtractions: 0,
  failedRuns: 0,
  totalFragments: 0,
  totalSurvivedSeconds: 0,
  longestSurvivalSeconds: 0,
  hunterEncounters: 0,
  abilityUses: {},
  distanceTravelled: 0,
  extractionStreak: 0,
  bestExtractionStreak: 0,
  bestFragmentsInRun: 0,
  selectedTheme: 'standard',
  selectedGhostSkin: 'cyan',
};

/**
 * Cosmetic unlocks only. Nothing here changes survival balance: themes recolour
 * the HUD accent and the ghost, titles are labels, ghost skins are looks.
 */
export const UNLOCKS = [
  {
    id: 'ghost-skin-red',
    kind: 'ghostSkin',
    value: 'red',
    name: 'Ghost skin: Emergency Red',
    description: 'A red-shifted recording. Cosmetic only.',
    requirement: { totalRuns: 3 },
  },
  {
    id: 'ghost-skin-prism',
    kind: 'ghostSkin',
    value: 'prism',
    name: 'Ghost skin: Prism',
    description: 'A fractured cyan/white recording. Cosmetic only.',
    requirement: { successfulExtractions: 1 },
  },
  {
    id: 'theme-amber',
    kind: 'theme',
    value: 'amber',
    name: 'HUD theme: Amber',
    description: 'Amber accents instead of cyan. Cosmetic only.',
    requirement: { totalRuns: 5 },
  },
  {
    id: 'theme-red',
    kind: 'theme',
    value: 'red',
    name: 'HUD theme: Emergency',
    description: 'Red accents instead of cyan. Cosmetic only.',
    requirement: { successfulExtractions: 3 },
  },
  {
    id: 'title-survivor',
    kind: 'title',
    value: 'Survivor',
    name: 'Title: Survivor',
    description: 'A label on your profile.',
    requirement: { successfulExtractions: 1 },
  },
  {
    id: 'title-veteran',
    kind: 'title',
    value: 'Veteran',
    name: 'Title: Veteran',
    description: 'A label on your profile.',
    requirement: { successfulExtractions: 5 },
  },
  {
    id: 'title-ghost',
    kind: 'title',
    value: 'Ghost',
    name: 'Title: Ghost',
    description: 'Ten runs survived, however they ended.',
    requirement: { totalRuns: 10 },
  },
];

/** Accent colours per theme. The base palette is unchanged. */
export const THEME_ACCENTS = {
  standard: { accent: 0x35d9e8, accentCss: '#35d9e8' },
  amber: { accent: 0xffb347, accentCss: '#ffb347' },
  red: { accent: 0xff304f, accentCss: '#ff304f' },
};

/** Ghost skin colours. */
export const GHOST_SKINS = {
  cyan: { color: 0x35d9e8, alpha: 0.45 },
  red: { color: 0xff304f, alpha: 0.4 },
  prism: { color: 0xa8f6ff, alpha: 0.5 },
};

/** How many ghosts may replay at once. */
export const MAX_ACTIVE_GHOSTS = 2;
