// Authoritative gameplay state for a solo run (Phase 4).
//
// Deliberately framework-free: no Phaser import, no scene/entity references,
// no DOM. It is the single place that answers "what is the state of this
// run?" — objective, collected fragments, unlocked doors, activated
// terminals, extraction availability, mission completion, pause.
//
// This is the module that would run inside the Socket.IO server unchanged
// once multiplayer lands (docs/ARCHITECTURE.md: shared rule logic must be
// transport-agnostic), so every mutation returns a plain result object
// instead of touching UI or physics.

import { DEFAULT_OBJECTIVE_CONFIG, INTERACTABLE_TYPE } from '../../../../shared/constants/gameplay.js';

export const OBJECTIVE_STAGE = {
  COLLECT: 'collect', // still looking for data fragments
  EXTRACT: 'extract', // fragments collected, extraction terminal live
  COMPLETE: 'complete', // mission finished
};

export const EXTRACTION_STATE = {
  LOCKED: 'locked', // requirements not met
  READY: 'ready', // requirements met, waiting for the player to start
  IN_PROGRESS: 'in-progress', // activation sequence running
  COMPLETE: 'complete',
};

function ok(extra = {}) {
  return { ok: true, ...extra };
}

function fail(reason, extra = {}) {
  return { ok: false, reason, ...extra };
}

export class GameState {
  /**
   * @param {Partial<typeof DEFAULT_OBJECTIVE_CONFIG> & { seed?: number }} [config]
   */
  constructor(config = {}) {
    const cfg = { ...DEFAULT_OBJECTIVE_CONFIG, ...config };

    this.seed = config.seed ?? null;
    this.requiredFragments = Math.max(1, Math.floor(cfg.requiredFragments));
    this.totalFragments = Math.max(this.requiredFragments, Math.floor(cfg.totalFragments));
    this.doorFragmentThreshold = Math.max(1, Math.floor(cfg.doorFragmentThreshold));
    this.extractionDurationSeconds = Math.max(0.1, cfg.extractionDurationSeconds);

    /** @type {Set<string>} every fragment id placed in this run */
    this.fragmentIds = new Set();
    /** @type {Set<string>} fragments picked up so far */
    this.collectedFragmentIds = new Set();
    /** @type {Set<string>} data terminals / access panels that have been used */
    this.activatedTerminals = new Set();
    /** @type {Set<string>} doors currently open */
    this.openDoors = new Set();
    /** @type {Map<string, {minFragments:number, alternativeTerminalId:string|null}>} */
    this.doorRules = new Map();
    /** @type {Map<string, string>} terminal id -> interactable type */
    this.terminalKinds = new Map();

    this.extractionState = EXTRACTION_STATE.LOCKED;
    this.extractionElapsed = 0;
    this.extractionCancellations = 0;
    this.missionComplete = false;
    this.paused = false;
  }

  // ---------------------------------------------------------------- fragments

  /** Registers a placed fragment. Registering the same id twice is a no-op. */
  registerFragment(id) {
    this.fragmentIds.add(id);
    this.refreshExtractionState();
  }

  get collectedCount() {
    return this.collectedFragmentIds.size;
  }

  isFragmentCollected(id) {
    return this.collectedFragmentIds.has(id);
  }

  /**
   * Collects a fragment. Idempotent by design: a second interaction with the
   * same fragment (double-tap of E, re-entering range) reports a failure
   * instead of counting twice.
   */
  collectFragment(id) {
    if (!this.fragmentIds.has(id)) {
      return fail(`unknown fragment: ${id}`);
    }
    if (this.collectedFragmentIds.has(id)) {
      return fail('already collected', { duplicate: true, collected: this.collectedCount });
    }
    this.collectedFragmentIds.add(id);
    this.refreshExtractionState();
    return ok({
      duplicate: false,
      collected: this.collectedCount,
      required: this.requiredFragments,
      objectiveJustCompleted: this.collectedCount === this.requiredFragments,
    });
  }

  // ---------------------------------------------------------------- terminals

  registerTerminal(id, kind = INTERACTABLE_TYPE.DATA_TERMINAL) {
    this.terminalKinds.set(id, kind);
  }

  isTerminalActive(id) {
    return this.activatedTerminals.has(id);
  }

  /** Activating an already-active terminal is a no-op failure, not a double action. */
  activateTerminal(id) {
    if (!this.terminalKinds.has(id)) {
      return fail(`unknown terminal: ${id}`);
    }
    if (this.activatedTerminals.has(id)) {
      return fail('terminal already active', { duplicate: true });
    }
    this.activatedTerminals.add(id);
    return ok({ kind: this.terminalKinds.get(id) });
  }

  // -------------------------------------------------------------------- doors

  /**
   * @param {string} id
   * @param {{ minFragments?: number, alternativeTerminalId?: string|null }} [rule]
   */
  registerDoor(id, rule = {}) {
    this.doorRules.set(id, {
      minFragments: Math.max(1, Math.floor(rule.minFragments ?? this.doorFragmentThreshold)),
      alternativeTerminalId: rule.alternativeTerminalId ?? null,
    });
  }

  isDoorOpen(id) {
    return this.openDoors.has(id);
  }

  /**
   * Why a door cannot open yet, as structured data the UI turns into a
   * sentence. Empty when the door can open.
   */
  doorMissingRequirements(id) {
    const rule = this.doorRules.get(id);
    if (!rule) return [{ type: 'unknown-door', doorId: id }];
    if (this.openDoors.has(id)) return [];

    const hasFragments = this.collectedCount >= rule.minFragments;
    const hasTerminal = rule.alternativeTerminalId
      ? this.activatedTerminals.has(rule.alternativeTerminalId)
      : false;
    if (hasFragments || hasTerminal) return [];

    return [
      { type: 'fragments', have: this.collectedCount, need: rule.minFragments },
      ...(rule.alternativeTerminalId && !hasTerminal
        ? [{ type: 'terminal', terminalId: rule.alternativeTerminalId }]
        : []),
    ];
  }

  canOpenDoor(id) {
    const missing = this.doorMissingRequirements(id);
    if (missing.length === 0) return ok({ missing });
    return fail('locked', { missing });
  }

  /** Opens a door when its conditions are met. Never opens it silently otherwise. */
  openDoor(id) {
    if (!this.doorRules.has(id)) return fail(`unknown door: ${id}`);
    if (this.openDoors.has(id)) return fail('door already open', { duplicate: true });
    const missing = this.doorMissingRequirements(id);
    if (missing.length > 0) return fail('locked', { missing });
    this.openDoors.add(id);
    return ok({ opened: true });
  }

  // --------------------------------------------------------------- extraction

  /** Recomputes LOCKED/READY from the fragment count (never touches IN_PROGRESS/COMPLETE). */
  refreshExtractionState() {
    if (
      this.extractionState === EXTRACTION_STATE.IN_PROGRESS ||
      this.extractionState === EXTRACTION_STATE.COMPLETE
    ) {
      return this.extractionState;
    }
    this.extractionState =
      this.collectedCount >= this.requiredFragments
        ? EXTRACTION_STATE.READY
        : EXTRACTION_STATE.LOCKED;
    return this.extractionState;
  }

  /** Requirements blocking extraction right now; empty when it can be started. */
  extractionMissingRequirements() {
    if (this.missionComplete) return [];
    if (this.collectedCount >= this.requiredFragments) return [];
    return [
      {
        type: 'fragments',
        have: this.collectedCount,
        need: this.requiredFragments,
        remaining: this.requiredFragments - this.collectedCount,
      },
    ];
  }

  canExtract() {
    if (this.missionComplete) return ok({ missing: [] });
    const missing = this.extractionMissingRequirements();
    if (missing.length === 0) return ok({ missing });
    return fail('requirements-not-met', { missing });
  }

  get extractionProgress() {
    if (this.extractionState === EXTRACTION_STATE.COMPLETE) return 1;
    if (this.extractionState !== EXTRACTION_STATE.IN_PROGRESS) return 0;
    return Math.min(1, this.extractionElapsed / this.extractionDurationSeconds);
  }

  /** Begins the activation sequence. Refuses (with the missing list) if requirements are unmet. */
  startExtraction() {
    if (this.missionComplete) return fail('mission already complete', { duplicate: true });
    if (this.extractionState === EXTRACTION_STATE.IN_PROGRESS) {
      return fail('extraction already in progress', { duplicate: true });
    }
    const check = this.canExtract();
    if (!check.ok) return fail('requirements-not-met', { missing: check.missing });

    this.extractionState = EXTRACTION_STATE.IN_PROGRESS;
    this.extractionElapsed = 0;
    return ok({ durationSeconds: this.extractionDurationSeconds });
  }

  cancelExtraction(reason = 'interrupted') {
    if (this.extractionState !== EXTRACTION_STATE.IN_PROGRESS) return fail('no extraction in progress');
    this.extractionState = EXTRACTION_STATE.READY;
    this.extractionElapsed = 0;
    this.extractionCancellations += 1;
    return ok({ reason });
  }

  /**
   * Advances the activation sequence. Returns { completed: true } exactly once,
   * on the tick that reaches the configured duration. A paused run does not
   * advance (spec §8: gameplay and stamina updates stop while paused).
   */
  updateExtraction(deltaSeconds) {
    if (this.paused) return { completed: false, paused: true, progress: this.extractionProgress };
    if (this.extractionState !== EXTRACTION_STATE.IN_PROGRESS) {
      return { completed: false, progress: this.extractionProgress };
    }
    const dt = Number.isFinite(deltaSeconds) && deltaSeconds > 0 ? Math.min(deltaSeconds, 0.25) : 0;
    this.extractionElapsed += dt;
    if (this.extractionElapsed >= this.extractionDurationSeconds) {
      this.extractionElapsed = this.extractionDurationSeconds;
      this.extractionState = EXTRACTION_STATE.COMPLETE;
      this.missionComplete = true;
      return { completed: true, progress: 1 };
    }
    return { completed: false, progress: this.extractionProgress };
  }

  // -------------------------------------------------------------------- pause

  setPaused(paused) {
    this.paused = Boolean(paused);
    return this.paused;
  }

  // ----------------------------------------------------------------- objective

  /**
   * The single current objective, for the HUD. Works for any fragment count
   * and never assumes a fixed number of rooms (spec §4).
   */
  getObjective() {
    if (this.missionComplete) {
      return {
        stage: OBJECTIVE_STAGE.COMPLETE,
        title: 'Mission complete',
        detail: 'You got out. The facility is still listening.',
        progressText: `${this.collectedCount}/${this.requiredFragments} fragments`,
        done: true,
      };
    }
    if (this.extractionState === EXTRACTION_STATE.IN_PROGRESS) {
      return {
        stage: OBJECTIVE_STAGE.EXTRACT,
        title: 'Extraction in progress',
        detail: 'Hold position. Do not break the link.',
        progressText: `${Math.round(this.extractionProgress * 100)}%`,
        done: false,
      };
    }
    if (this.collectedCount >= this.requiredFragments) {
      return {
        stage: OBJECTIVE_STAGE.EXTRACT,
        title: 'Reach the extraction terminal',
        detail: 'Data secured. Get to the extraction room and activate it.',
        progressText: `${this.collectedCount}/${this.requiredFragments} fragments`,
        done: false,
      };
    }
    return {
      stage: OBJECTIVE_STAGE.COLLECT,
      title: 'Recover data fragments',
      detail: `Find ${this.requiredFragments - this.collectedCount} more fragment(s) in the facility.`,
      progressText: `${this.collectedCount}/${this.requiredFragments} fragments`,
      done: false,
    };
  }

  // ------------------------------------------------------------------- snapshot

  /**
   * Plain, JSON-safe view of the run. This is the shape a future server
   * would broadcast and a client would render from.
   */
  getSnapshot() {
    return {
      seed: this.seed,
      objective: this.getObjective(),
      collectedFragments: [...this.collectedFragmentIds],
      collectedCount: this.collectedCount,
      requiredFragments: this.requiredFragments,
      totalFragments: this.totalFragments,
      openDoors: [...this.openDoors],
      activatedTerminals: [...this.activatedTerminals],
      extractionState: this.extractionState,
      extractionProgress: this.extractionProgress,
      extractionCancellations: this.extractionCancellations,
      missionComplete: this.missionComplete,
      paused: this.paused,
    };
  }
}
