import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Grid, TILE_WALL, TILE_FLOOR } from '../../client/src/game/world/FacilityGenerator.js';
import { GameState } from '../../client/src/game/state/GameState.js';
import {
  hasLineOfSight,
  pixelToTile,
  findInteractable,
  buildPrompt,
  resolveInteraction,
  closedDoorTileKeys,
  isInteractableAvailable,
} from '../../client/src/game/systems/InteractionSystem.js';
import { INTERACTABLE_TYPE } from '../../shared/constants/gameplay.js';

const TILE = 32;

/** Builds a grid from ASCII rows: '#' wall, '.' floor. */
function gridFromRows(rows) {
  const grid = new Grid(rows[0].length, rows.length, TILE_WALL);
  rows.forEach((row, y) => {
    [...row].forEach((ch, x) => {
      if (ch === '.') grid.set(x, y, TILE_FLOOR);
    });
  });
  return grid;
}

/** Centre of a tile in pixels. */
const px = (x, y) => ({ x: (x + 0.5) * TILE, y: (y + 0.5) * TILE });

const object = (id, type, tile) => ({ id, type, tile, pixel: px(tile.x, tile.y) });

function makeState() {
  const state = new GameState({ requiredFragments: 2, totalFragments: 3, extractionDurationSeconds: 1 });
  state.registerFragment('fragment-1');
  state.registerFragment('fragment-2');
  state.registerFragment('fragment-3');
  state.registerTerminal('data-terminal-1');
  state.registerTerminal('access-panel-1', INTERACTABLE_TYPE.ACCESS_PANEL);
  state.registerDoor('security-door-1', { minFragments: 2, alternativeTerminalId: 'access-panel-1' });
  return state;
}

// --------------------------------------------------------------- line of sight

test('line of sight is blocked by a wall between two tiles', () => {
  const grid = gridFromRows([
    '##########',
    '#........#',
    '#....#...#',
    '#........#',
    '##########',
  ]);
  assert.equal(hasLineOfSight(grid, { x: 1, y: 1 }, { x: 8, y: 1 }), true, 'clear row should see through');
  assert.equal(hasLineOfSight(grid, { x: 1, y: 2 }, { x: 8, y: 2 }), false, 'wall at x=5 must block the row');
});

test('line of sight is blocked by a closed door but not by an open one', () => {
  const grid = gridFromRows([
    '#########',
    '#.......#',
    '#########',
  ]);
  const doors = [{ id: 'security-door-1', type: INTERACTABLE_TYPE.SECURITY_DOOR, tiles: [{ x: 4, y: 1 }] }];
  const state = makeState();

  assert.equal(hasLineOfSight(grid, { x: 1, y: 1 }, { x: 7, y: 1 }), true);
  assert.equal(
    hasLineOfSight(grid, { x: 1, y: 1 }, { x: 7, y: 1 }, closedDoorTileKeys(doors, state)),
    false,
    'a closed door blocks sight'
  );

  state.collectFragment('fragment-1');
  state.collectFragment('fragment-2');
  state.openDoor('security-door-1');
  assert.equal(
    hasLineOfSight(grid, { x: 1, y: 1 }, { x: 7, y: 1 }, closedDoorTileKeys(doors, state)),
    true,
    'an open door no longer blocks sight'
  );
});

// ------------------------------------------------------------------- range

test('an object inside its interaction range is offered, one outside is not', () => {
  const grid = gridFromRows(['##########', '#........#', '##########']);
  const state = makeState();
  const fragment = object('fragment-1', INTERACTABLE_TYPE.FRAGMENT, { x: 3, y: 1 });

  // Fragment range is 48px. Standing on the same tile: in range.
  const near = findInteractable(px(3, 1), [fragment], { grid, tileSize: TILE, gameState: state });
  assert.ok(near, 'the fragment should be offered from the same tile');
  assert.equal(near.object.id, 'fragment-1');

  // Two tiles away = 64px > 48px: out of range.
  const far = findInteractable(px(5, 1), [fragment], { grid, tileSize: TILE, gameState: state });
  assert.equal(far, null, 'a fragment two tiles away should be out of range');
});

test('the nearest in-range object wins when two are close', () => {
  const grid = gridFromRows(['##########', '#........#', '##########']);
  const state = makeState();
  const near = object('fragment-1', INTERACTABLE_TYPE.FRAGMENT, { x: 2, y: 1 });
  const further = object('fragment-2', INTERACTABLE_TYPE.FRAGMENT, { x: 4, y: 1 });
  const found = findInteractable(px(2, 1), [further, near], { grid, tileSize: TILE, gameState: state });
  assert.equal(found.object.id, 'fragment-1');
});

test('an in-range object behind a wall is not interactable', () => {
  const grid = gridFromRows(['##########', '#.#......#', '##########']);
  const state = makeState();
  // Extraction range is 80px; two tiles apart is 64px, so only the wall can stop it.
  const terminal = object('extraction-1', INTERACTABLE_TYPE.EXTRACTION, { x: 3, y: 1 });
  const blocked = findInteractable(px(1, 1), [terminal], { grid, tileSize: TILE, gameState: state });
  assert.equal(blocked, null, 'the wall at (2,1) should prevent interacting through it');

  const clearGrid = gridFromRows(['##########', '#........#', '##########']);
  const clear = findInteractable(px(1, 1), [terminal], { grid: clearGrid, tileSize: TILE, gameState: state });
  assert.ok(clear, 'with no wall in between the same distance is fine');
});

test('a collected fragment is no longer offered', () => {
  const grid = gridFromRows(['##########', '#........#', '##########']);
  const state = makeState();
  const fragment = object('fragment-1', INTERACTABLE_TYPE.FRAGMENT, { x: 1, y: 1 });
  assert.equal(isInteractableAvailable(fragment, state), true);
  state.collectFragment('fragment-1');
  assert.equal(isInteractableAvailable(fragment, state), false);
  assert.equal(findInteractable(px(1, 1), [fragment], { grid, tileSize: TILE, gameState: state }), null);
});

test('pixelToTile maps pixels to the tile they sit on', () => {
  assert.deepEqual(pixelToTile({ x: 0, y: 0 }, TILE), { x: 0, y: 0 });
  assert.deepEqual(pixelToTile({ x: 31, y: 32 }, TILE), { x: 0, y: 1 });
  assert.deepEqual(pixelToTile({ x: 64, y: 95 }, TILE), { x: 2, y: 2 });
});

// ------------------------------------------------------------------- prompts

test('each object type produces its own prompt text', () => {
  const state = makeState();
  assert.equal(buildPrompt(object('fragment-1', INTERACTABLE_TYPE.FRAGMENT, { x: 1, y: 1 }), state).label, 'Collect data fragment');
  assert.equal(buildPrompt(object('data-terminal-1', INTERACTABLE_TYPE.DATA_TERMINAL, { x: 1, y: 1 }), state).label, 'Read data terminal');
  assert.equal(buildPrompt(object('access-panel-1', INTERACTABLE_TYPE.ACCESS_PANEL, { x: 1, y: 1 }), state).label, 'Activate access panel');
  assert.equal(buildPrompt(object('security-door-1', INTERACTABLE_TYPE.SECURITY_DOOR, { x: 1, y: 1 }), state).label, 'Unlock security door');
  assert.equal(buildPrompt(object('extraction-1', INTERACTABLE_TYPE.EXTRACTION, { x: 1, y: 1 }), state).label, 'Activate extraction');
});

// -------------------------------------------------------------- interactions

test('interacting with a fragment collects it and reports progress', () => {
  const state = makeState();
  const result = resolveInteraction(object('fragment-1', INTERACTABLE_TYPE.FRAGMENT, { x: 1, y: 1 }), state);
  assert.equal(result.ok, true);
  assert.match(result.message, /1\/2/);
  assert.equal(state.collectedCount, 1);
});

test('interacting with an already-collected fragment does nothing extra', () => {
  const state = makeState();
  const fragment = object('fragment-1', INTERACTABLE_TYPE.FRAGMENT, { x: 1, y: 1 });
  resolveInteraction(fragment, state);
  const second = resolveInteraction(fragment, state);
  assert.equal(second.ok, false);
  assert.equal(state.collectedCount, 1, 'a second interaction must not count twice');
});

test('a locked door explains why it will not open, then opens once the condition is met', () => {
  const state = makeState();
  const door = object('security-door-1', INTERACTABLE_TYPE.SECURITY_DOOR, { x: 1, y: 1 });

  const locked = resolveInteraction(door, state);
  assert.equal(locked.ok, false);
  assert.equal(locked.event, 'door-locked');
  assert.match(locked.message, /Locked/);
  assert.match(locked.message, /0\/2 fragments/);
  assert.match(locked.message, /access panel/);
  assert.equal(state.isDoorOpen('security-door-1'), false);

  state.collectFragment('fragment-1');
  state.collectFragment('fragment-2');
  const opened = resolveInteraction(door, state);
  assert.equal(opened.ok, true);
  assert.equal(opened.event, 'door-opened');
  assert.equal(state.isDoorOpen('security-door-1'), true);

  const again = resolveInteraction(door, state);
  assert.equal(again.ok, false, 'interacting with an open door must not re-run the unlock');
});

test('the access panel opens the door without fragments', () => {
  const state = makeState();
  const panel = resolveInteraction(object('access-panel-1', INTERACTABLE_TYPE.ACCESS_PANEL, { x: 1, y: 1 }), state);
  assert.equal(panel.ok, true);
  assert.match(panel.message, /Doors released/);
  const door = resolveInteraction(object('security-door-1', INTERACTABLE_TYPE.SECURITY_DOOR, { x: 1, y: 1 }), state);
  assert.equal(door.ok, true);
});

test('a data terminal is read once and refuses a repeat', () => {
  const state = makeState();
  const terminal = object('data-terminal-1', INTERACTABLE_TYPE.DATA_TERMINAL, { x: 1, y: 1 });
  assert.equal(resolveInteraction(terminal, state).ok, true);
  const again = resolveInteraction(terminal, state);
  assert.equal(again.ok, false);
  assert.equal(again.event, 'terminal-duplicate');
});

test('extraction is refused with the missing requirement spelled out, then starts once met', () => {
  const state = makeState();
  const terminal = object('extraction-1', INTERACTABLE_TYPE.EXTRACTION, { x: 1, y: 1 });

  const refused = resolveInteraction(terminal, state);
  assert.equal(refused.ok, false);
  assert.equal(refused.event, 'extraction-refused');
  assert.match(refused.message, /Extraction refused/);
  assert.match(refused.message, /0\/2 fragments/);
  assert.equal(state.extractionState, 'locked');

  state.collectFragment('fragment-1');
  state.collectFragment('fragment-2');
  const started = resolveInteraction(terminal, state);
  assert.equal(started.ok, true);
  assert.equal(started.event, 'extraction-started');
  assert.equal(state.extractionState, 'in-progress');

  const running = resolveInteraction(terminal, state);
  assert.equal(running.ok, false);
  assert.equal(running.event, 'extraction-running', 'a second press during the sequence must not restart it');
});
