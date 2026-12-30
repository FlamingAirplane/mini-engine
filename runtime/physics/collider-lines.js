// Wireframes of colliders for the editor. Does not load the physics engine.

import { resolveShape } from './shapes.js';

const SEGMENTS = 32;

class Lines {
  constructor() { this.out = []; }

  line(ax, ay, az, bx, by, bz) { this.out.push(ax, ay, az, bx, by, bz); }

  // Part of a circle around centre c, in the plane of the axes u and v.
  arc(c, u, v, radius, from, to) {
    const count = Math.max(1, Math.round((SEGMENTS * (to - from)) / (Math.PI * 2)));
    let last = null;
    for (let i = 0; i <= count; i += 1) {
      const a = from + ((to - from) * i) / count;
      const p = [0, 1, 2].map((k) => c[k] + radius * (Math.cos(a) * u[k] + Math.sin(a) * v[k]));
      if (last) this.out.push(...last, ...p);
      last = p;
    }
  }
}

const X = [1, 0, 0];
const Y = [0, 1, 0];
const Z = [0, 0, 1];
const TURN = Math.PI * 2;

function box(lines, { x, y, z }) {
  for (const a of [-1, 1]) {
    for (const b of [-1, 1]) {
      lines.line(-x, a * y, b * z, x, a * y, b * z);
      lines.line(a * x, -y, b * z, a * x, y, b * z);
      lines.line(a * x, b * y, -z, a * x, b * y, z);
    }
  }
}

function sphere(lines, { radius }) {
  lines.arc([0, 0, 0], X, Y, radius, 0, TURN);
  lines.arc([0, 0, 0], X, Z, radius, 0, TURN);
  lines.arc([0, 0, 0], Y, Z, radius, 0, TURN);
}

function tube(lines, { halfHeight: h, radius: r }) {
  lines.arc([0, h, 0], X, Z, r, 0, TURN);
  lines.arc([0, -h, 0], X, Z, r, 0, TURN);
  for (const s of [-1, 1]) {
    lines.line(s * r, -h, 0, s * r, h, 0);
    lines.line(0, -h, s * r, 0, h, s * r);
  }
}

function capsule(lines, shape) {
  const { halfHeight: h, radius: r } = shape;
  tube(lines, shape);
  for (const side of [X, Z]) {
    lines.arc([0, h, 0], side, Y, r, 0, Math.PI);
    lines.arc([0, -h, 0], side, Y, r, Math.PI, TURN);
  }
}

function trimesh(lines, { positions, indices }) {
  // Corners that sit in the same place count as one, so shared edges are drawn once.
  const first = new Map();
  const canon = new Uint32Array(positions.length / 3);
  for (let i = 0; i < canon.length; i += 1) {
    const key = `${positions[i * 3]},${positions[i * 3 + 1]},${positions[i * 3 + 2]}`;
    if (!first.has(key)) first.set(key, i);
    canon[i] = first.get(key);
  }
  const seen = new Set();
  const edge = (i, j) => {
    const a = Math.min(canon[i], canon[j]);
    const b = Math.max(canon[i], canon[j]);
    const key = a * canon.length + b;
    if (a === b || seen.has(key)) return;
    seen.add(key);
    lines.line(positions[a * 3], positions[a * 3 + 1], positions[a * 3 + 2], positions[b * 3], positions[b * 3 + 1], positions[b * 3 + 2]);
  };
  for (let i = 0; i < indices.length; i += 3) {
    edge(indices[i], indices[i + 1]);
    edge(indices[i + 1], indices[i + 2]);
    edge(indices[i + 2], indices[i]);
  }
}

// Outer edges of the convex hull: grows a hull point by point (at most 512 points come in).
function hull(lines, { points }) {
  const count = points.length / 3;
  const P = Array.from({ length: count }, (_, i) => [points[i * 3], points[i * 3 + 1], points[i * 3 + 2]]);
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const best = (score) => { let at = 0; let top = -1; for (let i = 0; i < count; i += 1) { const s = score(P[i]); if (s > top) { top = s; at = i; } } return at; };

  // Start with four points far apart.
  const a = 0;
  const b = best((p) => dot(sub(p, P[a]), sub(p, P[a])));
  const ab = sub(P[b], P[a]);
  const c = best((p) => { const n = cross(ab, sub(p, P[a])); return dot(n, n); });
  const flat = cross(ab, sub(P[c], P[a]));
  const d = best((p) => Math.abs(dot(flat, sub(p, P[a]))));
  const eps = Math.sqrt(dot(ab, ab)) * 1e-5;
  const middle = [0, 1, 2].map((k) => (P[a][k] + P[b][k] + P[c][k] + P[d][k]) / 4);

  const face = (i, j, k) => {
    let n = cross(sub(P[j], P[i]), sub(P[k], P[i]));
    const l = Math.sqrt(dot(n, n)) || 1;
    n = n.map((v) => v / l);
    if (dot(n, sub(P[i], middle)) < 0) return { v: [i, k, j], n: n.map((v) => -v), o: P[i] };
    return { v: [i, j, k], n, o: P[i] };
  };
  let faces = [face(a, b, c), face(a, b, d), face(a, c, d), face(b, c, d)];
  for (let i = 0; i < count; i += 1) {
    if (i === a || i === b || i === c || i === d) continue;
    const visible = faces.filter((f) => dot(f.n, sub(P[i], f.o)) > eps);
    if (visible.length === 0) continue;
    const rim = new Map();
    for (const { v } of visible) {
      for (let k = 0; k < 3; k += 1) {
        const from = v[k];
        const to = v[(k + 1) % 3];
        if (!rim.delete(to * count + from)) rim.set(from * count + to, [from, to]);
      }
    }
    faces = faces.filter((f) => !visible.includes(f));
    for (const [from, to] of rim.values()) faces.push(face(from, to, i));
  }

  const edges = new Map();
  for (const f of faces) {
    for (let k = 0; k < 3; k += 1) {
      const i = Math.min(f.v[k], f.v[(k + 1) % 3]);
      const j = Math.max(f.v[k], f.v[(k + 1) % 3]);
      const other = edges.get(i * count + j);
      if (other === undefined) edges.set(i * count + j, f.n);
      else if (dot(other, f.n) < 0.9999) lines.line(...P[i], ...P[j]);
    }
  }
}

const DRAW = { box, sphere, capsule, cylinder: tube, hull, trimesh };

/**
 * Line segments (six numbers each) of an entity's collider, in entity space: draw them as a child
 * of the entity's transform node. geometryFor(id) is needed only for hull and trimesh on a model.
 * Pass worldScale when a parent is scaled too, so capsules, which stay round, match exactly.
 * Empty when there is no collider or its model is not loaded yet.
 */
export function colliderLines(entity, geometryFor = null, worldScale = entity.transform?.scale ?? [1, 1, 1]) {
  if (!entity.components?.collider) return new Float32Array(0);
  // An entity flattened to nothing would divide by zero below.
  const s = (typeof worldScale.x === 'number' ? [worldScale.x, worldScale.y, worldScale.z] : [...worldScale]).map((n) => (Math.abs(n) < 1e-6 ? 1e-6 : n));
  let shape;
  try {
    shape = resolveShape(entity, s, geometryFor);
  } catch (error) {
    if (error.code === 'NO_GEOMETRY' || error.code === 'BAD_GEOMETRY') return new Float32Array(0);
    throw error;
  }
  const lines = new Lines();
  DRAW[shape.kind](lines, shape);
  const out = new Float32Array(lines.out);
  for (let i = 0; i < out.length; i += 1) out[i] = (out[i] + shape.offset[i % 3]) / s[i % 3];
  return out;
}
