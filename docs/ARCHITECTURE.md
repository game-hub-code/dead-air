# DEAD AIR — Architecture

Status: **implemented through Phase 9**. The multiplayer architecture
described at the end of this file now exists; `docs/MULTIPLAYER.md` is the
reference for the server, the event contracts, the authority model and the
deployment brief.

## Current architecture (Phases 1-6) [implemented]

```
client/   — Vite + Phaser 3. The entire game today. No network code.
  src/game/world/        — procedural facility generation (Phase 3).
    Random.js            — seeded PRNG, no gameplay knowledge.
    FacilityGenerator.js — pure generation + validation logic, no Phaser
                            import. Unit-testable standalone.
    FacilityRenderer.js  — the only Phaser-aware piece of Phase 3: turns
                            a generated facility into rendered rectangles
                            + merged physics colliders.
shared/   — Plain ES modules with no framework dependency (currently just
            shared/constants/colors.js), importable by client and,
            later, server, via relative paths.
server/   — Node + Express + Socket.IO. The authoritative match host:
            src/index.js (HTTP, socket wiring, per-room tick loop),
            scripts/smoke.mjs (18 socket-level checks).
tests/    — Node's built-in test runner (node:test), no test framework
            dependency. Covers client/src/game/entities/Player.js and
            client/src/game/world/FacilityGenerator.js.
```

## Procedural facility generation (Phase 3) [implemented]

Lives entirely under `client/src/game/world/`, split by concern:

- **Spatial representation**: a tile grid (`Grid`, in
  `FacilityGenerator.js`), each cell either wall or floor. Tile size and
  map dimensions are configurable (`DEFAULT_GENERATION_CONFIG`); pixel
  coordinates are derived from tile coordinates only at the Phaser-facing
  edge (`FacilityRenderer.js` and the facility's `startPixel`), so the
  generation logic itself never deals in pixels.
- **Algorithm**: room-placement-then-corridor-connection, not a maze or
  a cellular-automaton cave — chosen because it maps directly onto
  "interconnected rooms + corridors + dead ends" from the spec and keeps
  the validator simple (rooms and corridors are explicit rectangles, not
  inferred from noise).
  1. Place up to `roomCount` rectangular rooms at random tile positions/
     sizes, rejecting any candidate that overlaps an existing room
     (expanded by `minSpacing`) or doesn't fit with a 1-tile margin from
     the map edge. A room that can't find a non-overlapping spot within
     `maxRoomPlacementAttempts` tries is skipped, not forced in.
  2. If fewer than `minAcceptableRoomFraction` of the requested rooms
     were placed, the whole attempt is rejected (not just that room) —
     a facility with far fewer rooms than configured is treated as a
     failed attempt, not a smaller-but-valid one.
  3. Connect rooms with a minimum spanning tree over room centers (Prim's
     algorithm on Euclidean tile distance) — this guarantees every placed
     room is connected to every other by construction, before any
     validation runs.
  4. Add extra edges beyond the MST with probability
     `extraConnectionChance` (capped by `extraConnectionMaxDistance`) so
     the facility has loops/branching paths and multiple routes between
     some rooms, not just a single tree with no alternate paths.
  5. Carve each edge as a width-`corridorWidth` L-shaped path (horizontal-
     then-vertical or vice versa, randomized per edge) between the two
     room centers, clamped so corridors never carve into the outermost
     boundary ring.
- **Connectivity validation** (`validateFacility`): flood-fills
  (`floodFillReachable`, iterative 4-directional BFS/stack-based, not
  recursive, so it doesn't blow the stack on large maps) from the chosen
  start tile and checks: (a) the start tile itself is floor, (b) the
  number of reachable floor tiles equals the total floor tile count (so
  no isolated walkable pocket exists), (c) every room's center tile was
  reached, (d) the outermost ring of the grid is entirely wall (map
  boundary intact). Any failure rejects the whole attempt.
- **Retry loop**: `generateFacility` retries up to `maxRetries` full
  attempts (new room placement, new corridors, re-validated each time)
  before giving up. On exhausting retries it returns
  `{ success: false, reason, seed, attempts }` rather than returning an
  invalid grid — callers (currently `SoloScene`) are expected to check
  `success` before using the result. In 300 sequential-seed runs with the
  shipped default config, every attempt succeeded on its first try; the
  retry loop exists for robustness against edge cases and future config
  changes, not because it's commonly needed today.
- **Seeding**: `Random.js`'s `createSeededRandom` accepts a number, a
  numeric or arbitrary string (hashed via FNV-1a), or nothing (falls back
  to a time-derived seed) — either way the actual numeric seed used is
  always returned in the result, so a generation can be reproduced later
  even if the caller didn't supply one up front. `SoloScene` displays the
  current seed in a small debug-overlay text fixed to the camera.
- **Performance**: `FacilityRenderer.js` only creates a physics collider
  for wall tiles that are actually adjacent to a floor tile (solid
  interior rock the player can never reach gets no collider at all), and
  further merges adjacent exposed-wall tiles along each row into single
  rectangles, so a long wall is one physics body instead of dozens of
  one-tile bodies.

There is no network layer, no server process, and no shared gameplay-state
contracts yet. Everything runs client-side in a single Phaser.Game instance
with two scenes (MainMenu, Solo).

## Gameplay loop (Phase 4) [implemented]

Phase 4 splits the run into four layers, so the rules are testable without a
browser and reusable by a future server:

```
shared/constants/gameplay.js      interactable kinds, interaction ranges,
                                  objective + placement defaults (no framework)
client/src/game/state/GameState.js        the run's state and rules
client/src/game/systems/InteractionSystem.js  range, line of sight, prompts,
                                              per-type interaction behaviour
client/src/game/world/FacilityObjectives.js   seeded object placement + validation
client/src/game/world/PlayableFacility.js     generate -> place -> validate, retry
client/src/game/world/InteractableView.js     Phaser drawing + door collision
client/src/game/ui/Hud.js                     camera-fixed HUD
client/src/game/scenes/{Solo,Pause,MissionComplete}Scene.js
```

- **`GameState` is the single source of truth.** Objective stage, collected
  fragments, activated terminals, open doors, extraction state, mission
  completion and pause live here and nowhere else. Scenes read it and call
  methods on it; they do not keep their own copies. Every method returns a
  plain result object, so a scene can render "why did that fail" without
  reaching into internals.
- **Duplicate actions are prevented at the state layer, not the input layer.**
  Collecting a fragment, activating a terminal, opening a door and starting
  extraction all reject a repeat and report `duplicate: true`. A bounced key
  or a double click cannot double-count.
- **Interaction is data-in, decision-out.** `findInteractable(playerPixel,
  objects, { grid, tileSize, gameState, doors })` picks the nearest object
  inside its own range with an unobstructed Bresenham line of sight. Closed
  doors are LOS blockers, so nothing can be interacted with through a door.
- **Placement is derived from the seed.** `planObjectives(facility, options)`
  uses `createSeededRandom(seed + ':objectives')`, so the same seed reproduces
  the layout *and* the object placement. It validates every object against the
  grid and a flood fill from the start tile, and returns `{ success: false,
  reason }` rather than an incomplete map.
- **The gate is structural, not cosmetic.** The extraction room is only
  accepted if every one of its openings is a normal doorway, and a door is
  placed on each one. The unit tests assert that the extraction terminal is
  *unreachable* while the doors are closed, so a map cannot be generated where
  the lock can be walked around.
- **Pause is scene-level.** `PauseScene` runs as an overlay while the Solo
  scene is paused by Phaser, so movement, stamina and extraction stop instead
  of being skipped. `GameState.paused` mirrors it for the HUD and for
  `updateExtraction`'s own guard.

### Why this shape matters for multiplayer

`GameState`, `InteractionSystem` and `FacilityObjectives` have no Phaser
import. That is deliberate: in multiplayer, the server would own
`GameState` and run the same `resolveInteraction` calls against validated
player positions, while the client keeps only rendering and input capture.
The client already talks to `GameState` through methods and result objects
rather than mutating fields, so there is no rewrite waiting here.

## THE HUNTER (Phase 5) [implemented]

Four layers, same rule as Phase 4: the rules are pure and testable, the Phaser
layer only draws and moves.

```
shared/constants/hunter.js            every tunable + noise strengths
client/src/game/world/GridMath.js     tiles, Bresenham LOS, wall counting
client/src/game/ai/Pathfinding.js     A* + nearest-walkable + direct-line test
client/src/game/ai/Perception.js      vision + hearing (the only knowledge source)
client/src/game/ai/Adaptation.js      bounded behaviour learning
client/src/game/ai/HunterStateMachine.js  7 states, one handler each
client/src/game/entities/Hunter.js    Phaser entity: visuals, body, path following
client/src/game/systems/AudioEvents.js cue plumbing with safe fallbacks
```

### The knowledge boundary

This is the design that makes the fairness claims checkable rather than
aspirational:

- `HunterBrain.update(dt, { perception, heard, signals })` is the only way the
  brain learns anything. `perception.playerPixel` is populated by the entity
  **only** when `Perception.computePerception` returned `visible: true`.
- `heard` events carry a position with up to `noisePositionError` (48px) of
  error, already attenuated per wall. They never carry identity.
- `brain.lastKnownPlayerPos` is written in exactly one place, inside the
  `if (perception.visible && perception.playerPixel)` branch of `update`.
  `brain.lastNoisePos` is the approximate sound position; `brain.position` is
  the Hunter's own body. A search falls back through those three in order.
- A unit test passes coordinates with `visible: false` for five seconds and
  asserts `lastKnownPlayerPos` stays null; the browser suite repeats it live.

### Vision and hearing

Vision = distance ≤ `visionRadius × visionMultiplier`, angle inside
`visionHalfAngleDeg` (or within `closeSenseRadius`), and a Bresenham line of
sight over the grid with closed-door tiles treated as walls. Hearing =
`effectiveStrength = strength × wallAttenuation^walls`, heard when
`effectiveStrength ≥ hearingMinStrength` and the distance is inside
`hearingBaseRadius × effectiveStrength × hearingMultiplier`.

Perception runs on its own 100ms interval and its result is cached between
checks; noise events are queued and each is evaluated exactly once. Footsteps
are emitted at 0.55s (walk) / 0.34s (sprint) intervals, never per frame.

### State machine

Seven states, each a small handler object with its own blackboard slice. A
transition hands off to the new state's handler in the same tick (bounded to 3
hand-offs), so a transition is never a one-frame stall with no target. The
state sets a target point; the entity does the pathfinding, throttled to 320ms
normally and 220ms in a chase, with a stuck detector that forces one repath
before giving up on a target.

### Adaptation

`AdaptationModel` counts sprint seconds, idle seconds, interaction kinds and a
room-visit histogram, derives targets from them, and drifts the live modifiers
toward those targets at `lerpRate` per second, clamped to the caps in
`shared/constants/hunter.js`. It has no access to positions, and
`getSnapshot()` is asserted in tests to contain no coordinates.

### Pathfinding

A* on the tile grid, 4-directional, Manhattan heuristic, binary-heap open set,
bounded to `maxPathNodes`. `blockedTiles` comes from the live door state, so
opening a door immediately changes what the Hunter can reach; closing is not
possible in Phase 4/5, but the same hook would handle it.

### Multiplayer note

`Perception`, `Adaptation`, `Pathfinding` and `HunterStateMachine` are all
Phaser-free. In a server-authoritative build the brain and perception move to
the server unchanged, and the client keeps only `Hunter.js`'s rendering.

## Equipment, atmosphere and audio (Phase 6) [implemented]

```
shared/constants/equipment.js              ability params, settings defaults,
                                           atmosphere tuning
client/src/game/equipment/EquipmentSystem.js  cooldowns/charges/durations (pure)
client/src/game/equipment/EffectRules.js      throw, firewall tiles, Decoy (pure)
client/src/game/equipment/EquipmentView.js    visuals + effect lifecycle
client/src/game/world/Atmosphere.js           darkness, lights, vignette, anomaly
client/src/game/systems/AudioManager.js       buses, throttling, ambience
client/src/game/systems/AudioEvents.js        the synthesiser underneath it
client/src/game/systems/Settings.js           validation + persistence (pure)
client/src/game/systems/SettingsStore.js      one shared, observable store
client/src/game/scenes/SettingsScene.js       the settings screen
```

### Ability flow

Input (keys 1-5) is latched into `abilityQueue` by keyboard handlers, so a tap
shorter than a frame still registers and a held key does not repeat.
`SoloScene.updateEquipment` drains the queue, calls
`EquipmentSystem.activate()`, and turns the returned effect into a world
effect through `EquipmentView`. The system — not the scene — decides whether
an activation is legal (cooldown, charges, already-active), so the rules are
identical for every ability and are unit-tested without a browser.

The Firewall is the one ability with a precondition the scene must check: if
`EquipmentView.deployFirewall` finds no walkable tile, the scene reports
failure **without** spending a charge.

### How the abilities touch the existing systems

- **Noise** goes through the same `emitNoise()` path as footsteps, so the
  Signal Cloak's `noiseMultiplier` applies to every source in one place, and
  the Hunter's hearing rules are unchanged.
- **Firewalls** are merged into `hunterBlockedTiles()` alongside closed doors,
  which is the single set fed to the Hunter's pathfinding — so a barrier is
  respected by A* and by collision without a special case.
- **The cloak** is a `stealth.visibilityMultiplier` passed into
  `Hunter.update`, multiplied with the Hunter's own adapted vision. Perception
  rules stay in one module; the cloak only changes a factor.
- **The decoy** is a `Decoy` instance in `EquipmentView`; its footsteps are
  ordinary noise events tagged `source: 'decoy'`, and the Hunter identifies it
  by proximity, exactly like any other investigation.

### Atmosphere

A single `RenderTexture` darkness layer, camera-fixed, redrawn every 60ms:
`fill(dark)` then `erase(lightBrush)` at the player and at any nearby
emergency lights. The light brush is a radial-gradient canvas texture generated
once. The danger vignette and the scan anomaly are separate camera-fixed
objects at depths 62-63. Everything sits below the HUD (98+), so no effect can
obscure HUD text, and the player's own light hole guarantees the player, the
Hunter and nearby objects stay readable. Graphics quality "low" removes the
lights and anomalies; effects intensity "reduced" scales the alphas.

### Audio

`AudioManager` is the only audio entry point. It maps each cue to a bus, reads
that bus's effective volume (master × bus, zero when muted), applies a
per-cue throttle window, and hands the cue to `AudioEvents`, which synthesises
it. The ambient bed is one oscillator with its own gain. `unlock()` runs on the
first keypress or click because browsers block audio before a gesture, and
`destroy()` closes the context on scene shutdown. Every call is wrapped in
try/catch, so a machine with no audio device simply gets silence.

### Settings

`Settings.sanitizeSettings` is the single validator: it clamps numbers, rejects
wrong types, falls back on unknown enum values and reports what it repaired.
`SettingsStore` holds the live object, persists on every change and notifies
listeners (the audio manager subscribes so volume changes apply live).

## Future multiplayer architecture (design direction, not yet built)

**Model: server-authoritative multiplayer, with a local simulation adapter
for solo mode.**

### Why this model

An adaptive AI (the Hunter) that "learns" player behavior, plus an
asymmetric mode where one human plays the Hunter, both require a trusted
source of truth. If the Hunter's state or perception lived purely on each
client, a Hunter-playing client could read information it shouldn't (e.g.
see through walls), and a survivor client could lie about its own position
or noise level. Server authority over gameplay-critical state removes that
class of problem.

### Client-side systems (always, in every mode)

- Rendering, camera, input capture, UI/HUD, audio playback.
- Local prediction of the controlled player's movement (so solo and
  networked play both feel responsive).
- Interpolation/reconciliation of remote entity positions (multiplayer
  only — irrelevant in solo, since there are no remote entities).

### Server-authoritative systems (multiplayer only, eventually)

- Canonical player position/state (post-validation).
- Hunter AI state machine, perception, and adaptation profile — this is
  the system that most needs to be un-spoofable, especially for a human
  Hunter in asymmetric mode.
- Procedural facility layout (generated once per match, server picks the
  seed, broadcasts the result so all clients render the same facility).
- Objective state, extraction conditions, win/loss conditions.
- Equipment cooldowns/validity (a client claiming "ability ready" must be
  checked against server-tracked cooldown state).

### Solo mode: local simulation adapter

Solo mode must not require a remote server or network connection (this is
an explicit requirement, and also matches how Phase 1 already works today
with zero network code). The approach: the same gameplay-rule modules
(movement rules, Hunter decision logic, objective/extraction conditions)
are written as plain functions/classes with no transport dependency, and:

- In **multiplayer**, those modules run inside the Socket.IO server
  process, and clients only send inputs / receive authoritative state.
- In **solo**, those same modules run inside the client process directly,
  driven by an in-process "local simulation adapter" that mimics the
  server's role (receives local input, calls the same rule functions,
  hands state straight back) without any network hop.

This is why shared rule logic should be written as transport-agnostic
modules from the start — not duplicated once for "client-solo" and again
for "server-authoritative" — even though no such module exists yet. The
existing `Player.js` movement/stamina logic is a reasonable template for
this: pure, input-in/state-out, no Phaser-specific code mixed into the
math itself (it currently touches `this.sprite.body` directly for
velocity, which is fine for Phase 1's solo-only scope, but when this
logic moves into a shared rule module, the physics-engine binding and the
rule math should be separated).

### Shared data structures (design intent, not yet implemented)

Planned (not created in this pass, to avoid building abstractions before
anything consumes them):

- A player input contract (keys/intents sent per tick: movement vector,
  sprint flag, interact flag, equipment-use flag).
- A world/state snapshot contract (positions, Hunter state visible to
  each client's permission level, objective/extraction status).
- A facility-layout contract (whatever procedural generation emits, so
  server and all clients can reproduce/receive the same map).

These will likely live under `shared/` once Phase 9 (multiplayer) needs them — defining their exact
shape now, before either system exists, would be speculative.

### Transport: Socket.IO (future, Phase 9)

- Server owns one authoritative game-loop tick; broadcasts state deltas
  to connected clients over Socket.IO.
- Clients send input events (not raw actions like "I moved to X,Y") so
  the server can validate movement/collision itself.
- Solo mode never opens a Socket.IO connection at all — the local
  simulation adapter replaces the network entirely, so offline/solo play
  has no server dependency.

### Hosting implication (flagged, not solved here)

Socket.IO needs a persistent, long-lived process. The current
`vercel.json` deploys only the static client build, which works today and
will keep working for solo play. A persistent Socket.IO server is not a
natural fit for Vercel's serverless function model — this needs a hosting
decision (e.g. a separate always-on host for the server process) before
Phase 9 starts. Not solved in this pass; flagging per the audit.

## Non-goals of this document

This document intentionally does not specify exact message schemas, tick
rates, reconciliation algorithms, or Hunter AI internals. Those are
Phase 5 / Phase 9 design work and would be speculative to lock now.

## Phase 7 — replay, persistence and the depth contract

### The recording pipeline

A run is recorded by `GhostRecorder` (pure) and replayed by `GhostPlayer`
(pure maths) through `GhostView` (Phaser). The three are deliberately separate
so the format and the interpolation can be unit-tested without a browser.

- Sampling is interval-based (10Hz, `RECORD_INTERVAL_MS`), not per frame: the
  scene calls `sample()` every frame and the recorder stores one point per
  interval. Samples are `{t, x, y, f, m, s}` with rounded numbers.
- Discrete events (ability use, interactions) are stored separately as
  `{t, type, d}`, capped at 400.
- A recording is only valid on the seed it was recorded on. Positions are
  absolute pixels, so `isCompatible()` gates playback: a ghost from another
  layout would walk through walls.
- Playback interpolates between samples, so a ghost moves smoothly at any
  frame rate, clamps a huge frame delta to 250ms so a tab hitch cannot skip the
  recording, and hides itself when it reaches the end.

### The save file

One versioned JSON document (`deadair.save`, `SAVE_VERSION = 1`) holds
`progression`, `recordings` and `history`. `GhostStore` owns every read and
write; nothing else touches storage.

- Reading is defensive: unreadable JSON is discarded, a version from a newer
  build is refused rather than guessed at, an older version is migrated, and
  individual bad fields are repaired and reported (`repaired`) so the UI can
  say what it fixed.
- Recordings and history are capped by count and a recording by serialised
  size. On a quota error the store drops the oldest recording and retries; if
  writes still fail it keeps working in memory and sets `degraded`.
- `Progression` and `Statistics` are pure functions over that document, so the
  statistics screen cannot drift from the run history: both are computed from
  the same saved numbers.

### The depth contract

Phase 6's darkness layer covers the whole screen at depth 60. Anything drawn
below it is dimmed, which is why a fragment in an unlit corner became
invisible. Every renderer now takes its depth from
`shared/constants/layers.js`, and `tests/unit/layers.test.js` asserts the
ordering: ground < Hunter < darkness < danger/anomaly < interactables < player
< HUD. Add a new visible object by giving it a depth from that table, not a
literal.

## Phase 8 — input, layout and cameras on a phone

### One action state

`InputActions` is the only thing the game reads for input. Keyboard writes a
digital intent (`moveX`/`moveY` of -1, 0 or 1) and the touch controls write an
analog one (a vector of length 0..1). The touch intent wins while a finger is
on the stick and is dropped the moment it lifts, which is what prevents the
classic "the player keeps walking after I let go" bug. One-shot actions are
queued rather than polled, so a tap shorter than a frame still counts exactly
once, and the queues are cleared on pause, blur and rotation.

`Player.applyIntent()` is the single movement path: it normalises the
direction, scales speed by the magnitude, drains stamina when sprinting and
derives the noise level from both sprint and stick travel. `Player.update(keys)`
still exists and simply converts keys into an intent, which is why the Phase 4
keyboard tests never had to change.

### Layout is maths, not screenshots

Two pure modules own every position on screen:

- `input/MobileLayout.js` places the joystick, sprint button, interaction
  button and ability buttons. Portrait stacks the abilities up the right edge
  under the seed panel; landscape puts them in a row along the bottom between
  the stick and the interaction button, because a five-button column cannot fit
  a 375px-tall screen without shrinking to an unusable size. Both account for
  safe-area insets and shrink rather than overlap when space runs out.
- `ui/hudLayout.js` places the HUD column, the seed panel, the ability readout,
  the prompt and the extraction bar, and moves the prompt above the control
  band when touch controls are showing.

Both are covered by tests that assert no two controls overlap, nothing leaves
the viewport, the middle of the screen stays clear, and the HUD panels never
collide.

### Two cameras

The canvas fills the window (`Scale.RESIZE`) and the world camera zooms in on
small screens so the player stays readable. Camera zoom would scale the HUD
with it, so the run scene adds a second camera at zoom 1 that renders the HUD
and the touch controls, while the world camera ignores those objects and the UI
camera ignores everything else. New objects (effects, decoys, the Hunter) are
picked up by a cheap re-sync when the display list length changes.

### Audio and backgrounding

The audio manager already unlocks on the first gesture. The run scene now
listens for `visibilitychange`: a hidden tab pauses the run and clears the
action state, so returning to the game cannot resume with a finger that is no
longer on the glass.
