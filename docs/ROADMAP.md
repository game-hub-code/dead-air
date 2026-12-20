# DEAD AIR — Roadmap

Status markers: **DONE** (built and verified), **IN PROGRESS**, **PLANNED**
(not started — no code, no stubs beyond empty placeholder directories).

Numbering follows the uploaded phase specs. There was no separate Phase 2
deliverable; the foundation hardening pass is Phase 1b.

## 1. Foundation — DONE (hardened)

- Vite + Phaser 3 client scaffold.
- Main menu (Play Solo / How to Play / Credits functional; Multiplayer /
  Settings correctly shown disabled).
- Solo test room: static, hand-built, perimeter + interior collision.
- Player: movement, sprint, stamina drain/regen, noise value, delta-time
  safety, unit tests (12 passing — see BUILD_STATUS.md for detail).
- Project configuration: `.gitignore` added, misleading `server` script
  fixed to fail loudly with an explanatory message instead of pointing at
  a nonexistent file.
- Architecture direction for future multiplayer locked (see
  `ARCHITECTURE.md`): server-authoritative with a local simulation
  adapter for solo mode.

## 3. Procedural Facility Generation — DONE

Grid-based room placement + MST corridor connection (with extra
probabilistic edges for loops), flood-fill connectivity validation,
seeded/reproducible generation with a bounded retry limit, integrated
into `SoloScene` with camera bounds and a seed debug overlay. 11 unit
tests, all passing. See `docs/ARCHITECTURE.md` for the algorithm and
`BUILD_STATUS.md` for verification detail. `client/src/game/world/` now
holds `Random.js`, `FacilityGenerator.js`, `FacilityRenderer.js`.

## 4. Complete Player Gameplay Loop — DONE

Movement + sprint + stamina feedback, one reusable interaction system with
per-type ranges and line of sight, data fragments, objectives, a gated
security door with two ways to open it, an extraction sequence, a horror HUD,
a real pause menu, a mission-complete screen, and seeded object placement that
is validated for reachability. `GameState` is the single owner of run state and
has no Phaser import, ready for the server-authoritative phase. 74 unit tests;
verified in headless Chrome (21/21 checks). See `BUILD_STATUS.md`.

## 5. THE HUNTER — DONE

Seven-state AI (PATROL, INVESTIGATE, SEARCH, CHASE, SEARCH_LAST_KNOWN,
ADAPTIVE_SEARCH, RETURN_TO_PATROL), A* navigation, tile-based vision with FOV
and line of sight, discrete noise events with distance and wall attenuation,
bounded adaptation, a catch-and-fail loop with clean restart, a threat readout
in the HUD, and safe audio-cue plumbing. 54 new tests; 18/18 browser checks.
See `BUILD_STATUS.md` and `docs/ARCHITECTURE.md`.

## 6. Equipment & Atmosphere — DONE

Five abilities with cooldowns, charges and HUD indicators; a darkness/lighting
layer with flickering emergency lights, danger vignette and anomalies; an audio
manager with three buses, throttling and safe fallbacks; a settings screen with
local persistence. 46 new tests; 19/19 browser checks. See `BUILD_STATUS.md`.

## 7. Ghost Replay & Progression — IN PROGRESS

Ghost recording at 10Hz with discrete events, interpolated playback restricted
to the map seed a run was recorded on, a versioned save with repair, migration,
caps and quota recovery, lifetime statistics, a 20-row run history, seven
cosmetic unlocks and a Profile screen. Also fixed two Phase 6 defects: world
objects and the player drawn under the darkness layer, and the Hunter spawning
in the player's lap. 44 new tests. Still open: applying the HUD theme and title
cosmetics in game, a ghost picker, and event cues during playback.

## 8. Mobile Controls — DONE (emulated verification only)

One action state fed by keyboard and touch, a virtual joystick with dead zone
and analog magnitude, sprint, interaction and five ability buttons with
per-pointer grabs, a pure layout engine for portrait and landscape with
safe-area insets, a HUD that re-lays itself out on resize, a zoom-free UI
camera, `Scale.RESIZE`, five persisted touch settings and a run that pauses
when the tab is hidden. 45 new tests. Not verified on real devices.

## 9. Multiplayer — DONE (verified locally, not deployed)

Node + Express + Socket.IO server with full authority: intents only from the
client, server-side movement, interaction and ability validation, a server-run
Hunter in co-op and a player Hunter in asymmetric mode, rooms joined by code,
role draw, per-player ability state, rate limits and payload caps, abandoned
room reaping, health endpoint, env-only configuration. Two real Chrome clients
pass 10 checks across both modes; two touch clients pass 5. See
`docs/MULTIPLAYER.md`. Left for later: reconnection, per-viewer snapshot
filtering, multiplayer ghosts, chat, a room list, Hunter gadgets, and the actual
deployment.

## 10. Final Testing & Delivery — DONE (release candidate, not deployed)

Full audit pass with evidence per system (`docs/FEATURE_AUDIT.md`), a 300-seed
generation sweep, six new server security checks, measured tick and snapshot
cost, six visual and state bugs fixed, and release documentation: CHANGELOG,
RELEASE_NOTES, INSTALLATION, DEPLOYMENT. Left for a public release: reconnection,
per-viewer snapshot filtering, non-Chromium browsers and real devices, a load
test, and the hosting decision.
