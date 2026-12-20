import Phaser from 'phaser';
import { COLORS } from '../../../../shared/constants/colors.js';

/**
 * Phase 4 mission-complete screen. Reached only through a real completed
 * extraction (GameState.missionComplete), never from a timeout or a skip.
 */
export class MissionCompleteScene extends Phaser.Scene {
  constructor() {
    super('MissionComplete');
  }

  create(data = {}) {
    const { width, height } = this.scale;
    const stats = data.stats ?? {};

    this.add.rectangle(width / 2, height / 2, width, height, COLORS.background, 1);

    this.add
      .text(width / 2, height / 2 - 130, 'EXTRACTION COMPLETE', {
        fontFamily: 'monospace',
        fontSize: '34px',
        color: '#35d9e8',
      })
      .setOrigin(0.5);

    this.add
      .text(width / 2, height / 2 - 92, 'You are out. The facility keeps its lights on.', {
        fontFamily: 'monospace',
        fontSize: '13px',
        color: '#89919f',
      })
      .setOrigin(0.5);

    const lines = [
      `Fragments recovered   ${stats.collected ?? 0}/${stats.required ?? 0}`,
      `Security doors opened ${stats.doorsOpened ?? 0}`,
      `Terminals activated   ${stats.terminals ?? 0}`,
      `Run time              ${formatDuration(stats.elapsedSeconds ?? 0)}`,
      `Map seed              ${stats.seed ?? '—'}`,
    ];
    this.add
      .text(width / 2, height / 2 - 20, lines.join('\n'), {
        fontFamily: 'monospace',
        fontSize: '14px',
        color: '#f0f2f5',
        align: 'left',
        lineSpacing: 6,
      })
      .setOrigin(0.5);

    const items = [
      { label: 'Play Again', action: () => this.scene.start('Solo') },
      { label: 'Return to Main Menu', action: () => this.scene.start('MainMenu') },
    ];
    items.forEach((item, i) => {
      const text = this.add
        .text(width / 2, height / 2 + 110 + i * 40, item.label, {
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
  }
}

function formatDuration(totalSeconds) {
  const s = Math.max(0, Math.floor(totalSeconds));
  const m = Math.floor(s / 60);
  return `${m}:${String(s % 60).padStart(2, '0')}`;
}
