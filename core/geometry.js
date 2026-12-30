// Mini Engine core: boxes and selections for arranging objects (align, distribute, snap to
// surface, measure). Pure functions: they read a Scene and change nothing. The commands in
// commands.js apply the positions they plan, so every change is undoable.
//
// Boxes are world-space and axis-aligned. Each object's own shape is turned by its full
// transform (position, rotation in degrees, scale; rotation order XYZ, as the renderer uses),
// then the smallest axis-aligned box around its corners is taken. An object's box is the box
// around itself and all its children.
//
// Known approximations, documented in docs/CORE_API.md section 12c:
// - Surfaces are boxes, not exact triangles. A sphere's box is its bounding cube.
// - A glb model has no size in the scene. Its embedded bounds are used when the caller
//   passes `modelBounds` (as navmesh does); otherwise it counts as a 1 m cube at its pivot.
// - A block-out counts each of its solid boxes (repeats included), as buildBlockOut gives them.

import { EngineError } from './errors.js';
import { buildBlockOut } from './block-out.js';

/** Distances below this (metres) count as no change. */
export const ARRANGE_EPS = 1e-9;

// Half sizes of the built-in shapes in their own frame (metres). The renderer makes them
// with radius 0.5 and height 1; a torus is a ring of radius 0.5 with a 0.18 tube.
const PRIMITIVE_HALF = Object.freeze({
  cube: [0.5, 0.5, 0.5],
  sphere: [0.5, 0.5, 0.5],
  cylinder: [0.5, 0.5, 0.5],
  cone: [0.5, 0.5, 0.5],
  plane: [0.5, 0, 0.5],
  torus: [0.68, 0.68, 0.18],
});

const IDENTITY = Object.freeze([[1, 0, 0], [0, 1, 0], [0, 0, 1]]);

// ---------------------------------------------------------------------------
// 3x3 and affine helpers. An affine is { A: 3x3 rows, t: [x, y, z] }.

function mul3(a, b) {
  const out = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
  for (let r = 0; r < 3; r++) {
    for (let c = 0; c < 3; c++) out[r][c] = a[r][0] * b[0][c] + a[r][1] * b[1][c] + a[r][2] * b[2][c];
  }
  return out;
}

function apply3(a, v) {
  return [
    a[0][0] * v[0] + a[0][1] * v[1] + a[0][2] * v[2],
    a[1][0] * v[0] + a[1][1] * v[1] + a[1][2] * v[2],
    a[2][0] * v[0] + a[2][1] * v[1] + a[2][2] * v[2],
  ];
}

function inverse3(m) {
  const [[a, b, c], [d, e, f], [g, h, i]] = m;
  const det = a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g);
  if (!Number.isFinite(det) || Math.abs(det) < 1e-12) {
    throw new EngineError('INVALID_ARGUMENT', 'The parent has a zero scale on some axis, so its children cannot be moved in world space.');
  }
  return [
    [(e * i - f * h) / det, (c * h - b * i) / det, (b * f - c * e) / det],
    [(f * g - d * i) / det, (a * i - c * g) / det, (c * d - a * f) / det],
    [(d * h - e * g) / det, (b * g - a * h) / det, (a * e - b * d) / det],
  ];
}

function compose(parent, local) {
  return { A: mul3(parent.A, local.A), t: add(apply3(parent.A, local.t), parent.t) };
}

function add(a, b) {
  return [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
}

/** Rotation in degrees, order XYZ (three.js default): R = Rx * Ry * Rz. */
function rotationOf(rot) {
  const [x, y, z] = rot.map((deg) => (deg * Math.PI) / 180);
  const cx = Math.cos(x), sx = Math.sin(x);
  const cy = Math.cos(y), sy = Math.sin(y);
  const cz = Math.cos(z), sz = Math.sin(z);
  const rx = [[1, 0, 0], [0, cx, -sx], [0, sx, cx]];
  const ry = [[cy, 0, sy], [0, 1, 0], [-sy, 0, cy]];
  const rz = [[cz, -sz, 0], [sz, cz, 0], [0, 0, 1]];
  return mul3(mul3(rx, ry), rz);
}

function localAffine(entity) {
  const { position, rotation, scale } = entity.transform;
  const r = rotationOf(rotation);
  // A = R * diag(scale): scale the columns of R.
  const A = r.map((row) => [row[0] * scale[0], row[1] * scale[1], row[2] * scale[2]]);
  return { A, t: position.slice() };
}

/** World affine of an entity: its parents' transforms applied, root first. */
function worldAffine(scene, entity) {
  const chain = [];
  for (let e = entity; e; e = e.parent ? scene.require(e.parent) : null) chain.push(e);
  let world = { A: IDENTITY.map((row) => row.slice()), t: [0, 0, 0] };
  for (let i = chain.length - 1; i >= 0; i--) world = compose(world, localAffine(chain[i]));
  return world;
}

// ---------------------------------------------------------------------------
// Boxes

/**
 * The solid pieces of one entity in its own frame: [{ centre, half, yaw }]. Empty when the
 * entity has no shape (a group, a light, a sound).
 */
export function localBoxes(entity, options = {}) {
  const comps = entity.components;
  if (comps.blockout) {
    return buildBlockOut(comps.blockout).boxes.map((b) => ({ centre: b.centre.slice(), half: b.size.map((s) => s / 2), yaw: b.angle }));
  }
  if (!comps.mesh) return [];
  if (comps.mesh.primitive) {
    return [{ centre: [0, 0, 0], half: PRIMITIVE_HALF[comps.mesh.primitive] ?? [0.5, 0.5, 0.5], yaw: 0 }];
  }
  const bounds = options.modelBounds?.[comps.mesh.model];
  if (bounds && Array.isArray(bounds.min) && Array.isArray(bounds.max)) {
    const { min, max } = bounds;
    return [{ centre: [(min[0] + max[0]) / 2, (min[1] + max[1]) / 2, (min[2] + max[2]) / 2], half: [(max[0] - min[0]) / 2, (max[1] - min[1]) / 2, (max[2] - min[2]) / 2], yaw: 0 }];
  }
  return [{ centre: [0, 0.5, 0], half: [0.5, 0.5, 0.5], yaw: 0 }];
}

/** Box corners of a local piece, in world space. */
function worldCorners(world, piece) {
  const out = [];
  for (const sx of [-1, 1]) for (const sy of [-1, 1]) for (const sz of [-1, 1]) {
    const p = [sx * piece.half[0], sy * piece.half[1], sz * piece.half[2]];
    const turned = rotateYaw(p, piece.yaw);
    out.push(add(apply3(world.A, add(turned, piece.centre)), world.t));
  }
  return out;
}

function rotateYaw(p, yaw) {
  if (!yaw) return p;
  const c = Math.cos(yaw), s = Math.sin(yaw);
  return [c * p[0] + s * p[2], p[1], -s * p[0] + c * p[2]];
}

function boxOfPoints(points) {
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (const p of points) {
    for (let a = 0; a < 3; a++) {
      if (p[a] < min[a]) min[a] = p[a];
      if (p[a] > max[a]) max[a] = p[a];
    }
  }
  return { min, max };
}

/** World boxes of the entity's own shape pieces (not its children). */
export function ownWorldBoxes(scene, entity, options = {}) {
  const pieces = localBoxes(entity, options);
  if (pieces.length === 0) return [];
  const world = worldAffine(scene, entity);
  return pieces.map((piece) => boxOfPoints(worldCorners(world, piece)));
}

/** Union of boxes, or null for none. */
export function unionBoxes(boxes) {
  if (boxes.length === 0) return null;
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (const b of boxes) {
    for (let a = 0; a < 3; a++) {
      if (b.min[a] < min[a]) min[a] = b.min[a];
      if (b.max[a] > max[a]) max[a] = b.max[a];
    }
  }
  return { min, max };
}

/**
 * World box of an entity and all its descendants. An entity with no shape anywhere in its
 * subtree is a point at its position.
 */
export function subtreeWorldBox(scene, id, options = {}) {
  const entity = scene.require(id);
  const boxes = [entity, ...scene.descendants(id)].flatMap((e) => ownWorldBoxes(scene, e, options));
  if (boxes.length > 0) return unionBoxes(boxes);
  const p = worldAffine(scene, entity).t;
  return { min: p.slice(), max: p.slice() };
}

function centreOf(box) {
  return [0, 1, 2].map((a) => (box.min[a] + box.max[a]) / 2);
}

function sizeOf(box) {
  return [0, 1, 2].map((a) => box.max[a] - box.min[a]);
}

// ---------------------------------------------------------------------------
// Selection

/**
 * Multi-select rule: an id listed twice counts once, and an object whose parent (or any
 * ancestor) is also picked is left out, so a group moves once and its children with it.
 * Returns the entities that move, in the order they were given. Unknown ids throw NOT_FOUND.
 */
export function resolveSelection(scene, ids) {
  const unique = [];
  const seen = new Set();
  for (const id of ids) {
    scene.require(id);
    if (!seen.has(id)) { seen.add(id); unique.push(id); }
  }
  return unique.filter((id) => {
    for (let p = scene.require(id).parent; p; p = scene.require(p).parent) {
      if (seen.has(p)) return false;
    }
    return true;
  }).map((id) => scene.require(id));
}

// ---------------------------------------------------------------------------
// Moves in world space become local moves for the entity's parent frame

/** The local position change that moves an entity by a world-space delta. */
export function localDeltaFor(scene, entity, worldDelta) {
  if (!entity.parent) return worldDelta.slice();
  const parentWorld = worldAffine(scene, scene.require(entity.parent));
  return apply3(inverse3(parentWorld.A), worldDelta);
}

/** { id, from, to } for a move of one entity by a world-space delta. */
export function moveChange(scene, entity, worldDelta) {
  const from = entity.transform.position.slice();
  const local = localDeltaFor(scene, entity, worldDelta);
  return { id: entity.id, from, to: add(from, local) };
}

// ---------------------------------------------------------------------------
// Align, distribute, snap: planners

const AXIS_INDEX = Object.freeze({ x: 0, y: 1, z: 2 });
export const ARRANGE_AXES = Object.freeze(Object.keys(AXIS_INDEX));
export const ALIGN_EDGES = Object.freeze(['min', 'centre', 'max']);
export const ALIGN_REFERENCES = Object.freeze(['selection', 'first']);
export const DISTRIBUTE_SPACINGS = Object.freeze(['centres', 'gaps']);

function edgeValue(box, axis, edge) {
  if (edge === 'min') return box.min[axis];
  if (edge === 'max') return box.max[axis];
  return (box.min[axis] + box.max[axis]) / 2;
}

/**
 * Move each entity so the chosen edge of its box lines up with the reference: the edge of
 * the whole selection, or of the first object picked.
 */
export function planAlign(scene, entities, { axis, edge = 'centre', reference = 'selection' } = {}) {
  const a = AXIS_INDEX[axis];
  const boxes = entities.map((e) => subtreeWorldBox(scene, e.id));
  const target = reference === 'first'
    ? edgeValue(boxes[0], a, edge)
    : edgeValue(unionBoxes(boxes), a, edge);
  const changes = [];
  entities.forEach((entity, i) => {
    const delta = target - edgeValue(boxes[i], a, edge);
    if (Math.abs(delta) <= ARRANGE_EPS) return;
    const world = [0, 0, 0];
    world[a] = delta;
    changes.push(moveChange(scene, entity, world));
  });
  return { target, changes };
}

/**
 * Space the entities evenly along an axis. The first and last (in position order) stay put.
 * `centres` spaces the middle of each box; `gaps` spaces the empty space between boxes.
 */
export function planDistribute(scene, entities, { axis, spacing = 'centres' } = {}) {
  const a = AXIS_INDEX[axis];
  const items = entities.map((entity, index) => {
    const box = subtreeWorldBox(scene, entity.id);
    return { entity, index, lo: box.min[a], hi: box.max[a], mid: (box.min[a] + box.max[a]) / 2 };
  });
  items.sort((x, y) => (spacing === 'centres' ? x.mid - y.mid : x.lo - y.lo) || x.index - y.index);
  const n = items.length;
  const first = items[0];
  const last = items[n - 1];
  const moves = [];
  if (spacing === 'centres') {
    for (let i = 1; i < n - 1; i++) {
      const target = first.mid + ((last.mid - first.mid) * i) / (n - 1);
      moves.push({ item: items[i], delta: target - items[i].mid });
    }
  } else {
    const sizes = items.slice(1, -1).reduce((sum, it) => sum + (it.hi - it.lo), 0);
    const gap = (last.lo - first.hi - sizes) / (n - 1);
    let cursor = first.hi;
    for (let i = 1; i < n - 1; i++) {
      const it = items[i];
      const lo = cursor + gap;
      moves.push({ item: it, delta: lo - it.lo });
      cursor = lo + (it.hi - it.lo);
    }
  }
  const changes = [];
  for (const { item, delta } of moves) {
    if (Math.abs(delta) <= ARRANGE_EPS) continue;
    const world = [0, 0, 0];
    world[a] = delta;
    changes.push(moveChange(scene, item.entity, world));
  }
  return { order: items.map((it) => it.entity.id), changes };
}

function overlapsFootprint(b, box) {
  return b.max[0] > box.min[0] + ARRANGE_EPS && box.max[0] > b.min[0] + ARRANGE_EPS
    && b.max[2] > box.min[2] + ARRANGE_EPS && box.max[2] > b.min[2] + ARRANGE_EPS;
}

/**
 * How far an entity must drop (world units, may be 0) to rest on the highest surface at or
 * below its bottom whose footprint it overlaps. With no such surface it goes to `floorY`.
 * Trigger colliders are not surfaces. `excluded` holds the ids of the entity and its children.
 */
export function snapDistance(scene, entity, { floorY = 0, modelBounds } = {}) {
  const excluded = new Set([entity.id, ...scene.descendants(entity.id).map((e) => e.id)]);
  const box = subtreeWorldBox(scene, entity.id, { modelBounds });
  const bottom = box.min[1];
  let best = null;
  for (const other of scene.entities) {
    if (excluded.has(other.id) || other.components.collider?.isTrigger) continue;
    for (const b of ownWorldBoxes(scene, other, { modelBounds })) {
      if (!overlapsFootprint(b, box)) continue;
      if (b.max[1] <= bottom + ARRANGE_EPS && (best === null || b.max[1] > best)) best = b.max[1];
    }
  }
  const target = best === null ? floorY : best;
  return target - bottom;
}

// ---------------------------------------------------------------------------
// Measure (read only)

/**
 * Sizes and positions of objects, and, for two objects, the distance between their centres
 * and the gap between their boxes on each axis (negative means the boxes overlap there).
 */
export function measureObjects(scene, ids, options = {}) {
  const objects = ids.map((id) => {
    const entity = scene.require(id);
    const box = subtreeWorldBox(scene, id, options);
    return {
      id,
      name: entity.name,
      centre: centreOf(box),
      size: sizeOf(box),
      min: box.min.slice(),
      max: box.max.slice(),
    };
  });
  const result = { objects };
  if (objects.length === 2) {
    const [p, q] = objects;
    const delta = [0, 1, 2].map((a) => q.centre[a] - p.centre[a]);
    const gap = [0, 1, 2].map((a) => Math.max(q.min[a] - p.max[a], p.min[a] - q.max[a]));
    result.delta = delta;
    result.distance = Math.hypot(...delta);
    result.gap = gap;
    result.surfaceDistance = Math.hypot(...gap.map((g) => Math.max(0, g)));
  }
  return result;
}
