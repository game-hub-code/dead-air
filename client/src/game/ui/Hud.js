import Phaser from 'phaser';
import { COLORS } from '../../../../shared/constants/colors.js';
import { computeHudLayout } from './hudLayout.js';

// The HUD is drawn as a set of solid panels, not floating text: world sprites
// can never show through or around a HUD label, and every HUD panel sits far
// above world objects (world: 0-2, HUD: 98-101).
const COLUMN = { x: 6, y: 6, w: 306, h: 212 };
const BAR = { x: 86, w: 166, h: 8 };
const MESSAGE_LIFETIME_MS = 3200;
const MAX_MESSAGES = 2;
const MESSAGE_ROW_HEIGHT = 26;
const MESSAGE_TOP = COLUMN.y + 148;

const DEPTH = { PANEL: 98, BARS: 100, TEXT: 101 };

/**
 * Phase 4 HUD. Camera-fixed, drawn in the DEAD AIR palette, kept to the top
 * strip and the bottom edge so it does not sit on top of the gameplay area.
 *
 * Reads only from GameState (plus a prompt string from the interaction
 * system), so it has no gameplay logic of its own.
 */
const abilityPanelY = (hud, ability, index) => (hud.abilityPanel?.y ?? 0) + 6 + index * ability.rowHeight;

export class Hud {
  /**
   * @param {Phaser.Scene} scene
   * @param {{ accentCss?: string, title?: string }} [options] cosmetic
   *   selection: the accent colour of the chosen HUD theme and the earned
   *   title badge. Both are looks only; nothing here changes gameplay.
   */
  constructor(scene, options = {}) {
    this.scene = scene;
    this.messages = [];
    this.accent = options.accentCss ?? '#35d9e8';
    /** Every display object the HUD owns, so a UI camera can render exactly these. */
    this.objects = [];
    this.abilityCount = options.abilityCount ?? 5;
    this.touchLayout = options.touch === true;
    // The same accent as a packed number, for the Graphics fills.
    this.accentInt = Number.parseInt(this.accent.replace('#', ''), 16);
    this.title = options.title ?? '';

    // Fully opaque: nothing in the world may show through a HUD panel.
    const panel = (x, y, w, h, alpha = 1) => {
      const object = scene.add
        .rectangle(x, y, w, h, COLORS.background, alpha)
        .setOrigin(0, 0)
        .setStrokeStyle(1, COLORS.surfaceSecondary, 0.9)
        .setScrollFactor(0)
        .setDepth(DEPTH.PANEL);
      this.objects.push(object);
      return object;
    };

    const label = (x, y, text, color, size = 11, wrapWidth = 0) => {
      const object = scene.add
        .text(x, y, text, {
          fontFamily: 'monospace',
          fontSize: `${size}px`,
          color,
          ...(wrapWidth ? { wordWrap: { width: wrapWidth } } : {}),
        })
        .setScrollFactor(0)
        .setDepth(DEPTH.TEXT);
      this.objects.push(object);
      return object;
    };

    // --- left column: stats, objective, feedback ---
    this.column = panel(COLUMN.x, COLUMN.y, COLUMN.w, COLUMN.h);
    this.bars = scene.add.graphics().setScrollFactor(0).setDepth(DEPTH.BARS);
    this.objects.push(this.bars);

    this.hpLabel = label(COLUMN.x + 14, COLUMN.y + 10, 'HP', '#89919f');
    this.stLabel = label(COLUMN.x + 14, COLUMN.y + 30, 'STA', '#89919f');
    this.staminaNote = label(COLUMN.x + 154, COLUMN.y + 30, '', '#ff304f');
    this.fragmentsText = label(COLUMN.x + 14, COLUMN.y + 58, '', this.accent);

    this.objectiveTitle = label(COLUMN.x + 8, COLUMN.y + 92, '', '#f0f2f5', 13);
    this.objectiveDetail = label(COLUMN.x + 8, COLUMN.y + 110, '', '#89919f', 11, COLUMN.w - 18);

    this.messageTexts = [];
    for (let i = 0; i < MAX_MESSAGES; i++) {
      this.messageTexts.push(label(COLUMN.x + 10, MESSAGE_TOP + i * MESSAGE_ROW_HEIGHT, '', '#89919f', 12, COLUMN.w - 20));
    }

    // --- right edge: equipment slots (one per ability) ---
    this.abilitySlots = [];
    this.abilityBarY = 92;
    this.abilityPanel = panel(scene.scale.width - 148, this.abilityBarY - 6, 142, 5 * 34 + 10);
    this.abilityBars = scene.add.graphics().setScrollFactor(0).setDepth(DEPTH.BARS);
    this.objects.push(this.abilityBars);
    for (let i = 0; i < 5; i++) {
      const y = this.abilityBarY + i * 34;
      const slotLabel = label(scene.scale.width - 142, y, '', '#89919f', 10);
      const slotCharges = label(scene.scale.width - 16, y, '', '#89919f', 10);
      slotCharges.setOrigin(1, 0);
      this.abilitySlots.push({ label: slotLabel, charges: slotCharges, y });
    }

    // --- top right: seed, threat level, pause status ---
    this.seedPanel = panel(scene.scale.width - 134, 6, 128, 78);
    this.seedText = label(scene.scale.width - 14, 12, '', '#89919f');
    this.seedText.setOrigin(1, 0);
    this.threatText = label(scene.scale.width - 14, 28, '', '#89919f');
    this.threatText.setOrigin(1, 0);
    this.pauseText = label(scene.scale.width - 14, 44, '', '#ff304f');
    this.pauseText.setOrigin(1, 0);
    this.titleText = label(scene.scale.width - 14, 60, this.title ? this.title.toUpperCase() : '', this.accent);
    this.titleText.setOrigin(1, 0);

    // --- bottom centre: interaction prompt ---
    this.promptPanel = panel(0, 0, 10, 10);
    this.promptText = scene.add
      .text(scene.scale.width / 2, scene.scale.height - 40, '', {
        fontFamily: 'monospace',
        fontSize: '14px',
        color: this.accent,
      })
      .setOrigin(0.5)
      .setScrollFactor(0)
      .setDepth(DEPTH.TEXT);
    this.objects.push(this.promptText);
    this.promptPanel.setVisible(false);

    // --- bottom centre: extraction progress ---
    this.progressPanel = panel(scene.scale.width / 2 - 152, scene.scale.height - 86, 304, 34);
    this.progressPanel.setVisible(false);
    this.progressText = label(scene.scale.width / 2, scene.scale.height - 74, '', this.accent);
    this.progressText.setOrigin(0.5);

    this.applyLayout(scene.scale.width, scene.scale.height);
  }

  /**
   * Phase 8: repositions the whole HUD for a viewport. Called once at create
   * and again on every resize or rotation, so the same HUD works on a phone in
   * portrait and on a desktop window.
   *
   * @param {number} width
   * @param {number} height
   * @param {{ compact?: boolean, touch?: boolean }} [options]
   */
  applyLayout(width, height, options = {}) {
    const layout = computeHudLayout({
      width,
      height,
      compact: options.compact,
      touch: options.touch ?? this.touchLayout,
      abilityCount: this.abilityCount,
    });
    this.layout = layout;
    this.touchLayout = options.touch ?? this.touchLayout;
    const { column, rows, bar, seedPanel, ability, prompt, progress } = layout;

    this.column.setPosition(column.x, column.y).setSize(column.w, column.h);
    this.hpLabel.setPosition(layout.labelX, rows.hp);
    this.stLabel.setPosition(layout.labelX, rows.stamina);
    this.staminaNote.setPosition(layout.labelX + Math.max(96, column.w - 152), rows.stamina);
    this.fragmentsText.setPosition(layout.labelX, rows.fragments);
    this.objectiveTitle.setPosition(column.x + 8, rows.objectiveTitle);
    this.objectiveDetail.setPosition(column.x + 8, rows.objectiveDetail).setWordWrapWidth(rows.messageWidth);
    this.messageTexts.forEach((text, i) => {
      text.setPosition(column.x + 10, rows.messageTop + i * rows.messageRow).setWordWrapWidth(rows.messageWidth);
    });

    this.seedPanel.setPosition(seedPanel.x, seedPanel.y).setSize(seedPanel.w, seedPanel.h);
    const rightEdge = seedPanel.x + seedPanel.w - 8;
    this.seedText.setPosition(rightEdge, seedPanel.y + 6);
    this.threatText.setPosition(rightEdge, seedPanel.y + 22);
    this.pauseText.setPosition(rightEdge, seedPanel.y + 38);
    this.titleText.setPosition(rightEdge, seedPanel.y + 54);

    this.promptText.setPosition(prompt.x, prompt.y);
    this.progressPanel.setPosition(progress.x - progress.w / 2, progress.y - 14).setSize(progress.w, 34);
    this.progressText.setPosition(progress.x, progress.y - 2);

    // The desktop ability readout disappears on touch layouts, where the
    // on-screen buttons carry the same information.
    const showAbilities = Boolean(ability);
    this.abilityPanel.setVisible(showAbilities);
    this.abilitySlots.forEach((slot, i) => {
      slot.label.setVisible(showAbilities);
      slot.charges.setVisible(showAbilities);
      if (!ability) return;
      slot.y = abilityPanelY(this, ability, i);
      slot.label.setPosition(ability.labelX, slot.y);
      slot.charges.setPosition(ability.chargesX, slot.y);
    });
    if (!showAbilities) this.abilityBars.clear();
    return layout;
  }

  /** The display objects that belong to the HUD (for the UI camera). */
  collectObjects() {
    return [...this.objects];
  }

  /** Adds a short-lived feedback line ("Security door open."). */
  pushMessage(text, tone = 'info') {
    if (!text) return;
    this.messages.unshift({ text, tone, at: this.scene.time.now });
    this.messages = this.messages.slice(0, MAX_MESSAGES);
    this.renderMessages();
  }

  renderMessages() {
    const now = this.scene.time.now;
    this.messages = this.messages.filter((m) => now - m.at < MESSAGE_LIFETIME_MS);
    // Stack by measured height, not a fixed row height: a message that wraps
    // to two lines used to be drawn straight through the one below it.
    let y = this.layout?.rows.messageTop ?? MESSAGE_TOP;
    this.messageTexts.forEach((textObj, i) => {
      const message = this.messages[i];
      if (!message) {
        textObj.setText('');
        return;
      }
      const age = now - message.at;
      const alpha = age > MESSAGE_LIFETIME_MS - 800 ? Math.max(0, (MESSAGE_LIFETIME_MS - age) / 800) : 1;
      textObj.setText(message.text).setAlpha(alpha).setY(y);
      textObj.setColor(message.tone === 'warn' ? '#ff304f' : message.tone === 'good' ? this.accent : '#89919f');
      y += Math.max(this.layout?.rows.messageRow ?? MESSAGE_ROW_HEIGHT, textObj.height + 4);
    });
  }

  setPrompt(prompt) {
    if (!prompt) {
      this.promptText.setText('');
      this.promptPanel.setVisible(false);
      return;
    }
    // On a touch layout the on-screen button already says what will happen, and
    // a keyboard hint would be noise.
    this.promptText
      .setText(this.touchLayout ? prompt.label : `[E] ${prompt.label}`)
      .setColor(prompt.enabled ? this.accent : '#89919f');
    const w = this.promptText.width + 28;
    this.promptPanel
      .setVisible(true)
      .setSize(w, this.promptText.height + 12)
      .setPosition(this.promptText.x - w / 2, this.promptText.y - this.promptText.height / 2 - 6);
  }

  setPaused(paused) {
    this.pauseText.setText(paused ? 'PAUSED' : '');
  }

  /**
   * Threat readout. Deliberately coarse: a word, not a position — the player
   * is told how much danger they are in, never where the Hunter is.
   */
  setThreat(level) {
    const table = {
      quiet: { text: 'THREAT: QUIET', color: '#89919f' },
      listening: { text: 'THREAT: LISTENING', color: '#ffb347' },
      searching: { text: 'THREAT: SEARCHING', color: '#ff7a4f' },
      hunting: { text: 'THREAT: HUNTING', color: '#ff304f' },
    };
    const entry = table[level] ?? table.quiet;
    this.threatText.setText(entry.text).setColor(entry.color);
  }

  /**
   * Draws the equipment bar from EquipmentSystem.getState().
   * Cooldown drains the bar; an active ability fills it cyan with its
   * remaining duration. Charges show as a small count, or an infinity mark for
   * the unlimited scanner.
   */
  updateAbilities(state) {
    if (!state) return;
    this.abilityBars.clear();
    const ability = this.layout?.ability;
    if (!ability) return;
    state.forEach((slot, i) => {
      const entry = this.abilitySlots[i];
      if (!entry) return;

      const ready = slot.ready;
      const active = slot.active;
      const colour = active ? this.accent : ready ? '#f0f2f5' : '#6c7482';
      entry.label.setText(`${slot.key} ${slot.label}`).setColor(colour);
      entry.charges
        .setText(slot.charges === null ? '\u221E' : `x${slot.charges}`)
        .setColor(slot.charges === 0 ? '#ff304f' : colour);

      const barX = ability.barX;
      const barW = ability.barW;
      const barY = entry.y + 14;
      this.abilityBars.fillStyle(COLORS.surfaceSecondary, 1).fillRect(barX, barY, barW, 3);

      if (active) {
        this.abilityBars.fillStyle(this.accentInt, 1).fillRect(barX, barY, barW * slot.activeFraction, 3);
      } else if (slot.cooldownRemaining > 0) {
        this.abilityBars.fillStyle(0x3a4150, 1).fillRect(barX, barY, barW * (1 - slot.cooldownFraction), 3);
      } else {
        this.abilityBars.fillStyle(this.accentInt, 0.35).fillRect(barX, barY, barW, 3);
      }
    });
  }

  /** Redraws everything from the current game state. */
  update(state) {
    const { player } = this.scene;
    this.seedText.setText(`SEED ${state.seed ?? '—'}`);

    const hpFrac = player ? Phaser.Math.Clamp(player.health / player.maxHealth, 0, 1) : 0;
    const stFrac = player ? Phaser.Math.Clamp(player.stamina / player.maxStamina, 0, 1) : 0;

    const layout = this.layout;
    this.bars.clear();
    // health
    this.bars.fillStyle(COLORS.surfaceSecondary, 1).fillRect(layout.bar.x, layout.rows.hp + 2, layout.bar.w, layout.bar.h);
    this.bars.fillStyle(COLORS.emergencyRed, 1).fillRect(layout.bar.x, layout.rows.hp + 2, layout.bar.w * hpFrac, layout.bar.h);
    // stamina
    this.bars.fillStyle(COLORS.surfaceSecondary, 1).fillRect(layout.bar.x, layout.rows.stamina + 2, layout.bar.w, layout.bar.h);
    this.bars.fillStyle(this.accentInt, 1).fillRect(layout.bar.x, layout.rows.stamina + 2, layout.bar.w * stFrac, layout.bar.h);

    this.hpLabel.setText(`HP ${Math.round(player?.health ?? 0)}`);
    this.stLabel.setText(`STA ${Math.round(player?.stamina ?? 0)}`);
    this.staminaNote.setText(player?.staminaDepleted ? 'DEPLETED' : '');

    this.fragmentsText.setText(
      `FRAGMENTS ${state.collectedCount}/${state.requiredFragments}   TERMINALS ${state.activatedTerminals.size}`
    );

    const objective = state.getObjective();
    this.objectiveTitle.setText(objective.title);
    this.objectiveDetail.setText(objective.detail);

    // Extraction progress, only while the sequence is running.
    if (state.extractionState === 'in-progress') {
      const frac = state.extractionProgress;
      const w = this.layout.progress.w;
      const x = this.layout.progress.x - w / 2;
      const y = this.layout.progress.y;
      this.progressPanel.setVisible(true);
      this.bars.fillStyle(COLORS.surfaceSecondary, 1).fillRect(x, y, w, 6);
      this.bars.fillStyle(this.accentInt, 1).fillRect(x, y, w * frac, 6);
      this.progressText.setText(`EXTRACTING ${Math.round(frac * 100)}%`);
    } else {
      this.progressPanel.setVisible(false);
      this.progressText.setText('');
    }

    this.renderMessages();
  }
}
