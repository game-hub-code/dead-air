import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HunterBrain, pickSearchPoints } from '../../client/src/game/ai/HunterStateMachine.js';
import { AdaptationModel } from '../../client/src/game/ai/Adaptation.js';
import { HUNTER_STATE, HUNTER_CONFIG } from '../../shared/constants/hunter.js';

const TILE = 32;

/** Six rooms in a row, 6x5 tiles each, centres 8 tiles apart. */
const ROOMS = Array.from({ length: 6 }, (_, i) => ({ x: i * 10, y: 0, w: 6, h: 5 }));
const WAYPOINTS = ROOMS.map((r) => ({ x: (r.x + r.w / 2) * TILE, y: (r.y + r.h / 2) * TILE }));

function makeBrain(options = {}) {
  return new HunterBrain({ patrolWaypoints: WAYPOINTS, rooms: ROOMS, tileSize: TILE, ...options });
}

/** Runs `seconds` of ticks, feeding the same context each time. */
function tick(brain, seconds, context = {}, step = 0.1) {
  const steps = Math.max(1, Math.round(seconds / step));
  let out;
  for (let i = 0; i < steps; i++) out = brain.update(step, context);
  return out;
}

const seenAt = (x, y) => ({ visible: true, distance: 40, playerPixel: { x, y } });
const unseen = () => ({ visible: false });

test('the Hunter starts on patrol and walks toward a patrol waypoint', () => {
  const brain = makeBrain();
  const out = brain.update(0.1, { perception: unseen() });
  assert.equal(out.state, HUNTER_STATE.PATROL);
  assert.deepEqual(out.target, WAYPOINTS[0]);
  assert.equal(out.speed, HUNTER_CONFIG.patrolSpeed);
});

test('seeing the player switches to chase and targets the seen position', () => {
  const brain = makeBrain();
  brain.update(0.1, { perception: unseen() });
  const out = brain.update(0.1, { perception: seenAt(300, 300) });
  assert.equal(out.state, HUNTER_STATE.CHASE);
  assert.deepEqual(out.target, { x: 300, y: 300 });
  assert.equal(out.speed, HUNTER_CONFIG.chaseSpeed);
  assert.ok(out.speed < 260, 'the Hunter must stay slower than a sprinting player');
});

test('the chase follows the perceived position while it stays visible', () => {
  const brain = makeBrain();
  brain.update(0.1, { perception: seenAt(300, 300) });
  const out = brain.update(0.1, { perception: seenAt(420, 300) });
  assert.equal(out.state, HUNTER_STATE.CHASE);
  assert.deepEqual(out.target, { x: 420, y: 300 });
});

test('losing sight keeps the last known position and then searches it', () => {
  const brain = makeBrain();
  brain.update(0.1, { perception: seenAt(300, 300) });
  brain.update(0.1, { perception: seenAt(340, 300) });
  assert.deepEqual(brain.lastKnownPlayerPos, { x: 340, y: 300 });

  const duringGrace = brain.update(0.1, { perception: unseen() });
  assert.equal(duringGrace.state, HUNTER_STATE.CHASE, 'the chase continues briefly after losing sight');

  tick(brain, HUNTER_CONFIG.lostSightGrace + 0.2, { perception: unseen() });
  assert.equal(brain.state, HUNTER_STATE.SEARCH_LAST_KNOWN);
  assert.deepEqual(brain.lastKnownPlayerPos, { x: 340, y: 300 }, 'the last known position must survive the transition');
  assert.deepEqual(brain.target, { x: 340, y: 300 }, 'the search starts by walking to that position');
});

test('reaching the last known position leads to an adaptive search, not a freeze', () => {
  const brain = makeBrain();
  brain.update(0.1, { perception: seenAt(300, 300) });
  tick(brain, HUNTER_CONFIG.lostSightGrace + 0.2, { perception: unseen() });
  assert.equal(brain.state, HUNTER_STATE.SEARCH_LAST_KNOWN);

  // Arrive at the position...
  brain.update(0.1, { perception: unseen(), signals: { targetReached: true } });
  assert.equal(brain.state, HUNTER_STATE.SEARCH_LAST_KNOWN);
  // ...look around there...
  tick(brain, 1.6, { perception: unseen() });
  assert.equal(brain.state, HUNTER_STATE.ADAPTIVE_SEARCH);

  // ...and then actually go somewhere rather than standing still.
  const out = brain.update(0.1, { perception: unseen() });
  assert.ok(out.target, 'adaptive search must move somewhere, not stand still');
});

test('a heard sound starts an investigation at an approximate position', () => {
  const brain = makeBrain();
  const heard = [{ kind: 'sprint-step', pixel: { x: 210, y: 96 }, strength: 1 }];
  const out = brain.update(0.1, { perception: unseen(), heard });
  assert.equal(out.state, HUNTER_STATE.INVESTIGATE);
  assert.deepEqual(out.target, { x: 210, y: 96 });
  assert.equal(brain.lastKnownPlayerPos, null, 'a sound must not become knowledge of the player position');
});

test('investigating looks around, then widens into a search', () => {
  const brain = makeBrain();
  brain.update(0.1, { perception: unseen(), heard: [{ kind: 'sprint-step', pixel: { x: 210, y: 96 }, strength: 1 }] });
  brain.update(0.1, { perception: unseen(), signals: { targetReached: true } });
  assert.equal(brain.state, HUNTER_STATE.INVESTIGATE, 'arrived, now looking around');
  tick(brain, HUNTER_CONFIG.investigateDuration + 0.3, { perception: unseen() });
  assert.equal(brain.state, HUNTER_STATE.SEARCH);
});

test('a search visits several points and then hands over to adaptive search and patrol', () => {
  const brain = makeBrain();
  brain.update(0.1, { perception: seenAt(300, 300) });
  tick(brain, HUNTER_CONFIG.lostSightGrace + 0.2, { perception: unseen() });
  brain.update(0.1, { perception: unseen(), signals: { targetReached: true } });
  tick(brain, 1.6, { perception: unseen() });
  assert.equal(brain.state, HUNTER_STATE.ADAPTIVE_SEARCH);

  // Model an entity that walks to each target and reports when it gets there.
  const visited = [];
  for (let i = 0; i < 120; i++) {
    const out = brain.update(0.1, { perception: unseen() });
    if (out.target) {
      visited.push(out.target);
      brain.update(0.1, { perception: unseen(), signals: { targetReached: true } });
    }
    if (brain.state === HUNTER_STATE.PATROL) break;
  }
  assert.equal(brain.state, HUNTER_STATE.PATROL, 'the search must end back on patrol');
  assert.ok(visited.length > 0, 'the search must actually move around');
});

test('returning to patrol lands back in patrol on the nearest waypoint', () => {
  const brain = makeBrain();
  brain.forceState(HUNTER_STATE.RETURN_TO_PATROL);
  const out = brain.update(0.1, { perception: unseen() });
  assert.equal(out.state, HUNTER_STATE.RETURN_TO_PATROL);
  assert.ok(out.target);
  tick(brain, 0.3, { perception: unseen(), signals: { targetReached: true } });
  assert.equal(brain.state, HUNTER_STATE.PATROL);
});

test('a heard sound during a chase does not distract the Hunter', () => {
  const brain = makeBrain();
  brain.update(0.1, { perception: seenAt(300, 300) });
  const out = brain.update(0.1, {
    perception: seenAt(320, 300),
    heard: [{ kind: 'walk-step', pixel: { x: 0, y: 0 }, strength: 0.4 }],
  });
  assert.equal(out.state, HUNTER_STATE.CHASE);
  assert.deepEqual(out.target, { x: 320, y: 300 });
});

// ------------------------------------------------------------- fairness

test('the Hunter never learns the player position from an invalid perception event', () => {
  const brain = makeBrain();
  // A caller that (incorrectly) supplies coordinates with visible=false must
  // not teach the brain anything: knowledge only comes from valid perception.
  brain.update(0.1, { perception: { visible: false, playerPixel: { x: 999, y: 999 } } });
  assert.equal(brain.lastKnownPlayerPos, null);
  assert.notDeepEqual(brain.target, { x: 999, y: 999 });

  tick(brain, 5, { perception: { visible: false, playerPixel: { x: 999, y: 999 } } });
  assert.equal(brain.lastKnownPlayerPos, null, 'five seconds of a bogus event must not create knowledge');
  assert.equal(brain.state, HUNTER_STATE.PATROL);
});

test('a catch only fires with the player in sight and physically close', () => {
  const brain = makeBrain();
  brain.update(0.1, { perception: seenAt(300, 300) });
  brain.drainEvents();

  brain.update(0.1, { perception: { visible: true, distance: HUNTER_CONFIG.catchDistance + 30, playerPixel: { x: 300, y: 300 } } });
  assert.equal(brain.drainEvents().filter((e) => e.type === 'catch').length, 0, 'too far to catch');

  brain.update(0.1, { perception: { visible: true, distance: HUNTER_CONFIG.catchDistance - 5, playerPixel: { x: 300, y: 300 } } });
  assert.equal(brain.drainEvents().filter((e) => e.type === 'catch').length, 1, 'close enough to catch');

  // Without sight there is no catch, however close the caller claims.
  const blind = makeBrain();
  blind.update(0.1, { perception: { visible: false, distance: 5, playerPixel: { x: 300, y: 300 } } });
  assert.equal(blind.drainEvents().filter((e) => e.type === 'catch').length, 0);
});

test('every state transition is announced', () => {
  const brain = makeBrain();
  brain.update(0.1, { perception: unseen() });
  brain.update(0.1, { perception: seenAt(200, 200) });
  const events = brain.drainEvents();
  const change = events.find((e) => e.type === 'state-change');
  assert.ok(change);
  assert.equal(change.from, HUNTER_STATE.PATROL);
  assert.equal(change.to, HUNTER_STATE.CHASE);
});

test('malformed context does not crash the brain', () => {
  const brain = makeBrain();
  assert.doesNotThrow(() => brain.update(0.1));
  assert.doesNotThrow(() => brain.update(0.1, {}));
  assert.doesNotThrow(() => brain.update(0.1, { perception: null, heard: null, signals: null }));
  assert.doesNotThrow(() => brain.update(NaN, { perception: { visible: false } }));
  assert.equal(brain.state, HUNTER_STATE.PATROL);
});

test('the adaptation model stretches the search budget but not without limit', () => {
  const base = makeBrain();
  base.forceState(HUNTER_STATE.SEARCH);
  base.update(0.1, { perception: unseen() });
  const baseBudget = HUNTER_CONFIG.searchDuration;

  const adapted = new AdaptationModel();
  for (let i = 0; i < 900; i++) adapted.recordIdle(0.1, false);
  for (let i = 0; i < 3000; i++) adapted.update(0.1);
  assert.ok(adapted.modifiers.searchDurationMultiplier > 1);

  const stretched = makeBrain({ adaptation: adapted });
  stretched.forceState(HUNTER_STATE.SEARCH);
  stretched.update(0.1, { perception: unseen() });

  // Past the base budget the adapted Hunter is still searching; it is not
  // still searching forever, because the budget itself is capped.
  tick(stretched, baseBudget + 4, { perception: unseen() });
  assert.equal(stretched.state, HUNTER_STATE.SEARCH, 'an adapted Hunter searches past the base budget');
  assert.ok(stretched.stateTime > baseBudget);
  const cap = HUNTER_CONFIG.adaptiveSearchDuration * HUNTER_CONFIG.adaptation.maxSearchDurationMultiplier;
  tick(stretched, cap + 10, { perception: unseen() });
  assert.notEqual(stretched.state, HUNTER_STATE.SEARCH, 'but the search always ends');
});

test('pickSearchPoints returns nearby rooms, nearest-weighted and bounded', () => {
  const center = { x: 800, y: 96 };
  const points = pickSearchPoints(center, ROOMS.map((r) => ({ ...r, tileSize: TILE })), { count: 3, radius: 600 });
  assert.ok(points.length > 0 && points.length <= 3);
  for (const p of points) {
    assert.ok(Math.hypot(p.x - center.x, p.y - center.y) <= 600);
  }
  // Without a bias the far room 5 (about 896px away) is out of reach.
  assert.ok(!points.some((p) => p.roomIndex === 5));
  // With a hotspot weight it is pulled into the list.
  const weighted = pickSearchPoints(center, ROOMS.map((r) => ({ ...r, tileSize: TILE })), {
    count: 3,
    radius: 1000,
    weights: new Map([[5, 2.5]]),
  });
  assert.ok(weighted.some((p) => p.roomIndex === 5), 'a weighted hotspot should be pulled into the list');
});
