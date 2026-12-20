# Deployment

**Nothing in this project has been deployed.** No host was used, no account was
created and no live configuration was changed. This file is the brief for
whoever does it.

## What gets deployed

Two pieces:

1. **The client** — a static build (`client/dist`). Any static host or CDN.
2. **The server** — a long-running Node process that keeps websockets open and
   simulates matches in memory.

The server is not optional for multiplayer, and it cannot run on a platform that
freezes or discards idle processes: a frozen function drops every socket and
takes the match with it. Serverless functions are fine for the client, not for
the server.

## Server

### Requirements

- Node.js 20+.
- A host that keeps a process running and allows websockets: Render, Railway,
  Fly.io, a VPS with systemd, or any container platform.
- One instance is enough for many rooms; room state is in memory, so a room must
  stay on the instance that created it. Scale out only with routing that keeps a
  room on one instance, or add a shared store first.

### Environment

Copy `server/.env.example` and fill in the values. Every one has a default; the
two that matter for a real deployment:

| Variable | Purpose |
| --- | --- |
| `PORT` | Port to listen on. Most hosts provide it; do not hardcode one. |
| `ALLOWED_ORIGINS` | Comma-separated list of the client origins allowed to connect. `*` is a development convenience, not a production setting. |

Optional: `LOG_LEVEL`, `LOG_EVENTS` (log every socket event, noisy), `DEBUG_ROOMS`
(exposes `GET /debug/rooms`, keep it off in production), `TICK_HZ` (default 20),
`SNAPSHOT_HZ` (default 10), `MAX_ROOMS`, `SHUTDOWN_GRACE_MS`.

No secret is required and none is committed. If you add one, keep it in the
host's secret store and read it from `process.env`, never in a file in the repo.

### Steps

```bash
cd server
npm ci --omit=dev
PORT=3000 ALLOWED_ORIGINS=https://your-client.example npm start
```

Health check: `GET /health` returns the service name, protocol version, uptime,
room count, live match count, connected player count and the configured tick
rates. Point the platform's health check at it and restart on failure.

Shutdown: the process handles `SIGINT` and `SIGTERM`, stops the tick loops and
closes cleanly. Give it a grace period of a few seconds.

Logging: one JSON line per event, including a level. Send stdout to the host's
log collector.

## Client

```bash
cd client
npm ci
VITE_SERVER_URL=https://your-server.example npm run build
```

`VITE_SERVER_URL` is baked in at build time. Publish `client/dist` to the static
host, and add that host's origin to the server's `ALLOWED_ORIGINS`.

If the client is served from the same origin as the server, `VITE_SERVER_URL`
can be left empty and the socket connects to the page's origin.

## Checklist before going live

- [ ] `ALLOWED_ORIGINS` lists only the real client origins, not `*`.
- [ ] `DEBUG_ROOMS` is not set.
- [ ] `LOG_EVENTS` is not set unless you are debugging.
- [ ] `/health` is wired to the platform's health check.
- [ ] The client build was made with the production `VITE_SERVER_URL`.
- [ ] The host allows websocket upgrades on the server port (some proxies need
      this enabled explicitly).
- [ ] A licence is in place before the source is published anywhere (none has
      been added to this project; do not publish it as open source until the
      owner decides the terms).

## What has not been proven

- No deployment has been performed, so none of the above has been executed
  against a real host.
- No load test: the largest verified session is four players in one room on
  loopback.
- No TLS or proxy configuration has been tested; the client uses `https://` and
  `wss://` automatically when the page is served over HTTPS.
