# Installation

## Requirements

- **Node.js 20 or newer** (developed and tested on Node 22). `node --version`.
- **npm 10 or newer**, which ships with Node.
- A modern browser: Chromium-based browsers are what the automated tests use.
  Firefox, Safari and Edge are expected to work but are untested.
- No database, no accounts, no API keys. The server keeps match state in memory
  and the game keeps saves in the browser's localStorage.

## Install

From the project root:

```bash
# client dependencies (Phaser, Vite, socket.io-client)
cd client && npm install

# server dependencies (express, cors, socket.io)
cd ../server && npm install

# root: no dependencies, only test and script wiring
cd ..
```

The root `package.json` has no dependencies of its own; `npm test` runs on
Node's built-in test runner.

## Run it locally

Two processes: the server and the client dev server.

```bash
# terminal 1 — authoritative game server, http://localhost:3000
cd server
cp .env.example .env      # optional: every value has a default
npm start

# terminal 2 — the client, http://localhost:5173
cd client
npm run dev
```

Open `http://localhost:5173`. Solo works without the server; Multiplayer needs
it.

Point the client at a server that is not on localhost:

```bash
# client/.env or the shell
VITE_SERVER_URL=http://192.168.1.20:3000
```

That value is read at build time, so rebuild after changing it.

Check the server is up:

```bash
curl http://localhost:3000/health
```

## Production build

```bash
cd client
VITE_SERVER_URL=https://your-server.example npm run build
```

The output is `client/dist`, a static site. Serve it from any static host, and
run the server as a long-lived Node process. `DEPLOYMENT.md` covers the details.

## Tests

```bash
npm test                      # 313 unit tests, root
npm run build                 # production client build
cd server && npm run smoke    # 24 socket checks against a real server
node tests/tools/seedAudit.mjs 300   # procedural generation sweep
```

## Troubleshooting

- **"Server unavailable" in the multiplayer lobby.** The server is not running,
  or `VITE_SERVER_URL` points somewhere else. Check `/health` first, then the
  browser console for a connection error.
- **The client connects but rooms never appear.** CORS: the server's
  `ALLOWED_ORIGINS` must include the origin the client is served from (scheme,
  host and port).
- **A phone cannot reach the game.** `localhost` on a phone means the phone.
  Use the machine's LAN address for both the client and `VITE_SERVER_URL`, and
  allow the port through the firewall.
- **The build has no sound until you click.** Browsers block audio until the
  first user gesture; the game resumes audio on the first input by design.
- **Saves seem to reset.** Private browsing or blocked storage clears
  localStorage. The game repairs a damaged save rather than crashing, but it
  cannot store anything if the browser refuses.
