# Changelog

All notable changes to DEAD AIR, newest first. Versions are development phases,
not releases; the project has not been published.

## Phase 10 — Final quality audit and release candidate

Audit and hardening pass. No new gameplay systems.

### Added
- `tests/tools/seedAudit.mjs` — procedural generation sweep: 300 deterministic
  seeds plus five edge-case configurations, checking map boundaries, player
  spawn validity, objective and extraction reachability, Hunter spawn validity
  and duplicate object placement.
- Six server security checks in `server/scripts/smoke.mjs`: requested room
  capacity honoured, a third player refused from a full room, unknown
  state-changing events ignored, event spam survived, event spam rate-limited,
  oversized payloads refused (24 checks total, up from 18).
- `docs/FEATURE_AUDIT.md` — feature-completeness report with evidence per
  system.
- `CHANGELOG.md`, `RELEASE_NOTES.md`, `INSTALLATION.md`, `DEPLOYMENT.md`.

### Fixed
- Player name labels could overlap when two players stood together and read as
  one word. Your own label is now hidden, and any other player's label that
  would collide is lifted a line until it is clear.
- A restarted multiplayer scene kept its key handlers, so one Escape sent
  fifteen leave requests and could leave the room the client had just joined.
  Lobby keys are now owned by a single listener bound to the active scene.
- The same duplication made one arrow press toggle the game mode three times,
  so a Hunter room could be created as a co-op room. Lobby state now lives at
  module level, shared by every handler.
- A room whose players had all disconnected kept simulating and showed up as a
  live match on `/health`. It is now dropped together with its tick loop.
- The multiplayer Hunter's own sprite stayed at the spawn point, because the
  server sends the Hunter outside the survivor list. It now follows the
  server's Hunter position, and the duplicate AI sprite is hidden in asymmetric
  mode.
- The multiplayer HUD showed survivor lines to the Hunter player. Each role now
  gets its own readout (Hunter: survivors remaining, fragments, catches, state).
- Touch ability buttons in multiplayer were empty circles. They now carry the
  server's own charges and cooldowns per player.
- The keyboard control hint spilled out of the HUD panel on a phone. It is
  hidden on touch, where the buttons label themselves.
- Leaving a room now clears the typed room code, so the next join starts from an
  empty field instead of a stale code.

## Phase 9 — Real-time multiplayer

### Added
- Node + Express + Socket.IO server with authority over movement, interactions,
  abilities, the Hunter and the outcome.
- Co-op survival (2-4 players against a server-run Hunter) and asymmetric Hunter
  (one player is the Hunter).
- Rooms joined by a six-character code, ready state, host start, host
  migration, role draw, match end, lobby reset.
- Shared modules imported by both sides: movement constants, protocol and
  validators, room manager, match simulation.
- `client/src/multiplayer/NetClient.js` and `MultiplayerScene` (lobby and match
  view with interpolation, role HUD and touch controls).
- `server/.env.example`, `server/scripts/smoke.mjs`, 49 new unit tests.

## Phase 8 — Mobile controls and responsive gameplay

Touch controls (joystick, sprint, interaction, five abilities), a pure layout
engine with safe-area insets, HUD relayout on resize, a zoom-free UI camera, and
persisted touch settings.

## Phase 7 — Ghost replay and progression

10Hz run recording, ghost playback restricted to its own seed, a profile with
lifetime statistics, run history, seven cosmetics and local persistence with
corrupt-save recovery.

## Phase 6 — Equipment and atmosphere

Five abilities with charges and cooldowns, the equipment bar, and the
atmosphere pass (darkness, lighting, ambience cues).

## Phase 5 — The Hunter

Patrol, investigation, search, chase, last-known-position, bounded adaptation,
vision cone with line of sight, hearing and pathfinding.

## Phase 4 — Complete player gameplay loop

Movement, sprint and stamina, collisions, procedural facility, fragments,
terminals, doors, extraction, pause, failure and restart.

## Phases 1-3 — Foundation

Project scaffold, hardening, and seeded procedural facility generation with
validation.
