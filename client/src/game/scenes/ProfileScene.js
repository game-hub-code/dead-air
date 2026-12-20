// Phase 7: the profile screen.
//
// One screen for everything that outlives a run: lifetime statistics, the run
// history, the ghost recordings and the cosmetic unlocks. Tabs are switched
// with the number keys or the arrow keys; R wipes the profile after a second
// press, so a reset is never one keystroke away.
//
// It reads only from ghostStore, so what is shown here is exactly what was
// saved.

import Phaser from 'phaser';
import { COLORS } from '../../../../shared/constants/colors.js';
import { THEME_ACCENTS } from '../../../../shared/constants/progression.js';
import { ghostStore } from '../replay/GhostStore.js';
import { summarize, historyRows } from '../state/Statistics.js';
import { unlockStatus } from '../state/Progression.js';

const TABS = ['STATS', 'HISTORY', 'GHOSTS', 'UNLOCKS'];
const PANEL = { x: 40, y: 40, w: 880, h: 460 };
const CONTENT = { x: PANEL.x + 24, y: PANEL.y + 92, w: PANEL.w - 48 };

const formatSeconds = (seconds) => {
  const total = Math.max(0, Math.round(seconds));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
};

export class ProfileScene extends Phaser.Scene {
  constructor() {
    super('Profile');
  }

  create() {
    this.tab = 0;
    this.confirmingReset = false;

    this.add.rectangle(this.scale.width / 2, this.scale.height / 2, this.scale.width, this.scale.height, COLORS.background);
    this.add
      .rectangle(PANEL.x + PANEL.w / 2, PANEL.y + PANEL.h / 2, PANEL.w, PANEL.h, COLORS.surfaceDark)
      .setStrokeStyle(1, COLORS.border);

    const titles = unlockStatus(ghostStore.progression).filter((s) => s.unlocked && s.unlock.kind === 'title');
    const title = titles.length ? titles[titles.length - 1].unlock.value : 'Unranked';
    const accent = THEME_ACCENTS[ghostStore.progression.selectedTheme]?.accentCss ?? '#35d9e8';
    this.add.text(PANEL.x + 24, PANEL.y + 20, 'PROFILE', {
      fontFamily: 'monospace',
      fontSize: '22px',
      color: '#f0f2f5',
    });
    this.add
      .text(PANEL.x + PANEL.w - 24, PANEL.y + 26, title.toUpperCase(), {
        fontFamily: 'monospace',
        fontSize: '13px',
        color: accent,
      })
      .setOrigin(1, 0);

    this.tabTexts = TABS.map((name, i) =>
      this.add
        .text(PANEL.x + 24 + i * 130, PANEL.y + 56, `${i + 1} ${name}`, {
          fontFamily: 'monospace',
          fontSize: '14px',
          color: '#89919f',
        })
        .setInteractive({ useHandCursor: true })
        .on('pointerdown', () => this.selectTab(i))
    );

    this.lines = [];
    for (let i = 0; i < 12; i += 1) {
      this.lines.push(
        this.add.text(CONTENT.x, CONTENT.y + i * 24, '', {
          fontFamily: 'monospace',
          fontSize: '13px',
          color: '#c8cdd6',
        })
      );
    }

    this.footer = this.add.text(PANEL.x + 24, PANEL.y + PANEL.h - 30, '', {
      fontFamily: 'monospace',
      fontSize: '12px',
      color: '#89919f',
    });

    this.input.keyboard.on('keydown-ESC', () => this.back());
    this.input.keyboard.on('keydown-LEFT', () => this.selectTab((this.tab + TABS.length - 1) % TABS.length));
    this.input.keyboard.on('keydown-RIGHT', () => this.selectTab((this.tab + 1) % TABS.length));
    TABS.forEach((_, i) => this.input.keyboard.on(`keydown-${['ONE', 'TWO', 'THREE', 'FOUR'][i]}`, () => this.selectTab(i)));
    this.input.keyboard.on('keydown-R', () => this.requestReset());

    this.render();
  }

  selectTab(index) {
    this.tab = index;
    this.confirmingReset = false;
    this.render();
  }

  back() {
    if (this.confirmingReset) {
      this.confirmingReset = false;
      this.render();
      return;
    }
    this.scene.start('MainMenu');
  }

  /** Two-step reset: the first R arms it, the second erases. */
  requestReset() {
    if (!this.confirmingReset) {
      this.confirmingReset = true;
      this.render();
      return;
    }
    ghostStore.reset();
    this.confirmingReset = false;
    this.render();
  }

  render() {
    const accent = THEME_ACCENTS[ghostStore.progression.selectedTheme]?.accentCss ?? '#35d9e8';
    this.tabTexts.forEach((text, i) => {
      text.setColor(i === this.tab ? accent : '#89919f');
      text.setText(`${i + 1} ${TABS[i]}`);
    });

    for (const line of this.lines) line.setText('');

    if (this.tab === 0) this.renderStats();
    if (this.tab === 1) this.renderHistory();
    if (this.tab === 2) this.renderGhosts();
    if (this.tab === 3) this.renderUnlocks();

    this.footer.setText(
      this.confirmingReset
        ? 'Press R again to erase the profile, ghosts and history. Esc cancels.'
        : 'Left/Right or 1-4 switch tabs · R reset profile · Esc back'
    );
    this.footer.setColor(this.confirmingReset ? '#ff304f' : '#89919f');
  }

  writeLine(index, left, right = '', colour = '#c8cdd6') {
    const line = this.lines[index];
    if (!line) return;
    line.setText(right ? `${left.padEnd(28, ' ')}${right}` : left);
    line.setColor(colour);
  }

  renderStats() {
    const stats = summarize(ghostStore.save);
    this.writeLine(0, 'Runs played', String(stats.totalRuns));
    this.writeLine(1, 'Extractions', `${stats.successfulExtractions}  (${Math.round(stats.successRate * 100)}% success)`);
    this.writeLine(2, 'Lost runs', String(stats.failedRuns));
    this.writeLine(3, 'Fragments recovered', `${stats.totalFragments}  (best run ${stats.bestFragmentsInRun})`);
    this.writeLine(4, 'Time survived', `${stats.totalSurvivedLabel}  (longest ${stats.longestSurvivalLabel})`);
    this.writeLine(5, 'Average run', stats.averageSurvivalLabel);
    this.writeLine(6, 'Hunter encounters', String(stats.hunterEncounters));
    this.writeLine(7, 'Distance travelled', `${Math.round(stats.distanceTravelled / 32)} tiles`);
    this.writeLine(8, 'Extraction streak', `${stats.extractionStreak}  (best ${stats.bestExtractionStreak})`);
    this.writeLine(
      9,
      'Most used ability',
      stats.mostUsedAbility ? `${stats.mostUsedAbility.ability}  (${stats.mostUsedAbility.uses} uses)` : 'none yet'
    );
    this.writeLine(10, 'Ghost recordings', `${ghostStore.recordings.length} of 8 stored`);
    if (ghostStore.degraded) this.writeLine(11, 'Storage', 'write failed, profile kept in memory', '#ff304f');
    else if (ghostStore.repaired.length > 0) this.writeLine(11, 'Save file', `repaired: ${ghostStore.repaired.join(', ')}`, '#ffb347');
  }

  renderHistory() {
    const rows = historyRows(ghostStore.save, 10);
    if (rows.length === 0) {
      this.writeLine(0, 'No runs recorded yet. Play a run and it will appear here.');
      return;
    }
    this.writeLine(0, '  RESULT     SURVIVED  FRAGMENTS  SEED        WHEN', '', '#89919f');
    rows.forEach((row, i) => {
      const colour = row.result === 'EXTRACTED' ? '#35d9e8' : '#ff304f';
      this.writeLine(
        i + 1,
        `  ${row.result.padEnd(11, ' ')}${row.survivedLabel.padEnd(10, ' ')}${row.fragmentsLabel.padEnd(11, ' ')}${String(row.seed).padEnd(12, ' ')}${row.when}`,
        '',
        colour
      );
    });
  }

  renderGhosts() {
    const recordings = ghostStore.recordings;
    if (recordings.length === 0) {
      this.writeLine(0, 'No ghosts yet. Every finished run is recorded and replayed on its own map.');
      return;
    }
    this.writeLine(0, '  MAP SEED    LENGTH   RESULT      RECORDED', '', '#89919f');
    recordings.slice(0, 10).forEach((recording, i) => {
      const when = typeof recording.startedAt === 'string' ? recording.startedAt.replace('T', ' ').slice(0, 16) : '';
      this.writeLine(
        i + 1,
        `  ${String(recording.seed).padEnd(12, ' ')}${formatSeconds(recording.durationSeconds).padEnd(9, ' ')}${String(recording.outcome).toUpperCase().padEnd(12, ' ')}${when}`,
        '',
        recording.outcome === 'extracted' ? '#35d9e8' : '#c8cdd6'
      );
    });
    this.writeLine(
      11,
      'A ghost only replays on the map seed it was recorded on; up to 2 play at once.'
    );
  }

  renderUnlocks() {
    const statuses = unlockStatus(ghostStore.progression);
    statuses.slice(0, 10).forEach((status, i) => {
      const bar = '█'.repeat(Math.round(status.progress * 10)).padEnd(10, '·');
      const state = status.unlocked ? 'UNLOCKED' : `${status.current}/${status.target}`;
      this.writeLine(i, `${status.unlock.name.padEnd(38, ' ')}${bar}  ${state}`, '', status.unlocked ? '#35d9e8' : '#89919f');
    });
    const earned = statuses.filter((s) => s.unlocked).length;
    this.writeLine(11, `${earned} of ${statuses.length} cosmetics earned. All of them are looks only.`);
  }
}
