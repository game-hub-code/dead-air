import Phaser from 'phaser';
import { buildGameConfig } from './game/GameConfig.js';
import { MainMenuScene } from './game/scenes/MainMenuScene.js';
import { SoloScene } from './game/scenes/SoloScene.js';
import { PauseScene } from './game/scenes/PauseScene.js';
import { MissionCompleteScene } from './game/scenes/MissionCompleteScene.js';
import { GameOverScene } from './game/scenes/GameOverScene.js';
import { SettingsScene } from './game/scenes/SettingsScene.js';
import { ProfileScene } from './game/scenes/ProfileScene.js';
import { MultiplayerScene } from './game/scenes/MultiplayerScene.js';
import { netClient } from './multiplayer/NetClient.js';
import { settingsStore } from './game/systems/SettingsStore.js';
import { SETTINGS_STORAGE_KEY } from '../../shared/constants/equipment.js';

// Phase 8: a first visit from a phone starts on the cheaper graphics preset.
// A stored choice always wins; this only fills in the default before the
// settings store reads it.
if (typeof localStorage !== 'undefined') {
  try {
    if (localStorage.getItem(SETTINGS_STORAGE_KEY) === null && typeof navigator !== 'undefined') {
      const touchDevice = navigator.maxTouchPoints > 0;
      const smallScreen = Math.min(window.innerWidth, window.innerHeight) < 600;
      if (touchDevice && smallScreen) {
        settingsStore.set({ graphicsQuality: 'low', effectsIntensity: 'reduced' });
      }
    }
  } catch {
    /* storage blocked: the defaults stand */
  }
}

const game = new Phaser.Game(
  buildGameConfig([MainMenuScene, SoloScene, PauseScene, MissionCompleteScene, GameOverScene, SettingsScene, ProfileScene, MultiplayerScene])
);

// Phase 8: with the canvas filling the window, a menu built for the old size
// has to be rebuilt when the window changes shape. The run scene re-lays out
// in place instead, so a rotation never interrupts a run.
const REBUILD_ON_RESIZE = ['MainMenu', 'Settings', 'Profile', 'GameOver', 'MissionComplete'];
game.scale.on('resize', () => {
  for (const scene of game.scene.getScenes(true)) {
    if (REBUILD_ON_RESIZE.includes(scene.scene.key)) scene.scene.restart();
  }
});

// Debug handle: lets you (or a bug report) inspect the live scenes, game state,
// Hunter brain, equipment and settings from the browser console, e.g.
// __deadAir.scene.getScene('Solo').equipment.getState().
// Read-only by convention — nothing in the game reads it back.
if (typeof window !== 'undefined') {
  window.__deadAir = game;
  // Multiplayer handle for debugging and for the browser tests.
  window.__deadAirNet = netClient;
}
