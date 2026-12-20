// THE HUNTER state machine (Phase 5).
//
// Pure logic: no Phaser, no entity, no rendering. It takes perception facts
// that have already been validated (see ai/Perception.js) and decides what
// state the Hunter is in and where it wants to go. The Hunter entity does the
// walking, pathfinding and drawing.
//
// Fairness is structural, not a promise:
//   - the only way the player's position enters this module is
//     `context.perception.playerPixel`, which the caller may only populate
//     when `perception.visible` is true;
//   - heard sounds arrive as approximate positions with error already applied;
//   - the Hunter never receives a route, a prediction, or an input stream.

import { HUNTER_STATE, HUNTER_CONFIG } from '../../../../shared/constants/hunter.js';

const STATES = Object.values(HUNTER_STATE);

/** Rooms within `radius` of a point, nearest first, with optional weight bias. */
export function pickSearchPoints(center, rooms, options = {}) {
  const { count = 4, radius = 420, weights = null, exclude = [] } = options;
  if (!center || !Array.isArray(rooms)) return [];
  const excluded = new Set(exclude);

  const candidates = rooms
    .map((room, index) => {
      const cx = (room.x + room.w / 2) * (room.tileSize ?? 32);
      const cy = (room.y + room.h / 2) * (room.tileSize ?? 32);
      return { index, x: cx, y: cy, distance: Math.hypot(cx - center.x, cy - center.y) };
    })
    .filter((c) => c.distance <= radius)
    .filter((c) => !excluded.has(c.index));

  // Score: close rooms first, but adapted hotspots pull points closer to the
  // front of the queue. Weighting is bounded by the adaptation caps.
  candidates.forEach((c) => {
    const weight = weights?.get?.(c.index) ?? 1;
    c.score = c.distance / Math.max(1, weight);
  });
  candidates.sort((a, b) => a.score - b.score);

  return candidates.slice(0, count).map((c) => ({ x: c.x, y: c.y, roomIndex: c.index }));
}

export class HunterBrain {
  /**
   * @param {object} options
   * @param {object[]} options.patrolWaypoints pixel positions to patrol between
   * @param {object[]} options.rooms facility rooms (tile rects)
   * @param {number} [options.tileSize]
   * @param {object} [options.config]
   * @param {() => number} [options.rng]
   * @param {object} [options.adaptation] AdaptationModel (optional)
   */
  constructor(options = {}) {
    this.config = { ...HUNTER_CONFIG, ...(options.config ?? {}) };
    this.patrolWaypoints = options.patrolWaypoints ?? [];
    this.rooms = (options.rooms ?? []).map((room) => ({ ...room, tileSize: options.tileSize ?? 32 }));
    this.tileSize = options.tileSize ?? 32;
    this.rng = options.rng ?? Math.random;
    this.adaptation = options.adaptation ?? null;

    this.state = HUNTER_STATE.PATROL;
    this.stateTime = 0;
    this.totalTime = 0;

    /** @type {{x:number,y:number}|null} only ever set from valid perception */
    this.lastKnownPlayerPos = null;
    /** @type {{x:number,y:number}|null} approximate position of the last heard sound */
    this.lastNoisePos = null;
    /** The Hunter's own position, updated by its entity. Never used as evidence. */
    this.position = { x: 0, y: 0 };
    this.lastKnownAge = Infinity;
    this.target = null;
    this.facingTarget = null;

    this.patrolIndex = 0;
    this.blackboard = {};
    this.events = [];
    this.transitions = 0;
  }

  get visionMultiplier() {
    return this.adaptation?.modifiers.visionMultiplier ?? 1;
  }

  get hearingMultiplier() {
    return this.adaptation?.modifiers.hearingMultiplier ?? 1;
  }

  get searchDurationMultiplier() {
    return this.adaptation?.modifiers.searchDurationMultiplier ?? 1;
  }

  /** Speed for the current state. */
  get speed() {
    switch (this.state) {
      case HUNTER_STATE.CHASE:
        return this.config.chaseSpeed;
      case HUNTER_STATE.INVESTIGATE:
        return this.config.investigateSpeed;
      case HUNTER_STATE.SEARCH:
      case HUNTER_STATE.SEARCH_LAST_KNOWN:
      case HUNTER_STATE.ADAPTIVE_SEARCH:
      case HUNTER_STATE.RETURN_TO_PATROL:
        return this.config.searchSpeed;
      default:
        return this.config.patrolSpeed;
    }
  }

  /** The entity reports where the Hunter physically is. */
  setPosition(x, y) {
    if (Number.isFinite(x) && Number.isFinite(y)) this.position = { x, y };
  }

  /** Where a search should be centred: seen position, else heard position, else here. */
  get searchCenter() {
    return this.lastKnownPlayerPos ?? this.lastNoisePos ?? this.position;
  }

  emit(type, payload = {}) {
    this.events.push({ type, ...payload });
  }

  drainEvents() {
    const out = this.events;
    this.events = [];
    return out;
  }

  /** Forces a state (used by tests and by the scene on mission end). */
  forceState(state) {
    if (!STATES.includes(state)) throw new Error(`unknown hunter state: ${state}`);
    this.state = state;
    this.stateTime = 0;
    this.blackboard = {};
    this.target = null;
  }

  transition(next, reason = '') {
    if (!STATES.includes(next)) throw new Error(`unknown hunter state: ${next}`);
    if (next === this.state) return;
    const from = this.state;
    this.state = next;
    this.stateTime = 0;
    this.blackboard = {};
    this.target = null;
    this.transitions += 1;
    this.emit('state-change', { from, to: next, reason });
  }

  /**
   * One AI tick.
   *
   * @param {number} deltaSeconds
   * @param {object} context
   * @param {{visible:boolean, distance?:number, playerPixel?:{x,y}}} context.perception
   * @param {{kind:string, pixel:{x,y}, strength:number}[]} [context.heard] already-validated heard sounds
   * @param {{targetReached?:boolean, targetUnreachable?:boolean}} [context.signals]
   */
  update(deltaSeconds, context = {}) {
    const dt = Number.isFinite(deltaSeconds) && deltaSeconds > 0 ? Math.min(deltaSeconds, 0.25) : 0;
    const perception = context.perception ?? { visible: false };
    const heard = Array.isArray(context.heard) ? context.heard : [];
    const signals = context.signals ?? {};

    this.stateTime += dt;
    this.totalTime += dt;

    // --- shared perception bookkeeping (the only place knowledge is created)
    if (perception.visible && perception.playerPixel) {
      this.lastKnownPlayerPos = { x: perception.playerPixel.x, y: perception.playerPixel.y };
      this.lastKnownAge = 0;
      this.adaptation?.recordSighting();
    } else {
      this.lastKnownAge += dt;
    }

    // A seen player always wins: nothing else matters more than a target in sight.
    if (perception.visible && this.state !== HUNTER_STATE.CHASE) {
      this.transition(HUNTER_STATE.CHASE, 'player-visible');
    }

    // Newly heard sounds are routed by the state handler; CHASE ignores them.
    // A heard sound also gives the Hunter an approximate area to search later —
    // never the player's exact position.
    const freshNoise = heard.length > 0 && this.state !== HUNTER_STATE.CHASE ? heard[0] : null;
    if (freshNoise?.pixel) this.lastNoisePos = { x: freshNoise.pixel.x, y: freshNoise.pixel.y };

    // Run the current state's behaviour. If it transitions, the new state gets
    // a turn in the same tick so a transition is never a one-frame stall with
    // no target. Bounded so a pair of states that bounce on the same
    // condition cannot spin.
    const ctx = { perception, heard, signals, freshNoise };
    let handoffs = 0;
    for (;;) {
      const before = this.state;
      HANDLERS[this.state].update(this, dt, ctx);
      if (this.state === before || handoffs++ >= 3) break;
    }

    // Catch is only possible with the player in sight and physically close.
    if (
      this.state === HUNTER_STATE.CHASE &&
      perception.visible &&
      typeof perception.distance === 'number' &&
      perception.distance <= this.config.catchDistance
    ) {
      this.emit('catch', { distance: perception.distance });
    }

    return this.getOutput();
  }

  getOutput() {
    return {
      state: this.state,
      stateTime: this.stateTime,
      target: this.target ? { x: this.target.x, y: this.target.y } : null,
      facingTarget: this.facingTarget ? { x: this.facingTarget.x, y: this.facingTarget.y } : null,
      speed: this.speed,
      lastKnownPlayerPos: this.lastKnownPlayerPos ? { ...this.lastKnownPlayerPos } : null,
    };
  }

  getDebug() {
    return {
      state: this.state,
      stateTime: Number(this.stateTime.toFixed(2)),
      hasLastKnown: Boolean(this.lastKnownPlayerPos),
      lastKnownAge: Number.isFinite(this.lastKnownAge) ? Number(this.lastKnownAge.toFixed(2)) : null,
      patrolIndex: this.patrolIndex,
      transitions: this.transitions,
      adaptation: this.adaptation?.getSnapshot() ?? null,
    };
  }
}

// --------------------------------------------------------------------- states
//
// Each state is a small object with its own behaviour. Nothing here reaches
// into another state's internals; everything shared lives on the brain.

const HANDLERS = {
  [HUNTER_STATE.PATROL]: {
    update(brain, dt, ctx) {
      if (ctx.freshNoise) {
        brain.transition(HUNTER_STATE.INVESTIGATE, 'heard-noise');
        return;
      }
      if (brain.patrolWaypoints.length === 0) {
        brain.target = null;
        return;
      }
      const waypoint = brain.patrolWaypoints[brain.patrolIndex % brain.patrolWaypoints.length];

      if (ctx.signals.targetReached) {
        brain.blackboard.dwell = (brain.blackboard.dwell ?? 0) + dt;
        brain.target = null;
        brain.facingTarget = { x: waypoint.x + 1, y: waypoint.y };
        if (brain.blackboard.dwell >= brain.config.patrolDwellDuration) {
          brain.blackboard.dwell = 0;
          brain.patrolIndex = (brain.patrolIndex + 1) % brain.patrolWaypoints.length;
        }
        return;
      }

      if (ctx.signals.targetUnreachable) {
        // Skip a waypoint we cannot reach rather than grinding against a wall.
        brain.patrolIndex = (brain.patrolIndex + 1) % brain.patrolWaypoints.length;
        brain.target = null;
        return;
      }

      brain.target = { x: waypoint.x, y: waypoint.y };
      brain.facingTarget = brain.target;
    },
  },

  [HUNTER_STATE.INVESTIGATE]: {
    update(brain, dt, ctx) {
      if (ctx.freshNoise) {
        // A newer sound updates the destination, but only if it is a real
        // move — otherwise the Hunter would jitter on every footstep.
        const current = brain.blackboard.source;
        const next = ctx.freshNoise.pixel;
        if (!current || Math.hypot(next.x - current.x, next.y - current.y) > brain.tileSize) {
          brain.blackboard.source = { x: next.x, y: next.y };
          brain.blackboard.arrived = false;
          brain.blackboard.lookTime = 0;
          brain.target = { ...brain.blackboard.source };
          brain.facingTarget = brain.target;
          brain.emit('investigate', { position: { ...brain.blackboard.source } });
        }
        return;
      }

      if (!brain.blackboard.source) {
        brain.transition(HUNTER_STATE.SEARCH, 'nothing-to-investigate');
        return;
      }

      if (!brain.blackboard.arrived) {
        brain.target = { ...brain.blackboard.source };
        brain.facingTarget = brain.target;
        if (ctx.signals.targetReached || ctx.signals.targetUnreachable) {
          brain.blackboard.arrived = true;
          brain.blackboard.lookTime = 0;
          brain.target = null;
          brain.facingTarget = null;
        }
        return;
      }

      // Look around at the source, then widen into a search.
      brain.blackboard.lookTime += dt;
      const sweep = Math.PI * 2 * (brain.blackboard.lookTime / brain.config.investigateDuration);
      brain.facingTarget = {
        x: (brain.blackboard.source?.x ?? 0) + Math.cos(sweep) * 40,
        y: (brain.blackboard.source?.y ?? 0) + Math.sin(sweep) * 40,
      };
      if (brain.blackboard.lookTime >= brain.config.investigateDuration) {
        brain.transition(HUNTER_STATE.SEARCH, 'investigation-complete');
      }
    },
  },

  [HUNTER_STATE.SEARCH]: {
    update(brain, dt, ctx) {
      if (ctx.freshNoise) {
        brain.transition(HUNTER_STATE.INVESTIGATE, 'heard-noise-while-searching');
        return;
      }
      if (!brain.blackboard.points) {
        const center = brain.searchCenter;
        brain.blackboard.center = center;
        brain.blackboard.points = center
          ? pickSearchPoints(center, brain.rooms, {
              count: 5,
              radius: 520,
              weights: brain.adaptation?.hotspotWeights ?? null,
            })
          : [];
        brain.blackboard.index = 0;
        brain.blackboard.visited = 0;
      }

      const budget = brain.config.searchDuration * brain.searchDurationMultiplier;
      if (brain.stateTime >= budget || brain.blackboard.index >= brain.blackboard.points.length) {
        brain.transition(HUNTER_STATE.ADAPTIVE_SEARCH, 'search-exhausted');
        return;
      }

      const point = brain.blackboard.points[brain.blackboard.index];
      if (ctx.signals.targetReached || ctx.signals.targetUnreachable) {
        brain.blackboard.index += 1;
        brain.blackboard.visited += 1;
        brain.emit('search-point', { position: point, visited: brain.blackboard.visited });
        brain.target = null;
        return;
      }
      brain.target = { x: point.x, y: point.y };
      brain.facingTarget = brain.target;
    },
  },

  [HUNTER_STATE.CHASE]: {
    update(brain, dt, ctx) {
      if (ctx.perception.visible && ctx.perception.playerPixel) {
        brain.blackboard.lostTime = 0;
        brain.target = { x: ctx.perception.playerPixel.x, y: ctx.perception.playerPixel.y };
        brain.facingTarget = brain.target;
        return;
      }

      brain.blackboard.lostTime = (brain.blackboard.lostTime ?? 0) + dt;
      // Keep pushing toward the last seen spot for a moment — the player is
      // probably still running — then hand over to a real search.
      if (brain.lastKnownPlayerPos) {
        brain.target = { ...brain.lastKnownPlayerPos };
        brain.facingTarget = brain.target;
      }
      if (brain.blackboard.lostTime >= brain.config.lostSightGrace) {
        brain.emit('lost-target', { position: brain.lastKnownPlayerPos });
        brain.transition(HUNTER_STATE.SEARCH_LAST_KNOWN, 'lost-sight');
      }
    },
  },

  [HUNTER_STATE.SEARCH_LAST_KNOWN]: {
    update(brain, dt, ctx) {
      if (ctx.freshNoise) {
        brain.transition(HUNTER_STATE.INVESTIGATE, 'heard-noise-while-searching');
        return;
      }
      if (!brain.lastKnownPlayerPos) {
        brain.transition(HUNTER_STATE.RETURN_TO_PATROL, 'no-last-known');
        return;
      }

      if (!brain.blackboard.arrived) {
        brain.target = { ...brain.lastKnownPlayerPos };
        brain.facingTarget = brain.target;
        if (ctx.signals.targetReached || ctx.signals.targetUnreachable) {
          brain.blackboard.arrived = true;
          brain.blackboard.lookTime = 0;
          brain.target = null;
        }
        return;
      }

      brain.blackboard.lookTime = (brain.blackboard.lookTime ?? 0) + dt;
      const sweep = Math.PI * 2 * (brain.blackboard.lookTime / 1.4);
      brain.facingTarget = {
        x: brain.lastKnownPlayerPos.x + Math.cos(sweep) * 40,
        y: brain.lastKnownPlayerPos.y + Math.sin(sweep) * 40,
      };
      if (brain.blackboard.lookTime >= 1.4) {
        brain.transition(HUNTER_STATE.ADAPTIVE_SEARCH, 'last-known-checked');
      }
    },
  },

  [HUNTER_STATE.ADAPTIVE_SEARCH]: {
    update(brain, dt, ctx) {
      if (ctx.freshNoise) {
        brain.transition(HUNTER_STATE.INVESTIGATE, 'heard-noise-while-searching');
        return;
      }

      if (!brain.blackboard.points) {
        const center = brain.searchCenter;
        brain.blackboard.points = center
          ? pickSearchPoints(center, brain.rooms, {
              count: 6,
              radius: 620,
              weights: brain.adaptation?.hotspotWeights ?? null,
            })
          : [];
        brain.blackboard.index = 0;
      }

      const budget = brain.config.adaptiveSearchDuration * brain.searchDurationMultiplier;
      if (brain.stateTime >= budget || brain.blackboard.index >= brain.blackboard.points.length) {
        brain.transition(HUNTER_STATE.RETURN_TO_PATROL, 'adaptive-search-done');
        return;
      }

      const point = brain.blackboard.points[brain.blackboard.index];
      if (ctx.signals.targetReached || ctx.signals.targetUnreachable) {
        brain.blackboard.index += 1;
        brain.emit('search-point', { position: point, adaptive: true });
        brain.target = null;
        return;
      }
      brain.target = { x: point.x, y: point.y };
      brain.facingTarget = brain.target;
    },
  },

  [HUNTER_STATE.RETURN_TO_PATROL]: {
    update(brain, dt, ctx) {
      if (ctx.freshNoise) {
        brain.transition(HUNTER_STATE.INVESTIGATE, 'heard-noise-returning');
        return;
      }
      if (brain.patrolWaypoints.length === 0) {
        brain.transition(HUNTER_STATE.PATROL, 'no-waypoints');
        return;
      }

      if (!brain.blackboard.waypoint) {
        // Resume patrol at the nearest waypoint to where the search ended.
        const anchor = brain.searchCenter;
        let bestIndex = 0;
        let bestDistance = Infinity;
        brain.patrolWaypoints.forEach((w, i) => {
          const d = Math.hypot(w.x - anchor.x, w.y - anchor.y);
          if (d < bestDistance) {
            bestDistance = d;
            bestIndex = i;
          }
        });
        brain.blackboard.waypoint = brain.patrolWaypoints[bestIndex];
        brain.patrolIndex = bestIndex;
      }

      if (ctx.signals.targetReached || ctx.signals.targetUnreachable) {
        brain.transition(HUNTER_STATE.PATROL, 'patrol-resumed');
        return;
      }

      if (brain.stateTime >= brain.config.returnToPatrolTimeout) {
        brain.transition(HUNTER_STATE.PATROL, 'return-timeout');
        return;
      }

      brain.target = { ...brain.blackboard.waypoint };
      brain.facingTarget = brain.target;
    },
  },
};
