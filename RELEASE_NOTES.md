# DEAD AIR — release candidate notes

Phase 10 is the final quality pass. This file is what a player or a reviewer
needs to know about the build as it stands. It is honest about what is verified
and what is not.

## What this build is

A browser survival horror game, solo and multiplayer, in one project:

- **Solo:** a procedurally generated facility, five abilities, a Hunter that
  patrols, investigates, chases and adapts inside limits, ghost replay of your
  own past runs, and a profile that saves locally.
- **Multiplayer:** a real server with authority. Co-op survival for 2-4 players
  against a server-run Hunter, and an asymmetric mode where one player is the
  Hunter. Rooms are joined by a code; there is no matchmaking queue and no
  account.

## Verified, with the evidence

| What | How it was verified |
| --- | --- |
| Solo loop: movement, stamina, collisions, fragments, terminals, doors, extraction, pause, fail, restart | 313 unit tests plus scripted browser runs with screenshots |
| Procedural generation | 300 seeds audited for boundaries, spawn validity, objective and extraction reachability, duplicate placement: 0 failures. 2,400 objectives and 300 extraction terminals checked. Median generation 0.14ms, p95 1.5ms |
| Hunter fairness | Unit tests for vision cone, line of sight, hearing thresholds, last-known-position expiry and bounded adaptation; the Hunter never reads player coordinates directly |
| Five abilities | Unit tests for charges, cooldowns, durations and refusals; in-run screenshots |
| Ghost replay | Unit tests for seed isolation and playback; a recorded ghost shown in a live run |
| Progression and saves | Unit tests for corrupted-save recovery, migration and run history; reload tested in the browser |
| Mobile controls | Two touch clients at 390x844: joystick, sprint, interaction and five labelled ability buttons, all on screen, match started and played |
| Multiplayer co-op | Two real Chrome clients against the real server: shared seed, one client's movement seen by the other through server snapshots only |
| Multiplayer asymmetric | Same harness: exactly one Hunter assigned by the server, the two clients hold different roles, each role gets its own HUD |
| Server authority | Socket-level suite (24 checks): a speed-hacked input cannot outrun the walking cap, out-of-range interactions refused, unknown abilities refused, malformed and oversized payloads rejected, full rooms refused, unknown state-changing events ignored, event spam survived and rate-limited, disconnect marked away |
| Production build | `npm run build` succeeds; the built client is included in the archive |

Numbers from this pass: **313 unit tests**, **24 server socket checks**,
**10 desktop multiplayer checks**, **5 touch multiplayer checks**, **300
generation seeds**. Server simulation cost for a four-player match: median
0.005ms per tick, p95 0.012ms; one snapshot is 323 bytes, about 3.2KB per second
per client at 10Hz.

## Not verified, and why

- **Browsers other than Chromium.** All automated browser testing ran in
  headless Chrome. Firefox, Safari and Edge were not tested, and no physical
  phone or tablet was used. The layout code is plain Phaser with safe-area
  insets, but that is reasoning, not evidence.
- **Real network conditions.** No latency or packet-loss simulation was run.
  Everything multiplayer was tested on loopback. Reconnection after a dropped
  connection is not implemented, so a drop costs that player the match.
- **Load.** At most four clients were ever connected. One process is designed to
  host many rooms, but that has not been measured.
- **Audio.** Every cue is synthesised at runtime (no audio files), so there is
  nothing to load or license, but audio was not evaluated on real speakers or
  against browser autoplay policies beyond the standard resume-on-first-input
  path.

## Known limitations

- Reconnection: a refresh or a dropped socket leaves that player marked away for
  the rest of the match. Their role is kept, so the match stays fair.
- The multiplayer snapshot is broadcast to everyone, including the Hunter's
  client, so a modified client could read positions it has not perceived.
  Filtering snapshots per viewer is the next hardening step.
- Multiplayer matches are not recorded and show no ghosts.
- No chat, voice, open-room list or spectator mode; rooms are joined by code.
- The Hunter player has movement, sprint and catch-by-contact, no gadgets.
- The server is not deployed anywhere. `DEPLOYMENT.md` is the brief; nothing has
  been hosted, and no accounts were created.

## Before a public release

1. Test Firefox, Safari and Edge, and at least one real iOS and one real Android
   device.
2. Decide whether to host the server, then follow `DEPLOYMENT.md`.
3. Add reconnection and per-viewer snapshot filtering.
4. Run a load test with more rooms and more players than the loopback tests.
5. Add a licence before publishing the source (see `RELEASE_NOTES.md` and
   `DEPLOYMENT.md`; no licence has been invented here).
