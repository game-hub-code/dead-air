import { test } from 'node:test';
import assert from 'node:assert/strict';
import { GameState, EXTRACTION_STATE, OBJECTIVE_STAGE } from '../../client/src/game/state/GameState.js';
import { INTERACTABLE_TYPE } from '../../shared/constants/gameplay.js';

function makeState(overrides = {}) {
  const state = new GameState({ requiredFragments: 3, totalFragments: 4, ...overrides });
  for (let i = 1; i <= (overrides.totalFragments ?? 4); i++) state.registerFragment(`fragment-${i}`);
  return state;
}

// ------------------------------------------------------------------ fragments

test('collecting a fragment increments the count and reports progress', () => {
  const state = makeState();
  const result = state.collectFragment('fragment-1');
  assert.equal(result.ok, true);
  assert.equal(result.collected, 1);
  assert.equal(result.required, 3);
  assert.equal(state.collectedCount, 1);
  assert.equal(state.isFragmentCollected('fragment-1'), true);
});

test('collecting the same fragment twice is rejected and does not double count', () => {
  const state = makeState();
  state.collectFragment('fragment-1');
  const second = state.collectFragment('fragment-1');
  assert.equal(second.ok, false);
  assert.equal(second.duplicate, true);
  assert.equal(state.collectedCount, 1, 'duplicate collection must not increase the count');
});

test('collecting an unknown fragment id is rejected', () => {
  const state = makeState();
  const result = state.collectFragment('fragment-does-not-exist');
  assert.equal(result.ok, false);
  assert.equal(state.collectedCount, 0);
});

test('objective stage moves from collect to extract at the required fragment count', () => {
  const state = makeState();
  assert.equal(state.getObjective().stage, OBJECTIVE_STAGE.COLLECT);
  state.collectFragment('fragment-1');
  state.collectFragment('fragment-2');
  assert.equal(state.getObjective().stage, OBJECTIVE_STAGE.COLLECT, 'still collecting below the threshold');
  const third = state.collectFragment('fragment-3');
  assert.equal(third.objectiveJustCompleted, true);
  assert.equal(state.getObjective().stage, OBJECTIVE_STAGE.EXTRACT);
  assert.equal(state.getObjective().progressText, '3/3 fragments');
});

test('objective count is configurable and the objective text follows it', () => {
  const state = new GameState({ requiredFragments: 5, totalFragments: 6 });
  for (let i = 1; i <= 6; i++) state.registerFragment(`fragment-${i}`);
  for (let i = 1; i <= 4; i++) state.collectFragment(`fragment-${i}`);
  assert.equal(state.getObjective().stage, OBJECTIVE_STAGE.COLLECT);
  assert.match(state.getObjective().detail, /1 more fragment/);
  state.collectFragment('fragment-5');
  assert.equal(state.getObjective().stage, OBJECTIVE_STAGE.EXTRACT);
});

// ---------------------------------------------------------------------- doors

test('a locked door refuses to open before its fragment threshold and explains why', () => {
  const state = makeState();
  state.registerDoor('security-door-1', { minFragments: 2, alternativeTerminalId: 'access-panel-1' });
  const result = state.openDoor('security-door-1');
  assert.equal(result.ok, false);
  assert.equal(result.reason, 'locked');
  assert.equal(state.isDoorOpen('security-door-1'), false);
  const fragmentsMissing = result.missing.find((m) => m.type === 'fragments');
  assert.deepEqual({ have: fragmentsMissing.have, need: fragmentsMissing.need }, { have: 0, need: 2 });
});

test('a door opens once the fragment threshold is reached', () => {
  const state = makeState();
  state.registerDoor('security-door-1', { minFragments: 2 });
  state.collectFragment('fragment-1');
  assert.equal(state.openDoor('security-door-1').ok, false, 'one fragment is not enough');
  state.collectFragment('fragment-2');
  const result = state.openDoor('security-door-1');
  assert.equal(result.ok, true);
  assert.equal(state.isDoorOpen('security-door-1'), true);
});

test('an activated access panel opens the door as an alternative to fragments', () => {
  const state = makeState();
  state.registerTerminal('access-panel-1', INTERACTABLE_TYPE.ACCESS_PANEL);
  state.registerDoor('security-door-1', { minFragments: 2, alternativeTerminalId: 'access-panel-1' });
  assert.equal(state.openDoor('security-door-1').ok, false);
  state.activateTerminal('access-panel-1');
  assert.equal(state.openDoor('security-door-1').ok, true);
});

test('opening an already-open door is rejected instead of re-running the action', () => {
  const state = makeState();
  state.registerDoor('security-door-1', { minFragments: 1 });
  state.collectFragment('fragment-1');
  state.openDoor('security-door-1');
  const again = state.openDoor('security-door-1');
  assert.equal(again.ok, false);
  assert.equal(again.duplicate, true);
});

// ------------------------------------------------------------------ terminals

test('activating a terminal twice is rejected as a duplicate', () => {
  const state = makeState();
  state.registerTerminal('data-terminal-1');
  assert.equal(state.activateTerminal('data-terminal-1').ok, true);
  const again = state.activateTerminal('data-terminal-1');
  assert.equal(again.ok, false);
  assert.equal(again.duplicate, true);
  assert.equal(state.isTerminalActive('data-terminal-1'), true);
});

// ----------------------------------------------------------------- extraction

test('extraction is refused before the objective requirements are met, listing what is missing', () => {
  const state = makeState();
  assert.equal(state.extractionState, EXTRACTION_STATE.LOCKED);
  const result = state.startExtraction();
  assert.equal(result.ok, false);
  assert.equal(result.reason, 'requirements-not-met');
  const missing = result.missing[0];
  assert.equal(missing.type, 'fragments');
  assert.equal(missing.have, 0);
  assert.equal(missing.need, 3);
  assert.equal(missing.remaining, 3);
  assert.equal(state.extractionState, EXTRACTION_STATE.LOCKED);
});

test('extraction becomes ready at the threshold and completes after the activation sequence', () => {
  const state = makeState({ extractionDurationSeconds: 1 });
  state.collectFragment('fragment-1');
  state.collectFragment('fragment-2');
  state.collectFragment('fragment-3');
  assert.equal(state.extractionState, EXTRACTION_STATE.READY);

  const start = state.startExtraction();
  assert.equal(start.ok, true);
  assert.equal(state.extractionState, EXTRACTION_STATE.IN_PROGRESS);

  const tick = state.updateExtraction(0.25);
  assert.equal(tick.completed, false);
  assert.ok(tick.progress > 0 && tick.progress < 1);

  let completed = false;
  for (let i = 0; i < 4 && !completed; i++) {
    completed = state.updateExtraction(0.25).completed;
  }
  assert.equal(completed, true);
  assert.equal(state.extractionState, EXTRACTION_STATE.COMPLETE);
  assert.equal(state.missionComplete, true);
  assert.equal(state.getObjective().stage, OBJECTIVE_STAGE.COMPLETE);
});

test('extraction cannot complete twice and starting it again is rejected', () => {
  const state = makeState({ extractionDurationSeconds: 0.25 });
  ['fragment-1', 'fragment-2', 'fragment-3'].forEach((id) => state.collectFragment(id));
  state.startExtraction();
  assert.equal(state.updateExtraction(0.25).completed, true);
  assert.equal(state.startExtraction().ok, false);
  assert.equal(state.updateExtraction(0.25).completed, false, 'a completed extraction must not fire again');
});

test('interrupting the activation sequence cancels it and it can be restarted', () => {
  const state = makeState({ extractionDurationSeconds: 2 });
  ['fragment-1', 'fragment-2', 'fragment-3'].forEach((id) => state.collectFragment(id));
  state.startExtraction();
  state.updateExtraction(0.25);
  const cancelled = state.cancelExtraction('left range');
  assert.equal(cancelled.ok, true);
  assert.equal(state.extractionState, EXTRACTION_STATE.READY);
  assert.equal(state.extractionProgress, 0);
  assert.equal(state.extractionCancellations, 1);
  assert.equal(state.startExtraction().ok, true);
});

// ---------------------------------------------------------------------- pause

test('a paused run does not advance extraction or accept new interactions', () => {
  const state = makeState({ extractionDurationSeconds: 1 });
  ['fragment-1', 'fragment-2', 'fragment-3'].forEach((id) => state.collectFragment(id));
  state.startExtraction();
  state.setPaused(true);
  assert.equal(state.paused, true);

  const tick = state.updateExtraction(0.25);
  assert.equal(tick.completed, false);
  assert.equal(tick.paused, true);
  assert.equal(state.extractionProgress, 0, 'extraction must not progress while paused');

  state.setPaused(false);
  assert.equal(state.paused, false);
  state.updateExtraction(0.25);
  assert.ok(state.extractionProgress > 0, 'extraction resumes after unpausing');
});

// ------------------------------------------------------------------- snapshot

test('the snapshot exposes the full run state as plain JSON', () => {
  const state = makeState({ seed: 12345 });
  state.registerTerminal('access-panel-1', INTERACTABLE_TYPE.ACCESS_PANEL);
  state.activateTerminal('access-panel-1');
  state.registerDoor('security-door-1', { minFragments: 2 });
  state.collectFragment('fragment-1');
  state.collectFragment('fragment-2');
  state.openDoor('security-door-1');

  const snapshot = state.getSnapshot();
  assert.equal(snapshot.seed, 12345);
  assert.deepEqual(snapshot.collectedFragments.sort(), ['fragment-1', 'fragment-2']);
  assert.deepEqual(snapshot.openDoors, ['security-door-1']);
  assert.deepEqual(snapshot.activatedTerminals, ['access-panel-1']);
  assert.equal(snapshot.extractionState, EXTRACTION_STATE.LOCKED, 'two of three fragments leaves extraction locked');
  assert.equal(snapshot.missionComplete, false);
  assert.doesNotThrow(() => JSON.stringify(snapshot), 'snapshot must be JSON-safe');
});
