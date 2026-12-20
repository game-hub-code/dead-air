// Phase 9: the multiplayer scene.
//
// One scene, two phases:
//   lobby  — connect, pick a mode, create or join a room by code, ready up.
//   match  — render the server's facility and the server's snapshots, and send
//            intents. Nothing here decides where anyone is.
//
// The client never simulates the match. It generates the same facility from
// the server's seed so it can draw the walls, and then it interpolates between
// the snapshots the server sends.

import Phaser from 'phaser';
import { COLORS } from '../../../../shared/constants/colors.js';
import { LAYERS } from '../../../../shared/constants/layers.js';
import { GAME_MODE, ROOM_CODE_ALPHABET, LIMITS } from '../../../../shared/multiplayer/protocol.js';
import { ROLE } from '../../../../shared/multiplayer/RoomManager.js';
import { netClient, CONNECTION_STATE } from '../../multiplayer/NetClient.js';
import { generatePlayableFacility } from '../world/PlayableFacility.js';
import { renderFacility } from '../world/FacilityRenderer.js';
import { InputActions } from '../input/InputActions.js';
import { TouchControls } from '../input/TouchControls.js';
import { computeHudLayout } from '../ui/hudLayout.js';
import { settingsStore } from '../systems/SettingsStore.js';

const PLAYER_COLOURS = [0x35d9e8, 0xffb347, 0x9d7bff, 0x6ee7a8];
const INPUT_HZ = 20;

/**
 * Lobby state lives at module level, not on the scene instance. A restarted
 * scene can leave an older instance's key handlers alive; if each instance kept
 * its own copy, one handler would create a room with a stale mode while the
 * screen showed the new one. Shared state makes duplicate handlers harmless.
 */
const lobbyState = { code: '', mode: GAME_MODE.COOP };

// Only the scene instance that is currently on screen may act on keys. Restarted
// scenes can leave older instances' listeners alive; without this guard one
// arrow press toggled the mode three times and the room was created in the
// wrong mode.
let activeScene = null;

const ABILITY_LABELS = {
  'pulse-scanner': 'PULSE',
  'noise-bomb': 'BOMB',
  'ghost-decoy': 'DECOY',
  firewall: 'WALL',
  'signal-cloak': 'CLOAK',
};

export class MultiplayerScene extends Phaser.Scene {
  constructor() {
    super('Multiplayer');
  }

  create() {
    // Note: do not call keyboard.removeAllListeners() here. It also removes the
    // plugin's internal key-state handlers, which silently breaks every
    // isDown() poll afterwards (the match controls). Duplicate presses are
    // guarded in the actions themselves instead.
    this.phase = 'lobby';
    this.backing = false;
    this.code = lobbyState.code;
    this.mode = lobbyState.mode;
    this.status = 'Connecting…';
    this.unsubscribers = [];
    this.settings = settingsStore.get();
    this.actions = new InputActions();

    this.add.rectangle(this.scale.width / 2, this.scale.height / 2, this.scale.width, this.scale.height, COLORS.background);
    this.buildLobbyUi();
    this.bindLobbyKeys();
    this.subscribe();
    netClient.connect(netClient.name);

    this.scale.on('resize', this.handleResize, this);
    activeScene = this;
    this.events.once('shutdown', () => this.cleanup());
  }

  // ---------------------------------------------------------------- lobby

  buildLobbyUi() {
    const { width, height } = this.scale;
    this.lobbyObjects = [];
    const add = (object) => {
      this.lobbyObjects.push(object);
      return object;
    };

    this.title = add(
      this.add.text(width / 2, 54, 'MULTIPLAYER', { fontFamily: 'monospace', fontSize: '30px', color: '#f0f2f5' }).setOrigin(0.5)
    );
    this.statusText = add(
      this.add.text(width / 2, 92, '', { fontFamily: 'monospace', fontSize: '13px', color: '#89919f' }).setOrigin(0.5)
    );
    this.modeText = add(
      this.add.text(width / 2, 132, '', { fontFamily: 'monospace', fontSize: '16px', color: '#35d9e8' }).setOrigin(0.5)
    );
    this.codeText = add(
      this.add.text(width / 2, 172, '', { fontFamily: 'monospace', fontSize: '22px', color: '#f0f2f5' }).setOrigin(0.5)
    );
    this.rosterTexts = [];
    for (let i = 0; i < LIMITS.maxPlayersPerRoom; i += 1) {
      this.rosterTexts.push(
        add(this.add.text(width / 2 - 150, 214 + i * 24, '', { fontFamily: 'monospace', fontSize: '13px', color: '#c8cdd6' }))
      );
    }
    this.hintText = add(
      this.add.text(width / 2, height - 46, '', { fontFamily: 'monospace', fontSize: '12px', color: '#89919f', align: 'center' }).setOrigin(0.5)
    );
    this.backText = add(
      this.add.text(width / 2, height - 20, 'Back to menu', { fontFamily: 'monospace', fontSize: '14px', color: '#f0f2f5' })
        .setOrigin(0.5)
        .setInteractive({ useHandCursor: true })
    );
    this.backText.on('pointerdown', () => this.back());

  }

  /** Registered once per scene create, never per UI rebuild. */
  bindLobbyKeys() {
    // Lobby keys. The room code is typed, so the commands deliberately avoid
    // letters that can appear in a code: Enter acts, Space readies, the arrows
    // switch mode.
    // A scene that is restarted runs create() again, and the keyboard plugin
    // keeps listeners across restarts. Registering twice would turn one Escape
    // into two leave requests, which is exactly how a client ended up leaving
    // the room it had just joined. Bind once, and unbind in cleanup().
    // Clear anything a previous run of this scene left behind before binding.
    // This is per event name, so it never touches Phaser's internal key-state
    // handlers (removing those breaks every isDown() poll).
    this.lobbyKeysBound = true;
    // Room-code entry listens on the window rather than through Phaser's key
    // map: a code contains letters and digits that Phaser does not all bind by
    // name, and the code field must accept exactly the alphabet.
    this.boundKeyHandler = (event) => {
      if (activeScene !== this) return;
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      if (event.key === 'Escape') {
        this.back();
        return;
      }
      if (this.phase !== 'lobby') return;
      if (event.key === 'Enter') {
        this.primaryAction();
        return;
      }
      if (event.key === ' ') {
        this.toggleReady();
        return;
      }
      if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
        this.toggleMode();
        return;
      }
      if (event.key === 'Backspace') {
        lobbyState.code = lobbyState.code.slice(0, -1);
        this.code = lobbyState.code;
        this.renderLobby();
        return;
      }
      const key = String(event.key ?? '').toUpperCase();
      if (key.length === 1 && ROOM_CODE_ALPHABET.includes(key) && lobbyState.code.length < LIMITS.roomCodeLength) {
        lobbyState.code += key;
        this.code = lobbyState.code;
        this.renderLobby();
      }
    };
    if (typeof window !== 'undefined') window.addEventListener('keydown', this.boundKeyHandler);
  }

  /** Enter does the one thing that makes sense from here. */
  primaryAction() {
    // Guard against a key repeat or a duplicated key event turning one press
    // into two requests.
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    if (now - (this.lastPrimaryAt ?? 0) < 800) return;
    this.lastPrimaryAt = now;
    const room = netClient.room;
    if (!room) {
      if (lobbyState.code.length === LIMITS.roomCodeLength) netClient.joinRoom(lobbyState.code);
      else netClient.createRoom(lobbyState.mode, LIMITS.maxPlayersPerRoom);
      return;
    }
    if (room.hostId === netClient.playerId && room.state === 'lobby') netClient.startMatch();
  }

  toggleMode() {
    lobbyState.mode = lobbyState.mode === GAME_MODE.COOP ? GAME_MODE.HUNTER : GAME_MODE.COOP;
    this.mode = lobbyState.mode;
    this.renderLobby();
  }

  createRoom() {
    if (!netClient.connected) return;
    netClient.createRoom(lobbyState.mode, LIMITS.maxPlayersPerRoom);
  }

  joinByCode() {
    if (!netClient.connected || lobbyState.code.length !== LIMITS.roomCodeLength) return;
    netClient.joinRoom(lobbyState.code);
  }

  toggleReady() {
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    if (now - (this.lastReadyAt ?? 0) < 800) return;
    this.lastReadyAt = now;
    const me = netClient.room?.players?.find((p) => p.id === netClient.playerId);
    netClient.setReady(!me?.ready);
  }

  startMatch() {
    netClient.startMatch();
  }

  renderLobby() {
    this.code = lobbyState.code;
    this.mode = lobbyState.mode;
    const room = netClient.room;
    const isHost = room && room.hostId === netClient.playerId;
    this.modeText.setText(`MODE  < ${this.mode === GAME_MODE.COOP ? 'CO-OP SURVIVAL' : 'ASYMMETRIC HUNTER'} >  (left/right)`);
    this.codeText.setText(room ? `ROOM ${room.code}` : `ROOM CODE  ${this.code || '______'}`);
    this.statusText.setText(this.status);
    this.statusText.setColor(netClient.connected ? '#35d9e8' : '#ff7a4f');

    for (let i = 0; i < this.rosterTexts.length; i += 1) {
      const player = room?.players?.[i];
      const text = this.rosterTexts[i];
      if (!player) {
        text.setText(room ? '  (empty)' : '').setColor('#4a505c');
        continue;
      }
      const you = player.id === netClient.playerId ? ' (you)' : '';
      const host = player.id === room.hostId ? ' [host]' : '';
      const role = room.state === 'playing' ? ` ${player.role.toUpperCase()}` : '';
      const ready = player.ready ? 'READY' : 'not ready';
      text.setText(`${player.connected ? '•' : '×'} ${player.name}${you}${host}  ${ready}${role}`);
      text.setColor(player.ready ? '#35d9e8' : '#c8cdd6');
    }

    const me = room?.players?.find((p) => p.id === netClient.playerId);
    this.hintText.setText(
      room
        ? `${isHost ? 'Enter start  ·  ' : ''}Space ready  ·  Esc leave`
        : 'Type a room code and press Enter to join  ·  Enter with no code creates a room\nLeft/Right switch mode  ·  Esc back'
    );
    this.hintText.setColor('#89919f');
    if (me && room?.state === 'playing') this.hintText.setText('Match starting…');
  }

  // ------------------------------------------------------------- networking

  subscribe() {
    this.unsubscribers.push(
      netClient.on('state', (state) => {
        this.status = state === CONNECTION_STATE.CONNECTED ? 'Connected' : `Connection: ${state}`;
        if (state === CONNECTION_STATE.FAILED) this.status = 'Server unavailable';
        if (this.phase === 'lobby') this.renderLobby();
      })
    );
    this.unsubscribers.push(
      netClient.on('room', (room) => {
        this.status = room ? `Room ${room.code} · ${room.state}` : 'Not in a room';
        if (this.phase === 'lobby') this.renderLobby();
      })
    );
    this.unsubscribers.push(netClient.on('error', (error) => {
      this.status = `Error: ${error.message ?? error.code}`;
      this.statusText?.setColor('#ff304f');
      if (this.phase === 'lobby') this.renderLobby();
    }));
    this.unsubscribers.push(netClient.on('match-start', (match) => this.beginMatch(match)));
    this.unsubscribers.push(netClient.on('snapshot', (snapshot) => this.onSnapshot(snapshot)));
    this.unsubscribers.push(netClient.on('events', (events) => this.onEvents(events)));
    this.unsubscribers.push(netClient.on('abilities', (slots) => this.onAbilityState(slots)));
    this.unsubscribers.push(netClient.on('match-end', (result) => this.onMatchEnd(result)));
    this.unsubscribers.push(netClient.on('disconnect', () => {
      this.status = 'Disconnected';
      this.renderLobby();
    }));
  }

  // ---------------------------------------------------------------- match

  beginMatch(match) {
    this.phase = 'match';
    this.match = match;
    this.role = netClient.myRole;
    this.isHunter = this.role === ROLE.HUNTER;
    this.snapshots = [];
    this.interpolated = new Map();

    for (const object of this.lobbyObjects) object.destroy();
    this.lobbyObjects = [];

    const generated = generatePlayableFacility({ seed: match.seed });
    if (!generated.success) {
      this.add.text(20, 20, 'Facility could not be generated for this seed.', { fontFamily: 'monospace', fontSize: '14px', color: '#ff304f' });
      return;
    }
    this.facility = generated.facility;
    const rendered = renderFacility(this, this.facility, COLORS);
    this.physics.world.setBounds(0, 0, rendered.worldWidth, rendered.worldHeight);
    this.cameras.main.setBounds(0, 0, rendered.worldWidth, rendered.worldHeight);

    // Objective markers come from the server's plan, not from local placement.
    this.markers = new Map();
    for (const object of match.plan.interactables) {
      const colour = object.type === 'fragment' ? COLORS.cyan : object.type === 'extraction' ? COLORS.emergencyRed : COLORS.surfaceSecondary;
      const marker = this.add.rectangle(object.pixel.x, object.pixel.y, 12, 12, colour).setDepth(LAYERS.INTERACTABLE);
      this.markers.set(object.id, marker);
    }
    for (const door of match.plan.doors) {
      this.add
        .rectangle(door.pixel.x, door.pixel.y, (door.tiles.length || 1) * this.facility.config.tileSize, this.facility.config.tileSize, COLORS.emergencyRed, 0.35)
        .setDepth(LAYERS.INTERACTABLE - 1);
    }

    this.playerSprites = new Map();
    match.roles.forEach((role, index) => {
      const colour = role.role === ROLE.HUNTER ? 0xff304f : PLAYER_COLOURS[index % PLAYER_COLOURS.length];
      const sprite = this.add.rectangle(match.plan.startPixel.x, match.plan.startPixel.y, 18, 18, colour).setDepth(LAYERS.PLAYER);
      const label = this.add
        .text(match.plan.startPixel.x, match.plan.startPixel.y - 22, role.name ?? '', { fontFamily: 'monospace', fontSize: '10px', color: '#c8cdd6' })
        .setOrigin(0.5, 1)
        .setDepth(LAYERS.PLAYER + 1);
      this.playerSprites.set(role.id, { sprite, label, colour });
    });
    // In co-op the Hunter is an AI and gets its own sprite. In asymmetric mode a
    // player is the Hunter, so their role sprite is driven by the server's
    // hunter position instead and this extra sprite stays hidden.
    this.hunterId = match.roles.find((role) => role.role === ROLE.HUNTER)?.id ?? null;
    this.hunterSprite = this.add.rectangle(0, 0, 22, 22, 0xff304f).setDepth(LAYERS.PLAYER);
    this.hunterSprite.setVisible(!this.hunterId);
    this.cameras.main.startFollow(this.playerSprites.get(netClient.playerId)?.sprite ?? this.hunterSprite, true, 0.2, 0.2);
    this.cameras.main.setZoom(Phaser.Math.Clamp(Math.max(this.scale.width / 960, this.scale.height / 540), 1, 2.4));

    this.buildMatchHud();
    this.setupInput();
    this.inputAccumulator = 0;
  }

  buildMatchHud() {
    const layout = computeHudLayout({ width: this.scale.width, height: this.scale.height, touch: Boolean(this.touch) });
    this.hudLayout = layout;
    const style = { fontFamily: 'monospace', fontSize: '12px', color: '#c8cdd6' };
    this.hudPanel = this.add
      .rectangle(layout.column.x, layout.column.y, layout.column.w, layout.column.h, COLORS.background, 1)
      .setOrigin(0, 0)
      .setStrokeStyle(1, COLORS.surfaceSecondary, 0.9)
      .setScrollFactor(0)
      .setDepth(LAYERS.HUD);
    this.hudLines = [];
    for (let i = 0; i < 9; i += 1) {
      this.hudLines.push(
        this.add
          .text(layout.column.x + 10, layout.column.y + 10 + i * 18, '', style)
          .setScrollFactor(0)
          .setDepth(LAYERS.HUD + 2)
      );
    }
    this.statusBanner = this.add
      .text(this.scale.width / 2, layout.prompt.y, '', { fontFamily: 'monospace', fontSize: '16px', color: '#35d9e8', align: 'center' })
      .setOrigin(0.5)
      .setScrollFactor(0)
      .setDepth(LAYERS.HUD + 2);
    this.uiObjects = [this.hudPanel, ...this.hudLines, this.statusBanner];
  }

  setupInput() {
    this.touch = null;
    const wantsTouch = this.settings.touchControls === 'on' || (this.settings.touchControls !== 'off' && this.sys.game.device.input.touch);
    if (wantsTouch) {
      this.touch = new TouchControls(this, this.actions, {
        settings: this.settings,
        abilityCount: this.isHunter ? 0 : 5,
      });
      this.touch.setPrompt({ label: 'Interact' });
      this.uiObjects.push(...this.touch.collectObjects());
    }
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
    });
    this.input.keyboard.on('keydown-E', () => this.tryInteract());
    const abilityKeys = ['ONE', 'TWO', 'THREE', 'FOUR', 'FIVE'];
    this.abilityIds = ['pulse-scanner', 'noise-bomb', 'ghost-decoy', 'firewall', 'signal-cloak'];
    abilityKeys.forEach((key, index) => {
      this.input.keyboard.on(`keydown-${key}`, () => this.useAbility(this.abilityIds[index]));
    });

    // A UI camera so the zoomed world camera cannot scale the HUD.
    const ui = this.uiObjects;
    this.cameras.main.ignore(ui);
    this.uiCamera = this.cameras.add(0, 0, this.scale.width, this.scale.height, false, 'ui');
    this.uiCamera.setZoom(1);
    this.uiCamera.ignore(this.children.list.filter((object) => !ui.includes(object)));
  }

  useAbility(id) {
    if (!id || this.isHunter) return;
    netClient.useAbility(id);
  }

  tryInteract() {
    if (this.isHunter || !this.match) return;
    const me = this.latestPosition(netClient.playerId);
    if (!me) return;
    let nearest = null;
    let best = Infinity;
    for (const object of this.match.plan.interactables) {
      const distance = Math.hypot(object.pixel.x - me.x, object.pixel.y - me.y);
      if (distance < 72 && distance < best) {
        best = distance;
        nearest = object;
      }
    }
    if (nearest) netClient.interact(nearest.id);
  }

  /** The server's own readout for this player's equipment drives the buttons. */
  onAbilityState(slots) {
    if (this.phase !== 'match') return;
    this.abilitySlots = slots;
    this.touch?.setAbilityState(
      slots.map((slot) => ({
        id: slot.id,
        label: ABILITY_LABELS[slot.id] ?? slot.id,
        charges: slot.charges,
        cooldownRemaining: slot.cooldownRemaining,
        ready: slot.cooldownRemaining === 0 && (slot.charges === null || slot.charges > 0),
      }))
    );
  }

  onSnapshot(snapshot) {
    if (this.phase !== 'match') return;
    this.snapshots.push({ at: performance.now(), snapshot });
    if (this.snapshots.length > 12) this.snapshots.shift();
    this.applySnapshot(snapshot);
  }

  latestPosition(playerId) {
    const sprite = this.playerSprites?.get(playerId);
    return sprite ? { x: sprite.sprite.x, y: sprite.sprite.y } : null;
  }

  /** Renders one authoritative snapshot. Interpolation happens in update(). */
  applySnapshot(snapshot) {
    for (const [id, x, y] of snapshot.players) {
      const entry = this.playerSprites.get(id);
      if (!entry) continue;
      entry.target = { x, y };
      entry.sprite.setAlpha(id === netClient.playerId ? 1 : 0.85);
    }
    const [hx, hy] = snapshot.hunter;
    const hunterEntry = this.hunterId ? this.playerSprites.get(this.hunterId) : null;
    if (hunterEntry) {
      // The Hunter is a player: the server sends them outside the survivor list.
      hunterEntry.target = { x: hx, y: hy };
      hunterEntry.sprite.setAlpha(1);
    } else {
      this.hunterSprite.setPosition(Phaser.Math.Linear(this.hunterSprite.x, hx, 0.4), Phaser.Math.Linear(this.hunterSprite.y, hy, 0.4));
    }

    this.objectives = snapshot.objectives;
    for (const [id, marker] of this.markers) {
      if (snapshot.objectives.collected.includes(id)) marker.setVisible(false);
    }
    this.lastSnapshot = snapshot;
  }

  onEvents(events) {
    for (const event of events) {
      if (event.type === 'caught') {
        const entry = this.playerSprites.get(event.id);
        entry?.sprite.setAlpha(0.25);
      }
    }
  }

  onMatchEnd(result) {
    this.matchResult = result;
    const won = result.outcome === 'survivors';
    this.statusBanner.setText(`${won ? 'SURVIVORS ESCAPED' : 'THE HUNTER WON'} — ${result.reason}\nEsc to leave`);
    this.statusBanner.setColor(won ? '#35d9e8' : '#ff304f');
  }

  update(_time, delta) {
    if (this.phase !== 'match') return;
    const dt = delta / 1000;

    // Movement: keyboard and touch feed the same intent, sent at a fixed rate.
    this.actions.setKeyboardIntent({
      moveX: (this.keys.d?.isDown || this.keys.right?.isDown ? 1 : 0) - (this.keys.a?.isDown || this.keys.left?.isDown ? 1 : 0),
      moveY: (this.keys.s?.isDown || this.keys.down?.isDown ? 1 : 0) - (this.keys.w?.isDown || this.keys.up?.isDown ? 1 : 0),
      sprint: this.keys.shift?.isDown === true,
    });
    this.inputAccumulator += dt;
    if (this.inputAccumulator >= 1 / INPUT_HZ) {
      this.inputAccumulator = 0;
      const intent = this.actions.intent;
      if (this.isHunter) netClient.sendHunterInput(intent);
      else netClient.sendInput(intent);
    }
    for (const abilityId of this.actions.consumeAbilities()) this.useAbility(abilityId);

    // Interpolation: glide towards the newest authoritative position.
    for (const entry of this.playerSprites?.values() ?? []) {
      if (!entry.target) continue;
      entry.sprite.x = Phaser.Math.Linear(entry.sprite.x, entry.target.x, Math.min(1, dt * 12));
      entry.sprite.y = Phaser.Math.Linear(entry.sprite.y, entry.target.y, Math.min(1, dt * 12));
    }
    this.layoutNameLabels();

    this.renderMatchHud();
  }

  /**
   * Name labels: you never need a label on yourself, and two labels must never
   * overlap. Each other player's label sits above their body; when it would
   * collide with one already placed, it is lifted a line until it is clear.
   */
  layoutNameLabels() {
    const placed = [];
    const entries = [...(this.playerSprites?.entries() ?? [])];
    // Place the nearest players first so the label closest to you keeps the
    // natural spot above the body.
    const mine = this.playerSprites?.get(netClient.playerId);
    entries.sort((a, b) => {
      const da = mine ? Math.hypot(a[1].sprite.x - mine.sprite.x, a[1].sprite.y - mine.sprite.y) : 0;
      const db = mine ? Math.hypot(b[1].sprite.x - mine.sprite.x, b[1].sprite.y - mine.sprite.y) : 0;
      return da - db;
    });
    for (const [id, entry] of entries) {
      if (!entry.label) continue;
      if (id === netClient.playerId) {
        entry.label.setVisible(false);
        continue;
      }
      entry.label.setVisible(true);
      const width = entry.label.width || 24;
      let y = entry.sprite.y - 22;
      let guard = 0;
      while (guard < 6 && placed.some((box) => Math.abs(box.y - y) < 11 && Math.abs(box.x - entry.sprite.x) < (box.width + width) / 2 + 4)) {
        y -= 12;
        guard += 1;
      }
      entry.label.setPosition(entry.sprite.x, y);
      placed.push({ x: entry.sprite.x, y, width });
    }
  }

  renderMatchHud() {
    if (!this.hudLines) return;
    const snapshot = this.lastSnapshot;
    const room = netClient.room;
    const players = snapshot?.players ?? [];
    const alive = players.filter((player) => player[4] === 1).length;
    const collected = snapshot?.objectives.collected.length ?? 0;
    const required = snapshot?.objectives.required ?? 0;
    const shared = [
      `ROOM  ${room?.code ?? '—'}   ${netClient.connected ? 'ONLINE' : 'OFFLINE'}`,
      `PING  ${netClient.latencyMs === null ? '—' : `${netClient.latencyMs}ms`}`,
      `TIME  ${snapshot ? Math.round(snapshot.t) : 0}s`,
    ];
    // The two roles need different information: a survivor cares about their own
    // extraction, the Hunter cares about who is left and how many they have caught.
    const lines = this.isHunter
      ? [
          'ROLE  HUNTER',
          ...shared,
          `SURVIVORS ${alive}/${players.length}`,
          `FRAGMENTS ${collected}/${required}`,
          `CATCHES ${players.length - alive}`,
          `STATE ${snapshot?.hunter?.[2] ?? '—'}`,
        ]
      : [
          'ROLE  SURVIVOR',
          ...shared,
          `FRAGMENTS ${collected}/${required}`,
          `EXTRACTION ${snapshot ? Math.round((snapshot.objectives.extraction / 5) * 100) : 0}%`,
          `HUNTER ${snapshot?.hunter?.[2] ?? '—'}`,
          `PLAYERS ${alive}/${players.length} ALIVE`,
        ];
    this.hudLines.forEach((line, index) => line.setText(lines[index] ?? ''));
    // The last line is the control scheme for this role.
    const hint = this.hudLines[8];
    if (hint) {
      // On touch the buttons carry their own labels, so the keyboard hint would
      // only crowd the panel and run under the ability buttons.
      if (this.touch) hint.setText('');
      else {
        hint.setText(this.isHunter ? 'WASD move · Shift sprint · catch by touch' : 'WASD move · Shift sprint · E interact · 1-5 gear');
        hint.setColor('#89919f');
      }
    }
  }

  handleResize() {
    if (this.phase === 'match') {
      this.uiCamera?.setSize(this.scale.width, this.scale.height);
      this.cameras.main.setZoom(Phaser.Math.Clamp(Math.max(this.scale.width / 960, this.scale.height / 540), 1, 2.4));
    } else {
      // Rebuild the lobby for the new viewport without re-registering keys.
      for (const object of this.lobbyObjects) object.destroy();
      this.lobbyObjects = [];
      this.buildLobbyUi();
      this.renderLobby();
    }
  }

  back() {
    // One Escape press is one leave, even if a duplicated key event arrives.
    if (this.backing) return;
    this.backing = true;
    // Leaving clears the typed code, so the next join starts from an empty field.
    lobbyState.code = '';
    this.code = '';
    if (this.phase === 'match') {
      netClient.leaveRoom();
      this.cleanup();
      this.scene.start('MainMenu');
      return;
    }
    netClient.leaveRoom();
    this.scene.start('MainMenu');
  }

  cleanup() {
    if (this.boundKeyHandler && typeof window !== 'undefined') window.removeEventListener('keydown', this.boundKeyHandler);
    this.boundKeyHandler = null;
    if (this.lobbyKeysBound && this.input?.keyboard) {
      const handlers = this.lobbyHandlers ?? {};
      if (handlers.enter) this.input.keyboard.off('keydown-ENTER', handlers.enter);
      if (handlers.space) this.input.keyboard.off('keydown-SPACE', handlers.space);
      if (handlers.left) this.input.keyboard.off('keydown-LEFT', handlers.left);
      if (handlers.right) this.input.keyboard.off('keydown-RIGHT', handlers.right);
      if (handlers.esc) this.input.keyboard.off('keydown-ESC', handlers.esc);
    }
    this.lobbyKeysBound = false;
    this.lobbyHandlers = null;
    if (activeScene === this) activeScene = null;
    for (const off of this.unsubscribers) off();
    this.unsubscribers = [];
    this.scale.off('resize', this.handleResize, this);
    this.touch?.destroy();
    this.touch = null;
  }
}
