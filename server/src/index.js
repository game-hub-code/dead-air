// Phase 9: the DEAD AIR multiplayer server.
//
// Express serves a health check; Socket.IO carries the game. The server owns
// every piece of match state: it validates each client message, runs the
// authoritative simulation on a fixed tick, and broadcasts compact snapshots.
// Clients send intents and requests only.
//
// Configuration comes from environment variables (see .env.example); nothing
// secret is ever sent to a client.

import http from 'node:http';
import express from 'express';
import cors from 'cors';
import { Server } from 'socket.io';

import { RoomManager, ROLE } from '../../shared/multiplayer/RoomManager.js';
import { MatchSim, ABILITY } from '../../shared/multiplayer/MatchSim.js';
import {
  CLIENT_EVENTS,
  SERVER_EVENTS,
  PROTOCOL_VERSION,
  LIMITS,
  ERROR_CODES,
  GAME_MODE,
  parseClientMessage,
  byteSize,
} from '../../shared/multiplayer/protocol.js';

const PORT = Number(process.env.PORT ?? 8787);
const ALLOWED_ORIGINS = (process.env.ALLOWED_ORIGINS ?? '*')
  .split(',')
  .map((origin) => origin.trim())
  .filter(Boolean);
const MAX_ROOMS = Number(process.env.MAX_ROOMS ?? LIMITS.maxRooms);
const TICK_HZ = Number(process.env.TICK_HZ ?? LIMITS.tickHz);
const SNAPSHOT_HZ = Number(process.env.SNAPSHOT_HZ ?? LIMITS.snapshotHz);
const LOG_LEVEL = process.env.LOG_LEVEL ?? 'info';

const log = (level, message, extra = {}) => {
  if (LOG_LEVEL === 'silent') return;
  const line = JSON.stringify({ at: new Date().toISOString(), level, message, ...extra });
  if (level === 'error') console.error(line);
  else console.log(line);
};

const app = express();
app.disable('x-powered-by');
app.use(cors({ origin: ALLOWED_ORIGINS.includes('*') ? true : ALLOWED_ORIGINS, credentials: false }));
app.use(express.json({ limit: '16kb' }));

const startedAt = Date.now();
app.get('/health', (_req, res) => {
  res.json({
    ok: true,
    service: 'dead-air-server',
    protocol: PROTOCOL_VERSION,
    uptimeSeconds: Math.round((Date.now() - startedAt) / 1000),
    rooms: rooms.size,
    matches: matches.size,
    players: sessions.size,
    tickHz: TICK_HZ,
    snapshotHz: SNAPSHOT_HZ,
  });
});

if (process.env.DEBUG_ROOMS === '1') {
  app.get('/debug/rooms', (_req, res) => {
    res.json([...rooms.rooms.values()].map((room) => rooms.publicRoom(room)));
  });
}

app.get('/', (_req, res) => {
  res.type('text/plain').send('DEAD AIR multiplayer server. GET /health for status.');
});

const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: ALLOWED_ORIGINS.includes('*') ? true : ALLOWED_ORIGINS },
  // Nothing a client sends may be larger than this; Socket.IO drops the rest.
  maxHttpBufferSize: LIMITS.maxPayloadBytes,
  pingInterval: 10_000,
  pingTimeout: 20_000,
  serveClient: false,
});

const rooms = new RoomManager({ maxRooms: MAX_ROOMS });
/** socket.id -> session */
const sessions = new Map();
/** room code -> { sim, timer, snapshotTimer } */
const matches = new Map();

const ABILITY_IDS = Object.values(ABILITY);

const sendError = (socket, code, message) => {
  socket.emit(SERVER_EVENTS.ERROR, { code, message });
};

/** Simple per-socket rate limiter: N messages per second, with a small burst. */
const allowMessage = (session, weight = 1) => {
  const now = Date.now();
  if (now - session.windowStart > LIMITS.burstWindowMs) {
    session.windowStart = now;
    session.windowCount = 0;
  }
  session.windowCount += weight;
  return session.windowCount <= LIMITS.maxMessageBurst;
};

const broadcastRoom = (code) => {
  const room = rooms.getRoom(code);
  if (!room) return;
  const view = rooms.publicRoom(room);
  for (const player of room.players) {
    // A player who left is kept in the roster (so roles cannot be reassigned)
    // but must not keep receiving that room's state.
    if (!player.connected) continue;
    io.to(player.id).emit(SERVER_EVENTS.ROOM_STATE, view);
  }
};

const stopMatch = (code) => {
  const entry = matches.get(code);
  if (!entry) return;
  clearInterval(entry.timer);
  clearInterval(entry.snapshotTimer);
  matches.delete(code);
};

/**
 * A room nobody is connected to cannot keep simulating. Drop the room and stop
 * its loop, so an abandoned match does not burn a tick forever or show up as a
 * live match on /health.
 */
const reapAbandoned = () => {
  const removed = rooms.sweep();
  for (const code of [...matches.keys()]) {
    const room = rooms.getRoom(code);
    if (!room) stopMatch(code);
  }
  return removed;
};

const endMatch = (code, outcome, reason) => {
  const entry = matches.get(code);
  const room = rooms.getRoom(code);
  if (!entry || !room) return;
  const ended = rooms.endMatch(code, outcome.winner === 'survivors' ? 'survivors' : 'hunter', outcome.reason);
  const payload = {
    outcome: outcome.winner,
    reason: outcome.reason,
    seed: room.seed,
    stats: entry.sim.snapshot().objectives,
  };
  for (const player of room.players) io.to(player.id).emit(SERVER_EVENTS.MATCH_END, payload);
  broadcastRoom(code);
  stopMatch(code);
  log('info', 'match ended', { code, winner: outcome.winner, reason: outcome.reason });
  return ended;
};

const startMatch = (code) => {
  const room = rooms.getRoom(code);
  if (!room) return;
  let sim;
  try {
    sim = new MatchSim({
      seed: room.seed,
      mode: room.mode,
      players: room.players.filter((p) => p.connected).map((p) => ({ id: p.id, role: p.role, name: p.name })),
    });
  } catch (error) {
    log('error', 'match could not start', { code, error: String(error) });
    rooms.resetToLobby(code);
    broadcastRoom(code);
    for (const player of room.players) sendError(io.to(player.id), ERROR_CODES.INTERNAL, 'The facility could not be generated.');
    return;
  }

  const entry = { sim, timer: null, snapshotTimer: null, snapshotAccumulator: 0 };
  const dt = 1 / TICK_HZ;
  entry.timer = setInterval(() => {
    const outcome = sim.step(dt);
    const events = sim.drainEvents();
    if (events.length > 0) {
      for (const player of room.players) io.to(player.id).emit(SERVER_EVENTS.MATCH_EVENT, events);
    }
    if (outcome) endMatch(code, outcome);
  }, 1000 / TICK_HZ);

  entry.snapshotTimer = setInterval(() => {
    const snapshot = sim.snapshot();
    for (const player of room.players) {
      io.to(player.id).emit(SERVER_EVENTS.SNAPSHOT, snapshot);
      const abilities = entry.sim.abilityState(player.id);
      if (abilities) io.to(player.id).emit(SERVER_EVENTS.ABILITY_STATE, abilities);
    }
  }, 1000 / SNAPSHOT_HZ);

  matches.set(code, entry);

  const payload = {
    seed: room.seed,
    mode: room.mode,
    tickHz: TICK_HZ,
    snapshotHz: SNAPSHOT_HZ,
    roles: room.players.filter((p) => p.connected).map((p) => ({ id: p.id, role: p.role, name: p.name })),
    // The map is reproducible from the seed; the server also sends the
    // objective layout so every client is guaranteed the same placement.
    plan: {
      interactables: sim.plan.interactables.map((o) => ({ id: o.id, type: o.type, tile: o.tile, pixel: o.pixel })),
      doors: sim.plan.doors.map((d) => ({ id: d.id, type: d.type, tiles: d.tiles, pixel: d.pixel, rule: d.rule })),
      requiredFragments: sim.plan.requiredFragments,
      startPixel: sim.facility.startPixel,
    },
    facility: {
      seed: sim.seed,
      widthTiles: sim.facility.config.widthTiles,
      heightTiles: sim.facility.config.heightTiles,
      tileSize: sim.tileSize,
      startPixel: sim.facility.startPixel,
    },
  };
  for (const player of room.players) io.to(player.id).emit(SERVER_EVENTS.MATCH_START, payload);
  broadcastRoom(code);
  log('info', 'match started', { code, mode: room.mode, seed: room.seed, players: payload.roles.length });
};

io.on('connection', (socket) => {
  const session = {
    id: socket.id,
    name: 'SURVIVOR',
    hello: false,
    windowStart: Date.now(),
    windowCount: 0,
  };
  sessions.set(socket.id, session);
  socket.emit(SERVER_EVENTS.WELCOME, {
    protocol: PROTOCOL_VERSION,
    playerId: socket.id,
    tickHz: TICK_HZ,
    snapshotHz: SNAPSHOT_HZ,
    limits: { maxPlayersPerRoom: LIMITS.maxPlayersPerRoom, minPlayersPerRoom: LIMITS.minPlayersPerRoom },
  });
  log('info', 'socket connected', { id: socket.id, players: sessions.size });
  if (process.env.LOG_EVENTS === '1') socket.onAny((event) => log('info', 'recv', { event, id: socket.id }));

  const guarded = (event, handler) => {
    socket.on(event, (raw) => {
      if (!allowMessage(session)) {
        sendError(socket, ERROR_CODES.RATE_LIMITED, 'Slow down.');
        return;
      }
      const parsed = parseClientMessage(event, raw, { abilityIds: ABILITY_IDS });
      if (!parsed.ok) {
        sendError(socket, parsed.error, 'That message was not valid.');
        return;
      }
      try {
        handler(parsed.value);
      } catch (error) {
        log('error', 'handler failed', { event, error: String(error) });
        sendError(socket, ERROR_CODES.INTERNAL, 'Server error.');
      }
    });
  };

  guarded(CLIENT_EVENTS.HELLO, (payload) => {
    // The welcome is sent once, on connect. A second welcome here would let a
    // client loop hello/welcome forever.
    session.hello = true;
    session.name = payload.name;
  });

  guarded(CLIENT_EVENTS.ROOM_CREATE, (payload) => {
    const created = rooms.createRoom({
      hostId: socket.id,
      mode: payload.mode,
      capacity: payload.capacity,
      hostName: payload.name || session.name,
    });
    if (!created.ok) {
      sendError(socket, created.error, 'Could not create a room.');
      return;
    }
    socket.join(created.room.code);
    broadcastRoom(created.room.code);
    log('info', 'room created', { code: created.room.code, mode: created.room.mode, host: socket.id });
  });

  guarded(CLIENT_EVENTS.ROOM_JOIN, (payload) => {
    const joined = rooms.joinRoom(payload.code, { id: socket.id, name: payload.name || session.name });
    if (!joined.ok) {
      sendError(socket, joined.error, 'Could not join that room.');
      return;
    }
    socket.join(payload.code);
    broadcastRoom(payload.code);
    log('info', 'room joined', { code: payload.code, player: socket.id });
  });

  guarded(CLIENT_EVENTS.ROOM_LEAVE, () => {
    const room = rooms.roomFor(socket.id);
    if (!room) return;
    const code = room.code;
    const result = rooms.leaveRoom(socket.id);
    const entry = matches.get(code);
    if (entry) entry.sim.disconnect(socket.id);
    socket.leave(code);
    broadcastRoom(code);
    if (result.closed) stopMatch(code);
    else reapAbandoned();
  });

  guarded(CLIENT_EVENTS.ROOM_READY, (payload) => {
    const room = rooms.roomFor(socket.id);
    if (!room) {
      sendError(socket, ERROR_CODES.NOT_IN_ROOM, 'You are not in a room.');
      return;
    }
    const result = rooms.setReady(socket.id, payload.ready);
    log('info', 'ready', { id: socket.id, ready: payload.ready, ok: result.ok, room: room.players.map((p) => `${p.name}:${p.ready}`) });
    if (!result.ok) {
      sendError(socket, result.error, 'Could not change ready state.');
      return;
    }
    broadcastRoom(room.code);
  });

  guarded(CLIENT_EVENTS.MATCH_START, () => {
    const room = rooms.roomFor(socket.id);
    if (!room) {
      sendError(socket, ERROR_CODES.NOT_IN_ROOM, 'You are not in a room.');
      return;
    }
    const started = rooms.startMatch(room.code, socket.id);
    if (!started.ok) {
      log('info', 'start refused', {
        code: room.code,
        error: started.error,
        host: room.hostId,
        requester: socket.id,
        players: room.players.map((p) => ({ name: p.name, ready: p.ready, connected: p.connected })),
      });
      sendError(socket, started.error, 'The match cannot start yet.');
      return;
    }
    startMatch(room.code);
  });

  guarded(CLIENT_EVENTS.INPUT, (intent) => {
    const room = rooms.roomFor(socket.id);
    if (!room) return;
    const entry = matches.get(room.code);
    if (!entry) return;
    const accepted = entry.sim.setIntent(socket.id, intent);
    if (!accepted) log('info', 'input rejected', { id: socket.id, code: room.code, players: [...entry.sim.players.keys()] });
  });

  guarded(CLIENT_EVENTS.HUNTER_INPUT, (intent) => {
    const room = rooms.roomFor(socket.id);
    if (!room || room.mode !== GAME_MODE.HUNTER) return;
    const entry = matches.get(room.code);
    if (!entry) return;
    // Only the assigned Hunter may steer the Hunter.
    if (entry.sim.hunter.hunterId !== socket.id) return;
    entry.sim.setIntent(socket.id, intent);
  });

  guarded(CLIENT_EVENTS.INTERACT, (payload) => {
    const room = rooms.roomFor(socket.id);
    if (!room) return;
    const entry = matches.get(room.code);
    if (!entry) return;
    const result = entry.sim.interact(socket.id, payload.targetId);
    if (!result.ok) {
      // A refused interaction is a client bug or an attempt; either way the
      // server state does not change.
      socket.emit(SERVER_EVENTS.ERROR, { code: 'interaction-refused', message: result.reason });
    }
  });

  guarded(CLIENT_EVENTS.ABILITY, (payload) => {
    const room = rooms.roomFor(socket.id);
    if (!room) return;
    const entry = matches.get(room.code);
    if (!entry) return;
    const result = entry.sim.useAbility(socket.id, payload.id);
    if (!result.ok) socket.emit(SERVER_EVENTS.ERROR, { code: 'ability-refused', message: result.reason });
  });

  guarded(CLIENT_EVENTS.PING, (payload) => {
    socket.emit(SERVER_EVENTS.PONG, { t: payload.t, serverTime: Date.now() });
  });

  socket.on('disconnect', (reason) => {
    const room = rooms.roomFor(socket.id);
    if (room) {
      const code = room.code;
      const entry = matches.get(code);
      if (entry) entry.sim.disconnect(socket.id);
      const result = rooms.leaveRoom(socket.id);
      broadcastRoom(code);
      if (result.closed) stopMatch(code);
      log('info', 'socket left room', { id: socket.id, code, reason });
    }
    sessions.delete(socket.id);
    log('info', 'socket disconnected', { id: socket.id, reason, players: sessions.size });
  });
});

// Housekeeping: drop empty and stale rooms, and never let the maps grow.
const sweeper = setInterval(() => {
  const removed = reapAbandoned();
  if (removed > 0) log('info', 'rooms swept', { removed });
}, 60_000);

const shutdown = (signal) => {
  log('info', 'shutting down', { signal });
  clearInterval(sweeper);
  for (const code of matches.keys()) stopMatch(code);
  io.close();
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 3000).unref();
};

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));

server.listen(PORT, () => {
  log('info', 'server listening', { port: PORT, origins: ALLOWED_ORIGINS, tickHz: TICK_HZ });
});

export { app, server, io, rooms, matches, sessions, byteSize, ROLE };
