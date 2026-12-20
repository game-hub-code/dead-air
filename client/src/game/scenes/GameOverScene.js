import Phaser from 'phaser';
import { COLORS } from '../../../../shared/constants/colors.js';

/**
 * Phase 5 failure screen. Reached only from a real Hunter catch.
 * Restart always starts a clean run (new scene instance, new state), so a
 * failed run cannot leak state into the next one.
 */
export class GameOverScene extends Phaser.Scene {
  constructor() {
    super('GameOver');
  }

  create(data = {}) {
    const { width, height } = this.scale;
    const stats = data.stats ?? {};

    this.add.rectangle(width / 2, height / 2, width, height, COLORS.background, 1);

    this.add
      .text(width / 2, height / 2 - 120, 'YOU WERE FOUND', {
        fontFamily: 'monospace',
        fontSize: '38px',
        color: '#ff304f',
      })
      .setOrigin(0.5);

    this.add
      .text(width / 2, height / 2 - 80, stats.reason ?? 'The facility closed around you.', {
        fontFamily: 'monospace',
        fontSize: '13px',
        color: '#89919f',
      })
      .setOrigin(0.5);

    const lines = [
      `Fragments recovered   ${stats.collected ?? 0}/${stats.required ?? 0}`,
      `Survived              ${formatDuration(stats.elapsedSeconds ?? 0)}`,
      `Map seed              ${stats.seed ?? '—'}`,
    ];
    this.add
      .text(width / 2, height / 2 - 10, lines.join('\n'), {
        fontFamily: 'monospace',
        fontSize: '14px',
        color: '#f0f2f5',
        align: 'left',
        lineSpacing: 6,
      })
      .setOrigin(0.5);

    const items = [
      { label: 'Try Again', action: () => this.scene.start('Solo') },
      { label: 'Return to Main Menu', action: () => this.scene.start('MainMenu') },
    ];
    items.forEach((item, i) => {
      const text = this.add
        .text(width / 2, height / 2 + 100 + i * 40, item.label, {
          fontFamily: 'monospace',
          fontSize: '20px',
          color: '#f0f2f5',
        })
        .setOrigin(0.5)
        .setInteractive({ useHandCursor: true });
      text.on('pointerover', () => text.setColor('#35d9e8'));
      text.on('pointerout', () => text.setColor('#f0f2f5'));
      text.on('pointerdown', item.action);
    });

    this.input.keyboard.on('keydown-ESC', () => this.scene.start('MainMenu'));
  }
}

function formatDuration(totalSeconds) {
  const s = Math.max(0, Math.floor(totalSeconds));
  const m = Math.floor(s / 60);
  return `${m}:${String(s % 60).padStart(2, '0')}`;
}
