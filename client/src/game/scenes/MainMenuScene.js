import Phaser from 'phaser';
import { COLORS } from '../../../../shared/constants/colors.js';

export class MainMenuScene extends Phaser.Scene {
  constructor() {
    super('MainMenu');
  }

  create() {
    const { width, height } = this.scale;

    this.add.text(width / 2, height / 3, 'DEAD AIR', {
      fontFamily: 'monospace',
      fontSize: '48px',
      color: '#f0f2f5'
    }).setOrigin(0.5);

    this.add.text(width / 2, height / 3 + 50, 'Every second you stay alive, the game learns how to kill you.', {
      fontFamily: 'monospace',
      fontSize: '14px',
      color: '#89919f'
    }).setOrigin(0.5);

    const items = [
      { label: 'Play Solo', enabled: true, action: () => this.scene.start('Solo') },
      { label: 'Multiplayer', enabled: true, action: () => this.scene.start('Multiplayer') },
      { label: 'Profile', enabled: true, action: () => this.scene.start('Profile') },
      { label: 'Settings', enabled: true, action: () => this.scene.start('Settings') },
      { label: 'How to Play', enabled: true, action: () => this.showHowToPlay() },
      { label: 'Credits', enabled: true, action: () => this.showCredits() }
    ];

    items.forEach((item, i) => {
      const y = height / 2 + 40 + i * 36;
      const color = item.enabled ? '#f0f2f5' : '#4a505c';
      const text = this.add.text(width / 2, y, item.label, {
        fontFamily: 'monospace',
        fontSize: '20px',
        color
      }).setOrigin(0.5);

      if (item.enabled) {
        text.setInteractive({ useHandCursor: true });
        text.on('pointerover', () => text.setColor('#35d9e8'));
        text.on('pointerout', () => text.setColor('#f0f2f5'));
        text.on('pointerdown', item.action);
      }
    });

    this.infoText = this.add.text(width / 2, height - 44, '', {
      fontFamily: 'monospace',
      fontSize: '13px',
      color: '#89919f'
    }).setOrigin(0.5);
  }

  showHowToPlay() {
    this.infoText.setText(
      'WASD / Arrows move · Shift sprint · E interact · Esc pause\n' +
        '1-5 use equipment · Recover the fragments, unlock the door, extract.'
    );
  }

  showCredits() {
    this.infoText.setText('DEAD AIR — built phase by phase. See BUILD_STATUS.md.');
  }
}
