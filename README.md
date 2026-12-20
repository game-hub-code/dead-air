# DEAD AIR

> Every second you stay alive, the game learns how to kill you.

A browser-based survival horror game. **Status: Phase 10 of 10 complete — release
candidate, not deployed.**
(Foundation → Foundation Hardening → Procedural Facility Generation → Complete
Player Gameplay Loop → THE HUNTER → Equipment & Atmosphere → Ghost Replay &
Progression → Mobile Controls → Real-Time Multiplayer → Final Quality Audit) — see [BUILD_STATUS.md](./BUILD_STATUS.md) for exactly
what works, what's tested, and what's not built yet.

## What exists right now

- MULTIPLAYER: a real server with authority. Two to four players share a
  facility built from a server-chosen seed, either co-operating against a
  server-run Hunter or with one of them playing the Hunter. The client sends
  movement intents, never positions; the server decides where everyone is,
  what an interaction was worth, and who won. See
  [docs/MULTIPLAYER.md](./docs/MULTIPLAYER.md) and the run instructions below.

- MOBILE: the same game on a phone browser. A virtual joystick bottom-left, a
  RUN button beside it, a COLLECT/USE button bottom-right and one button per
  ability; the HUD re-lays itself out for portrait and landscape, respects the
  notch and home-indicator insets, and a rotation never restarts the run.
  Keyboard controls are unchanged on desktop.

- GHOST REPLAY: every finished run is recorded at 10Hz and replayed as a faint
  ghost on the map it was recorded on. A ghost never appears on a different
  map seed, and at most two play at once.
- A PROFILE: lifetime statistics, the last 20 runs, the stored ghosts and seven
  cosmetic unlocks, on one screen from the main menu. Everything is saved in
  the browser and survives a reload; a damaged save is repaired rather than
  trusted, and a two-step reset wipes it.

- A main menu. Play Solo, Multiplayer, Profile, Settings, How to Play and
  Credits all work.
- A procedurally generated facility (seeded, so a layout can be reproduced)
  with interconnected rooms, corridors and dead ends, built on a validated
  grid so every room is reachable from the start.
- A playable run: explore, recover data fragments, read terminals, unlock the
  security door, reach the extraction terminal and get out. You can lose the
  run only by never finishing it — there is no Hunter and no damage yet.
- THE HUNTER: a corrupt security unit that patrols the facility, sees only what
  its vision cone and line of sight allow, hears footsteps and interactions,
  investigates, searches, chases and learns your habits inside hard limits.
  Catch it once and the run ends.
- A HUD (health, stamina, fragments, objective, prompt, seed, threat level,
  pause), a pause menu, a mission-complete screen and a failure screen.

- Five equipment abilities (pulse scanner, noise bomb, ghost decoy, firewall,
  signal cloak) with cooldowns, charges and HUD indicators.
- A dark facility: a light around you, flickering emergency lights, a red
  danger vignette while the Hunter is hunting, and rare visual anomalies.
- An audio manager with master / music / ambient / sfx volumes, mute, cue
  throttling and a persistent settings screen.

Not built yet: real audio assets, ghost replay, progression, mobile controls,
multiplayer.

## Controls

| Key | Action |
|---|---|
| W A S D / Arrow keys | Move |
| Shift | Sprint (drains stamina) |
| E | Interact (fragments, terminals, doors, extraction) |
| Esc | Pause / resume |
| 1 | Pulse Scanner |
| 2 | Noise Bomb |
| 3 | Ghost Decoy |
| 4 | Firewall |
| 5 | Signal Cloak |

Run from the Hunter by breaking line of sight and sprinting — it is faster than
a walk and slower than a sprint. Standing still is quiet; sprinting is loud.

## The loop

1. Recover **3 data fragments** (4 are placed, so you have one spare). They
   are never in the starting room and never inside a wall.
2. The **security door** into the extraction room opens at 2 fragments, or as
   soon as you activate the **access panel** — whichever you find first.
3. With all 3 fragments, the **extraction terminal** goes live. Hold E there
   for 2.5 seconds to extract. Leave the terminal and the sequence cancels.
4. The mission-complete screen shows your run stats and the map seed.

## Tech stack

- **Client**: Phaser 3, Vite, vanilla JS ES modules.
- **Server**: Node.js/Express/Socket.IO — scaffolded, not implemented
  (arrives in Phase 9, multiplayer).

## Installation

```bash
cd client
npm install
```

Release candidate material: [RELEASE_NOTES.md](./RELEASE_NOTES.md),
[docs/FEATURE_AUDIT.md](./docs/FEATURE_AUDIT.md),
[INSTALLATION.md](./INSTALLATION.md), [DEPLOYMENT.md](./DEPLOYMENT.md),
[CHANGELOG.md](./CHANGELOG.md).

## Development

```bash
cd client
npm run dev
```
Opens on `http://localhost:5173` by default (Vite will print the exact
URL/port).

## Multiplayer server

The game is client + server. The client is the static build; the server owns
every match. Run them together locally:

```bash
# terminal 1 — the authoritative server
cd server
npm install
cp .env.example .env      # optional, every value has a default
npm start                 # http://localhost:3000, /health for a check

# terminal 2 — the client
cd client
npm run dev               # http://localhost:5173
```

Point the client at the server with `VITE_SERVER_URL` (default
`http://localhost:3000`), then pick Multiplayer in the main menu: one player
creates a room, the others type the six-character code, everyone readies, the
host starts. A room holds 2 to 4 players.

The server also has a socket-level smoke test that starts a real server and two
real clients:

```bash
cd server && npm run smoke    # 18 checks
```

Deployment (what to host, which variables, health check) is written up in
[docs/MULTIPLAYER.md](./docs/MULTIPLAYER.md). Nothing has been deployed.

## Tests

```bash
npm test
```
Run from the repo root (not `client/`) — uses Node's built-in test runner, no
extra dependency. **313 tests**, all passing:

- `player.test.js` (12) — movement, sprint, stamina, noise, delta-time safety.
- `playerPhase4.test.js` (4) — arrow-key movement, sprint via arrows, the
  depleted-stamina flag.
- `facilityGenerator.test.js` (11) — determinism, bounds, overlap,
  reachability, validation, safe failure.
- `facilityObjectives.test.js` (12) — placement validity, reachability of every
  required object, full gating of the extraction room, seed reproducibility,
  configurable objective count.
- `gameState.test.js` (16) — fragments, duplicate prevention, objectives,
  door conditions and unlocking, extraction requirements/success/cancel,
  pause behaviour, snapshot.
- `interaction.test.js` (14) — interaction range, line of sight through walls
  and closed doors, prompts, per-type behaviour, duplicate interactions.
- `playableFacility.test.js` (5) — end-to-end generate → place → validate,
  reproducibility, configurable counts, safe failure.
- `pathfinding.test.js` (8) — A* routes, detours, closed doors, unreachable
  goals, search limits, determinism.
- `hunterPerception.test.js` (14) — vision range/FOV/walls/closed doors, the
  close-sense zone, hearing strength, wall attenuation, positional error.
- `hunterAdaptation.test.js` (11) — gradual drift, evidence thresholds, every
  cap, no coordinates stored.
- `hunterStateMachine.test.js` (16) — every transition, last-known position,
  search behaviour, the fairness rule (no knowledge without a sighting), the
  catch, malformed input.
- `audioEvents.test.js` (5) — safe fallbacks with no audio device.

- `equipment.test.js` (13) — activation, cooldowns, charges, durations,
  duplicate activation, modifiers, HUD state, reset.
- `effectRules.test.js` (12) — throw landing, firewall tiles and blocking,
  decoy movement, noise interval, lifetime, identification.
- `settings.test.js` (10) — defaults, round-trip, corruption, clamping, bad
  types, storage failures.
- `audioManager.test.js` (11) — buses, mute, throttling, ambience, teardown,
  missing device.

**174 tests total.**

## Production build

```bash
cd client
npm run build
```
Output goes to `client/dist/`. A pre-built copy is committed so the game can be
played without installing anything (see [PLAY.md](./PLAY.md)).

## Procedural facility and object placement

Each run generates a new facility from a numeric seed (shown in the HUD). The
same seed reproduces the layout **and** the object placement — useful for
reporting or reproducing a bug. Generation lives in
`client/src/game/world/FacilityGenerator.js`, object placement in
`client/src/game/world/FacilityObjectives.js`; neither imports Phaser, so both
are unit-testable directly. See `docs/ARCHITECTURE.md` for the algorithms.

## THE HUNTER

One Hunter per run, spawned in the farthest room from you that is not the
gated extraction room. It cannot open doors, cannot see through walls and is
never told where you are: it sees you only when you are inside its vision cone
with a clear line, and it hears discrete sounds (footsteps, doors, terminals,
extraction) with distance and wall attenuation, as an approximate position.
Difficulty comes from adaptation — sustained sprinting sharpens its hearing,
hiding stretches its searches, predictable routes sharpen its vision — all
rate-limited and capped. Its state is shown only as a threat word in the HUD.
See `docs/ARCHITECTURE.md` for the state machine and perception rules.

## Equipment

Five abilities, keys 1-5, each with a cooldown, most with limited charges:

- **Pulse Scanner** (12s) — pings the area; objects show through walls. The
  Hunter is only marked if you can actually see it.
- **Noise Bomb** (16s, 3 charges) — throws a loud emitter. The Hunter
  investigates the sound, not you.
- **Ghost Decoy** (24s, 2 charges, 10s) — a drifting false signature. The
  Hunter will investigate it, and will identify it if it gets close.
- **Firewall** (26s, 2 charges, 8s) — a barrier that blocks the Hunter, never
  you, and always expires.
- **Signal Cloak** (20s, 2 charges, 6s) — quieter and harder to see, never
  invisible.

## Atmosphere and audio

A single darkness layer with soft light around the player and flickering
emergency lights, a red vignette when the Hunter is hunting, and occasional
scan anomalies. Settings (volumes, mute, screen shake, effect intensity,
graphics quality) live on the main menu and persist in local storage. All
audio is synthesised at runtime — there are no audio files in this project yet
(see "Missing assets" in BUILD_STATUS.md).

## Multiplayer

Not implemented. There is no server code yet. `npm run server` prints an
explanation and exits non-zero rather than pointing at a nonexistent file —
see [docs/ROADMAP.md](./docs/ROADMAP.md) (Phase 9) and
[docs/ARCHITECTURE.md](./docs/ARCHITECTURE.md) for the planned
server-authoritative design.

## Supported platforms

Verified in headless Chromium at 960×540 during development (see
BUILD_STATUS.md for what was actually checked). Not yet played by a human, not
tested on other desktop browsers, and not tested on any mobile device. Mobile
support is Phase 8 and does not exist yet — there is no touch UI.

## Known limitations

See "Known bugs / limitations (Phase 6)" in BUILD_STATUS.md. Short version: no
audio or art assets (everything is synthesised or drawn from shapes); no
progression; the Firewall blocks only the Hunter; ability charges do not
regenerate; the Hunter cannot open doors; extraction cancels if you step away
from the terminal.
