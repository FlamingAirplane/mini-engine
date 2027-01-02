// Where the visitor can stand: wall and object footprints, and the floor height underfoot.
// Shared by the preview and tools/walk-check.mjs, so the check walks with the same rules.
import { WALL_BOXES, FLOOR_AREAS, OUTSIDE_FLOOR } from './floor-plan-data.js';

export const PLAYER_RADIUS = 0.22;

export function hitsWall(x, z) {
  return WALL_BOXES.some(([x0, z0, x1, z1]) => x > x0 - PLAYER_RADIUS && x < x1 + PLAYER_RADIUS
    && z > z0 - PLAYER_RADIUS && z < z1 + PLAYER_RADIUS);
}

export function floorAt(x, z) {
  const area = FLOOR_AREAS.find(([x0, z0, x1, z1]) => x >= x0 && x <= x1 && z >= z0 && z <= z1);
  return area ? area[4] : OUTSIDE_FLOOR;
}

/** One movement step. One axis at a time, so walking into a wall at an angle slides along it. */
export function step(x, z, dx, dz, bounds) {
  const nextX = Math.max(bounds.minX, Math.min(bounds.maxX, x + dx));
  if (!hitsWall(nextX, z)) x = nextX;
  const nextZ = Math.max(bounds.minZ, Math.min(bounds.maxZ, z + dz));
  if (!hitsWall(x, nextZ)) z = nextZ;
  return [x, z];
}
