// Turns a collider component plus the entity's scale into the exact shape that will collide.
// Used by the solver and by the collider wireframes, so what you see is what collides.

import { primitiveGeometry } from './primitive-geometry.js';

/** Thinnest half size, in metres. Keeps a collider with a zero scale usable. */
const MIN_HALF = 0.0005;
/** Hulls with more points than this are simplified: big hulls are slow, mostly on phones. */
export const MAX_HULL_POINTS = 256;

export class PhysicsError extends Error {
  constructor(code, message, details) {
    super(message);
    this.name = 'PhysicsError';
    this.code = code;
    if (details !== undefined) this.details = details;
  }
}

const half = (size, scale) => Math.max(Math.abs(size * scale) / 2, MIN_HALF);
const same = (a, b) => Math.abs(a - b) <= 1e-3 * Math.max(a, b);
const label = (entity) => `"${entity.name || entity.id}" (${entity.id})`;

let unitSphere = null;

// 162 evenly spread points that include the six axis ends, so scaled heights stay exact.
function unitSpherePoints() {
  if (unitSphere) return unitSphere;
  const t = (1 + Math.sqrt(5)) / 2;
  const points = [];
  const lookup = new Map();
  const add = (x, y, z) => {
    const l = Math.hypot(x, y, z);
    const p = [x / l, y / l, z / l];
    const key = p.map((n) => Math.round(n * 1e6) + 0).join();
    if (!lookup.has(key)) { lookup.set(key, points.length); points.push(p); }
    return lookup.get(key);
  };
  for (const a of [-1, 1]) for (const b of [-t, t]) { add(a, b, 0); add(0, a, b); add(b, 0, a); }
  let faces = [];
  const near = (i, j) => Math.hypot(points[i][0] - points[j][0], points[i][1] - points[j][1], points[i][2] - points[j][2]) < 1.1;
  for (let i = 0; i < 12; i += 1) for (let j = i + 1; j < 12; j += 1) for (let k = j + 1; k < 12; k += 1) if (near(i, j) && near(j, k) && near(i, k)) faces.push([i, j, k]);
  for (let round = 0; round < 2; round += 1) {
    const next = [];
    const mid = (i, j) => add(points[i][0] + points[j][0], points[i][1] + points[j][1], points[i][2] + points[j][2]);
    for (const [a, b, c] of faces) {
      const ab = mid(a, b);
      const bc = mid(b, c);
      const ca = mid(c, a);
      next.push([a, ab, ca], [b, bc, ab], [c, ca, bc], [ab, bc, ca]);
    }
    faces = next;
  }
  unitSphere = new Float32Array(points.flat());
  return unitSphere;
}

function scaledPoints(points, x, y, z) {
  const out = new Float32Array(points.length);
  for (let i = 0; i < points.length; i += 3) {
    out[i] = points[i] * x;
    out[i + 1] = points[i + 1] * y;
    out[i + 2] = points[i + 2] * z;
  }
  return out;
}

function ellipticCylinder(rx, rz, hy) {
  const out = new Float32Array(32 * 6);
  for (let i = 0; i < 32; i += 1) {
    const a = (i / 32) * Math.PI * 2;
    out.set([rx * Math.cos(a), -hy, rz * Math.sin(a), rx * Math.cos(a), hy, rz * Math.sin(a)], i * 6);
  }
  return out;
}

function meshGeometry(entity, geometryFor) {
  const mesh = entity.components?.mesh;
  const shape = entity.components.collider.shape;
  const geometry = geometryFor?.(entity.id) ?? (mesh?.primitive ? primitiveGeometry(mesh.primitive) : null);
  if (!geometry) {
    throw new PhysicsError(
      'NO_GEOMETRY',
      mesh?.model
        ? `The ${shape} collider on ${label(entity)} needs the shape of model "${mesh.model}", and that model is not loaded here. Use a box, sphere, capsule or cylinder collider instead, or load the model first.`
        : `The ${shape} collider on ${label(entity)} needs a mesh on the same entity.`,
      { entityId: entity.id, model: mesh?.model ?? null },
    );
  }
  const { positions, indices } = geometry;
  const bad = (reason) => new PhysicsError('BAD_GEOMETRY', `The ${shape} collider on ${label(entity)} cannot use its mesh: ${reason}.`, { entityId: entity.id });
  // Checked here because one bad number can crash the solver for the whole game.
  if (!positions || positions.length < 9 || positions.length % 3 !== 0) throw bad('it has fewer than three points');
  for (let i = 0; i < positions.length; i += 1) if (!Number.isFinite(positions[i])) throw bad('a point is not a finite number');
  if (indices) {
    if (indices.length < 3 || indices.length % 3 !== 0) throw bad('its triangle list is incomplete');
    const count = positions.length / 3;
    for (let i = 0; i < indices.length; i += 1) if (!(indices[i] >= 0 && indices[i] < count)) throw bad('a triangle uses a point that does not exist');
  }
  return { positions, indices: indices ?? null, bad };
}

function dedupe(points, size) {
  const step = Math.max(size * 1e-5, 1e-7);
  const seen = new Set();
  const out = [];
  for (let i = 0; i < points.length; i += 3) {
    const key = `${Math.round(points[i] / step)},${Math.round(points[i + 1] / step)},${Math.round(points[i + 2] / step)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(points[i], points[i + 1], points[i + 2]);
  }
  return new Float32Array(out);
}

function sizeOf(points) {
  const lo = [Infinity, Infinity, Infinity];
  const hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < points.length; i += 1) {
    lo[i % 3] = Math.min(lo[i % 3], points[i]);
    hi[i % 3] = Math.max(hi[i % 3], points[i]);
  }
  return Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]);
}

// Keeps the outermost point in each of many directions, the six axes first.
function simplify(points) {
  if (points.length / 3 <= MAX_HULL_POINTS) return points;
  const keep = new Set();
  const outermost = (x, y, z) => {
    let best = -Infinity;
    let at = 0;
    for (let i = 0; i < points.length; i += 3) {
      const d = points[i] * x + points[i + 1] * y + points[i + 2] * z;
      if (d > best) { best = d; at = i; }
    }
    keep.add(at);
  };
  for (const s of [-1, 1]) { outermost(s, 0, 0); outermost(0, s, 0); outermost(0, 0, s); }
  const count = MAX_HULL_POINTS - 6;
  for (let i = 0; i < count; i += 1) {
    const y = 1 - (2 * (i + 0.5)) / count;
    const r = Math.sqrt(1 - y * y);
    const a = i * Math.PI * (3 - Math.sqrt(5));
    outermost(r * Math.cos(a), y, r * Math.sin(a));
  }
  const out = new Float32Array(keep.size * 3);
  let n = 0;
  for (const i of keep) { out[n++] = points[i]; out[n++] = points[i + 1]; out[n++] = points[i + 2]; }
  return out;
}

// A flat mesh (such as the plane primitive) has no volume. Give it a few millimetres.
function thicken(points, size, bad) {
  const at = (i) => [points[i * 3], points[i * 3 + 1], points[i * 3 + 2]];
  const count = points.length / 3;
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const len = (a) => Math.hypot(a[0], a[1], a[2]);
  const origin = at(0);
  let u = [0, 0, 0];
  for (let i = 1; i < count; i += 1) { const d = sub(at(i), origin); if (len(d) > len(u)) u = d; }
  let n = [0, 0, 0];
  for (let i = 1; i < count; i += 1) { const c = cross(u, sub(at(i), origin)); if (len(c) > len(n)) n = c; }
  const area = len(n);
  if (!(size > 1e-6) || area < size * size * 1e-6) throw bad('its points are all on one line');
  n = n.map((v) => v / area);
  let depth = 0;
  for (let i = 1; i < count; i += 1) { const d = sub(at(i), origin); depth = Math.max(depth, Math.abs(d[0] * n[0] + d[1] * n[1] + d[2] * n[2])); }
  if (depth > size * 1e-4) return points;
  const t = Math.min(0.005, size * 0.05);
  const out = new Float32Array(points.length * 2);
  for (let i = 0; i < points.length; i += 1) {
    out[i] = points[i] + n[i % 3] * t;
    out[points.length + i] = points[i] - n[i % 3] * t;
  }
  return out;
}

/**
 * The solid shape of an entity's collider in body space: metres, scale applied, not rotated.
 * scale is [x, y, z] and may be negative (mirrored) or zero.
 * kind: box {x,y,z} | sphere {radius} | capsule {halfHeight,radius} | cylinder {halfHeight,radius}
 *       | hull {points} | trimesh {positions, indices}. Every shape has offset [x,y,z].
 */
export function resolveShape(entity, scale, geometryFor) {
  const collider = entity.components.collider;
  const [sx, sy, sz] = scale;
  const ax = Math.abs(sx);
  const ay = Math.abs(sy);
  const az = Math.abs(sz);
  const o = collider.offset ?? [0, 0, 0];
  const offset = [o[0] * sx, o[1] * sy, o[2] * sz];

  switch (collider.shape) {
    case 'box': {
      const size = collider.size ?? [1, 1, 1];
      return { kind: 'box', offset, x: half(size[0], sx), y: half(size[1], sy), z: half(size[2], sz) };
    }
    case 'sphere': {
      const r = collider.radius ?? 0.5;
      if (same(ax, ay) && same(ay, az) && same(ax, az)) return { kind: 'sphere', offset, radius: Math.max(r * ax, MIN_HALF) };
      return { kind: 'hull', offset, points: scaledPoints(unitSpherePoints(), Math.max(r * ax, MIN_HALF), Math.max(r * ay, MIN_HALF), Math.max(r * az, MIN_HALF)) };
    }
    case 'cylinder': {
      const r = collider.radius ?? 0.5;
      const halfHeight = half(collider.height ?? 1, sy);
      const rx = Math.max(r * ax, MIN_HALF);
      const rz = Math.max(r * az, MIN_HALF);
      if (same(rx, rz)) return { kind: 'cylinder', offset, halfHeight, radius: rx };
      return { kind: 'hull', offset, points: ellipticCylinder(rx, rz, halfHeight) };
    }
    case 'capsule': {
      // Stays a true capsule: the total height follows the Y scale, the radius the wider of X and Z.
      const r = collider.radius ?? 0.5;
      const total = Math.max(((collider.height ?? 1) / 2 + r) * ay, MIN_HALF);
      const radius = Math.min(Math.max(r * Math.max(ax, az), MIN_HALF), total);
      return { kind: 'capsule', offset, radius, halfHeight: total - radius };
    }
    case 'hull': {
      const { positions, bad } = meshGeometry(entity, geometryFor);
      let points = scaledPoints(positions, sx, sy, sz);
      const size = sizeOf(points);
      points = thicken(simplify(dedupe(points, size)), size, bad);
      return { kind: 'hull', offset, points };
    }
    case 'trimesh': {
      const { positions, indices, bad } = meshGeometry(entity, geometryFor);
      const points = scaledPoints(positions, sx, sy, sz);
      if (!(sizeOf(points) > 1e-6)) throw bad('it has no size');
      const triangles = indices ? new Uint32Array(indices) : Uint32Array.from({ length: Math.floor(positions.length / 9) * 3 }, (_, i) => i);
      if (sx * sy * sz < 0) {
        // Mirroring turns triangles inside out. Turn them back.
        for (let i = 0; i < triangles.length; i += 3) { const t = triangles[i + 1]; triangles[i + 1] = triangles[i + 2]; triangles[i + 2] = t; }
      }
      return { kind: 'trimesh', offset, positions: points, indices: triangles };
    }
    default:
      throw new PhysicsError('BAD_SHAPE', `Unknown collider shape "${collider.shape}" on ${label(entity)}.`, { entityId: entity.id });
  }
}
