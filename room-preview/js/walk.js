// Where the visitor can stand: wall and object footprints, and the floor height underfoot.
// Shared by the preview and tools/walk-check.mjs, so the check walks with the same rules.
import { WALL_BOXES, FLOOR_AREAS, OUTSIDE_FLOOR, GATE_BOXES, MOWER_BOX } from './floor-plan-data.js';

export const PLAYER_RADIUS = 0.22;

const openGates = new Set();
export function setGate(id, open) {
  if (open) openGates.add(id);
  else openGates.delete(id);
}

// Footprints that move: the mower's, which is gone while it is being pushed.
const movable = new Map([['mower', MOWER_BOX]]);
export function setBox(id, box) {
  if (box) movable.set(id, box);
  else movable.delete(id);
}

const inside = (x, z, [x0, z0, x1, z1]) => x > x0 - PLAYER_RADIUS && x < x1 + PLAYER_RADIUS
  && z > z0 - PLAYER_RADIUS && z < z1 + PLAYER_RADIUS;

// `from` is where the mover stands now. A movable footprint already around that spot (the mower parked
// on top of the visitor) does not block, so there is always a way out of it.
export function hitsWall(x, z, from) {
  return WALL_BOXES.some((box) => inside(x, z, box))
    || [...movable.values()].some((box) => inside(x, z, box) && !(from && inside(from[0], from[1], box)))
    || Object.entries(GATE_BOXES).some(([id, box]) => !openGates.has(id) && inside(x, z, box));
}

export function floorAt(x, z) {
  const area = FLOOR_AREAS.find(([x0, z0, x1, z1]) => x >= x0 && x <= x1 && z >= z0 && z <= z1);
  return area ? area[4] : OUTSIDE_FLOOR;
}

/** One movement step. One axis at a time, so walking into a wall at an angle slides along it. */
export function step(x, z, dx, dz, bounds) {
  const nextX = Math.max(bounds.minX, Math.min(bounds.maxX, x + dx));
  if (!hitsWall(nextX, z, [x, z])) x = nextX;
  const nextZ = Math.max(bounds.minZ, Math.min(bounds.maxZ, z + dz));
  if (!hitsWall(x, nextZ, [x, z])) z = nextZ;
  return [x, z];
}
