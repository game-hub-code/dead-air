import Phaser from 'phaser';
import { COLORS } from '../../../../shared/constants/colors.js';
import { THEME_ACCENTS } from '../../../../shared/constants/progression.js';
import { InputActions } from '../input/InputActions.js';
import { TouchControls } from '../input/TouchControls.js';
import { safeAreaInsets } from '../input/SafeArea.js';
import { INTERACTABLE_TYPE, INTERACTION_RANGE } from '../../../../shared/constants/gameplay.js';
import { Player } from '../entities/Player.js';
import { renderFacility } from '../world/FacilityRenderer.js';
import { generatePlayableFacility } from '../world/PlayableFacility.js';
import { InteractableView } from '../world/InteractableView.js';
import { GhostRecorder } from '../replay/GhostRecorder.js';
import { GhostView } from '../replay/GhostView.js';
import { createGhosts } from '../replay/GhostPlayer.js';
import { ghostStore } from '../replay/GhostStore.js';
import { applyRunResult, reconcileSelection, currentTitle } from '../state/Progression.js';
import { historyEntry } from '../state/Statistics.js';
import { GameState } from '../state/GameState.js';
import { Hud } from '../ui/Hud.js';
import {
  findInteractable,
  buildPrompt,
  resolveInteraction,
  closedDoorTileKeys,
} from '../systems/InteractionSystem.js';
import { HunterBrain } from '../ai/HunterStateMachine.js';
import { AdaptationModel } from '../ai/Adaptation.js';
import { makeNoiseEvent } from '../ai/Perception.js';
import { Hunter } from '../entities/Hunter.js';
import { AudioManager } from '../systems/AudioManager.js';
import { HUNTER_STATE, NOISE_EVENT } from '../../../../shared/constants/hunter.js';
import { EquipmentSystem } from '../equipment/EquipmentSystem.js';
import { EquipmentView } from '../equipment/EquipmentView.js';
import { Atmosphere } from '../world/Atmosphere.js';
import { settingsStore } from '../systems/SettingsStore.js';
import { ABILITY_ID, ATMOSPHERE_CONFIG } from '../../../../shared/constants/equipment.js';
import { computeThrowTarget } from '../equipment/EffectRules.js';
import { hasLineOfSight, pixelToTile } from '../world/GridMath.js';
import { chooseHunterSpawn, patrolOrderFor } from '../world/HunterSpawn.js';

/** Audio cue for each kind of world noise. */
const NOISE_CUES = {
  [NOISE_EVENT.WALK_STEP]: 'step',
  [NOISE_EVENT.SPRINT_STEP]: 'sprint-step',
  [NOISE_EVENT.INTERACT]: 'interact',
  [NOISE_EVENT.DOOR_OPEN]: 'door',
  [NOISE_EVENT.TERMINAL]: 'terminal',
  [NOISE_EVENT.EXTRACTION]: 'terminal',
  [NOISE_EVENT.FRAGMENT]: 'interact',
  'decoy-step': 'decoy',
  'noise-bomb': 'bomb',
};

/** Which adaptation bucket each interaction feeds. */
const INTERACTION_BEHAVIOUR = {
  [INTERACTABLE_TYPE.FRAGMENT]: 'fragment',
  [INTERACTABLE_TYPE.DATA_TERMINAL]: 'terminal',
  [INTERACTABLE_TYPE.ACCESS_PANEL]: 'panel',
  [INTERACTABLE_TYPE.SECURITY_DOOR]: 'door',
  [INTERACTABLE_TYPE.EXTRACTION]: 'extraction',
};

/** The sound each interaction makes. */
const NOISE_BY_INTERACTION = {
  [INTERACTABLE_TYPE.FRAGMENT]: NOISE_EVENT.FRAGMENT,
  [INTERACTABLE_TYPE.DATA_TERMINAL]: NOISE_EVENT.TERMINAL,
  [INTERACTABLE_TYPE.ACCESS_PANEL]: NOISE_EVENT.TERMINAL,
  [INTERACTABLE_TYPE.SECURITY_DOOR]: NOISE_EVENT.DOOR_OPEN,
  [INTERACTABLE_TYPE.EXTRACTION]: NOISE_EVENT.EXTRACTION,
};

/**
 * Phase 4: the playable run.
 *
 * Generation + objective placement come from world/PlayableFacility.js (pure,
 * unit-tested); this scene wires them into Phaser and drives the loop:
 * movement, interaction, objectives, doors, extraction, HUD, pause.
 */
export class SoloScene extends Phaser.Scene {
  constructor() {
    super('Solo');
  }

  /**
   * @param {{ seed?: number|string, objectives?: object }} [data]
   */
  create(data) {
    this.playable = generatePlayableFacility({
      seed: data?.seed,
      objectives: data?.objectives,
    });

    if (!this.playable.success) {
      this.showGenerationFailure(this.playable);
      return;
    }

    const { facility, plan } = this.playable;
    const tileSize = facility.config.tileSize;

    this.facility = facility;
    const { wallsGroup, worldWidth, worldHeight, startPixel } = renderFacility(this, facility, COLORS);
    this.walls = wallsGroup;

    this.physics.world.setBounds(0, 0, worldWidth, worldHeight);
    this.cameras.main.setBounds(0, 0, worldWidth, worldHeight);

    // --- gameplay state (single source of truth) ---
    this.gameState = new GameState({ ...this.playable.objectiveConfig, seed: this.playable.seed });
    for (const obj of plan.interactables) {
      if (obj.type === INTERACTABLE_TYPE.FRAGMENT) this.gameState.registerFragment(obj.id);
      if (obj.type === INTERACTABLE_TYPE.DATA_TERMINAL || obj.type === INTERACTABLE_TYPE.ACCESS_PANEL) {
        this.gameState.registerTerminal(obj.id, obj.type);
      }
    }
    for (const door of plan.doors) this.gameState.registerDoor(door.id, door.rule);

    // --- world objects ---
    this.interactableView = new InteractableView(this, plan, tileSize);
    this.interactableObjects = this.interactableView.getInteractables();
    this.doorObjects = this.interactableView.getDoors();
    this.extractionObject = this.interactableObjects.find((o) => o.type === INTERACTABLE_TYPE.EXTRACTION) ?? null;

    // --- player ---
    this.player = new Player(this, startPixel.x, startPixel.y);
    this.physics.add.collider(this.player.sprite, this.walls);
    this.physics.add.collider(this.player.sprite, this.interactableView.doorsGroup);
    this.cameras.main.startFollow(this.player.sprite, true, 0.12, 0.12);

    // --- THE HUNTER (Phase 5) ---
    this.setupHunter();

    // --- input ---
    this.keys = this.input.keyboard.addKeys({
      w: Phaser.Input.Keyboard.KeyCodes.W,
      a: Phaser.Input.Keyboard.KeyCodes.A,
      s: Phaser.Input.Keyboard.KeyCodes.S,
      d: Phaser.Input.Keyboard.KeyCodes.D,
      up: Phaser.Input.Keyboard.KeyCodes.UP,
      down: Phaser.Input.Keyboard.KeyCodes.DOWN,
      left: Phaser.Input.Keyboard.KeyCodes.LEFT,
      right: Phaser.Input.Keyboard.KeyCodes.RIGHT,
      shift: Phaser.Input.Keyboard.KeyCodes.SHIFT,
      e: Phaser.Input.Keyboard.KeyCodes.E,
    });

    // Phase 8: one action state that both keyboard and touch write into, so
    // the player and the equipment never read keys or pointers directly.
    this.actions = new InputActions();

    this.input.keyboard.on('keydown-ESC', () => this.openPause());
    // E is latched from the key event and consumed once in update(), so a
    // very short tap (down and up inside one frame) still registers — a
    // JustDown() poll can miss those. `event.repeat` stops a held key from
    // firing the same interaction over and over.
    this.input.keyboard.on('keydown-E', (event) => {
      if (!event.repeat) this.actions.pressInteract();
    });
    this.events.on('paused-closed', () => this.handleResume());

    // --- HUD ---
    // Cosmetics are read through reconcileSelection so an unearned theme can
    // never be applied just because it sits in the save file.
    const profile = reconcileSelection(ghostStore.progression);
    this.hud = new Hud(this, {
      accentCss: THEME_ACCENTS[profile.selectedTheme]?.accentCss ?? '#35d9e8',
      title: currentTitle(profile) ?? '',
    });
    this.hud.pushMessage(`Facility online — recover ${this.gameState.requiredFragments} fragments.`, 'good');

    // --- Phase 8: on-screen controls ---
    // 'auto' shows them only on a device that reports touch; 'on'/'off' force
    // the choice from the settings screen.
    const wantsTouch =
      this.settings.touchControls === 'on' ||
      (this.settings.touchControls !== 'off' && this.sys.game.device.input.touch === true);
    this.touch = wantsTouch
      ? new TouchControls(this, this.actions, {
          settings: this.settings,
          abilityCount: this.equipment.ids.length,
          accentCss: THEME_ACCENTS[profile.selectedTheme]?.accentCss ?? '#35d9e8',
        })
      : null;
    this.hud.applyLayout(this.scale.width, this.scale.height, { touch: Boolean(this.touch) });
    this.applyCameraZoom();
    this.setupUiCamera();
    // Phase 8: a phone that goes to the home screen must not keep running in
    // the background, and a finger still on the glass when it comes back must
    // not still be steering.
    this.onVisibilityChange = () => {
      if (typeof document === 'undefined' || !document.hidden) return;
      this.actions.reset();
      if (!this.gameState?.paused && !this.completed) this.openPause();
    };
    if (typeof document !== 'undefined') document.addEventListener('visibilitychange', this.onVisibilityChange);

    this.scale.on('resize', this.handleResize, this);
    this.events.once('shutdown', () => {
      if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', this.onVisibilityChange);
      this.scale.off('resize', this.handleResize, this);
      this.touch?.destroy();
      this.touch = null;
    });

    this.nearest = null;
    this.lastFacing = 0;
    this.runStartedAt = this.time.now;
    this.interactionLockedUntil = 0;
    this.escLockedUntil = 0;
    this.completed = false;

    // --- Phase 7: ghost replay and run recording ---
    this.recorder = new GhostRecorder({ seed: this.playable.seed }).start(this.runStartedAt);
    this.ghosts = new GhostView(this, createGhosts(ghostStore.recordings, this.playable.seed), {
      skin: ghostStore.progression.selectedGhostSkin,
    });
    this.distanceTravelled = 0;
    this.lastPlayerPosition = { x: this.player.x, y: this.player.y };
    this.abilityUses = {};
    if (this.ghosts.count > 0) {
      this.hud.pushMessage(`Ghost replay: ${this.ghosts.count} earlier run(s) on this map.`, 'good');
    }

    this.interactableView.syncState(this.gameState);
  }

  update(time, delta) {
    if (!this.player || this.completed) return;
    if (this.gameState.paused) return; // paused scene should not update; belt and braces

    const deltaSeconds = delta / 1000;
    this.actions.setKeyboardIntent({
      moveX: (this.keys.d?.isDown || this.keys.right?.isDown ? 1 : 0) - (this.keys.a?.isDown || this.keys.left?.isDown ? 1 : 0),
      moveY: (this.keys.s?.isDown || this.keys.down?.isDown ? 1 : 0) - (this.keys.w?.isDown || this.keys.up?.isDown ? 1 : 0),
      sprint: this.keys.shift?.isDown === true,
    });
    this.player.applyIntent(this.actions.intent, deltaSeconds);

    // Phase 7: record this run and replay earlier ones on the same seed.
    this.trackRunMovement(deltaSeconds);

    // Nearest interactable within range and in sight.
    this.nearest = findInteractable(
      { x: this.player.x, y: this.player.y },
      this.interactableObjects,
      {
        grid: this.facility.grid,
        tileSize: this.facility.config.tileSize,
        gameState: this.gameState,
        doors: this.doorObjects,
      }
    );
    const prompt = this.nearest ? buildPrompt(this.nearest.object, this.gameState) : null;
    this.hud.setPrompt(prompt);
    this.touch?.setPrompt(prompt);

    // Interaction input: one latched press = one interaction.
    if (this.actions.consumeInteract()) {
      if (time >= this.interactionLockedUntil && this.nearest) {
        this.interact(this.nearest.object);
      }
    }

    // Extraction sequence.
    if (this.gameState.extractionState === 'in-progress') {
      const extractionRange = INTERACTION_RANGE[INTERACTABLE_TYPE.EXTRACTION] * 1.15;
      const distance = this.extractionObject
        ? Phaser.Math.Distance.Between(
            this.player.x,
            this.player.y,
            this.extractionObject.pixel.x,
            this.extractionObject.pixel.y
          )
        : Infinity;
      if (distance > extractionRange) {
        this.gameState.cancelExtraction('left the terminal');
        this.hud.pushMessage('Extraction interrupted — left terminal.', 'warn');
      } else {
        const tick = this.gameState.updateExtraction(deltaSeconds);
        if (tick.completed) {
          this.completeMission();
          return;
        }
      }
    }

    this.updateHunter(deltaSeconds);
    this.updateEquipment(deltaSeconds);
    this.updateAtmosphere(deltaSeconds);

    this.interactableView.syncState(this.gameState);
    this.hud.update(this.gameState);
    const abilityState = this.equipment.getState();
    this.hud.updateAbilities(abilityState);
    this.touch?.setAbilityState(abilityState);
    this.ghosts.update(delta);
  }

  /** Phase 7: samples the recorder and keeps the travelled distance. */
  trackRunMovement(deltaSeconds) {
    const x = this.player.x;
    const y = this.player.y;
    const step = Math.hypot(x - this.lastPlayerPosition.x, y - this.lastPlayerPosition.y);
    // Ignore teleport-sized jumps (respawns, scene restarts).
    if (step > 0 && step < 200) this.distanceTravelled += step;
    this.lastPlayerPosition = { x, y };

    const elapsedMs = this.time.now - this.runStartedAt;
    this.recorder?.sample(
      {
        x,
        y,
        facing: this.playerFacing(),
        moving: step > 0.5,
        sprinting: this.player.isSprinting,
      },
      elapsedMs
    );
  }

  /** Phase 7: counts one successful ability activation for the profile. */
  recordAbilityUse(id) {
    this.abilityUses[id] = (this.abilityUses[id] ?? 0) + 1;
    this.recorder?.recordEvent('ability', { id }, this.time.now - this.runStartedAt);
  }

  /**
   * Phase 7: ends the run's recording, saves it, appends the history row and
   * folds the result into the persistent profile. Safe to call twice.
   */
  finishRun(outcome, cause = null) {
    if (this.runFinished) return;
    this.runFinished = true;
    const survivedSeconds = (this.time.now - this.runStartedAt) / 1000;
    const fragments = this.gameState.collectedCount;
    const requiredFragments = this.gameState.requiredFragments;

    const recording = this.recorder?.stop({
      outcome,
      cause,
      collected: fragments,
      required: requiredFragments,
      durationSeconds: survivedSeconds,
    });
    if (recording) ghostStore.addRecording(recording);

    ghostStore.addHistory(
      historyEntry({
        outcome,
        seed: this.playable.seed,
        survivedSeconds,
        fragments,
        requiredFragments,
        cause,
        distance: this.distanceTravelled,
      })
    );

    const { progression } = applyRunResult(ghostStore.progression, {
      outcome,
      survivedSeconds,
      fragments,
      requiredFragments,
      distance: this.distanceTravelled,
      hunterEncounters: this.adaptation?.encounterCount ?? 0,
      abilityUses: this.abilityUses,
    });
    ghostStore.setProgression(reconcileSelection(progression));
  }

  interact(object) {
    const result = resolveInteraction(object, this.gameState);
    this.hud.pushMessage(result.message, result.ok ? 'good' : 'warn');
    this.interactableView.syncState(this.gameState);
    this.hud.update(this.gameState);

    if (result.ok) {
      this.recorder?.recordEvent('interact', { type: object.type }, this.time.now - this.runStartedAt);
      this.adaptation.recordInteraction(INTERACTION_BEHAVIOUR[object.type] ?? 'other');
      this.emitNoise(NOISE_BY_INTERACTION[object.type] ?? NOISE_EVENT.INTERACT, object.pixel);
    }
  }

  // ------------------------------------------------------------------ Hunter

  setupHunter() {
    const { facility } = this.playable;
    const ts = facility.config.tileSize;
    const centreOf = (room) => ({
      x: (room.x + room.w / 2) * ts,
      y: (room.y + room.h / 2) * ts,
    });

    // Where the Hunter starts (Phase 7 fix): far by walking distance, never in
    // the player's room, never with a clear line of sight to the player, never
    // inside the gated extraction room.
    this.hunterSpawn = chooseHunterSpawn(facility, this.playable.plan);
    const spawn = this.hunterSpawn.pixel;
    if (this.hunterSpawn.relaxed) {
      // Recorded rather than hidden: on a cramped facility one rule had to give.
      this.hunterSpawnNote = `spawn relaxed: ${this.hunterSpawn.relaxed}`;
    }

    this.adaptation = new AdaptationModel();

    // --- audio + settings (Phase 6) ---
    this.settings = settingsStore.get();
    this.audio = new AudioManager({ settings: this.settings });
    this.game.registry.set('audioManager', this.audio);
    // Browsers block audio until a real gesture; the first key or click unlocks it.
    const unlock = () => {
      this.audio.unlock();
      this.audio.startAmbience();
    };
    this.input.keyboard.once('keydown', unlock);
    this.input.once('pointerdown', unlock);

    // --- equipment (Phase 6) ---
    this.equipment = new EquipmentSystem();
    this.equipmentView = new EquipmentView(this, {
      grid: facility.grid,
      tileSize: ts,
      audio: this.audio,
    });
    this.abilityQueue = [];
    this.scanRevealUntil = 0;
    this.scanMarkers = [];
    const KEY_NAMES = ['ONE', 'TWO', 'THREE', 'FOUR', 'FIVE'];
    for (const id of this.equipment.ids) {
      const key = this.equipment.getSlot(id).def.key;
      this.input.keyboard.on(`keydown-${KEY_NAMES[Number(key) - 1]}`, (event) => {
        if (event.repeat) return;
        this.actions.pressAbility(id);
      });
    }

    // --- atmosphere (Phase 6) ---
    this.atmosphere = new Atmosphere(this, {
      rooms: facility.rooms,
      tileSize: ts,
      settings: this.settings,
    });
    this.atmosphere.create();

    this.events.once('shutdown', () => this.cleanupScene());

    // Patrol starts at the waypoint nearest the Hunter, so the first thing it
    // does is not march straight to the player's starting room.
    this.patrolWaypoints = patrolOrderFor(facility.rooms.map(centreOf), spawn);

    this.hunterBrain = new HunterBrain({
      patrolWaypoints: this.patrolWaypoints,
      rooms: facility.rooms,
      tileSize: ts,
      adaptation: this.adaptation,
    });

    this.hunter = new Hunter(this, {
      brain: this.hunterBrain,
      grid: facility.grid,
      tileSize: ts,
      getBlockedTiles: () => this.hunterBlockedTiles(),
      startPixel: spawn,
      audio: this.audio,
    });

    this.physics.add.collider(this.hunter.sprite, this.walls);
    this.physics.add.collider(this.hunter.sprite, this.interactableView.doorsGroup);

    this.footstepTimer = 0;
    this.roomSampleTimer = 0;
    this.hunterSpawnPixel = spawn;
  }

  /**
   * Queues a discrete sound event for the Hunter. Never called per frame.
   * The Signal Cloak scales the strength here, so every sound source (steps,
   * interactions, bombs, decoys) is damped by the same rule.
   */
  emitNoise(kind, pixel, strengthOverride) {
    if (!this.hunter) return;
    const modifiers = this.equipment ? this.equipment.getModifiers() : { noiseMultiplier: 1 };
    const base = strengthOverride ?? undefined;
    const event = makeNoiseEvent(kind, pixel, base);
    event.strength *= modifiers.noiseMultiplier;
    this.hunter.queueNoise(event);

    const cue = NOISE_CUES[kind];
    if (cue) this.audio?.play(cue);
  }

  // ------------------------------------------------------------- equipment

  updateEquipment(deltaSeconds) {
    const dt = deltaSeconds;

    // Expired duration abilities (cloak ending, etc).
    for (const event of this.equipment.update(dt)) {
      if (event.type === 'expired' && event.id === ABILITY_ID.SIGNAL_CLOAK) {
        this.equipmentView.setCloaked(false, this.player.sprite);
        this.hud.pushMessage('Signal cloak down.', 'info');
      }
    }

    // Queued activations (one per press or tap, never per frame). Both the
    // keyboard and the touch buttons feed this queue.
    this.abilityQueue.push(...this.actions.consumeAbilities());
    while (this.abilityQueue.length > 0) {
      this.activateAbility(this.abilityQueue.shift());
    }

    // Decoys and firewalls tick here.
    const out = this.equipmentView.update(dt, {
      hunterPixel: { x: this.hunter.x, y: this.hunter.y },
      playerPixel: { x: this.player.x, y: this.player.y },
    });
    for (const event of out.noiseEvents) {
      this.emitNoise('decoy-step', event.pixel, event.strength);
    }
    for (const position of out.identified) {
      this.hud.pushMessage('The Hunter dismissed the decoy.', 'warn');
    }

    this.updateScanReveal();
  }

  activateAbility(id) {
    const slot = this.equipment.getSlot(id);
    if (!slot) return;

    // The firewall needs somewhere to go; check before spending a charge.
    if (id === ABILITY_ID.FIREWALL) {
      const preview = this.equipmentView.deployFirewall(
        { x: this.player.x, y: this.player.y },
        this.playerFacing(),
        this.hunterBlockedTiles()
      );
      if (!preview) {
        this.audio?.play('ability-fail');
        this.hud.pushMessage('No room for a barrier here.', 'warn');
        return;
      }
      const result = this.equipment.activate(id);
      if (!result.ok) {
        preview.visual.destroy();
        this.equipmentView.firewalls = this.equipmentView.firewalls.filter((w) => w !== preview);
        this.reportAbilityFailure(id, result);
        return;
      }
      this.recordAbilityUse(id);
      this.audio?.play('wall');
      this.emitNoise('interact', { x: preview.visual.x, y: preview.visual.y }, 0.5);
      this.hud.pushMessage('Firewall up — it will not hold long.', 'good');
      return;
    }

    const result = this.equipment.activate(id);
    if (!result.ok) {
      this.reportAbilityFailure(id, result);
      return;
    }
    this.recordAbilityUse(id);

    switch (id) {
      case ABILITY_ID.PULSE_SCANNER: {
        this.equipmentView.pulseScan({ x: this.player.x, y: this.player.y }, slot.def.range);
        this.scanRevealUntil = this.time.now + slot.def.durationSeconds * 1000;
        this.audio?.play('scan');
        this.emitNoise('interact', { x: this.player.x, y: this.player.y }, 0.35);
        this.hud.pushMessage('Pulse scan active.', 'good');
        break;
      }
      case ABILITY_ID.NOISE_BOMB: {
        const landing = this.equipmentView.throwBomb(
          { x: this.player.x, y: this.player.y },
          this.playerFacing(),
          this.hunterBlockedTiles()
        );
        this.audio?.play('bomb');
        this.emitNoise('noise-bomb', landing.pixel, slot.def.noiseStrength);
        this.hud.pushMessage('Noise bomb away.', 'good');
        break;
      }
      case ABILITY_ID.GHOST_DECOY: {
        const target = computeThrowTarget(
          { x: this.player.x, y: this.player.y },
          this.playerFacing(),
          slot.def.deployRange,
          this.facility.grid,
          this.facility.config.tileSize,
          this.hunterBlockedTiles()
        );
        this.equipmentView.deployDecoy(target.pixel);
        this.audio?.play('decoy');
        this.hud.pushMessage('Ghost decoy deployed.', 'good');
        break;
      }
      case ABILITY_ID.SIGNAL_CLOAK: {
        this.equipmentView.setCloaked(true, this.player.sprite);
        this.audio?.play('cloak');
        this.hud.pushMessage('Signal cloak engaged.', 'good');
        break;
      }
      default:
        break;
    }
  }

  reportAbilityFailure(id, result) {
    this.audio?.play('ability-fail');
    const name = this.equipment.getSlot(id).def.label;
    if (result.reason === 'cooldown') {
      this.hud.pushMessage(`${name} recharging (${Math.ceil(result.remaining)}s).`, 'warn');
    } else if (result.reason === 'no-charges') {
      this.hud.pushMessage(`${name} has no charges left.`, 'warn');
    } else if (result.reason === 'already-active') {
      this.hud.pushMessage(`${name} is already running.`, 'warn');
    } else {
      this.hud.pushMessage(`${name} unavailable.`, 'warn');
    }
  }

  /** Direction the player is facing, falling back to the last movement. */
  playerFacing() {
    const body = this.player.sprite.body;
    if (Math.hypot(body.velocity.x, body.velocity.y) > 1) {
      this.lastFacing = Math.atan2(body.velocity.y, body.velocity.x);
    }
    return this.lastFacing ?? 0;
  }

  /** Closed doors plus live firewalls: what the Hunter cannot path through. */
  hunterBlockedTiles() {
    const blocked = closedDoorTileKeys(this.doorObjects, this.gameState);
    if (this.equipmentView) {
      for (const key of this.equipmentView.firewallBlockKeys()) blocked.add(key);
    }
    return blocked;
  }

  /**
   * Pulse scanner reveal: objects within range show through walls; the Hunter
   * is only marked when within range AND in line of sight, so the scan cannot
   * hand the player its position through a wall.
   */
  updateScanReveal() {
    const active = this.time.now < this.scanRevealUntil;
    const range = this.equipment.getSlot(ABILITY_ID.PULSE_SCANNER).def.range;

    for (const marker of this.scanMarkers) marker.destroy();
    this.scanMarkers = [];

    if (!active) {
      this.interactableView.setReveal(false);
      return;
    }

    this.interactableView.setReveal(true, range, { x: this.player.x, y: this.player.y });

    const distance = Math.hypot(this.hunter.x - this.player.x, this.hunter.y - this.player.y);
    if (distance <= range) {
      const ts = this.facility.config.tileSize;
      const visible = hasLineOfSight(
        this.facility.grid,
        pixelToTile({ x: this.player.x, y: this.player.y }, ts),
        pixelToTile({ x: this.hunter.x, y: this.hunter.y }, ts),
        this.hunterBlockedTiles()
      );
      if (visible) {
        const marker = this.add
          .circle(this.hunter.x, this.hunter.y, 22)
          .setStrokeStyle(1, COLORS.emergencyRed, 0.8)
          .setDepth(5);
        this.scanMarkers.push(marker);
      }
    }
  }

  updateAtmosphere(deltaSeconds) {
    if (!this.atmosphere) return;
    this.atmosphere.update(deltaSeconds, {
      playerPixel: { x: this.player.x, y: this.player.y },
      camera: this.cameras.main,
      danger: this.threatLevel(),
    });
  }

  cleanupScene() {
    this.interactableView?.setReveal(false);
    for (const marker of this.scanMarkers ?? []) marker.destroy();
    this.scanMarkers = [];
    this.equipmentView?.destroy();
    this.atmosphere?.destroy();
    this.audio?.destroy();
  }

  updateHunter(deltaSeconds) {
    if (!this.hunter || this.completed) return;
    const dt = deltaSeconds;

    // Adaptation drifts toward its (bounded) targets.
    this.adaptation.update(dt);

    const body = this.player.sprite.body;
    const speed = Math.hypot(body.velocity.x, body.velocity.y);
    const moving = speed > 5;

    if (this.player.isSprinting) this.adaptation.recordSprint(dt);
    this.adaptation.recordIdle(dt, moving);

    // Room sampling is throttled — this is telemetry, not a per-frame hook.
    this.roomSampleTimer += dt;
    if (this.roomSampleTimer >= 0.8) {
      this.roomSampleTimer = 0;
      const roomIndex = this.roomIndexAtPixel(this.player.x, this.player.y);
      if (roomIndex >= 0) this.adaptation.recordRoomVisit(roomIndex);
    }

    // Discrete footstep sounds, not one noise event per frame.
    if (moving) {
      this.footstepTimer += dt;
      const interval = this.player.isSprinting ? 0.34 : 0.55;
      if (this.footstepTimer >= interval) {
        this.footstepTimer = 0;
        this.emitNoise(
          this.player.isSprinting ? NOISE_EVENT.SPRINT_STEP : NOISE_EVENT.WALK_STEP,
          { x: this.player.x, y: this.player.y }
        );
      }
    } else {
      this.footstepTimer = 0;
    }

    this.hunter.update(dt, {
      playerPixel: { x: this.player.x, y: this.player.y },
      stealth: this.equipment.getModifiers(),
    });

    if (this.hunter.consumeCaught()) {
      this.onCaught();
      return;
    }

    this.hud.setThreat(this.threatLevel());
  }

  roomIndexAtPixel(x, y) {
    const ts = this.facility.config.tileSize;
    const tx = x / ts;
    const ty = y / ts;
    return this.facility.rooms.findIndex(
      (room) => tx >= room.x && tx < room.x + room.w && ty >= room.y && ty < room.y + room.h
    );
  }

  /** Coarse danger level for the HUD — a word, never a position. */
  threatLevel() {
    switch (this.hunter?.state) {
      case HUNTER_STATE.CHASE:
        return 'hunting';
      case HUNTER_STATE.INVESTIGATE:
        return 'listening';
      case HUNTER_STATE.SEARCH:
      case HUNTER_STATE.SEARCH_LAST_KNOWN:
      case HUNTER_STATE.ADAPTIVE_SEARCH:
        return 'searching';
      default:
        return 'quiet';
    }
  }

  onCaught() {
    if (this.completed) return;
    this.completed = true;
    this.finishRun('failed', 'hunter');
    this.player.sprite.body.setVelocity(0, 0);
    this.hunter.setActive(false);
    this.audio?.play('caught');
    this.hud.setThreat('hunting');
    this.hud.pushMessage('The Hunter found you.', 'warn');
    this.cameras.main.shake(260, 0.007);

    const stats = {
      collected: this.gameState.collectedCount,
      required: this.gameState.requiredFragments,
      elapsedSeconds: (this.time.now - this.runStartedAt) / 1000,
      seed: this.playable.seed,
      reason: 'The Hunter found you before you reached extraction.',
    };
    this.time.delayedCall(700, () => this.scene.start('GameOver', { stats }));
  }

  openPause() {
    if (this.gameState.paused || this.completed) return;
    if (this.time.now < this.escLockedUntil) return;

    this.gameState.setPaused(true);
    this.hud.setPaused(true);
    this.player.sprite.body.setVelocity(0, 0);

    const objective = this.gameState.getObjective();
    this.scene.launch('Pause', {
      soloKey: 'Solo',
      objectiveText: `${objective.title} — ${objective.progressText}`,
    });
    this.scene.pause();
  }

  /**
   * Phase 8: the world camera zooms on small screens, which would scale the
   * HUD too. A second camera, fixed at zoom 1, renders the HUD and the touch
   * controls; the world camera ignores them and the UI camera ignores the
   * world. Objects created later (effects, decoys, the Hunter) are picked up
   * by the next sync, so nothing is ever drawn twice.
   */
  setupUiCamera() {
    const uiObjects = [...this.hud.collectObjects(), ...(this.touch?.collectObjects() ?? [])];
    this.uiObjects = new Set(uiObjects);
    this.cameras.main.ignore(uiObjects);
    this.uiCamera = this.cameras.add(0, 0, this.scale.width, this.scale.height, false, 'ui');
    this.uiCamera.setScroll(0, 0);
    this.uiCamera.setZoom(1);
    this.uiChildCount = -1;
    this.syncUiCamera();
  }

  /** Keeps the UI camera rendering exactly the HUD and the touch controls. */
  syncUiCamera() {
    if (!this.uiCamera) return;
    const total = this.children.list.length;
    if (total === this.uiChildCount) return;
    this.uiChildCount = total;
    const world = this.children.list.filter((object) => !this.uiObjects.has(object));
    this.uiCamera.ignore(world);
  }

  /**
   * Phase 8: zoom the camera so a phone shows a sensible amount of the world.
   * The rule keeps the desktop view unchanged (at 960x540 and above the zoom
   * is 1) and zooms in as the viewport shrinks, so a 12px player is still
   * readable on a 390px-wide screen.
   */
  applyCameraZoom() {
    const zoom = Phaser.Math.Clamp(Math.max(this.scale.width / 960, this.scale.height / 540), 1, 2.6);
    this.cameras.main.setZoom(zoom);
    this.cameraZoom = zoom;
  }

  /** Phase 8: re-lays out the HUD and the touch controls after a resize. */
  handleResize() {
    if (!this.touch) return;
    // env() insets are CSS pixels; the game draws in logical pixels that
    // Scale.FIT may have scaled down, so convert by the current ratio.
    const ratio = typeof window !== 'undefined' && window.innerHeight > 0 ? this.scale.height / window.innerHeight : 1;
    const insets = safeAreaInsets(ratio);
    this.touch.layoutNow({ width: this.scale.width, height: this.scale.height, ...insets });
    this.hud?.applyLayout(this.scale.width, this.scale.height, { touch: Boolean(this.touch) });
    if (this.uiCamera) this.uiCamera.setSize(this.scale.width, this.scale.height);
    this.applyCameraZoom();
    this.syncUiCamera();
  }

  handleResume() {
    this.gameState.setPaused(false);
    this.hud.setPaused(false);
    // Swallow the input that closed the menu so it cannot also interact or
    // immediately re-open the pause screen.
    this.interactionLockedUntil = this.time.now + 250;
    this.escLockedUntil = this.time.now + 250;
    this.actions?.reset();
    this.nearest = null;
    this.hud.setPrompt(null);
  }

  completeMission() {
    this.completed = true;
    this.finishRun('extracted', null);
    this.player.sprite.body.setVelocity(0, 0);
    this.hunter?.setActive(false);
    this.audio?.play('extract');
    const elapsedSeconds = (this.time.now - this.runStartedAt) / 1000;
    this.scene.start('MissionComplete', {
      stats: {
        collected: this.gameState.collectedCount,
        required: this.gameState.requiredFragments,
        doorsOpened: this.gameState.openDoors.size,
        terminals: this.gameState.activatedTerminals.size,
        elapsedSeconds,
        seed: this.playable.seed,
      },
    });
  }

  /** Spec §4/§10: report a generation or placement failure instead of playing an invalid map. */
  showGenerationFailure(result) {
    this.add.rectangle(this.scale.width / 2, this.scale.height / 2, this.scale.width, this.scale.height, COLORS.background);
    this.add.text(
      24,
      24,
      `Facility could not be prepared:\n${result.reason}\nSeed: ${result.seed}\n\nPress Esc to return to the menu.`,
      {
        fontFamily: 'monospace',
        fontSize: '14px',
        color: '#ff304f',
        wordWrap: { width: this.scale.width - 48 },
      }
    );
    this.input.keyboard.on('keydown-ESC', () => this.scene.start('MainMenu'));
  }
}
