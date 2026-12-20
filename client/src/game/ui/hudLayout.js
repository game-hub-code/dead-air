// Phase 8: the HUD's geometry, for any viewport.
//
// Pure numbers only: given a width, a height and whether the screen is small,
// it says where every panel, label and bar goes. The Hud class applies the
// result, and the tests check the properties that matter — nothing overlaps,
// nothing leaves the screen, and the play area stays clear.

const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

/**
 * @param {object} viewport
 * @param {number} viewport.width
 * @param {number} viewport.height
 * @param {boolean} [viewport.compact] small screen (short or narrow)
 * @param {boolean} [viewport.touch] on-screen controls are showing
 * @param {number} [viewport.insetTop]
 * @param {number} [viewport.insetBottom]
 * @param {number} [viewport.abilityCount]
 */
export function computeHudLayout(viewport = {}) {
  const width = Math.max(240, viewport.width ?? 960);
  const height = Math.max(200, viewport.height ?? 540);
  const compact = viewport.compact ?? (height < 430 || width < 560);
  const touch = viewport.touch === true;
  const insetTop = Math.max(0, viewport.insetTop ?? 0);
  const insetBottom = Math.max(0, viewport.insetBottom ?? 0);
  const abilityCount = clamp(Math.round(viewport.abilityCount ?? 5), 1, 6);

  // Left column: stats, objective and messages. Narrower on small screens so
  // it never reaches the middle of the play area.
  const columnW = Math.round(clamp(width * 0.42, 200, compact ? 260 : 306));
  const columnH = compact ? 176 : 212;
  const column = { x: 6, y: 6 + insetTop, w: columnW, h: columnH };

  const labelX = column.x + 14;
  const barX = column.x + Math.round(clamp(columnW * 0.26, 62, 86));
  const barW = Math.max(60, column.x + columnW - 14 - barX);

  const seedW = 128;
  const seedH = 78;
  const seedPanel = { x: width - seedW - 6, y: 6 + insetTop, w: seedW, h: seedH };

  // The ability column is the desktop readout; on touch it is replaced by the
  // on-screen buttons, so it is not drawn at all.
  const abilityRowHeight = compact ? 30 : 34;
  const abilityPanelW = 142;
  const abilityPanel = touch
    ? null
    : { x: width - abilityPanelW - 6, y: seedPanel.y + seedH + 8, w: abilityPanelW, h: abilityRowHeight * abilityCount + 10 };

  // On a touch layout the prompt has to clear the whole control band: the
  // joystick, the sprint button and the ability row all live down there.
  const promptY = height - insetBottom - (touch ? 190 : 40);
  const progressY = height - insetBottom - (touch ? 214 : 66);

  return {
    compact,
    column,
    labelX,
    bar: { x: barX, w: barW, h: 8 },
    rows: compact
      ? {
          hp: column.y + 8,
          stamina: column.y + 26,
          fragments: column.y + 50,
          objectiveTitle: column.y + 78,
          objectiveDetail: column.y + 94,
          messageTop: column.y + 118,
          messageRow: 22,
          messageWidth: columnW - 20,
        }
      : {
          hp: column.y + 10,
          stamina: column.y + 30,
          fragments: column.y + 58,
          objectiveTitle: column.y + 92,
          objectiveDetail: column.y + 110,
          messageTop: column.y + 148,
          messageRow: 26,
          messageWidth: columnW - 20,
        },
    seedPanel,
    abilityPanel,
    ability: abilityPanel
      ? {
          rowHeight: abilityRowHeight,
          labelX: abilityPanel.x + 6,
          chargesX: width - 16,
          barX: abilityPanel.x + 6,
          barW: abilityPanelW - 16,
        }
      : null,
    prompt: { x: width / 2, y: promptY },
    progress: { x: width / 2, y: progressY, w: Math.min(304, width - 40) },
    screen: { width, height },
  };
}
