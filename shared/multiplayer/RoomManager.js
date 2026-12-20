// Phase 9: rooms, roles and match lifecycle.
//
// Pure and synchronous: no sockets, no timers, no I/O. The server calls these
// methods from its socket handlers, and the tests call the same methods with a
// fixed clock and a seeded RNG, which is why room rules can be proven without
// opening a port.
//
// A room is always in exactly one state: 'lobby', 'playing' or 'ended'.

import { GAME_MODE, LIMITS, ROOM_CODE_ALPHABET, ERROR_CODES } from './protocol.js';

const ok = (value) => ({ ok: true, ...value });
const fail = (error) => ({ ok: false, error });

/** Roles a player can hold in a match. */
export const ROLE = {
  SURVIVOR: 'survivor',
  HUNTER: 'hunter',
};

export class RoomManager {
  /**
   * @param {object} [options]
   * @param {() => number} [options.rng] seeded RNG, for reproducible role draws
   * @param {() => number} [options.now] clock in milliseconds
   * @param {() => string} [options.idFactory] unique id source
   * @param {number} [options.maxRooms]
   */
  constructor(options = {}) {
    this.rng = options.rng ?? Math.random;
    this.now = options.now ?? (() => Date.now());
    this.maxRooms = options.maxRooms ?? LIMITS.maxRooms;
    let counter = 0;
    this.idFactory = options.idFactory ?? (() => `room-${++counter}`);
    this.rooms = new Map(); // code -> room
    this.playerRooms = new Map(); // playerId -> code
  }

  get size() {
    return this.rooms.size;
  }

  /** A room code that is not in use. */
  generateCode() {
    for (let attempt = 0; attempt < 500; attempt += 1) {
      let code = '';
      for (let i = 0; i < LIMITS.roomCodeLength; i += 1) {
        code += ROOM_CODE_ALPHABET[Math.floor(this.rng() * ROOM_CODE_ALPHABET.length) % ROOM_CODE_ALPHABET.length];
      }
      if (!this.rooms.has(code)) return code;
    }
    // Fall back to a deterministic scan so this can never spin forever.
    for (let i = 0; i < 1000; i += 1) {
      const code = `R${String(i).padStart(LIMITS.roomCodeLength - 1, '0')}`;
      if (!this.rooms.has(code)) return code;
    }
    return null;
  }

  /**
   * @param {{ hostId: string, mode?: string, capacity?: number, name?: string, hostName?: string }} options
   */
  createRoom(options = {}) {
    const hostId = options.hostId;
    if (typeof hostId !== 'string' || hostId.length === 0) return fail(ERROR_CODES.BAD_PAYLOAD);
    if (this.rooms.size >= this.maxRooms) return fail(ERROR_CODES.SERVER_FULL);
    if (this.playerRooms.has(hostId)) return fail(ERROR_CODES.BAD_ROLE);

    const code = this.generateCode();
    if (!code) return fail(ERROR_CODES.SERVER_FULL);

    const mode = options.mode === GAME_MODE.HUNTER ? GAME_MODE.HUNTER : GAME_MODE.COOP;
    const capacity = Math.max(LIMITS.minPlayersPerRoom, Math.min(LIMITS.maxPlayersPerRoom, options.capacity ?? LIMITS.maxPlayersPerRoom));

    const room = {
      id: this.idFactory(),
      code,
      mode,
      capacity,
      hostId,
      state: 'lobby',
      seed: null,
      createdAt: this.now(),
      startedAt: null,
      endedAt: null,
      outcome: null,
      players: [
        {
          id: hostId,
          name: options.hostName ?? 'HOST',
          ready: false,
          role: mode === GAME_MODE.HUNTER ? ROLE.HUNTER : ROLE.SURVIVOR,
          connected: true,
        },
      ],
    };

    this.rooms.set(code, room);
    this.playerRooms.set(hostId, code);
    return ok({ room });
  }

  getRoom(code) {
    return this.rooms.get(code) ?? null;
  }

  roomFor(playerId) {
    const code = this.playerRooms.get(playerId);
    return code ? this.rooms.get(code) ?? null : null;
  }

  /** Adds a player to a lobby room. Rejoining a room you are already in is a no-op. */
  joinRoom(code, player = {}) {
    const room = this.rooms.get(code);
    if (!room) return fail(ERROR_CODES.ROOM_NOT_FOUND);
    if (typeof player.id !== 'string' || player.id.length === 0) return fail(ERROR_CODES.BAD_PAYLOAD);
    if (room.state !== 'lobby') return fail(ERROR_CODES.ROOM_STARTED);
    if (room.players.length >= room.capacity && !room.players.some((p) => p.id === player.id)) {
      return fail(ERROR_CODES.ROOM_FULL);
    }
    if (this.playerRooms.has(player.id) && this.playerRooms.get(player.id) !== code) {
      return fail(ERROR_CODES.BAD_ROLE);
    }

    let entry = room.players.find((p) => p.id === player.id);
    if (entry) {
      entry.connected = true;
      entry.name = player.name ?? entry.name;
    } else {
      entry = {
        id: player.id,
        name: player.name ?? 'SURVIVOR',
        ready: false,
        role: ROLE.SURVIVOR,
        connected: true,
      };
      room.players.push(entry);
    }
    this.playerRooms.set(player.id, code);
    return ok({ room, player: entry });
  }

  /**
   * Removes a player. In a lobby the host passes to the next player; in a match
   * the player is marked disconnected and stays in the roster so their role
   * cannot be handed to someone else mid-match.
   */
  leaveRoom(playerId, options = {}) {
    const room = this.roomFor(playerId);
    if (!room) return fail(ERROR_CODES.NOT_IN_ROOM);

    const index = room.players.findIndex((p) => p.id === playerId);
    if (index === -1) {
      this.playerRooms.delete(playerId);
      return fail(ERROR_CODES.NOT_IN_ROOM);
    }

    if (room.state === 'playing' && !options.force) {
      room.players[index].connected = false;
      this.playerRooms.delete(playerId);
      return ok({ room, left: false, disconnected: true });
    }

    room.players.splice(index, 1);
    this.playerRooms.delete(playerId);

    if (room.players.length === 0) {
      this.rooms.delete(room.code);
      return ok({ room: null, left: true, closed: true });
    }
    if (room.hostId === playerId) {
      room.hostId = room.players[0].id;
      room.players[0].ready = false;
    }
    return ok({ room, left: true, closed: false });
  }

  setReady(playerId, ready) {
    const room = this.roomFor(playerId);
    if (!room) return fail(ERROR_CODES.NOT_IN_ROOM);
    if (room.state !== 'lobby') return fail(ERROR_CODES.ROOM_STARTED);
    const player = room.players.find((p) => p.id === playerId);
    if (!player) return fail(ERROR_CODES.NOT_IN_ROOM);
    player.ready = ready === true;
    return ok({ room, player });
  }

  /** Whether this room could start right now, and why not if it could not. */
  canStart(code, requesterId) {
    const room = this.rooms.get(code);
    if (!room) return fail(ERROR_CODES.ROOM_NOT_FOUND);
    if (room.state !== 'lobby') return fail(ERROR_CODES.ROOM_STARTED);
    if (requesterId && room.hostId !== requesterId) return fail(ERROR_CODES.NOT_HOST);
    const connected = room.players.filter((p) => p.connected);
    if (connected.length < LIMITS.minPlayersPerRoom) return fail(ERROR_CODES.NOT_ENOUGH_PLAYERS);
    if (!connected.every((p) => p.ready)) return fail(ERROR_CODES.NOT_READY);
    return ok({ room });
  }

  /**
   * Starts a match: draws roles, picks the seed and locks the room.
   * @param {string} code
   * @param {string} requesterId
   * @param {{ seed?: number }} [options]
   */
  startMatch(code, requesterId, options = {}) {
    const check = this.canStart(code, requesterId);
    if (!check.ok) return check;
    const room = check.room;

    const connected = room.players.filter((p) => p.connected);
    const seed = Number.isFinite(options.seed) ? options.seed : Math.floor(this.rng() * 2 ** 31);

    // Roles: co-op is all survivors with a server AI Hunter; asymmetric hands
    // the Hunter to exactly one player, drawn at random.
    if (room.mode === GAME_MODE.HUNTER) {
      const hunterIndex = Math.floor(this.rng() * connected.length) % connected.length;
      connected.forEach((player, index) => {
        player.role = index === hunterIndex ? ROLE.HUNTER : ROLE.SURVIVOR;
      });
    } else {
      for (const player of connected) player.role = ROLE.SURVIVOR;
    }

    room.state = 'playing';
    room.seed = seed;
    room.startedAt = this.now();
    room.outcome = null;

    return ok({
      room,
      match: {
        seed,
        mode: room.mode,
        roles: connected.map((p) => ({ id: p.id, role: p.role, name: p.name })),
        hunterController: room.mode === GAME_MODE.HUNTER ? 'player' : 'server',
      },
    });
  }

  /** Ends a match. Only a playing room can end, and only once. */
  endMatch(code, outcome, reason = null) {
    const room = this.rooms.get(code);
    if (!room) return fail(ERROR_CODES.ROOM_NOT_FOUND);
    if (room.state !== 'playing') return fail(ERROR_CODES.ROOM_STARTED);
    room.state = 'ended';
    room.endedAt = this.now();
    room.outcome = outcome === 'survivors' ? 'survivors' : 'hunter';
    room.endReason = reason;
    for (const player of room.players) player.ready = false;
    return ok({ room });
  }

  /** Returns the room to the lobby so the same group can play again. */
  resetToLobby(code) {
    const room = this.rooms.get(code);
    if (!room) return fail(ERROR_CODES.ROOM_NOT_FOUND);
    if (room.state === 'playing') return fail(ERROR_CODES.ROOM_STARTED);
    room.state = 'lobby';
    room.outcome = null;
    room.seed = null;
    room.startedAt = null;
    room.endedAt = null;
    room.endReason = null;
    for (const player of room.players) {
      player.role = ROLE.SURVIVOR;
      player.ready = false;
    }
    room.players = room.players.filter((p) => p.connected);
    return ok({ room });
  }

  /** What a client is allowed to see about a room. Never leaks socket ids of others. */
  publicRoom(room) {
    if (!room) return null;
    return {
      code: room.code,
      mode: room.mode,
      capacity: room.capacity,
      hostId: room.hostId,
      state: room.state,
      seed: room.seed,
      outcome: room.outcome,
      players: room.players.map((p) => ({
        id: p.id,
        name: p.name,
        ready: p.ready,
        role: p.role,
        connected: p.connected,
      })),
    };
  }

  /** Drops rooms that have been empty or ended for longer than the grace period. */
  sweep(maxEndedAgeMs = 10 * 60 * 1000) {
    const now = this.now();
    let removed = 0;
    for (const [code, room] of this.rooms) {
      const empty = room.players.filter((p) => p.connected).length === 0;
      const staleEnded = room.state === 'ended' && room.endedAt !== null && now - room.endedAt > maxEndedAgeMs;
      if (empty || staleEnded) {
        for (const player of room.players) this.playerRooms.delete(player.id);
        this.rooms.delete(code);
        removed += 1;
      }
    }
    return removed;
  }
}
