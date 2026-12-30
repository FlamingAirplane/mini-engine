// Block-out shapes: one solid wall box with rectangular holes cut through its front face.
// Pure (no GL, no DOM), so the renderer, physics and path finding can all use it.
//
// Coordinates, in metres, in the block-out's own frame (the entity transform scales and places it):
//   x in [-width/2, width/2], y in [0, height], z in [-depth/2, depth/2]
// The pivot is the bottom centre, where the wall meets the floor.
// Holes are measured from the bottom-left of the front face (z = +depth/2). A hole may touch the
// bottom edge (a floor door). Holes must lie inside the face and must not touch each other.
// A block-out is one entity with an optional `repeat`; its copies are only made at run time.
// Solid boxes are { centre, size, angle }: an axis-aligned box in the copy's frame, turned by
// `angle` about y (three.js convention), with `centre` in the entity's frame.

export const BLOCK_OUT_LIMITS = Object.freeze({ holes: 12, triangles: 4000, copies: 64 });

const EPS = 1e-9;

export class BlockOutError extends Error {
  constructor(message) {
    super(message);
    this.name = 'BlockOutError';
  }
}

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const round = (v) => Math.round(v * 1e6) / 1e6;

function checkSpec(spec) {
  const dims = [spec.width, spec.height, spec.depth];
  // Round first, so every edge the rest of the code compares is the same rounded number.
  const [width, height, depth] = dims.every(isNum) ? dims.map(round) : [];
  if (![width, height, depth].every((v) => v > 0)) {
    throw new BlockOutError('block-out width, height and depth must be positive metres');
  }
  const holes = (spec.holes ?? []).map((h, i) => {
    const ok = [h?.x, h?.y, h?.width, h?.height].every(isNum) && h.width > 0 && h.height > 0 && h.x >= 0 && h.y >= 0;
    if (!ok) throw new BlockOutError(`hole ${i} needs x, y >= 0 and positive width and height`);
    // Round the far edges, then take the size as their difference, so a hole flush with the
    // wall edge stays exactly flush after rounding.
    const x0 = round(h.x); const y0 = round(h.y);
    const hole = { x: x0, y: y0, width: round(h.x + h.width) - x0, height: round(h.y + h.height) - y0 };
    if (!(hole.width > 0 && hole.height > 0)) throw new BlockOutError(`hole ${i} is too small to measure`);
    return hole;
  });
  if (holes.length > BLOCK_OUT_LIMITS.holes) throw new BlockOutError(`a block-out takes at most ${BLOCK_OUT_LIMITS.holes} holes`);
  holes.forEach((h, i) => {
    if (h.x + h.width > width + EPS || h.y + h.height > height + EPS) {
      throw new BlockOutError(`hole ${i} lies outside the wall face`);
    }
  });
  for (let a = 0; a < holes.length; a++) {
    for (let b = a + 1; b < holes.length; b++) {
      const p = holes[a]; const q = holes[b];
      const apart = p.x + p.width < q.x - EPS || q.x + q.width < p.x - EPS
        || p.y + p.height < q.y - EPS || q.y + q.height < p.y - EPS;
      if (!apart) throw new BlockOutError(`holes ${a} and ${b} overlap or touch`);
    }
  }
  return { width, height, depth, holes };
}

// Cell grid from the wall edges and every hole edge. Cells are rectangles; a cell inside a hole is empty.
function cellGrid({ width, height, holes }) {
  // All values are rounded before they enter the Sets, so near-equal edges merge instead of
  // leaving zero-width cells behind.
  const xs = new Set([0, width]); const ys = new Set([0, height]);
  for (const h of holes) {
    xs.add(h.x); xs.add(round(h.x + h.width));
    ys.add(h.y); ys.add(round(h.y + h.height));
  }
  const X = [...xs].sort((a, b) => a - b);
  const Y = [...ys].sort((a, b) => a - b);
  const nx = X.length - 1; const ny = Y.length - 1;
  const solid = new Uint8Array(nx * ny);
  for (let j = 0; j < ny; j++) {
    for (let i = 0; i < nx; i++) {
      const cx = (X[i] + X[i + 1]) / 2; const cy = (Y[j] + Y[j + 1]) / 2;
      const inHole = holes.some((h) => cx > h.x && cx < h.x + h.width && cy > h.y && cy < h.y + h.height);
      solid[j * nx + i] = inHole ? 0 : 1;
    }
  }
  return { X, Y, nx, ny, solid };
}

/** Solid boxes of the wall: per row, runs of solid cells become one box, full depth; for every copy of the repeat. */
function solidBoxes({ width, depth }, { X, Y, nx, ny, solid }, repeat) {
  const hw = width / 2; const hd = depth / 2;
  const local = [];
  for (let j = 0; j < ny; j++) {
    let i = 0;
    while (i < nx) {
      if (!solid[j * nx + i]) { i++; continue; }
      const start = i;
      while (i < nx && solid[j * nx + i]) i++;
      local.push({
        min: [X[start] - hw, Y[j], -hd],
        max: [X[i] - hw, Y[j + 1], hd],
      });
    }
  }
  // As { centre, size, angle } in the entity's frame.
  return repeatCopies(repeat).flatMap((copy) => local.map((b) => placeBox(b, copy)));
}

/** Only the solid boxes of a block-out, without its mesh, for code that must stay small. Throws as buildBlockOut does. */
export function blockOutBoxes(spec) {
  const checked = checkSpec(spec);
  const grid = cellGrid(checked);
  if (!grid.solid.includes(1)) throw new BlockOutError('a hole cannot cover the whole wall face');
  return solidBoxes(checked, grid, spec.repeat);
}

/**
 * Build the block-out as plain arrays (renderer-neutral).
 * Returns { positions, normals, uvs, indices, triangles, boxes } where `boxes` are the solid
 * axis-aligned boxes of the wall (row runs of the same cell grid) for physics and path finding.
 * Throws BlockOutError when the shape is refused.
 */
export function buildBlockOut(spec, { tileSize = 1, worldScale = [1, 1, 1] } = {}) {
  const { width, height, depth, holes } = checkSpec(spec);
  const tile = isNum(tileSize) && tileSize > 0 ? tileSize : 1;
  // worldScale is the entity's scale: it only sizes the UVs (metres on the real wall), not the geometry.
  const [sx, sy, sz] = worldScale.map((v) => (isNum(v) && v > 0 ? v : 1));
  const hw = width / 2; const hd = depth / 2;
  const { X, Y, nx, ny, solid } = cellGrid({ width, height, holes });
  if (!solid.includes(1)) throw new BlockOutError('a hole cannot cover the whole wall face');
  const isSolid = (i, j) => i >= 0 && j >= 0 && i < nx && j < ny && solid[j * nx + i] === 1;

  const positions = []; const normals = []; const uvs = []; const indices = [];
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];

  // Four corners in order, normal given. Winding is fixed so the triangles face the normal.
  function quad(corners, normal, uvOf) {
    const c = dot(cross(sub(corners[1], corners[0]), sub(corners[2], corners[0])), normal) < 0
      ? [corners[0], corners[3], corners[2], corners[1]] : corners;
    const base = positions.length / 3;
    for (const p of c) {
      positions.push(p[0], p[1], p[2]);
      normals.push(normal[0], normal[1], normal[2]);
      const uv = uvOf(p);
      uvs.push(uv[0], uv[1]);
    }
    indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }

  const faceUv = (p) => [((p[0] + hw) * sx) / tile, (p[1] * sy) / tile];
  for (let j = 0; j < ny; j++) {
    for (let i = 0; i < nx; i++) {
      if (!isSolid(i, j)) continue;
      const x0 = X[i] - hw; const x1 = X[i + 1] - hw; const y0 = Y[j]; const y1 = Y[j + 1];
      quad([[x0, y0, hd], [x1, y0, hd], [x1, y1, hd], [x0, y1, hd]], [0, 0, 1], faceUv);
      quad([[x0, y0, -hd], [x1, y0, -hd], [x1, y1, -hd], [x0, y1, -hd]], [0, 0, -1], faceUv);

      // Sides: every cell edge with no solid cell beyond it (outer edge, hole edge, floor).
      const side = (ax, ay, bx, by, normal) => {
        const uvOf = normal[0] !== 0
          ? (p) => [(p[2] * sz) / tile, (p[1] * sy) / tile]
          : (p) => [((p[0] + hw) * sx) / tile, (p[2] * sz) / tile];
        quad([[ax, ay, -hd], [bx, by, -hd], [bx, by, hd], [ax, ay, hd]], normal, uvOf);
      };
      if (!isSolid(i - 1, j)) side(x0, y0, x0, y1, [-1, 0, 0]);
      if (!isSolid(i + 1, j)) side(x1, y1, x1, y0, [1, 0, 0]);
      if (!isSolid(i, j - 1)) side(x0, y0, x1, y0, [0, -1, 0]);
      if (!isSolid(i, j + 1)) side(x1, y1, x0, y1, [0, 1, 0]);
    }
  }

  const triangles = indices.length / 3;
  if (triangles > BLOCK_OUT_LIMITS.triangles) {
    throw new BlockOutError(`block-out needs ${triangles} triangles; the limit is ${BLOCK_OUT_LIMITS.triangles}`);
  }

  const boxes = solidBoxes({ width, height, depth, holes }, { X, Y, nx, ny, solid }, spec.repeat);
  return { positions, normals, uvs, indices, triangles, boxes };
}

// Turn a local box by the copy's angle about y (three.js: x' = x cos + z sin, z' = -x sin + z cos),
// then move it to the copy's offset.
function placeBox(b, copy) {
  const c = Math.cos(copy.angle); const sn = Math.sin(copy.angle);
  const lx = (b.min[0] + b.max[0]) / 2; const ly = (b.min[1] + b.max[1]) / 2; const lz = (b.min[2] + b.max[2]) / 2;
  return {
    centre: [copy.x + lx * c + lz * sn, copy.y + ly, copy.z - lx * sn + lz * c],
    size: [b.max[0] - b.min[0], b.max[1] - b.min[1], b.max[2] - b.min[2]],
    angle: copy.angle,
  };
}

// The count is checked before any array is built, so a huge count from a scene file is refused, not allocated.
function checkCount(count, what) {
  if (!Number.isInteger(count) || count < 1) throw new BlockOutError(`${what} count must be a whole number of at least 1`);
  if (count > BLOCK_OUT_LIMITS.copies) throw new BlockOutError(`a repeat takes at most ${BLOCK_OUT_LIMITS.copies} copies`);
}

/**
 * Offsets for a repeat: { row: { count, spacing } } along x, or { ring: { count, radius } } around y.
 * Each copy has { x, y, z, angle }. `angle` is the yaw (turn about y) of the copy's front (+z) face.
 * For a ring the front faces outward: its direction is (sin angle, cos angle) in (x, z), which equals
 * the radial direction (cos a, sin a) of the copy at ring angle a, so angle = PI/2 - a.
 */
export function repeatCopies(repeat) {
  if (!repeat) return [{ x: 0, y: 0, z: 0, angle: 0 }];
  if (repeat.row) {
    const { count, spacing } = repeat.row;
    checkCount(count, 'row');
    if (!isNum(spacing)) throw new BlockOutError('row spacing must be a number of metres');
    return Array.from({ length: count }, (_, i) => ({ x: i * spacing, y: 0, z: 0, angle: 0 }));
  }
  if (repeat.ring) {
    const { count, radius } = repeat.ring;
    checkCount(count, 'ring');
    if (!isNum(radius) || radius <= 0) throw new BlockOutError('ring radius must be positive metres');
    return Array.from({ length: count }, (_, i) => {
      const a = (i * 2 * Math.PI) / count;
      return { x: radius * Math.cos(a), y: 0, z: radius * Math.sin(a), angle: Math.PI / 2 - a };
    });
  }
  throw new BlockOutError('repeat needs a row or a ring');
}
