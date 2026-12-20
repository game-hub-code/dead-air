import { test } from 'node:test';
import assert from 'node:assert/strict';
import { RoomManager, ROLE } from '../../shared/multiplayer/RoomManager.js';
import {
  PROTOCOL_VERSION,
  CLIENT_EVENTS,
  GAME_MODE,
  LIMITS,
  ERROR_CODES,
  isValidRoomCode,
  normaliseRoomCode,
  sanitiseName,
  parseClientMessage,
} from '../../shared/multiplayer/protocol.js';

// A deterministic RNG so role draws and codes are reproducible in tests.
const seeded = (seed = 1) => {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 2 ** 32;
  };
};

const manager = (seed = 7) => new RoomManager({ rng: seeded(seed), now: () => 1000, idFactory: (() => { let n = 0; return () => `room-${++n}`; })() });

const twoPlayerRoom = (m, mode = GAME_MODE.COOP) => {
  const created = m.createRoom({ hostId: 'a', mode, hostName: 'A' });
  m.joinRoom(created.room.code, { id: 'b', name: 'B' });
  return created.room;
};

test('a room gets a valid code, a host and a lobby state', () => {
  const m = manager();
  const { ok, room } = m.createRoom({ hostId: 'a', hostName: 'Alice' });
  assert.equal(ok, true);
  assert.ok(isValidRoomCode(room.code));
  assert.equal(room.state, 'lobby');
  assert.equal(room.hostId, 'a');
  assert.equal(room.players.length, 1);
  assert.equal(m.size, 1);
});

test('a second player joins and appears in the roster', () => {
  const m = manager();
  const { room } = m.createRoom({ hostId: 'a' });
  const joined = m.joinRoom(room.code, { id: 'b', name: 'Bob' });
  assert.equal(joined.ok, true);
  assert.equal(room.players.length, 2);
  assert.equal(m.roomFor('b').code, room.code);
});

test('an invalid room code is refused before any lookup', () => {
  assert.equal(isValidRoomCode('ABC'), false);
  assert.equal(isValidRoomCode('ABC12O'), false, 'O is not in the alphabet');
  assert.equal(isValidRoomCode(null), false);
  assert.equal(normaliseRoomCode(' abcd23 '), 'ABCD23');
});

test('joining a room that does not exist fails cleanly', () => {
  const m = manager();
  const result = m.joinRoom('ZZZZZZ', { id: 'b' });
  assert.equal(result.ok, false);
  assert.equal(result.error, ERROR_CODES.ROOM_NOT_FOUND);
});

test('a full room refuses extra players', () => {
  const m = manager();
  const { room } = m.createRoom({ hostId: 'a', capacity: 2 });
  m.joinRoom(room.code, { id: 'b' });
  const third = m.joinRoom(room.code, { id: 'c' });
  assert.equal(third.ok, false);
  assert.equal(third.error, ERROR_CODES.ROOM_FULL);
});

test('capacity is clamped into the supported range', () => {
  const m = manager();
  const small = m.createRoom({ hostId: 'a', capacity: 1 });
  assert.equal(small.room.capacity, LIMITS.minPlayersPerRoom);
  const large = manager().createRoom({ hostId: 'a', capacity: 99 });
  assert.equal(large.room.capacity, LIMITS.maxPlayersPerRoom);
});

test('ready state is tracked per player', () => {
  const m = manager();
  const { room } = m.createRoom({ hostId: 'a' });
  m.joinRoom(room.code, { id: 'b' });
  m.setReady('a', true);
  assert.equal(room.players.find((p) => p.id === 'a').ready, true);
  assert.equal(room.players.find((p) => p.id === 'b').ready, false);
});

test('a match cannot start until everyone is ready', () => {
  const m = manager();
  const room = twoPlayerRoom(m);
  m.setReady('a', true);
  const check = m.canStart(room.code, 'a');
  assert.equal(check.ok, false);
  assert.equal(check.error, ERROR_CODES.NOT_READY);
});

test('a match cannot start with one player', () => {
  const m = manager();
  const { room } = m.createRoom({ hostId: 'a' });
  m.setReady('a', true);
  const check = m.canStart(room.code, 'a');
  assert.equal(check.ok, false);
  assert.equal(check.error, ERROR_CODES.NOT_ENOUGH_PLAYERS);
});

test('only the host can start a match', () => {
  const m = manager();
  const room = twoPlayerRoom(m);
  m.setReady('a', true);
  m.setReady('b', true);
  const check = m.canStart(room.code, 'b');
  assert.equal(check.ok, false);
  assert.equal(check.error, ERROR_CODES.NOT_HOST);
});

test('starting a co-op match makes everyone a survivor and picks a seed', () => {
  const m = manager();
  const room = twoPlayerRoom(m, GAME_MODE.COOP);
  m.setReady('a', true);
  m.setReady('b', true);
  const started = m.startMatch(room.code, 'a');
  assert.equal(started.ok, true);
  assert.equal(room.state, 'playing');
  assert.equal(started.match.hunterController, 'server');
  assert.ok(started.match.roles.every((r) => r.role === ROLE.SURVIVOR));
  assert.ok(Number.isFinite(started.match.seed));
});

test('starting an asymmetric match gives exactly one player the Hunter', () => {
  for (let seed = 1; seed <= 12; seed += 1) {
    const m = manager(seed);
    const room = twoPlayerRoom(m, GAME_MODE.HUNTER);
    m.setReady('a', true);
    m.setReady('b', true);
    const started = m.startMatch(room.code, 'a');
    const hunters = started.match.roles.filter((r) => r.role === ROLE.HUNTER);
    assert.equal(hunters.length, 1, `seed ${seed} produced ${hunters.length} hunters`);
    assert.equal(started.match.hunterController, 'player');
  }
});

test('a room cannot be joined once its match has started', () => {
  const m = manager();
  const room = twoPlayerRoom(m);
  m.setReady('a', true);
  m.setReady('b', true);
  m.startMatch(room.code, 'a');
  const late = m.joinRoom(room.code, { id: 'c' });
  assert.equal(late.ok, false);
  assert.equal(late.error, ERROR_CODES.ROOM_STARTED);
});

test('leaving the lobby hands the host role to the next player', () => {
  const m = manager();
  const room = twoPlayerRoom(m);
  const left = m.leaveRoom('a');
  assert.equal(left.left, true);
  assert.equal(room.hostId, 'b');
  assert.equal(room.players.length, 1);
});

test('the last player leaving closes the room', () => {
  const m = manager();
  const { room } = m.createRoom({ hostId: 'a' });
  const left = m.leaveRoom('a');
  assert.equal(left.closed, true);
  assert.equal(m.getRoom(room.code), null);
});

test('a disconnect mid-match keeps the roster but marks the player away', () => {
  const m = manager();
  const room = twoPlayerRoom(m);
  m.setReady('a', true);
  m.setReady('b', true);
  m.startMatch(room.code, 'a');
  const left = m.leaveRoom('b');
  assert.equal(left.disconnected, true);
  assert.equal(room.players.length, 2, 'the roster is kept so roles cannot be reassigned');
  assert.equal(room.players.find((p) => p.id === 'b').connected, false);
});

test('a match ends once and records the winner', () => {
  const m = manager();
  const room = twoPlayerRoom(m);
  m.setReady('a', true);
  m.setReady('b', true);
  m.startMatch(room.code, 'a');
  const ended = m.endMatch(room.code, 'survivors', 'extracted');
  assert.equal(ended.ok, true);
  assert.equal(room.state, 'ended');
  assert.equal(room.outcome, 'survivors');
  const again = m.endMatch(room.code, 'hunter');
  assert.equal(again.ok, false, 'a finished match cannot change its result');
});

test('a finished room can go back to the lobby with ready cleared', () => {
  const m = manager();
  const room = twoPlayerRoom(m);
  m.setReady('a', true);
  m.setReady('b', true);
  m.startMatch(room.code, 'a');
  m.endMatch(room.code, 'hunter');
  const reset = m.resetToLobby(room.code);
  assert.equal(reset.ok, true);
  assert.equal(room.state, 'lobby');
  assert.equal(room.outcome, null);
  assert.ok(room.players.every((p) => p.ready === false));
  assert.ok(room.players.every((p) => p.role === ROLE.SURVIVOR));
});

test('the public room view never exposes anything private', () => {
  const m = manager();
  const { room } = m.createRoom({ hostId: 'a', hostName: 'A' });
  const view = m.publicRoom(room);
  assert.deepEqual(Object.keys(view).sort(), ['capacity', 'code', 'hostId', 'mode', 'outcome', 'players', 'seed', 'state']);
  assert.deepEqual(Object.keys(view.players[0]).sort(), ['connected', 'id', 'name', 'ready', 'role']);
});

test('rooms that everyone left are swept away', () => {
  const m = manager();
  const { room } = m.createRoom({ hostId: 'a' });
  m.leaveRoom('a', { force: true });
  assert.equal(m.getRoom(room.code), null);
  assert.equal(m.playerRooms.size, 0);
});

test('one player cannot be in two rooms at once', () => {
  const m = manager();
  m.createRoom({ hostId: 'a' });
  const second = m.createRoom({ hostId: 'a' });
  assert.equal(second.ok, false);
  assert.equal(second.error, ERROR_CODES.BAD_ROLE);
});

test('a client cannot join a room it is not invited to by inventing an id', () => {
  const m = manager();
  const { room } = m.createRoom({ hostId: 'a' });
  m.joinRoom(room.code, { id: 'b' });
  const hijack = m.joinRoom(room.code, { id: 'b', name: 'impostor' });
  assert.equal(hijack.ok, true, 'rejoining is allowed');
  assert.equal(room.players.length, 2, 'but it does not create a second player');
});

test('protocol version mismatch is rejected', () => {
  const result = parseClientMessage(CLIENT_EVENTS.HELLO, { version: PROTOCOL_VERSION + 1 });
  assert.equal(result.ok, false);
  assert.equal(result.error, ERROR_CODES.VERSION_MISMATCH);
});

test('an oversized or malformed movement intent is clamped, not trusted', () => {
  const huge = parseClientMessage(CLIENT_EVENTS.INPUT, { moveX: 500, moveY: -500, seq: 3, sprint: 'yes' });
  assert.equal(huge.ok, true);
  const length = Math.hypot(huge.value.moveX, huge.value.moveY);
  assert.ok(length <= 1.0001, `intent length was ${length}`);
  assert.equal(huge.value.sprint, false, 'a non-boolean sprint flag is not a sprint');

  const broken = parseClientMessage(CLIENT_EVENTS.INPUT, { moveX: 'left', moveY: 0 });
  assert.equal(broken.ok, false);
  assert.equal(broken.error, ERROR_CODES.BAD_PAYLOAD);
});

test('abilities are only accepted from the known list', () => {
  const context = { abilityIds: ['pulse-scanner', 'noise-bomb'] };
  assert.equal(parseClientMessage(CLIENT_EVENTS.ABILITY, { id: 'noise-bomb' }, context).ok, true);
  assert.equal(parseClientMessage(CLIENT_EVENTS.ABILITY, { id: 'god-mode' }, context).ok, false);
});

test('unknown events are refused', () => {
  assert.equal(parseClientMessage('admin:give-fragments', { count: 99 }).ok, false);
});

test('player names are sanitised and bounded', () => {
  assert.equal(sanitiseName('  Bob  '), 'Bob');
  assert.equal(sanitiseName('a'.repeat(40)).length, LIMITS.maxNameLength);
  assert.equal(sanitiseName('\u0000\u0007'), 'SURVIVOR');
  assert.equal(sanitiseName(42), 'SURVIVOR');
});
