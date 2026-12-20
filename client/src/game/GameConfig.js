import Phaser from 'phaser';
import { COLORS } from '../../../shared/constants/colors.js';

export const GAME_WIDTH = 960;
export const GAME_HEIGHT = 540;

export function buildGameConfig(scenes) {
  return {
    type: Phaser.AUTO,
    parent: 'game-root',
    width: GAME_WIDTH,
    height: GAME_HEIGHT,
    backgroundColor: COLORS.background,
    pixelArt: false,
    physics: {
      default: 'arcade',
      arcade: {
        gravity: { y: 0 },
        debug: false
      }
    },
    scale: {
      // Phase 8: the canvas fills the window instead of being letterboxed.
      // A phone in portrait gets a tall narrow view and the camera zooms in to
      // keep the player the same size on screen; the HUD re-lays itself out on
      // every resize (see Hud.applyLayout and input/MobileLayout.js).
      mode: Phaser.Scale.RESIZE,
      autoCenter: Phaser.Scale.NO_CENTER,
      width: GAME_WIDTH,
      height: GAME_HEIGHT
    },
    scene: scenes
  };
}
