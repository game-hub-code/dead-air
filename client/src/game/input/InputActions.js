// Phase 8: the merged action state.
//
// Keyboard and touch never touch the player or the equipment directly. Both
// write intents here, and the scene reads one merged snapshot per frame. That
// keeps mobile logic out of Player.update and means a new input device only
// has to write intents.
//
// One-shot actions (interact, abilities) are queued rather than polled: a tap
// that starts and ends inside one frame still counts exactly once.

const ZERO_INTENT = { moveX: 0, moveY: 0, sprint: false, active: false };

const normaliseIntent = (intent) => {
  if (!intent) return { ...ZERO_INTENT };
  const moveX = Number.isFinite(intent.moveX) ? Math.max(-1, Math.min(1, intent.moveX)) : 0;
  const moveY = Number.isFinite(intent.moveY) ? Math.max(-1, Math.min(1, intent.moveY)) : 0;
  return { moveX, moveY, sprint: intent.sprint === true, active: intent.active === true };
};

export class InputActions {
  constructor() {
    this.keyboardIntent = { ...ZERO_INTENT, active: true };
    this.touchIntent = { ...ZERO_INTENT };
    this.keyboardInteract = false;
    this.touchInteract = false;
    this.interactQueue = 0;
    this.abilityQueue = [];
    this.listeners = new Set();
  }

  /** @param {{ moveX?: number, moveY?: number, sprint?: boolean }} intent */
  setKeyboardIntent(intent) {
    this.keyboardIntent = { ...normaliseIntent(intent), active: true };
  }

  /**
   * @param {{ moveX?: number, moveY?: number, sprint?: boolean, active?: boolean }} intent
   *   `active` marks a finger on the stick; when it is false the keyboard
   *   intent is used again, so lifting a thumb does not leave the player
   *   walking.
   */
  setTouchIntent(intent) {
    this.touchIntent = normaliseIntent(intent);
  }

  /** The movement the scene should apply this frame. */
  get intent() {
    if (this.touchIntent.active) {
      return { moveX: this.touchIntent.moveX, moveY: this.touchIntent.moveY, sprint: this.touchIntent.sprint };
    }
    return { moveX: this.keyboardIntent.moveX, moveY: this.keyboardIntent.moveY, sprint: this.keyboardIntent.sprint };
  }

  /** Held state of the interaction control, from either source. */
  get interactHeld() {
    return this.keyboardInteract || this.touchInteract;
  }

  setInteractHeld(source, held) {
    if (source === 'touch') this.touchInteract = held === true;
    else this.keyboardInteract = held === true;
  }

  /** Queues a single interaction press (a tap or a key press). */
  pressInteract() {
    this.interactQueue += 1;
    this.notify('interact');
  }

  /** Consumes at most one queued interaction. */
  consumeInteract() {
    if (this.interactQueue <= 0) return false;
    this.interactQueue -= 1;
    return true;
  }

  /** Queues an ability activation by id. */
  pressAbility(id) {
    if (typeof id !== 'string' || id.length === 0) return;
    if (this.abilityQueue.length >= 8) return;
    // Two handlers for the same key (a scene restarted over an old one) must
    // not turn one press into two activations.
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    this.lastAbilityAt = this.lastAbilityAt ?? {};
    if (now - (this.lastAbilityAt[id] ?? -Infinity) < 120) return;
    this.lastAbilityAt[id] = now;
    this.abilityQueue.push(id);
    this.notify('ability');
  }

  /** Takes every queued ability press. */
  consumeAbilities() {
    const queued = this.abilityQueue;
    this.abilityQueue = [];
    return queued;
  }

  /** Drops every held and queued input (pause, blur, orientation change). */
  reset() {
    this.keyboardIntent = { ...ZERO_INTENT, active: true };
    this.touchIntent = { ...ZERO_INTENT };
    this.keyboardInteract = false;
    this.touchInteract = false;
    this.interactQueue = 0;
    this.abilityQueue = [];
    this.notify('reset');
  }

  onChange(listener) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  notify(kind) {
    for (const listener of this.listeners) {
      try {
        listener(kind, this);
      } catch {
        /* a bad listener must not break input */
      }
    }
  }
}
