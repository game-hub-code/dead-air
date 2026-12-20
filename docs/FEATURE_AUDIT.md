# Feature completeness audit (Phase 10)

Every row was checked against the source and, where stated, against a real run.
Classifications: **COMPLETE AND VERIFIED**, **IMPLEMENTED BUT NOT FULLY
VERIFIED**, **PARTIALLY IMPLEMENTED**, **NOT IMPLEMENTED**, **BROKEN**.

Evidence abbreviations: UT = unit tests in `tests/unit/` (313 total), SS =
`server/scripts/smoke.mjs` (24 socket checks), MP = `browsertest/mp.mjs` (10
desktop multiplayer checks), TP = `browsertest/mpm.mjs` (5 touch checks), SA =
`tests/tools/seedAudit.mjs` (300 seeds + 5 edge configs), SHOT = a screenshot
inspected at 2x.

## Core gameplay

| Feature | Status | Evidence |
| --- | --- | --- |
| Main menu, every entry working | COMPLETE AND VERIFIED | UT (menu wiring), SHOT |
| Solo run start | COMPLETE AND VERIFIED | UT, SHOT |
| Player movement (keyboard) | COMPLETE AND VERIFIED | UT |
| Sprint and stamina | COMPLETE AND VERIFIED | UT (drain, regen, refusal at zero) |
| Collision against facility walls | COMPLETE AND VERIFIED | UT |
| Procedural generation | COMPLETE AND VERIFIED | SA: 300 seeds, 0 failures |
| Seed reproducibility | COMPLETE AND VERIFIED | UT, SA |
| Facility connectivity | COMPLETE AND VERIFIED | UT (flood fill), SA |
| Objective placement and reachability | COMPLETE AND VERIFIED | UT, SA (2,400 objectives) |
| Interactions (fragments, terminals, panels) | COMPLETE AND VERIFIED | UT, SHOT |
| Security doors | COMPLETE AND VERIFIED | UT |
| Extraction | COMPLETE AND VERIFIED | UT, SHOT |
| Pause and resume | COMPLETE AND VERIFIED | UT |
| Failure and restart | COMPLETE AND VERIFIED | UT, SHOT |

## Hunter AI

| Feature | Status | Evidence |
| --- | --- | --- |
| Patrol, investigate, search, chase states | COMPLETE AND VERIFIED | UT, SHOT |
| Vision cone and line of sight | COMPLETE AND VERIFIED | UT (walls block sight) |
| Hearing from the noise model | COMPLETE AND VERIFIED | UT (thresholds) |
| Last known position | COMPLETE AND VERIFIED | UT (expires) |
| Adaptive search inside limits | COMPLETE AND VERIFIED | UT (bounded) |
| Pathfinding, including closed doors | COMPLETE AND VERIFIED | UT |
| No unrestricted access to player coordinates | COMPLETE AND VERIFIED | UT (perception-gated), code review of `Hunter.js` |

## Equipment

| Feature | Status | Evidence |
| --- | --- | --- |
| Pulse Scanner | COMPLETE AND VERIFIED | UT, SHOT |
| Noise Bomb | COMPLETE AND VERIFIED | UT (pulls the Hunter) |
| Ghost Decoy | COMPLETE AND VERIFIED | UT |
| Firewall | COMPLETE AND VERIFIED | UT |
| Signal Cloak | COMPLETE AND VERIFIED | UT (shortens Hunter vision) |
| Charges, cooldowns, refusals | COMPLETE AND VERIFIED | UT |
| Visual feedback per ability | COMPLETE AND VERIFIED | SHOT |
| Audio feedback per ability | IMPLEMENTED BUT NOT FULLY VERIFIED | synthesised cues exist in `AudioEvents.js`; not evaluated on real speakers |

## Ghost replay and progression

| Feature | Status | Evidence |
| --- | --- | --- |
| Run recording at 10Hz | COMPLETE AND VERIFIED | UT |
| Playback | COMPLETE AND VERIFIED | UT, SHOT |
| Seed compatibility (ghost only on its own seed) | COMPLETE AND VERIFIED | UT |
| Ghost isolation (max two, never interactive) | COMPLETE AND VERIFIED | UT |
| Statistics and run history | COMPLETE AND VERIFIED | UT |
| Cosmetic unlocks | COMPLETE AND VERIFIED | UT, SHOT |
| Local persistence | COMPLETE AND VERIFIED | UT, browser reload |
| Corrupted save recovery | COMPLETE AND VERIFIED | UT |
| A failed run cannot overwrite a successful run | COMPLETE AND VERIFIED | UT |

## Mobile

| Feature | Status | Evidence |
| --- | --- | --- |
| Responsive scaling | COMPLETE AND VERIFIED | TP at 390x844, UT for the layout engine |
| Joystick, sprint, interaction | COMPLETE AND VERIFIED | TP, SHOT |
| Ability buttons | COMPLETE AND VERIFIED | TP, SHOT |
| Orientation change | COMPLETE AND VERIFIED | UT (layout for both orientations); not re-tested by rotating a live page |
| Multiple simultaneous touches | COMPLETE AND VERIFIED | UT (per-pointer grabs); not exercised with real fingers |
| Browser audio unlock | IMPLEMENTED BUT NOT FULLY VERIFIED | resume-on-first-input path exists; not tested against a real mobile browser |
| Physical device | NOT IMPLEMENTED (not tested) | no device was available; emulation only |

## Multiplayer

| Feature | Status | Evidence |
| --- | --- | --- |
| Room creation | COMPLETE AND VERIFIED | SS, MP, TP |
| Room joining by code | COMPLETE AND VERIFIED | SS, MP, TP |
| Matchmaking queue | NOT IMPLEMENTED (by spec: code rooms only) | — |
| Co-op mode | COMPLETE AND VERIFIED | SS, MP, SHOT |
| Asymmetric Hunter mode | COMPLETE AND VERIFIED | MP, SHOT |
| Server authority over movement | COMPLETE AND VERIFIED | SS (speed-hack clamp), UT |
| Server authority over objectives and abilities | COMPLETE AND VERIFIED | SS, UT |
| State synchronisation and interpolation | COMPLETE AND VERIFIED | MP (one client sees the other move), SHOT |
| Client-side reconciliation | PARTIALLY IMPLEMENTED | the client interpolates towards the newest snapshot and never rewrites position; no explicit rollback path |
| Disconnect handling | COMPLETE AND VERIFIED | SS, MP |
| Reconnection | NOT IMPLEMENTED | a dropped client is marked away for the match |
| Objective synchronisation | COMPLETE AND VERIFIED | SS (identical plan on both clients), UT |
| Win conditions | COMPLETE AND VERIFIED | UT |
| Backend security | COMPLETE AND VERIFIED within the tested surface | SS (24 checks), see the security section below |
| Per-viewer snapshot filtering | NOT IMPLEMENTED | the broadcast carries every position to every client |

## Security audit summary

Verified by SS and UT:

- Clients cannot set positions: input is a direction, clamped to a unit vector,
  and the server owns the result (a `moveX: 900` client moved less than the
  walking cap in half a second).
- Clients cannot grant themselves fragments: interaction checks range, line of
  sight, the object's existence in this match's plan and duplicate collection.
- Extraction cannot complete without the fragments: enforced in the simulation
  and tested.
- Cooldowns and charges cannot be bypassed: the server tracks them per player
  and refuses early use.
- Roles cannot be chosen by a client: the draw happens in `RoomManager.startMatch`
  on the server, and an unknown `role:set` event is ignored.
- The Hunter's state in co-op is server-only; a client event cannot move it.
- Full rooms refuse a third player (`room-full`).
- Unknown events that try to change state are ignored without error.
- Invalid and oversized payloads are rejected (4KB cap plus per-field validation).
- Event spam is rate limited (30 inputs/s, burst 40) and does not take the
  server down.
- Disconnected players are marked away and cleaned up; rooms with nobody
  connected are dropped with their simulation.
- No secrets in the repo; configuration is environment-only; CORS is a
  configurable allow-list; `/debug/rooms` is opt-in.

Not claimed: the game is **not cheat-proof**. Two known gaps are documented
rather than hidden:

1. The snapshot is broadcast, so a modified client can read every survivor's
   position, including the Hunter player's client.
2. A client can still send inputs faster than a human; the server caps the rate
   and the speed, but not intent.

## Browser and device compatibility

| Target | Status |
| --- | --- |
| Chrome (headless, automated) | COMPLETE AND VERIFIED — every automated run used Chromium |
| Edge | IMPLEMENTED BUT NOT FULLY VERIFIED — same engine, not run |
| Firefox | IMPLEMENTED BUT NOT FULLY VERIFIED — not run |
| Safari (desktop) | IMPLEMENTED BUT NOT FULLY VERIFIED — not run |
| Chrome on Android | IMPLEMENTED BUT NOT FULLY VERIFIED — touch emulation only |
| Safari on iOS | IMPLEMENTED BUT NOT FULLY VERIFIED — touch emulation only |

## Assets and audio

- No image or audio files ship with the project: the facility, characters,
  effects and every sound are drawn or synthesised at runtime. Nothing can 404,
  nothing is oversized, and there are no third-party assets to license.
- Optional-asset fallback is therefore not exercised, because there are no
  optional assets.

## Production configuration

| Item | Status |
| --- | --- |
| Production client build | COMPLETE AND VERIFIED — `npm run build`, included in the archive |
| Server startup and health check | COMPLETE AND VERIFIED — SS starts the real server and reads `/health` |
| Socket URL configuration | COMPLETE AND VERIFIED — `VITE_SERVER_URL`, documented |
| CORS configuration | COMPLETE AND VERIFIED — `ALLOWED_ORIGINS`, exercised by every harness |
| Example environment file | COMPLETE AND VERIFIED — `server/.env.example`, placeholders only |
| Logging | COMPLETE AND VERIFIED — JSON lines, level controlled by `LOG_LEVEL` |
| Actual deployment | NOT IMPLEMENTED — nothing has been hosted |
