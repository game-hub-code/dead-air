import Phaser from 'phaser';
import { COLORS } from '../../../../shared/constants/colors.js';

/**
 * Phase 4 pause menu. Runs as an overlay scene on top of a paused Solo scene,
 * so the Solo scene's update (movement, stamina, extraction) genuinely stops
 * rather than being skipped by a flag inside it.
 *
 * Opening and closing this scene is the only way in or out of the paused
 * state, and every exit path resumes or stops the Solo scene explicitly, so
 * the game cannot get stuck paused.
 */
export class PauseScene extends Phaser.Scene {
  constructor() {
    super('Pause');
  }

  create(data = {}) {
    this.soloKey = data.soloKey ?? 'Solo';
    const { width, height } = this.scale;

    this.add.rectangle(width / 2, height / 2, width, height, COLORS.background, 0.86);

    this.add
      .text(width / 2, height / 2 - 120, 'PAUSED', {
        fontFamily: 'monospace',
        fontSize: '36px',
        color: '#f0f2f5',
      })
      .setOrigin(0.5);

    if (data.objectiveText) {
      this.add
        .text(width / 2, height / 2 - 76, data.objectiveText, {
          fontFamily: 'monospace',
          fontSize: '13px',
          color: '#89919f',
        })
        .setOrigin(0.5);
    }

    this.buttons = [];
    const items = [
      { label: 'Resume', action: () => this.closeAndResume() },
      { label: 'Return to Main Menu', action: () => this.returnToMenu() },
    ];

    items.forEach((item, i) => {
      const text = this.add
        .text(width / 2, height / 2 - 10 + i * 44, item.label, {
          fontFamily: 'monospace',
          fontSize: '20px',
          color: '#f0f2f5',
        })
        .setOrigin(0.5)
        .setInteractive({ useHandCursor: true });
      text.on('pointerover', () => text.setColor('#35d9e8'));
      text.on('pointerout', () => text.setColor('#f0f2f5'));
      text.on('pointerdown', item.action);
      this.buttons.push(text);
    });

    this.add
      .text(width / 2, height - 40, 'Esc to resume · W A S D / Arrows move · Shift sprint · E interact', {
        fontFamily: 'monospace',
        fontSize: '12px',
        color: '#89919f',
      })
      .setOrigin(0.5);

    // Esc closes the pause menu. `once` + a short lock so a held key cannot
    // bounce the menu open and closed across frames.
    this.escLocked = true;
    this.time.delayedCall(180, () => {
      this.escLocked = false;
    });
    this.input.keyboard.on('keydown-ESC', () => {
      if (this.escLocked) return;
      this.closeAndResume();
    });
  }

  closeAndResume() {
    if (this.closed) return; // guards against a double click / double keypress
    this.closed = true;
    const solo = this.scene.get(this.soloKey);
    this.scene.resume(this.soloKey);
    if (solo?.events) solo.events.emit('paused-closed');
    this.scene.stop();
  }

  returnToMenu() {
    if (this.closed) return;
    this.closed = true;
    this.scene.stop(this.soloKey);
    this.scene.stop();
    this.scene.start('MainMenu');
  }
}
