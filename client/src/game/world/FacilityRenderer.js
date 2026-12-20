import { TILE_WALL, TILE_FLOOR } from './FacilityGenerator.js';

/**
 * A wall tile only needs a collider if a player could actually touch it —
 * i.e. it's adjacent to a floor tile. Solid interior rock has no collider,
 * which is the bulk of the tile savings (spec §10: avoid a physics body
 * per decorative/unreachable tile).
 */
function isExposedWall(grid, x, y) {
  if (grid.get(x, y) !== TILE_WALL) return false;
  return (
    grid.isFloor(x - 1, y) ||
    grid.isFloor(x + 1, y) ||
    grid.isFloor(x, y - 1) ||
    grid.isFloor(x, y + 1)
  );
}

/**
 * Run-length-merges exposed wall tiles along each row into rectangles,
 * so a long wall becomes one physics body instead of dozens of 1-tile
 * bodies (spec §10 performance requirement).
 */
function mergeWallRuns(grid) {
  const rects = [];
  for (let y = 0; y < grid.height; y++) {
    let runStart = -1;
    for (let x = 0; x <= grid.width; x++) {
      const exposed = x < grid.width && isExposedWall(grid, x, y);
      if (exposed && runStart === -1) {
        runStart = x;
      } else if (!exposed && runStart !== -1) {
        rects.push({ x: runStart, y, w: x - runStart, h: 1 });
        runStart = -1;
      }
    }
  }
  return rects;
}

/**
 * Renders a generated facility into the given scene and returns the
 * static physics group of wall colliders plus the facility's spawn point
 * in pixels. Does not touch the player entity (spec §6: keep existing
 * player system unchanged).
 *
 * @param {Phaser.Scene} scene
 * @param {ReturnType<import('./FacilityGenerator.js').generateFacility>} facility
 * @param {{ surfaceDark: number, surfaceSecondary: number, emergencyRed: number }} colors
 */
export function renderFacility(scene, facility, colors) {
  const { grid, rooms, corridorSegments, config } = facility;
  const t = config.tileSize;

  // Floor: rooms and corridors are visually distinguished per spec §7.
  rooms.forEach((room) => {
    scene.add
      .rectangle(
        (room.x + room.w / 2) * t,
        (room.y + room.h / 2) * t,
        room.w * t,
        room.h * t,
        colors.surfaceDark
      )
      .setStrokeStyle(1, colors.surfaceSecondary, 0.5);
  });
  corridorSegments.forEach((seg) => {
    scene.add.rectangle(
      (seg.x + seg.w / 2) * t,
      (seg.y + seg.h / 2) * t,
      seg.w * t,
      seg.h * t,
      // Slightly darker than rooms so the two read as distinct spaces.
      0x0d0f14
    );
  });

  // Walls: merged into runs for far fewer physics bodies than one-per-tile.
  const wallsGroup = scene.physics.add.staticGroup();
  const wallRects = mergeWallRuns(grid);
  wallRects.forEach((rect) => {
    const wall = scene.add.rectangle(
      (rect.x + rect.w / 2) * t,
      (rect.y + rect.h / 2) * t,
      rect.w * t,
      rect.h * t,
      colors.surfaceSecondary
    );
    scene.physics.add.existing(wall, true);
    wallsGroup.add(wall);
  });

  return {
    wallsGroup,
    worldWidth: grid.width * t,
    worldHeight: grid.height * t,
    startPixel: facility.startPixel,
  };
}
