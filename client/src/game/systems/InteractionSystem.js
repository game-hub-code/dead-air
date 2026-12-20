// Phase 4: the interaction layer.
//
// Pure logic — range checks, line of sight, prompt text, and per-object
// interaction behaviour — with no Phaser import. The scene supplies pixel
// positions and the grid; this module decides what is in range and what
// happens when E is pressed.

import { INTERACTION_RANGE, INTERACTABLE_TYPE } from '../../../../shared/constants/gameplay.js';

import { hasLineOfSight, pixelToTile } from '../world/GridMath.js';

const BLOCKED_BY_WALL = 'wall';

// Re-exported so existing callers and tests keep importing line-of-sight and
// pixel/tile helpers from the interaction module.
export { hasLineOfSight, pixelToTile };

/**
 * Closed-door tiles, as the LOS blocker set. A closed door blocks sight and
 * reach the same way a wall does; an open door does not.
 */
export function closedDoorTileKeys(doors, gameState) {
  const keys = new Set();
  for (const door of doors) {
    if (gameState.isDoorOpen(door.id)) continue;
    for (const tile of door.tiles) keys.add(`${tile.x},${tile.y}`);
  }
  return keys;
}

/** True when the object is still interactable (collected fragments are gone). */
export function isInteractableAvailable(object, gameState) {
  if (object.type === INTERACTABLE_TYPE.FRAGMENT) {
    return !gameState.isFragmentCollected(object.id);
  }
  return true;
}

export function interactionRangeFor(type) {
  return INTERACTION_RANGE[type] ?? 48;
}

/**
 * Finds the closest available interactable within its own range that the
 * player can actually see (no wall or closed door in between).
 *
 * @returns {{ object: object, distance: number, range: number } | null}
 */
export function findInteractable(playerPixel, objects, { grid, tileSize, gameState, doors = [] }) {
  const playerTile = pixelToTile(playerPixel, tileSize);
  const blocked = closedDoorTileKeys(doors, gameState);
  let best = null;

  for (const object of objects) {
    if (!isInteractableAvailable(object, gameState)) continue;
    const range = interactionRangeFor(object.type);
    const distance = Math.hypot(object.pixel.x - playerPixel.x, object.pixel.y - playerPixel.y);
    if (distance > range) continue;
    if (best && distance >= best.distance) continue;
    const objectTile = object.tile ?? object.tiles?.[0];
    if (!objectTile) continue;
    if (!hasLineOfSight(grid, playerTile, objectTile, blocked)) continue;
    best = { object, distance, range };
  }

  return best;
}

/** The "[E] …" prompt for an object, or null. */
export function buildPrompt(object, gameState) {
  switch (object.type) {
    case INTERACTABLE_TYPE.FRAGMENT:
      return { label: 'Collect data fragment', enabled: true };
    case INTERACTABLE_TYPE.DATA_TERMINAL:
      return gameState.isTerminalActive(object.id)
        ? { label: 'Terminal already read', enabled: false }
        : { label: 'Read data terminal', enabled: true };
    case INTERACTABLE_TYPE.ACCESS_PANEL:
      return gameState.isTerminalActive(object.id)
        ? { label: 'Access panel already active', enabled: false }
        : { label: 'Activate access panel', enabled: true };
    case INTERACTABLE_TYPE.SECURITY_DOOR:
      if (gameState.isDoorOpen(object.id)) return { label: 'Door open', enabled: false };
      return { label: 'Unlock security door', enabled: true };
    case INTERACTABLE_TYPE.EXTRACTION:
      if (gameState.missionComplete) return { label: 'Extraction complete', enabled: false };
      if (gameState.extractionState === 'in-progress') return { label: 'Extracting…', enabled: false };
      return { label: 'Activate extraction', enabled: true };
    default:
      return null;
  }
}

/** Human-readable explanation of what a door is waiting for. */
export function describeDoorLock(missing, gameState) {
  const parts = missing.map((m) => {
    if (m.type === 'fragments') return `${m.have}/${m.need} fragments`;
    if (m.type === 'terminal') {
      const isPanel = gameState?.terminalKinds?.get(m.terminalId) === INTERACTABLE_TYPE.ACCESS_PANEL;
      return `or the ${isPanel ? 'access panel' : 'terminal'}`;
    }
    return m.type;
  });
  return `Locked — ${parts.join(' ')}`;
}

/** Human-readable explanation of what extraction is waiting for. */
export function describeExtractionBlock(missing) {
  const parts = missing.map((m) => {
    if (m.type === 'fragments') {
      return `${m.have}/${m.need} fragments (${m.remaining} more needed)`;
    }
    return m.type;
  });
  return `Extraction refused — ${parts.join(', ')}.`;
}

/**
 * Executes one interaction against the game state.
 *
 * Each object type has its own behaviour; nothing here is a shared
 * "do the thing" shortcut. Every call is guarded against duplicate
 * actions by the state layer (fragment, terminal, door, extraction).
 *
 * @returns {{ ok: boolean, message: string, type: string, event?: string }}
 */
export function resolveInteraction(object, gameState) {
  switch (object.type) {
    case INTERACTABLE_TYPE.FRAGMENT: {
      const result = gameState.collectFragment(object.id);
      if (!result.ok) {
        return { ok: false, type: object.type, message: 'Fragment already recovered.', event: 'fragment-duplicate' };
      }
      return {
        ok: true,
        type: object.type,
        event: result.objectiveJustCompleted ? 'objective-complete' : 'fragment-collected',
        message: result.objectiveJustCompleted
          ? `${result.collected}/${result.required} fragments — terminal is live.`
          : `Fragment recovered — ${result.collected}/${result.required}.`,
      };
    }

    case INTERACTABLE_TYPE.DATA_TERMINAL: {
      const result = gameState.activateTerminal(object.id);
      if (!result.ok) {
        return { ok: false, type: object.type, message: 'Terminal already read.', event: 'terminal-duplicate' };
      }
      return {
        ok: true,
        type: object.type,
        event: 'terminal-activated',
        message: object.log ?? 'Terminal online. Log archived.',
      };
    }

    case INTERACTABLE_TYPE.ACCESS_PANEL: {
      const result = gameState.activateTerminal(object.id);
      if (!result.ok) {
        return { ok: false, type: object.type, message: 'Access panel already active.', event: 'terminal-duplicate' };
      }
      return {
        ok: true,
        type: object.type,
        event: 'access-granted',
        message: 'Access panel accepted. Doors released.',
      };
    }

    case INTERACTABLE_TYPE.SECURITY_DOOR: {
      if (gameState.isDoorOpen(object.id)) {
        return { ok: false, type: object.type, message: 'The door is already open.', event: 'door-already-open' };
      }
      const result = gameState.openDoor(object.id);
      if (!result.ok) {
        return {
          ok: false,
          type: object.type,
          event: 'door-locked',
          message: describeDoorLock(result.missing ?? [], gameState),
        };
      }
      return { ok: true, type: object.type, event: 'door-opened', message: 'Security door open.' };
    }

    case INTERACTABLE_TYPE.EXTRACTION: {
      if (gameState.missionComplete) {
        return { ok: false, type: object.type, message: 'Extraction already complete.', event: 'extraction-complete' };
      }
      const result = gameState.startExtraction();
      if (!result.ok) {
        if (result.duplicate) {
          return { ok: false, type: object.type, message: 'Extraction already running.', event: 'extraction-running' };
        }
        return {
          ok: false,
          type: object.type,
          event: 'extraction-refused',
          message: describeExtractionBlock(result.missing ?? []),
        };
      }
      return {
        ok: true,
        type: object.type,
        event: 'extraction-started',
        message: 'Extraction started — hold position.',
      };
    }

    default:
      return { ok: false, type: object.type ?? BLOCKED_BY_WALL, message: 'Nothing happens.', event: 'no-op' };
  }
}
