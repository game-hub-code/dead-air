// Phase 7: the Phaser side of ghost replay.
//
// Draws the recorded runs of earlier attempts on the same map seed as faint
// translucent markers that walk the path they took. Purely cosmetic: ghosts
// have no body, no collision and no effect on the Hunter or the objectives.

import { GHOST_SKINS } from '../../../../shared/constants/progression.js';
import { LAYERS } from '../../../../shared/constants/layers.js';

const GHOST_SIZE = 10;

export class GhostView {
  /**
   * @param {Phaser.Scene} scene
   * @param {import('./GhostPlayer.js').GhostPlayback[]} ghosts
   * @param {{ skin?: string }} [options]
   */
  constructor(scene, ghosts = [], options = {}) {
    this.scene = scene;
    this.ghosts = ghosts;
    this.skin = options.skin ?? 'cyan';
    this.sprites = ghosts.map((ghost) => {
      const look = GHOST_SKINS[this.skin] ?? GHOST_SKINS.cyan;
      const rect = scene.add
        .rectangle(ghost.state().x, ghost.state().y, GHOST_SIZE, GHOST_SIZE, look.color, look.alpha)
        .setDepth(LAYERS.INTERACTABLE - 1);
      return rect;
    });
  }

  get count() {
    return this.ghosts.length;
  }

  /** Advances every ghost and moves its marker. */
  update(deltaMs) {
    for (let i = 0; i < this.ghosts.length; i += 1) {
      const ghost = this.ghosts[i];
      const sprite = this.sprites[i];
      if (!sprite) continue;
      if (ghost.finished) {
        if (sprite.visible) sprite.setVisible(false);
        continue;
      }
      const state = ghost.advance(deltaMs);
      if (!state) continue;
      sprite.setPosition(state.x, state.y);
      if (!sprite.visible) sprite.setVisible(true);
    }
  }

  destroy() {
    for (const sprite of this.sprites) sprite.destroy();
    this.sprites = [];
    this.ghosts = [];
  }
}
