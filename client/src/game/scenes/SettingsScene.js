import Phaser from 'phaser';
import { COLORS } from '../../../../shared/constants/colors.js';
import { settingsStore } from '../systems/SettingsStore.js';

/**
 * Phase 6 settings screen: master / music / ambient / sfx volumes, mute,
 * screen shake, effect intensity and graphics quality. Everything is written
 * through the settings store, so it persists and applies to the next run (and
 * to the live audio manager when one is registered).
 */
export class SettingsScene extends Phaser.Scene {
  constructor() {
    super('Settings');
  }

  create() {
    this.settings = { ...settingsStore.get() };
    this.index = 0;

    this.rows = [
      { key: 'masterVolume', label: 'Master volume', kind: 'volume' },
      { key: 'musicVolume', label: 'Music volume', kind: 'volume' },
      { key: 'ambientVolume', label: 'Ambient volume', kind: 'volume' },
      { key: 'sfxVolume', label: 'Sound effects', kind: 'volume' },
      { key: 'muted', label: 'Mute all', kind: 'boolean' },
      { key: 'screenShake', label: 'Screen shake', kind: 'boolean' },
      { key: 'effectsIntensity', label: 'Effects intensity', kind: 'enum', values: ['normal', 'reduced'] },
      { key: 'graphicsQuality', label: 'Graphics quality', kind: 'enum', values: ['high', 'low'] },
      // Phase 8: touch controls.
      { key: 'touchControls', label: 'Touch controls', kind: 'enum', values: ['auto', 'on', 'off'] },
      { key: 'touchSensitivity', label: 'Stick sensitivity', kind: 'range', min: 0.5, max: 1.5, step: 0.1 },
      { key: 'joystickSize', label: 'Joystick size', kind: 'enum', values: ['small', 'medium', 'large'] },
      { key: 'hudScale', label: 'HUD scale', kind: 'enum', values: ['normal', 'large'] },
      { key: 'abilityLayout', label: 'Ability buttons', kind: 'enum', values: ['right', 'left'] },
    ];

    const { width, height } = this.scale;
    this.add.rectangle(width / 2, height / 2, width, height, COLORS.background, 1);

    this.add
      .text(width / 2, 70, 'SETTINGS', { fontFamily: 'monospace', fontSize: '34px', color: '#f0f2f5' })
      .setOrigin(0.5);

    // Phase 8: the list is longer than a phone screen, so it scrolls a window
    // of rows instead of running off the bottom.
    this.rowHeight = 30;
    this.visibleRows = Math.max(5, Math.min(this.rows.length, Math.floor((height - 190) / this.rowHeight)));
    this.top = 0;

    this.rowTexts = [];
    this.valueTexts = [];
    for (let i = 0; i < this.visibleRows; i += 1) {
      const y = 118 + i * this.rowHeight;
      const label = this.add
        .text(width / 2 - 190, y, '', { fontFamily: 'monospace', fontSize: '15px', color: '#f0f2f5' })
        .setOrigin(0, 0.5);
      const value = this.add
        .text(width / 2 + 190, y, '', { fontFamily: 'monospace', fontSize: '15px', color: '#35d9e8' })
        .setOrigin(1, 0.5);
      this.rowTexts.push(label);
      this.valueTexts.push(value);

      // Mouse and touch support: tap the row to select, tap the value to change.
      label.setInteractive({ useHandCursor: true }).on('pointerdown', () => {
        this.index = this.top + i;
        this.render();
      });
      value.setInteractive({ useHandCursor: true }).on('pointerdown', () => {
        this.index = this.top + i;
        this.adjust(1);
      });
    }

    // Narrow screens get a shorter hint so it cannot run off the edges.
    this.hintCompact = width < 560;
    this.hint = this.add
      .text(width / 2, height - 60, '', {
        fontFamily: 'monospace',
        fontSize: this.hintCompact ? '11px' : '12px',
        color: '#89919f',
        align: 'center',
        wordWrap: { width: width - 24 },
      })
      .setOrigin(0.5);

    this.backText = this.add
      .text(width / 2, height - 30, 'Back to menu', { fontFamily: 'monospace', fontSize: '16px', color: '#f0f2f5' })
      .setOrigin(0.5)
      .setInteractive({ useHandCursor: true });
    this.backText.on('pointerover', () => this.backText.setColor('#35d9e8'));
    this.backText.on('pointerout', () => this.backText.setColor('#f0f2f5'));
    this.backText.on('pointerdown', () => this.scene.start('MainMenu'));

    this.input.keyboard.on('keydown-UP', () => this.move(-1));
    this.input.keyboard.on('keydown-DOWN', () => this.move(1));
    this.input.keyboard.on('keydown-LEFT', () => this.adjust(-1));
    this.input.keyboard.on('keydown-RIGHT', () => this.adjust(1));
    this.input.keyboard.on('keydown-ESC', () => this.scene.start('MainMenu'));

    this.render();
  }

  move(delta) {
    this.index = (this.index + delta + this.rows.length) % this.rows.length;
    // Keep the selected row inside the visible window.
    if (this.index < this.top) this.top = this.index;
    if (this.index >= this.top + this.visibleRows) this.top = this.index - this.visibleRows + 1;
    this.render();
  }

  adjust(direction) {
    const row = this.rows[this.index];
    const patch = {};

    if (row.kind === 'volume') {
      const current = this.settings[row.key] ?? 0;
      patch[row.key] = Math.round(Math.min(1, Math.max(0, current + direction * 0.05)) * 100) / 100;
    } else if (row.kind === 'boolean') {
      patch[row.key] = !this.settings[row.key];
    } else if (row.kind === 'range') {
      const current = this.settings[row.key] ?? row.min;
      const stepped = Math.round((current + direction * row.step) * 10) / 10;
      patch[row.key] = Math.min(row.max, Math.max(row.min, stepped));
    } else if (row.kind === 'enum') {
      const currentIndex = row.values.indexOf(this.settings[row.key]);
      const nextIndex = (currentIndex + direction + row.values.length) % row.values.length;
      patch[row.key] = row.values[nextIndex];
    }

    this.settings = settingsStore.set(patch);
    this.applyLive();
    this.render();
  }

  /** Pushes the change at anything already running (audio, camera shake). */
  applyLive() {
    const audio = this.game.registry.get('audioManager');
    if (audio && typeof audio.setSettings === 'function') audio.setSettings(this.settings);
  }

  formatValue(row) {
    const value = this.settings[row.key];
    if (row.kind === 'volume') return `${Math.round(value * 100)}%`;
    if (row.kind === 'range') return Number(value).toFixed(1);
    if (row.kind === 'boolean') return value ? 'ON' : 'OFF';
    if (row.kind === 'enum') return String(value).toUpperCase();
    return String(value);
  }

  render() {
    for (let slot = 0; slot < this.visibleRows; slot += 1) {
      const rowIndex = this.top + slot;
      const row = this.rows[rowIndex];
      const label = this.rowTexts[slot];
      const value = this.valueTexts[slot];
      if (!row) {
        label.setText('').setVisible(false);
        value.setText('').setVisible(false);
        continue;
      }
      const selected = rowIndex === this.index;
      label.setVisible(true).setColor(selected ? '#35d9e8' : '#f0f2f5');
      label.setText(`${selected ? '> ' : '  '}${row.label}`);
      value.setVisible(true).setText(`< ${this.formatValue(row)} >`).setColor(selected ? '#35d9e8' : '#89919f');
    }
    if (this.hint) {
      const position = `${this.index + 1}/${this.rows.length}`;
      this.hint.setText(
        this.hintCompact
          ? `Up/Down select · Left/Right change\n${position} · Esc back`
          : `Up/Down select · Left/Right change · ${position} · Esc back`
      );
    }
  }
}
