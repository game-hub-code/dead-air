// Phase 9: the multiplayer wire contract.
//
// Every message the client may send is described here, validated here, and
// named here. The server never reads a raw client payload directly: it goes
// through `parseClientMessage`, which rejects anything with the wrong shape,
// the wrong size or a value outside its allowed range.
//
// Framework-free and dependency-free so the server, the client and the tests
// all share one definition.

export const PROTOCOL_VERSION = 1;

export const CLIENT_EVENTS = {
  HELLO: 'hello',
  ROOM_CREATE: 'room:create',
  ROOM_JOIN: 'room:join',
  ROOM_LEAVE: 'room:leave',
  ROOM_READY: 'room:ready',
  MATCH_START: 'match:start',
  INPUT: 'input',
  INTERACT: 'interact',
  ABILITY: 'ability',
  HUNTER_INPUT: 'hunter:input',
  PING: 'ping',
};

export const SERVER_EVENTS = {
  WELCOME: 'welcome',
  ROOM_STATE: 'room:state',
  MATCH_START: 'match:start',
  SNAPSHOT: 'snapshot',
  MATCH_EVENT: 'match:event',
  ABILITY_STATE: 'ability:state',
  MATCH_END: 'match:end',
  ERROR: 'error:message',
  PONG: 'pong',
};

export const GAME_MODE = {
  COOP: 'coop',
  HUNTER: 'hunter',
};

export const LIMITS = {
  /** Socket.IO maxHttpBufferSize; anything larger is dropped before parsing. */
  maxPayloadBytes: 4096,
  maxRooms: 200,
  maxPlayersPerRoom: 4,
  minPlayersPerRoom: 2,
  maxNameLength: 16,
  roomCodeLength: 6,
  /** Client input frames per second, enforced per socket. */
  maxInputsPerSecond: 30,
  /** Authoritative simulation rate. */
  tickHz: 20,
  /** Snapshots per second. */
  snapshotHz: 10,
  /** Longest a single frame delta may be, in seconds. */
  maxStepSeconds: 0.25,
  maxRoomsPerSocket: 1,
  maxMessageBurst: 40,
  burstWindowMs: 1000,
};

export const ROOM_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export const ERROR_CODES = {
  BAD_PAYLOAD: 'bad-payload',
  BAD_ROOM_CODE: 'bad-room-code',
  ROOM_NOT_FOUND: 'room-not-found',
  ROOM_FULL: 'room-full',
  ROOM_STARTED: 'room-already-started',
  NOT_IN_ROOM: 'not-in-room',
  NOT_HOST: 'not-host',
  NOT_READY: 'not-ready',
  NOT_ENOUGH_PLAYERS: 'not-enough-players',
  RATE_LIMITED: 'rate-limited',
  BAD_ROLE: 'bad-role',
  VERSION_MISMATCH: 'version-mismatch',
  SERVER_FULL: 'server-full',
  INTERNAL: 'internal',
};

const isPlainObject = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const finite = (value) => typeof value === 'number' && Number.isFinite(value);

/** Room codes are six characters from an alphabet with no look-alikes. */
export function isValidRoomCode(code) {
  if (typeof code !== 'string') return false;
  if (code.length !== LIMITS.roomCodeLength) return false;
  for (const character of code) {
    if (!ROOM_CODE_ALPHABET.includes(character)) return false;
  }
  return true;
}

export function normaliseRoomCode(code) {
  return typeof code === 'string' ? code.trim().toUpperCase() : '';
}

/** Player names are display-only; they are stripped of control characters. */
export function sanitiseName(name, fallback = 'SURVIVOR') {
  if (typeof name !== 'string') return fallback;
  const cleaned = name.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, LIMITS.maxNameLength);
  return cleaned.length > 0 ? cleaned : fallback;
}

const ok = (value) => ({ ok: true, value });
const fail = (error) => ({ ok: false, error });

/** A movement intent: a unit-ish vector plus a sprint flag. */
export function parseInput(payload) {
  if (!isPlainObject(payload)) return fail(ERROR_CODES.BAD_PAYLOAD);
  const { seq, moveX, moveY, sprint } = payload;
  if (!finite(moveX) || !finite(moveY)) return fail(ERROR_CODES.BAD_PAYLOAD);
  // A client cannot ask for more than full deflection, and a client that sends
  // 40 is treated as 1 rather than trusted.
  const x = Math.max(-1, Math.min(1, moveX));
  const y = Math.max(-1, Math.min(1, moveY));
  const length = Math.hypot(x, y);
  return ok({
    seq: finite(seq) ? Math.floor(seq) : 0,
    moveX: length > 1 ? x / length : x,
    moveY: length > 1 ? y / length : y,
    sprint: sprint === true,
  });
}

export function parseInteract(payload) {
  if (!isPlainObject(payload)) return fail(ERROR_CODES.BAD_PAYLOAD);
  const { targetId } = payload;
  if (typeof targetId !== 'string' || targetId.length === 0 || targetId.length > 64) {
    return fail(ERROR_CODES.BAD_PAYLOAD);
  }
  return ok({ targetId });
}

export function parseAbility(payload, allowedIds = []) {
  if (!isPlainObject(payload)) return fail(ERROR_CODES.BAD_PAYLOAD);
  const { id } = payload;
  if (typeof id !== 'string' || !allowedIds.includes(id)) return fail(ERROR_CODES.BAD_PAYLOAD);
  return ok({ id });
}

export function parseRoomCreate(payload) {
  if (!isPlainObject(payload)) return fail(ERROR_CODES.BAD_PAYLOAD);
  const mode = payload.mode === GAME_MODE.HUNTER ? GAME_MODE.HUNTER : GAME_MODE.COOP;
  const capacity = finite(payload.capacity) ? Math.round(payload.capacity) : LIMITS.maxPlayersPerRoom;
  return ok({
    mode,
    capacity: Math.max(LIMITS.minPlayersPerRoom, Math.min(LIMITS.maxPlayersPerRoom, capacity)),
    name: sanitiseName(payload.name, 'HOST'),
  });
}

export function parseRoomJoin(payload) {
  if (!isPlainObject(payload)) return fail(ERROR_CODES.BAD_PAYLOAD);
  const code = normaliseRoomCode(payload.code);
  if (!isValidRoomCode(code)) return fail(ERROR_CODES.BAD_ROOM_CODE);
  return ok({ code, name: sanitiseName(payload.name, 'SURVIVOR') });
}

/**
 * Validates one client message.
 * @param {string} event
 * @param {unknown} payload
 * @param {{ abilityIds?: string[] }} [context]
 * @returns {{ ok: true, value: object } | { ok: false, error: string }}
 */
export function parseClientMessage(event, payload, context = {}) {
  switch (event) {
    case CLIENT_EVENTS.HELLO: {
      if (!isPlainObject(payload)) return fail(ERROR_CODES.BAD_PAYLOAD);
      if (payload.version !== PROTOCOL_VERSION) return fail(ERROR_CODES.VERSION_MISMATCH);
      return ok({ version: PROTOCOL_VERSION, name: sanitiseName(payload.name, 'SURVIVOR') });
    }
    case CLIENT_EVENTS.ROOM_CREATE:
      return parseRoomCreate(payload);
    case CLIENT_EVENTS.ROOM_JOIN:
      return parseRoomJoin(payload);
    case CLIENT_EVENTS.ROOM_LEAVE:
      return ok({});
    case CLIENT_EVENTS.ROOM_READY:
      if (!isPlainObject(payload)) return fail(ERROR_CODES.BAD_PAYLOAD);
      return ok({ ready: payload.ready === true });
    case CLIENT_EVENTS.MATCH_START:
      return ok({});
    case CLIENT_EVENTS.INPUT:
      return parseInput(payload);
    case CLIENT_EVENTS.INTERACT:
      return parseInteract(payload);
    case CLIENT_EVENTS.ABILITY:
      return parseAbility(payload, context.abilityIds ?? []);
    case CLIENT_EVENTS.HUNTER_INPUT:
      return parseInput(payload);
    case CLIENT_EVENTS.PING:
      return ok({ t: finite(payload?.t) ? payload.t : 0 });
    default:
      return fail(ERROR_CODES.BAD_PAYLOAD);
  }
}

/** Rough serialised size of an outgoing object, used to keep packets small. */
export function byteSize(value) {
  try {
    return JSON.stringify(value).length;
  } catch {
    return Infinity;
  }
}
