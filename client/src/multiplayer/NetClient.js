// Phase 9: the client's only door to the network.
//
// One Socket.IO connection, one place that knows the event names, one place
// that decides what the rest of the game is told. Scenes subscribe to
// snapshots, events and room state; they never touch the socket.
//
// The server is authoritative. Nothing here invents a position, a fragment
// count or a result: the client sends intents and renders what comes back.

import { io } from 'socket.io-client';
import {
  CLIENT_EVENTS,
  SERVER_EVENTS,
  PROTOCOL_VERSION,
  LIMITS,
} from '../../../shared/multiplayer/protocol.js';

export const CONNECTION_STATE = {
  IDLE: 'idle',
  CONNECTING: 'connecting',
  CONNECTED: 'connected',
  FAILED: 'failed',
  CLOSED: 'closed',
};

const DEFAULT_URL = () => {
  // In development the server runs next to the Vite dev server on 8787; in
  // production the frontend reads the URL it was built with.
  if (typeof import.meta !== 'undefined' && import.meta.env?.VITE_SERVER_URL) return import.meta.env.VITE_SERVER_URL;
  if (typeof window !== 'undefined' && window.__DEAD_AIR_SERVER__) return window.__DEAD_AIR_SERVER__;
  if (typeof window !== 'undefined' && window.location?.port === '5173') return 'http://127.0.0.1:8787';
  return typeof window !== 'undefined' ? window.location.origin : 'http://127.0.0.1:8787';
};

export class NetClient {
  constructor(options = {}) {
    this.url = options.url ?? DEFAULT_URL();
    this.name = options.name ?? 'SURVIVOR';
    this.socket = null;
    this.state = CONNECTION_STATE.IDLE;
    this.playerId = null;
    this.room = null;
    this.match = null;
    this.lastSnapshot = null;
    this.lastError = null;
    this.listeners = new Map();
    this.inputSeq = 0;
    this.latencyMs = null;
  }

  on(event, handler) {
    if (!this.listeners.has(event)) this.listeners.set(event, new Set());
    this.listeners.get(event).add(handler);
    return () => this.listeners.get(event)?.delete(handler);
  }

  emitLocal(event, payload) {
    for (const handler of this.listeners.get(event) ?? []) {
      try {
        handler(payload);
      } catch {
        /* a broken listener must not break networking */
      }
    }
  }

  connect(name = this.name) {
    if (this.socket) return this;
    this.name = name;
    this.setState(CONNECTION_STATE.CONNECTING);
    this.socket = io(this.url, {
      transports: ['websocket', 'polling'],
      reconnection: true,
      reconnectionAttempts: 5,
      reconnectionDelay: 500,
      timeout: 8000,
    });

    this.socket.on('connect', () => {
      this.playerId = this.socket.id;
      this.setState(CONNECTION_STATE.CONNECTED);
      this.socket.emit(CLIENT_EVENTS.HELLO, { version: PROTOCOL_VERSION, name: this.name });
    });
    this.socket.on(SERVER_EVENTS.WELCOME, (payload) => {
      this.playerId = payload.playerId ?? this.socket.id;
      this.emitLocal('welcome', payload);
    });
    this.socket.on(SERVER_EVENTS.ROOM_STATE, (room) => {
      this.room = room;
      this.emitLocal('room', room);
    });
    this.socket.on(SERVER_EVENTS.MATCH_START, (match) => {
      this.match = match;
      this.emitLocal('match-start', match);
    });
    this.socket.on(SERVER_EVENTS.SNAPSHOT, (snapshot) => {
      this.lastSnapshot = snapshot;
      this.emitLocal('snapshot', snapshot);
    });
    this.socket.on(SERVER_EVENTS.MATCH_EVENT, (events) => this.emitLocal('events', events));
    this.socket.on(SERVER_EVENTS.ABILITY_STATE, (slots) => {
      this.abilitySlots = slots;
      this.emitLocal('abilities', slots);
    });
    this.socket.on(SERVER_EVENTS.MATCH_END, (result) => this.emitLocal('match-end', result));
    this.socket.on(SERVER_EVENTS.ERROR, (error) => {
      this.lastError = error;
      this.emitLocal('error', error);
    });
    this.socket.on(SERVER_EVENTS.PONG, (payload) => {
      if (payload?.t) this.latencyMs = Date.now() - payload.t;
      this.emitLocal('pong', payload);
    });
    this.socket.on('disconnect', (reason) => {
      this.setState(reason === 'io client disconnect' ? CONNECTION_STATE.CLOSED : CONNECTION_STATE.FAILED);
      this.emitLocal('disconnect', { reason });
    });
    this.socket.on('connect_error', (error) => {
      this.setState(CONNECTION_STATE.FAILED);
      this.emitLocal('connect-error', { message: String(error?.message ?? error) });
    });
    return this;
  }

  setState(state) {
    if (this.state === state) return;
    this.state = state;
    this.emitLocal('state', state);
  }

  get connected() {
    return this.state === CONNECTION_STATE.CONNECTED && Boolean(this.socket?.connected);
  }

  // ------------------------------------------------------------ requests

  createRoom(mode = 'coop', capacity = LIMITS.maxPlayersPerRoom) {
    this.socket?.emit(CLIENT_EVENTS.ROOM_CREATE, { mode, capacity, name: this.name });
  }

  joinRoom(code) {
    this.socket?.emit(CLIENT_EVENTS.ROOM_JOIN, { code: String(code ?? '').toUpperCase(), name: this.name });
  }

  leaveRoom() {
    this.socket?.emit(CLIENT_EVENTS.ROOM_LEAVE, {});
    this.room = null;
    this.match = null;
  }

  setReady(ready) {
    this.socket?.emit(CLIENT_EVENTS.ROOM_READY, { ready: ready === true });
  }

  startMatch() {
    this.socket?.emit(CLIENT_EVENTS.MATCH_START, {});
  }

  /** Movement intent. The server decides what it means. */
  sendInput(intent) {
    if (!this.connected || !this.match) return;
    this.inputSeq += 1;
    this.socket.emit(CLIENT_EVENTS.INPUT, {
      seq: this.inputSeq,
      moveX: intent.moveX ?? 0,
      moveY: intent.moveY ?? 0,
      sprint: intent.sprint === true,
    });
  }

  /** The Hunter player's intent, sent on its own channel. */
  sendHunterInput(intent) {
    if (!this.connected || !this.match) return;
    this.inputSeq += 1;
    this.socket.emit(CLIENT_EVENTS.HUNTER_INPUT, {
      seq: this.inputSeq,
      moveX: intent.moveX ?? 0,
      moveY: intent.moveY ?? 0,
    });
  }

  interact(targetId) {
    if (!this.connected || !this.match) return;
    this.socket.emit(CLIENT_EVENTS.INTERACT, { targetId });
  }

  useAbility(id) {
    if (!this.connected || !this.match) return;
    this.socket.emit(CLIENT_EVENTS.ABILITY, { id });
  }

  ping() {
    this.socket?.emit(CLIENT_EVENTS.PING, { t: Date.now() });
  }

  disconnect() {
    this.socket?.disconnect();
    this.socket = null;
    this.setState(CONNECTION_STATE.CLOSED);
  }

  /** The role the server gave this client in the current match. */
  get myRole() {
    const entry = this.match?.roles?.find((r) => r.id === this.playerId);
    return entry?.role ?? null;
  }
}

/** One shared client for the whole app; scenes subscribe and unsubscribe. */
export const netClient = new NetClient();
