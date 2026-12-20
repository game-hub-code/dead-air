// Hunter adaptation (Phase 5): what the facility learns about how you play.
//
// Pure bookkeeping plus bounded modifiers. It only ever sees behaviour that a
// watching security system could observe — how much you sprint, how long you
// sit still, where you spend time, what you touch — and it can only nudge
// parameters inside hard caps from shared/constants/hunter.js. It never sees
// or stores the player's live position.

import { HUNTER_CONFIG } from '../../../../shared/constants/hunter.js';

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

export class AdaptationModel {
  constructor(options = {}) {
    this.config = options.config ?? HUNTER_CONFIG;
    this.limits = this.config.adaptation;

    this.elapsedSeconds = 0;
    this.sprintSeconds = 0;
    this.idleSeconds = 0;
    this.movingSeconds = 0;

    /** @type {Map<string, number>} interaction kind -> count */
    this.interactions = new Map();
    /** @type {Map<number, number>} room index -> visit samples */
    this.roomVisits = new Map();
    this.routeSamples = 0;
    this.sightings = 0;

    // Live modifiers, all starting neutral.
    this.modifiers = {
      hearingMultiplier: 1,
      visionMultiplier: 1,
      searchDurationMultiplier: 1,
      terminalAttention: 1,
      hotspotBias: 0,
    };
  }

  // ------------------------------------------------------------------ input

  /** Seconds spent sprinting (call every frame while sprinting). */
  recordSprint(deltaSeconds) {
    if (deltaSeconds > 0) this.sprintSeconds += deltaSeconds;
  }

  /** Seconds spent standing still or walking (call every frame otherwise). */
  recordIdle(deltaSeconds, moving) {
    if (deltaSeconds <= 0) return;
    if (moving) this.movingSeconds += deltaSeconds;
    else this.idleSeconds += deltaSeconds;
  }

  recordInteraction(kind) {
    this.interactions.set(kind, (this.interactions.get(kind) ?? 0) + 1);
  }

  /** One sample of which room the player is in. Callers throttle this. */
  recordRoomVisit(roomIndex) {
    if (roomIndex === undefined || roomIndex === null || roomIndex < 0) return;
    this.roomVisits.set(roomIndex, (this.roomVisits.get(roomIndex) ?? 0) + 1);
    this.routeSamples += 1;
  }

  recordSighting() {
    this.sightings += 1;
  }

  // -------------------------------------------------------------- derived

  get terminalInteractions() {
    return (this.interactions.get('terminal') ?? 0) + (this.interactions.get('panel') ?? 0);
  }

  /** How concentrated the player's time is: 1 = always the same room. */
  get predictability() {
    if (this.routeSamples === 0 || this.roomVisits.size === 0) return 0;
    const top = Math.max(...this.roomVisits.values());
    return top / this.routeSamples;
  }

  /** Rooms the player spends the most time in, weighted for search bias. */
  get hotspotWeights() {
    const weights = new Map();
    if (this.routeSamples === 0) return weights;
    const maxVisits = Math.max(...this.roomVisits.values());
    for (const [roomIndex, visits] of this.roomVisits) {
      // Normalised 0..1, scaled by the bias ceiling.
      weights.set(roomIndex, 1 + (visits / maxVisits) * this.modifiers.hotspotBias);
    }
    return weights;
  }

  /** Targets the live modifiers drift toward, derived from the counters. */
  computeTargets() {
    const l = this.limits;

    const sprintProgress =
      this.sprintSeconds >= l.minSprintSecondsToAdapt
        ? clamp(this.sprintSeconds / l.sprintSecondsForMaxHearing, 0, 1)
        : 0;

    const idleProgress = clamp(this.idleSeconds / l.idleSecondsForMaxSearch, 0, 1);

    const routeProgress = clamp(this.routeSamples / l.routeSamplesForMaxVision, 0, 1);
    // Only "predictable" once there is enough evidence and the concentration
    // is well above what random wandering would give.
    const predictabilityProgress =
      this.routeSamples >= l.routeSamplesForMaxVision * 0.5 && this.predictability > 0.4
        ? clamp((this.predictability - 0.4) / 0.5, 0, 1) * routeProgress
        : 0;

    const interactionProgress =
      this.terminalInteractions >= l.minInteractionsToAdapt
        ? clamp(this.terminalInteractions / l.interactionsForMaxTerminalAttention, 0, 1)
        : 0;

    return {
      hearingMultiplier: 1 + sprintProgress * (l.maxHearingMultiplier - 1),
      searchDurationMultiplier: 1 + idleProgress * (l.maxSearchDurationMultiplier - 1),
      visionMultiplier: 1 + predictabilityProgress * (l.maxVisionMultiplier - 1),
      terminalAttention: 1 + interactionProgress * 0.5,
      hotspotBias: routeProgress * l.maxHotspotBias,
    };
  }

  /**
   * Drifts the live modifiers toward their targets. Gradual by design: the
   * rate is per second, so a modifier takes many seconds to move even a
   * fraction, and every value is clamped to its cap.
   */
  update(deltaSeconds) {
    const dt = Number.isFinite(deltaSeconds) && deltaSeconds > 0 ? Math.min(deltaSeconds, 0.25) : 0;
    this.elapsedSeconds += dt;
    if (dt === 0) return this.modifiers;

    const targets = this.computeTargets();
    const l = this.limits;
    const step = l.lerpRate * dt;

    for (const key of Object.keys(this.modifiers)) {
      const current = this.modifiers[key];
      const target = targets[key] ?? current;
      this.modifiers[key] = current + (target - current) * Math.min(1, step);
    }

    this.modifiers.hearingMultiplier = clamp(this.modifiers.hearingMultiplier, 1, l.maxHearingMultiplier);
    this.modifiers.visionMultiplier = clamp(this.modifiers.visionMultiplier, 1, l.maxVisionMultiplier);
    this.modifiers.searchDurationMultiplier = clamp(
      this.modifiers.searchDurationMultiplier,
      1,
      l.maxSearchDurationMultiplier
    );
    this.modifiers.terminalAttention = clamp(this.modifiers.terminalAttention, 1, 1.5);
    this.modifiers.hotspotBias = clamp(this.modifiers.hotspotBias, 0, l.maxHotspotBias);

    return this.modifiers;
  }

  /** Debug/telemetry view. No player positions are ever stored. */
  getSnapshot() {
    return {
      elapsedSeconds: Number(this.elapsedSeconds.toFixed(1)),
      sprintSeconds: Number(this.sprintSeconds.toFixed(1)),
      idleSeconds: Number(this.idleSeconds.toFixed(1)),
      predictability: Number(this.predictability.toFixed(2)),
      routeSamples: this.routeSamples,
      interactions: Object.fromEntries(this.interactions),
      sighted: this.sightings,
      modifiers: {
        hearingMultiplier: Number(this.modifiers.hearingMultiplier.toFixed(3)),
        visionMultiplier: Number(this.modifiers.visionMultiplier.toFixed(3)),
        searchDurationMultiplier: Number(this.modifiers.searchDurationMultiplier.toFixed(3)),
        terminalAttention: Number(this.modifiers.terminalAttention.toFixed(3)),
        hotspotBias: Number(this.modifiers.hotspotBias.toFixed(3)),
      },
    };
  }
}
