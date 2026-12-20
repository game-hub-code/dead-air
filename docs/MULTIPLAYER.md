# DEAD AIR — Multiplayer (Phase 9)

Status: **implemented and verified locally**. Nothing is deployed; this file is
the deployment brief.

## Shape of the system

```
client/   Vite + Phaser 3. The game and the multiplayer screens.
          src/multiplayer/NetClient.js      one Socket.IO connection, one place
                                            that knows the events
          src/game/scenes/MultiplayerScene.js lobby + match view
shared/   Plain ES modules imported by BOTH sides, so there is one definition
          of the rules rather than two:
          shared/constants/movement.js      player and hunter speeds, sizes
          shared/multiplayer/protocol.js    event names, limits, validators
          shared/multiplayer/RoomManager.js rooms, roles, lifecycle
          shared/multiplayer/MatchSim.js    the authoritative simulation
server/   Node + Express + Socket.IO. Owns every match.
          src/index.js                      HTTP + socket wiring, tick loop
          scripts/smoke.mjs                 socket-level test with 2 clients
```

## Authority: what the server decides and the client cannot

The client sends **intents**, never state:

| Client sends | Server does |
| --- | --- |
| `input` `{ seq, moveX, moveY, sprint }` | Clamps the vector to a unit direction, applies walking or sprinting speed, resolves collisions against the generated facility, owns position, stamina and noise. |
| `hunter:input` (asymmetric) | Same, for the player-controlled Hunter. |
| `interact` `{ id }` | Checks the player is alive, the object exists in this match's plan, the player is within 72px, line of sight is clear, the object has not already been taken, and the door rules are satisfied. Then it applies the effect. |
| `ability` `{ id }` | Checks the id is one of the five, the cooldown has elapsed and charges remain, then spends the charge and applies the effect. |
| `room:create` / `room:join` / `room:ready` / `match:start` | Validated, rate limited, and applied only when the room's state allows it. |

The client never tells the server where it is, so a modified client cannot
teleport, walk through walls, sprint forever, collect an object twice, use an
ability it does not have, or start a match alone. Everything a client renders
comes back from a server snapshot.

Two specific refusals are covered by the smoke test and by unit tests: a
`moveX: 900` input cannot exceed walking speed, and an interaction out of range
is refused with `out-of-range`.

## Events

Client to server (`CLIENT_EVENTS`): `room:create`, `room:join`, `room:leave`,
`room:ready`, `match:start`, `input`, `hunter:input`, `interact`, `ability`,
`ping`.

Server to client (`SERVER_EVENTS`): `welcome`, `room:state`, `match:start`,
`snapshot`, `match:event`, `ability:state`, `match:end`, `error:message`,
`pong`.

Every message is validated by `parseClientMessage` before it reaches the game:
protocol version, a plain-object body, a 4KB payload cap, an event whitelist, a
per-socket rate limit (30 inputs a second, burst 40), and per-event field rules.

`snapshot` is a compact array form so it fits in a fraction of a frame:
`players: [[id, x, y, facing, alive, stamina, connected], …]`,
`hunter: [x, y, state]`, `objectives: { collected, terminals, doors, required,
extraction }`, `outcome`. Snapshots go out at 10Hz, the simulation ticks at
20Hz.

`ability:state` is sent only to the player it belongs to, so one client cannot
read another player's cooldowns out of the broadcast.

## Rooms and matchmaking

No queues, no ranks, no accounts. A player creates a room and gets a
six-character code from an alphabet with no lookalike characters (no O/0, I/1);
the others type it. The room holds 2 to 4 players, the host is the first in,
the host can start once everyone is ready, and the host role passes on if the
host leaves. Rooms are swept when empty and when a finished match is old, and a
room with nobody connected is dropped along with its simulation so an abandoned
match cannot keep burning a tick.

## The two modes

**Co-op survival (2-4 players).** Everyone is a survivor; the Hunter is the
server's AI. Survivors spawn apart, recover three fragments, unlock the door,
reach extraction and hold it for five seconds. The Hunter patrols, sees through
its vision cone and line of sight, hears noise, investigates decoys and cloaks,
and a catch ends that survivor's run. The Hunter is simulated on the server, so
its perception is not something a client can influence.

**Asymmetric Hunter (2-4 players).** Exactly one player is drawn as the Hunter
at match start (server-side, in `RoomManager.startMatch`), everyone else is a
survivor. The Hunter player is faster, sees the facility without the survivors'
darkness limit, catches by contact, and is held to the same collision rules as
everyone else. The Hunter player cannot collect fragments. Win conditions are
the same: survivors escape by extraction, the Hunter wins by stopping them.

Roles are fixed for the match: a disconnect keeps the player in the roster as
away, so a survivor cannot drop and rejoin as the Hunter.

## Security and configuration

- Every configuration value is an environment variable with a default;
  `server/.env.example` documents each one. Nothing secret is in the repo.
- CORS is restricted to `ALLOWED_ORIGINS` (comma separated) instead of `*` in
  production.
- Payload size, room count, players per room and message rate all have hard
  caps in `shared/multiplayer/protocol.js`.
- `/debug/rooms` exists only when `DEBUG_ROOMS=1`.
- No accounts, no cookies, no personal data. A display name is sanitised to 16
  characters and is the only thing a player shares.
- No paid matchmaking, no microtransactions, no third-party analytics, no paid
  AI services: the Hunter AI is local code, not an API call.

## Deployment brief (nothing has been deployed)

The client is a static build (`client/dist`) and can live on any static host.
The server is a long-running Node process and needs a host that keeps a
websocket open: Render, Railway, Fly.io, a VPS, or any container platform.
Serverless platforms that freeze idle functions will drop the socket, and the
current `vercel.json` only serves the static client.

Server:

1. `cd server && npm ci --omit=dev`
2. Set `PORT` (the host usually provides it), `ALLOWED_ORIGINS` to the client's
   origin, and optionally `LOG_LEVEL`, `LOG_EVENTS`, `DEBUG_ROOMS`,
   `TICK_HZ`, `SNAPSHOT_HZ`, `MAX_ROOMS`.
3. Start with `npm start`. Health check: `GET /health` returns service name,
   protocol version, uptime, rooms, matches, players and the tick rates. Point
   the platform's health check at it.
4. One process handles many rooms; the tick loop is per room, not per process.
   Scale by running more instances only if you can route a room to one instance
   (the room state is in memory, so there is no shared store to synchronise).

Client:

1. `cd client && npm ci && npm run build`
2. Set `VITE_SERVER_URL` to the server's public URL at build time.
3. Publish `client/dist`.

## Verified locally

- `server/scripts/smoke.mjs`: 18 checks against a real server and two real
  Socket.IO clients — health, room create/join, start refused until ready,
  one shared seed, movement from validated input, the speed-hack clamp, the
  out-of-range interaction refusal, the unknown ability refusal, malformed
  payload rejection and disconnect marking.
- `browsertest/mp.mjs`: 10 checks driving two real Chrome clients through a
  co-op match and then an asymmetric match — room create, join by typing the
  code, ready, host start, identical server seed, one client's movement seen by
  the other through server snapshots, one Hunter assigned, the two clients
  holding different roles, a disconnect marked away, and exactly one live match
  on `/health`.
- `browsertest/mpm.mjs`: 5 checks with two phone-sized touch clients — room
  create, join, match start on both, touch controls present, every touch
  control on screen.

## Known limitations

- No reconnection: a refresh or a dropped socket leaves that player marked away
  for the rest of the match. The room keeps their slot so roles stay stable.
- The broadcast snapshot carries every survivor's position to every client,
  including the Hunter player's client. A modified client could read positions
  it has not perceived. Filtering snapshots per viewer is the next hardening
  step.
- Ghost replay is a solo feature; multiplayer matches are not recorded and do
  not show ghosts.
- No chat, no voice, no lobby list of open rooms (join by code only), no
  spectator mode.
- The Hunter player has movement, sprint and catch-by-contact; no gadgets of
  their own yet.
- Hosting is documented but not performed, and the game has not been load
  tested beyond four clients.
