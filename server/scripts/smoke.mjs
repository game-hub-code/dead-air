// Phase 9: an end-to-end smoke test against a real server and real sockets.
//
// Starts the server as a child process, connects two Socket.IO clients, drives
// a full co-op match, then proves the server refuses bad input. Prints a JSON
// summary so the result can be quoted in a report.
//
// Usage: node scripts/smoke.mjs [port]

import { spawn } from 'node:child_process';
import { io } from 'socket.io-client';

const PORT = Number(process.argv[2] ?? 8790);
const URL = `http://127.0.0.1:${PORT}`;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const results = [];
const check = (name, condition, detail = '') => {
  results.push({ name, ok: Boolean(condition), detail });
  if (!condition) console.error(`FAIL ${name} ${detail}`);
};

const server = spawn(process.execPath, ['src/index.js'], {
  env: { ...process.env, PORT: String(PORT), LOG_LEVEL: 'info', ALLOWED_ORIGINS: '*' },
  stdio: ['ignore', 'pipe', 'pipe'],
});
const serverLog = [];
server.stdout.on('data', (chunk) => serverLog.push(...String(chunk).trim().split('\n')));
server.stderr.on('data', (chunk) => serverLog.push(...String(chunk).trim().split('\n')));

const waitForHealth = async () => {
  for (let attempt = 0; attempt < 40; attempt += 1) {
    try {
      const response = await fetch(`${URL}/health`);
      if (response.ok) return await response.json();
    } catch {
      /* not up yet */
    }
    await sleep(150);
  }
  throw new Error('server did not become healthy');
};

const connect = async (name) => {
  const socket = io(URL, { transports: ['websocket'], reconnection: false, forceNew: true });
  const state = { socket, name, room: null, match: null, snapshots: [], events: [], errors: [], ended: null };
  socket.on('welcome', (payload) => {
    state.playerId = payload.playerId;
    state.protocol = payload.protocol;
  });
  socket.on('room:state', (room) => {
    state.room = room;
  });
  socket.on('match:start', (payload) => {
    state.match = payload;
  });
  socket.on('snapshot', (snapshot) => {
    state.snapshots.push(snapshot);
    if (state.snapshots.length > 40) state.snapshots.shift();
  });
  socket.on('match:event', (events) => state.events.push(...events));
  socket.on('match:end', (payload) => {
    state.ended = payload;
  });
  socket.on('error:message', (error) => state.errors.push(error));
  await new Promise((resolve, reject) => {
    socket.on('connect', () => {
      socket.emit('hello', { version: state.protocol ?? 1, name });
      resolve();
    });
    socket.on('connect_error', reject);
    setTimeout(() => reject(new Error('connect timeout')), 5000);
  });
  await sleep(120);
  return state;
};

const run = async () => {
  const health = await waitForHealth();
  check('health endpoint answers', health.ok === true, JSON.stringify(health));

  const a = await connect('Alice');
  const b = await connect('Bob');
  check('two clients connected with distinct ids', a.playerId !== b.playerId);

  a.socket.emit('room:create', { mode: 'coop', capacity: 4, name: 'Alice' });
  await sleep(250);
  const code = a.room?.code;
  check('room created with a valid code', /^[A-Z0-9]{6}$/.test(code ?? ''), String(code));

  b.socket.emit('room:join', { code, name: 'Bob' });
  await sleep(250);
  check('second player joined the same room', b.room?.players?.length === 2, JSON.stringify(b.room?.players?.map((p) => p.name)));
  check('both clients see the same roster', a.room?.players?.length === 2);

  // Starting before everyone is ready must be refused.
  a.socket.emit('match:start', {});
  await sleep(200);
  check('start is refused while players are not ready', a.errors.some((e) => e.code === 'not-ready'), JSON.stringify(a.errors));

  a.socket.emit('room:ready', { ready: true });
  b.socket.emit('room:ready', { ready: true });
  await sleep(200);
  a.socket.emit('match:start', {});
  await sleep(400);
  check('match started on the server seed', Number.isFinite(a.match?.seed), String(a.match?.seed));
  check('both clients received the same seed', a.match?.seed === b.match?.seed);
  check('both clients received the same objective layout',
    JSON.stringify(a.match?.plan?.interactables) === JSON.stringify(b.match?.plan?.interactables));
  check('co-op roles are all survivors', a.match?.roles?.every((r) => r.role === 'survivor'));

  // Movement: both players push right, snapshots must show the server moving them.
  const firstSnapshot = () => a.snapshots[a.snapshots.length - 1];
  const before = firstSnapshot();
  for (let i = 0; i < 20; i += 1) {
    a.socket.emit('input', { seq: i, moveX: 1, moveY: 0, sprint: false });
    b.socket.emit('input', { seq: i, moveX: -1, moveY: 0, sprint: false });
    await sleep(50);
  }
  const after = firstSnapshot();
  const findPlayer = (snapshot, id) => snapshot?.players?.find((p) => p[0] === id);
  const aBefore = findPlayer(before, a.playerId);
  const aAfter = findPlayer(after, a.playerId);
  check('server moved player A from validated input', aBefore && aAfter && aAfter[1] !== aBefore[1], `${aBefore?.[1]} -> ${aAfter?.[1]}`);
  check('server moved player B from validated input', (() => {
    const before2 = findPlayer(before, b.playerId);
    const after2 = findPlayer(after, b.playerId);
    return before2 && after2 && after2[1] !== before2[1];
  })());

  // A client that claims to be much faster is clamped by the server.
  const speedStart = findPlayer(firstSnapshot(), a.playerId);
  for (let i = 0; i < 10; i += 1) {
    a.socket.emit('input', { seq: 100 + i, moveX: 900, moveY: 900, sprint: true });
    await sleep(50);
  }
  const speedEnd = findPlayer(firstSnapshot(), a.playerId);
  const distance = Math.hypot(speedEnd[1] - speedStart[1], speedEnd[2] - speedStart[2]);
  check('a speed-hacked input cannot outrun the server cap', distance < 260, `moved ${Math.round(distance)}px in 0.5s`);

  // Collecting a fragment out of range is refused.
  const fragment = a.match.plan.interactables.find((o) => o.type === 'fragment');
  a.socket.emit('interact', { targetId: fragment.id });
  await sleep(250);
  check('an out-of-range interaction is refused', a.errors.some((e) => e.code === 'interaction-refused'), JSON.stringify(a.errors.slice(-2)));

  // Unknown abilities are refused.
  a.socket.emit('ability', { id: 'god-mode' });
  await sleep(200);
  check('an unknown ability is refused', a.errors.some((e) => e.code === 'bad-payload'), JSON.stringify(a.errors.slice(-2)));

  // Garbage payloads never reach the simulation.
  a.socket.emit('input', { moveX: 'teleport', moveY: null });
  a.socket.emit('room:join', { code: 'NOPE00' });
  await sleep(250);
  check('malformed payloads are rejected', a.errors.filter((e) => e.code === 'bad-payload').length >= 2, JSON.stringify(a.errors.slice(-3)));

  // Disconnect handling.
  b.socket.disconnect();
  await sleep(400);
  const afterDisconnect = a.room;
  const bob = afterDisconnect?.players?.find((p) => p.name === 'Bob');
  check('a disconnected player is marked away, not silently dropped', bob && bob.connected === false, JSON.stringify(bob));

  // ---- Phase 10 security checks, on fresh sockets so the match above is untouched.
  const c = await connect('Cara');
  const d = await connect('Dan');
  const e = await connect('Eve');

  c.socket.emit('room:create', { name: 'Cara', mode: 'coop', capacity: 2 });
  await sleep(250);
  const smallCode = c.room?.code;
  check('a room honours the requested capacity', c.room?.capacity === 2, JSON.stringify({ code: smallCode, capacity: c.room?.capacity }));
  d.socket.emit('room:join', { name: 'Dan', code: smallCode });
  await sleep(250);
  e.socket.emit('room:join', { name: 'Eve', code: smallCode });
  await sleep(300);
  check('a third player cannot join a full room', e.errors.some((err) => err.code === 'room-full') && e.room === null, JSON.stringify(e.errors.slice(-2)));

  // A client cannot hand itself a role or push state into the simulation.
  e.socket.emit('role:set', { role: 'hunter' });
  e.socket.emit('player:teleport', { x: 10, y: 10 });
  e.socket.emit('fragment:grant', { id: 'fragment-1' });
  await sleep(250);
  check('unknown events that try to change state are ignored', e.room === null && e.match === null, JSON.stringify({ room: e.room, match: Boolean(e.match) }));

  // Event spam is rate limited rather than simulated.
  const spamStart = Date.now();
  for (let i = 0; i < 300; i += 1) e.socket.emit('input', { seq: i, moveX: 1, moveY: 0, sprint: true });
  await sleep(500);
  const spamHealth = await (await fetch(`${URL}/health`)).json();
  check('event spam does not take the server down', spamHealth.ok === true && Date.now() - spamStart < 5000, JSON.stringify({ ms: Date.now() - spamStart }));
  check('event spam is answered with a rate-limit refusal', e.errors.some((err) => err.code === 'rate-limited') || e.socket.connected === false, JSON.stringify(e.errors.slice(-2)));

  // An oversized payload is refused by the transport or the validator.
  const beforeBig = e.errors.length;
  e.socket.emit('input', { seq: 1, moveX: 1, moveY: 0, note: 'x'.repeat(9000) });
  await sleep(400);
  check('an oversized payload is refused', e.errors.length > beforeBig || e.socket.connected === false, JSON.stringify(e.errors.slice(-2)));

  const finalHealth = await (await fetch(`${URL}/health`)).json();
  check('health reports the live match', finalHealth.matches === 1, JSON.stringify(finalHealth));

  a.socket.disconnect();
  await sleep(300);
  server.kill('SIGINT');
  await sleep(400);

  return {
    results,
    passed: results.filter((r) => r.ok).length,
    failed: results.filter((r) => !r.ok).length,
    serverLog: serverLog.slice(-14),
  };
};

run()
  .then((summary) => {
    console.log(JSON.stringify(summary, null, 2));
    process.exit(summary.failed === 0 ? 0 : 1);
  })
  .catch((error) => {
    console.error('SMOKE FAILED', error);
    console.error(serverLog.slice(-20).join('\n'));
    server.kill('SIGINT');
    process.exit(1);
  });
