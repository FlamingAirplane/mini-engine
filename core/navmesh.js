// Mini Engine core: 2D floor NavMesh and pathfinding around furniture.
// Zero dependencies, no DOM, runs in Node and browser.
// Contract: docs/CORE_API.md.

import { EngineError } from './errors.js';
import { isPlainObject } from './schema.js';
import { buildBlockOut } from './block-out.js';
import { normalizeBlockout } from './blockout-format.js';

export const NAVMESH_DEFAULTS = Object.freeze({
  agentRadius: 0.25,
  agentHeight: 1.6,
  stepHeight: 0.12,
  cellSize: 0.125,
});

const DEG2RAD = Math.PI / 180;
const EPS = 1e-6;

// Rounds away float noise (for example 3.5000000000000009) in derived values.
function round9(v) {
  return Math.round(v * 1e9) / 1e9;
}
const AUTO_MAX_CELLS = 65536;
const HARD_MAX_CELLS = 1000000;
const DEFAULT_EMPTY_BOUNDS = [-10, -10, 10, 10];

// ---------------------------------------------------------------------------
// Input & validation helpers

function requirePositive(value, name) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
    throw new EngineError('INVALID_ARGUMENT', `${name} must be a finite number greater than 0.`);
  }
  return value;
}

function requireNonNegative(value, name) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    throw new EngineError('INVALID_ARGUMENT', `${name} must be a finite number >= 0.`);
  }
  return value;
}

function readPointXZ(point, label = 'point') {
  let x;
  let z;
  if (Array.isArray(point)) {
    if (point.length === 2) [x, z] = point;
    else if (point.length >= 3) [x, , z] = point;
  } else if (isPlainObject(point)) {
    x = point.x;
    z = point.z;
  }
  if (typeof x !== 'number' || !Number.isFinite(x) || typeof z !== 'number' || !Number.isFinite(z)) {
    throw new EngineError('INVALID_ARGUMENT', `${label} must be [x, y, z], [x, z], or { x, z } with finite numbers.`);
  }
  return [x, z];
}

function validateBounds(bounds) {
  if (!Array.isArray(bounds) || bounds.length !== 4 || !bounds.every((v) => typeof v === 'number' && Number.isFinite(v))) {
    throw new EngineError('INVALID_ARGUMENT', 'bounds must be [minX, minZ, maxX, maxZ] of finite numbers.');
  }
  if (bounds[0] >= bounds[2] || bounds[1] >= bounds[3]) {
    throw new EngineError('INVALID_ARGUMENT', 'bounds must have minX < maxX and minZ < maxZ.');
  }
  return [bounds[0], bounds[1], bounds[2], bounds[3]];
}

// ---------------------------------------------------------------------------
// 3D world transforms (same Euler XYZ convention as runtime & Three.js)

function quatFromEulerDeg(rotation) {
  const rx = (rotation?.[0] ?? 0) * DEG2RAD * 0.5;
  const ry = (rotation?.[1] ?? 0) * DEG2RAD * 0.5;
  const rz = (rotation?.[2] ?? 0) * DEG2RAD * 0.5;
  const c1 = Math.cos(rx), c2 = Math.cos(ry), c3 = Math.cos(rz);
  const s1 = Math.sin(rx), s2 = Math.sin(ry), s3 = Math.sin(rz);
  return [
    s1 * c2 * c3 + c1 * s2 * s3,
    c1 * s2 * c3 - s1 * c2 * s3,
    c1 * c2 * s3 + s1 * s2 * c3,
    c1 * c2 * c3 - s1 * s2 * s3,
  ];
}

function makeMatrix(position, rotation, scale) {
  const [x, y, z, w] = quatFromEulerDeg(rotation);
  const [sx, sy, sz] = scale ?? [1, 1, 1];
  const px = position?.[0] ?? 0;
  const py = position?.[1] ?? 0;
  const pz = position?.[2] ?? 0;
  return [
    (1 - 2 * (y * y + z * z)) * sx, 2 * (x * y + w * z) * sx, 2 * (x * z - w * y) * sx,
    2 * (x * y - w * z) * sy, (1 - 2 * (x * x + z * z)) * sy, 2 * (y * z + w * x) * sy,
    2 * (x * z + w * y) * sz, 2 * (y * z - w * x) * sz, (1 - 2 * (x * x + y * y)) * sz,
    px, py, pz,
  ];
}

function mulMatrices(a, b) {
  const out = new Array(12);
  for (let c = 0; c < 4; c++) {
    for (let r = 0; r < 3; r++) {
      out[c * 3 + r] = a[r] * b[c * 3] + a[3 + r] * b[c * 3 + 1] + a[6 + r] * b[c * 3 + 2] + (c === 3 ? a[9 + r] : 0);
    }
  }
  return out;
}

function transformPoint(m, lx, ly, lz) {
  return [
    m[0] * lx + m[3] * ly + m[6] * lz + m[9],
    m[1] * lx + m[4] * ly + m[7] * lz + m[10],
    m[2] * lx + m[5] * ly + m[8] * lz + m[11],
  ];
}

function computeWorldMatrices(entities) {
  const byId = new Map(entities.map((e) => [e.id, e]));
  const done = new Map();
  for (const entity of entities) {
    const chain = [];
    const seen = new Set();
    let cur = entity;
    while (cur && !done.has(cur.id) && !seen.has(cur.id)) {
      chain.push(cur);
      seen.add(cur.id);
      cur = cur.parent ? byId.get(cur.parent) : null;
    }
    let parentMat = cur ? done.get(cur.id) : null;
    for (let i = chain.length - 1; i >= 0; i--) {
      const e = chain[i];
      const t = e.transform ?? {};
      const local = makeMatrix(t.position, t.rotation, t.scale);
      const world = parentMat ? mulMatrices(parentMat, local) : local;
      done.set(e.id, world);
      parentMat = world;
    }
  }
  return done;
}

// ---------------------------------------------------------------------------
// Embedded GLB / glTF POSITION bounds reader (optional, zero dependencies)

const GLB_MAGIC = 0x46546c67;
const CHUNK_JSON = 0x4e4f534a;

function boundsFromGltfJson(gltf) {
  if (!gltf || typeof gltf !== 'object') return null;
  const accessors = Array.isArray(gltf.accessors) ? gltf.accessors : [];
  const meshes = Array.isArray(gltf.meshes) ? gltf.meshes : [];
  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  let found = false;
  for (const mesh of meshes) {
    for (const prim of mesh?.primitives ?? []) {
      const posIdx = prim?.attributes?.POSITION;
      if (!Number.isInteger(posIdx)) continue;
      const acc = accessors[posIdx];
      if (!Array.isArray(acc?.min) || !Array.isArray(acc?.max) || acc.min.length < 3 || acc.max.length < 3) continue;
      minX = Math.min(minX, acc.min[0]); minY = Math.min(minY, acc.min[1]); minZ = Math.min(minZ, acc.min[2]);
      maxX = Math.max(maxX, acc.max[0]); maxY = Math.max(maxY, acc.max[1]); maxZ = Math.max(maxZ, acc.max[2]);
      found = true;
    }
  }
  return found ? { min: [minX, minY, minZ], max: [maxX, maxY, maxZ] } : null;
}

function decodeDataUriBytes(uri) {
  if (typeof uri !== 'string' || !uri.startsWith('data:')) return null;
  const comma = uri.indexOf(',');
  if (comma === -1) return null;
  const meta = uri.slice(5, comma);
  const body = uri.slice(comma + 1);
  if (/;base64/i.test(meta)) {
    if (typeof atob === 'function') {
      const binStr = atob(body);
      const bytes = new Uint8Array(binStr.length);
      for (let i = 0; i < binStr.length; i++) bytes[i] = binStr.charCodeAt(i);
      return bytes;
    }
    if (typeof Buffer !== 'undefined') return new Uint8Array(Buffer.from(body, 'base64'));
    return null;
  }
  return new TextEncoder().encode(decodeURIComponent(body));
}

function readEmbeddedModelBounds(uri) {
  const bytes = decodeDataUriBytes(uri);
  if (!bytes || bytes.byteLength < 4) return null;
  try {
    if (bytes.byteLength >= 12 && new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(0, true) === GLB_MAGIC) {
      const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      if (view.getUint32(4, true) !== 2) return null;
      const total = Math.min(view.getUint32(8, true), bytes.byteLength);
      let offset = 12;
      while (offset + 8 <= total) {
        const len = view.getUint32(offset, true);
        const type = view.getUint32(offset + 4, true);
        if (offset + 8 + len > total) break;
        if (type === CHUNK_JSON) {
          const text = new TextDecoder('utf-8').decode(bytes.subarray(offset + 8, offset + 8 + len));
          return boundsFromGltfJson(JSON.parse(text));
        }
        offset += 8 + len;
      }
      return null;
    }
    const text = new TextDecoder('utf-8').decode(bytes);
    return boundsFromGltfJson(JSON.parse(text));
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// 2D geometry helpers (convex hull, point/segment distance, containment)

function cross2(ox, oz, ax, az, bx, bz) {
  return (ax - ox) * (bz - oz) - (az - oz) * (bx - ox);
}

/** 2D CCW convex hull of [x, z] points. */
function convexHullXZ(pts) {
  if (pts.length <= 1) return pts.slice();
  const sorted = pts.slice().sort((a, b) => (a[0] !== b[0] ? a[0] - b[0] : a[1] - b[1]));
  const uniq = [];
  for (const p of sorted) {
    const last = uniq[uniq.length - 1];
    if (!last || Math.abs(p[0] - last[0]) > 1e-7 || Math.abs(p[1] - last[1]) > 1e-7) uniq.push(p);
  }
  if (uniq.length <= 2) return uniq;
  const lower = [];
  for (const p of uniq) {
    while (lower.length >= 2 && cross2(lower[lower.length - 2][0], lower[lower.length - 2][1], lower[lower.length - 1][0], lower[lower.length - 1][1], p[0], p[1]) <= 1e-9) {
      lower.pop();
    }
    lower.push(p);
  }
  const upper = [];
  for (let i = uniq.length - 1; i >= 0; i--) {
    const p = uniq[i];
    while (upper.length >= 2 && cross2(upper[upper.length - 2][0], upper[upper.length - 2][1], upper[upper.length - 1][0], upper[upper.length - 1][1], p[0], p[1]) <= 1e-9) {
      upper.pop();
    }
    upper.push(p);
  }
  lower.pop();
  upper.pop();
  return lower.concat(upper);
}

function pointInConvexPolygon(px, pz, poly) {
  const n = poly.length;
  if (n < 3) return false;
  for (let i = 0; i < n; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % n];
    if (cross2(a[0], a[1], b[0], b[1], px, pz) < -1e-7) return false;
  }
  return true;
}

function closestPointOnSegment(px, pz, ax, az, bx, bz) {
  const dx = bx - ax;
  const dz = bz - az;
  const lenSq = dx * dx + dz * dz;
  if (lenSq <= 1e-12) return [ax, az];
  let t = ((px - ax) * dx + (pz - az) * dz) / lenSq;
  if (t < 0) t = 0;
  else if (t > 1) t = 1;
  return [ax + t * dx, az + t * dz];
}

function distSqPointSegment(px, pz, ax, az, bx, bz) {
  const [cx, cz] = closestPointOnSegment(px, pz, ax, az, bx, bz);
  const dx = px - cx;
  const dz = pz - cz;
  return dx * dx + dz * dz;
}

function segmentsIntersect(ax, az, bx, bz, cx, cz, dx, dz) {
  const d1 = cross2(cx, cz, dx, dz, ax, az);
  const d2 = cross2(cx, cz, dx, dz, bx, bz);
  const d3 = cross2(ax, az, bx, bz, cx, cz);
  const d4 = cross2(ax, az, bx, bz, dx, dz);
  if (((d1 > 1e-9 && d2 < -1e-9) || (d1 < -1e-9 && d2 > 1e-9)) &&
      ((d3 > 1e-9 && d4 < -1e-9) || (d3 < -1e-9 && d4 > 1e-9))) {
    return true;
  }
  const onSeg = (px, pz, qx, qz, rx, rz) =>
    qx <= Math.max(px, rx) + 1e-8 && qx >= Math.min(px, rx) - 1e-8 &&
    qz <= Math.max(pz, rz) + 1e-8 && qz >= Math.min(pz, rz) - 1e-8;
  if (Math.abs(d1) <= 1e-9 && onSeg(cx, cz, ax, az, dx, dz)) return true;
  if (Math.abs(d2) <= 1e-9 && onSeg(cx, cz, bx, bz, dx, dz)) return true;
  if (Math.abs(d3) <= 1e-9 && onSeg(ax, az, cx, cz, bx, bz)) return true;
  if (Math.abs(d4) <= 1e-9 && onSeg(ax, az, dx, dz, bx, bz)) return true;
  return false;
}

/**
 * Signed/unsigned distance from point (px, pz) to convex polygon, plus push-out direction.
 * When inside, returns { inside: true, dist: 0, edgeDist, pushX, pushZ } where (pushX, pushZ)
 * points outward toward the nearest edge. When outside, (pushX, pushZ) points from closest
 * boundary point toward (px, pz).
 */
function queryPointPolygon(px, pz, poly) {
  const n = poly.length;
  let minEdgeDistSq = Infinity;
  let bestCx = px;
  let bestCz = pz;
  let bestNx = 0;
  let bestNz = 1;

  for (let i = 0; i < n; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % n];
    const [cx, cz] = closestPointOnSegment(px, pz, a[0], a[1], b[0], b[1]);
    const dx = px - cx;
    const dz = pz - cz;
    const dSq = dx * dx + dz * dz;
    if (dSq < minEdgeDistSq) {
      minEdgeDistSq = dSq;
      bestCx = cx;
      bestCz = cz;
      // Outward normal for CCW polygon edge (a -> b) is (dz, -dx) normalized.
      const ex = b[0] - a[0];
      const ez = b[1] - a[1];
      const elen = Math.hypot(ex, ez) || 1;
      bestNx = ez / elen;
      bestNz = -ex / elen;
    }
  }

  const inside = pointInConvexPolygon(px, pz, poly);
  const edgeDist = Math.sqrt(minEdgeDistSq);
  if (inside) {
    return { inside: true, dist: 0, edgeDist, closestX: bestCx, closestZ: bestCz, normalX: bestNx, normalZ: bestNz };
  }
  const dx = px - bestCx;
  const dz = pz - bestCz;
  if (edgeDist > 1e-9) {
    return { inside: false, dist: edgeDist, edgeDist, closestX: bestCx, closestZ: bestCz, normalX: dx / edgeDist, normalZ: dz / edgeDist };
  }
  return { inside: false, dist: 0, edgeDist: 0, closestX: bestCx, closestZ: bestCz, normalX: bestNx, normalZ: bestNz };
}

function distSqSegmentPolygon(ax, az, bx, bz, poly) {
  if (pointInConvexPolygon(ax, az, poly) || pointInConvexPolygon(bx, bz, poly)) return 0;
  const n = poly.length;
  for (let i = 0; i < n; i++) {
    const p = poly[i];
    const q = poly[(i + 1) % n];
    if (segmentsIntersect(ax, az, bx, bz, p[0], p[1], q[0], q[1])) return 0;
  }
  let minSq = Infinity;
  for (let i = 0; i < n; i++) {
    const p = poly[i];
    const q = poly[(i + 1) % n];
    const d1 = distSqPointSegment(p[0], p[1], ax, az, bx, bz);
    const d2 = distSqPointSegment(ax, az, p[0], p[1], q[0], q[1]);
    const d3 = distSqPointSegment(bx, bz, p[0], p[1], q[0], q[1]);
    if (d1 < minSq) minSq = d1;
    if (d2 < minSq) minSq = d2;
    if (d3 < minSq) minSq = d3;
  }
  return minSq;
}

// ---------------------------------------------------------------------------
// Shape extraction from scene entities

const BOX_EDGES = [
  [0, 1], [2, 3], [4, 5], [6, 7],
  [0, 2], [1, 3], [4, 6], [5, 7],
  [0, 4], [1, 5], [2, 6], [3, 7],
];

function boxCorners(minX, minY, minZ, maxX, maxY, maxZ, m) {
  const xs = [minX, maxX];
  const ys = [minY, maxY];
  const zs = [minZ, maxZ];
  const out = [];
  for (let i = 0; i < 2; i++) {
    for (let j = 0; j < 2; j++) {
      for (let k = 0; k < 2; k++) {
        out.push(transformPoint(m, xs[i], ys[j], zs[k]));
      }
    }
  }
  return out;
}

/** Clip a 3D box's corners/edges against [bandMinY, bandMaxY] and project to XZ convex hull. */
function clippedBoxHullXZ(corners, bandMinY, bandMaxY) {
  const pts = [];
  for (const c of corners) {
    if (c[1] >= bandMinY - EPS && c[1] <= bandMaxY + EPS) pts.push([c[0], c[2]]);
  }
  for (const [i, j] of BOX_EDGES) {
    const a = corners[i];
    const b = corners[j];
    const dy = b[1] - a[1];
    if (Math.abs(dy) < 1e-9) continue;
    for (const planeY of [bandMinY, bandMaxY]) {
      const t = (planeY - a[1]) / dy;
      if (t >= -1e-7 && t <= 1 + 1e-7) {
        const ct = Math.max(0, Math.min(1, t));
        pts.push([a[0] + ct * (b[0] - a[0]), a[2] + ct * (b[2] - a[2])]);
      }
    }
  }
  if (pts.length === 0) return null;
  return ensurePolygon(convexHullXZ(pts));
}

function ensurePolygon(hull) {
  if (hull.length >= 3) return hull;
  if (hull.length === 0) return null;
  const pad = 0.002;
  if (hull.length === 1) {
    const [x, z] = hull[0];
    return [[x - pad, z - pad], [x + pad, z - pad], [x + pad, z + pad], [x - pad, z + pad]];
  }
  const [ax, az] = hull[0];
  const [bx, bz] = hull[1];
  const dx = bx - ax;
  const dz = bz - az;
  const len = Math.hypot(dx, dz) || 1;
  const nx = (-dz / len) * pad;
  const nz = (dx / len) * pad;
  return convexHullXZ([
    [ax + nx, az + nz], [ax - nx, az - nz],
    [bx + nx, bz + nz], [bx - nx, bz - nz],
  ]);
}

function boundsOfPoly(poly) {
  let minX = Infinity, minZ = Infinity, maxX = -Infinity, maxZ = -Infinity;
  for (const [x, z] of poly) {
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (z < minZ) minZ = z;
    if (z > maxZ) maxZ = z;
  }
  return [minX, minZ, maxX, maxZ];
}

function isUprightCircle(m) {
  // Check local Y axis stays vertical (m[3], m[5] near 0) and X/Z axes stay horizontal with equal XZ length.
  const yHoriz = Math.hypot(m[3], m[5]);
  const xLen = Math.hypot(m[0], m[1], m[2]);
  const zLen = Math.hypot(m[6], m[7], m[8]);
  return yHoriz < 1e-4 && Math.abs(m[1]) < 1e-4 && Math.abs(m[7]) < 1e-4 && Math.abs(xLen - zLen) < 1e-4;
}

function extractEntityGeometry(entity, m, scene, options, modelCache) {
  const comp = entity.components ?? {};
  const collider = comp.collider;
  const mesh = comp.mesh;
  const hasSolidCollider = collider && (!collider.isTrigger || options.includeTriggers);

  let localBox = null;
  let circleRadius = null;
  let isHorizontalCandidate = false;
  let isPlane = false;

  if (hasSolidCollider && collider.shape !== 'hull' && collider.shape !== 'trimesh') {
    const [ox, oy, oz] = collider.offset ?? [0, 0, 0];
    if (collider.shape === 'box') {
      const [sx, sy, sz] = collider.size ?? [1, 1, 1];
      localBox = [ox - sx / 2, oy - sy / 2, oz - sz / 2, ox + sx / 2, oy + sy / 2, oz + sz / 2];
      isHorizontalCandidate = true;
    } else if (collider.shape === 'sphere') {
      const r = collider.radius ?? 0.5;
      localBox = [ox - r, oy - r, oz - r, ox + r, oy + r, oz + r];
      circleRadius = r;
    } else if (collider.shape === 'cylinder' || collider.shape === 'capsule') {
      const r = collider.radius ?? 0.5;
      const h = collider.shape === 'capsule' ? (collider.height ?? 1) + 2 * r : (collider.height ?? 1);
      localBox = [ox - r, oy - h / 2, oz - r, ox + r, oy + h / 2, oz + h / 2];
      // Fix oz upper bound to oz + r:
      localBox[5] = oz + r;
      circleRadius = r;
    }
  } else if (mesh) {
    if (!options.includeInvisible && !hasSolidCollider && comp.material?.opacity === 0) return null;
    if (mesh.primitive === 'cube') {
      localBox = [-0.5, -0.5, -0.5, 0.5, 0.5, 0.5];
      isHorizontalCandidate = true;
    } else if (mesh.primitive === 'plane') {
      localBox = [-0.5, -0.001, -0.5, 0.5, 0.001, 0.5];
      isHorizontalCandidate = true;
      isPlane = true;
    } else if (mesh.primitive === 'sphere') {
      localBox = [-0.5, -0.5, -0.5, 0.5, 0.5, 0.5];
      circleRadius = 0.5;
    } else if (mesh.primitive === 'cylinder' || mesh.primitive === 'cone') {
      localBox = [-0.5, -0.5, -0.5, 0.5, 0.5, 0.5];
      circleRadius = 0.5;
    } else if (mesh.primitive === 'torus') {
      localBox = [-0.68, -0.68, -0.18, 0.68, 0.68, 0.18];
    } else if (mesh.model) {
      let mb = options.modelBounds?.[mesh.model] ?? modelCache.get(mesh.model);
      if (mb === undefined) {
        const uri = scene.assets?.models?.[mesh.model]?.uri;
        mb = uri ? readEmbeddedModelBounds(uri) : null;
        modelCache.set(mesh.model, mb);
      }
      if (mb && Array.isArray(mb.min) && Array.isArray(mb.max)) {
        localBox = [mb.min[0], mb.min[1], mb.min[2], mb.max[0], mb.max[1], mb.max[2]];
      } else {
        localBox = [-0.5, -0.5, -0.5, 0.5, 0.5, 0.5];
      }
    }
  }

  if (!localBox) return null;
  return geometryFromLocalBox(entity, localBox, m, {
    isHorizontalCandidate,
    isPlane,
    circleRadius,
    circleOffset: hasSolidCollider ? (collider.offset ?? [0, 0, 0]) : [0, 0, 0],
  });
}

function geometryFromLocalBox(entity, localBox, m, { isHorizontalCandidate = false, isPlane = false, circleRadius = null, circleOffset = [0, 0, 0] }) {
  const corners = boxCorners(localBox[0], localBox[1], localBox[2], localBox[3], localBox[4], localBox[5], m);
  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  for (const [x, y, z] of corners) {
    if (x < minX) minX = x; if (x > maxX) maxX = x;
    if (y < minY) minY = y; if (y > maxY) maxY = y;
    if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
  }

  // Check if horizontal flat surface (for floor auto-detection).
  let flatFloorCandidate = false;
  if (isHorizontalCandidate) {
    const extX = maxX - minX;
    const extY = maxY - minY;
    const extZ = maxZ - minZ;
    if (isPlane) {
      const ny = Math.abs(m[4]) / (Math.hypot(m[3], m[4], m[5]) || 1);
      flatFloorCandidate = ny > 0.9 && extX >= 1 && extZ >= 1;
    } else {
      flatFloorCandidate = extX >= 1 && extZ >= 1 && extY <= extX * 0.5 && extY <= extZ * 0.5;
    }
  }

  let circleCenter = null;
  let worldCircleRadius = null;
  if (circleRadius !== null && isUprightCircle(m)) {
    const offset = circleOffset;
    const [cx, , cz] = transformPoint(m, offset[0], offset[1], offset[2]);
    const scaleXZ = Math.hypot(m[0], m[1], m[2]);
    if (scaleXZ > 1e-6) {
      circleCenter = [cx, cz];
      worldCircleRadius = circleRadius * scaleXZ;
    }
  }

  return {
    id: entity.id,
    name: entity.name ?? entity.id,
    minX, minY, minZ, maxX, maxY, maxZ,
    corners,
    circleCenter,
    worldCircleRadius,
    flatFloorCandidate,
    area: (maxX - minX) * (maxZ - minZ),
  };
}


function collectExcludedIds(entities, excludeIds, excludeTags) {
  const idSet = new Set(excludeIds ?? []);
  const tagSet = new Set(excludeTags ?? []);
  if (idSet.size === 0 && tagSet.size === 0) return idSet;

  const children = new Map();
  for (const e of entities) {
    if (tagSet.size > 0 && Array.isArray(e.tags) && e.tags.some((t) => tagSet.has(t))) {
      idSet.add(e.id);
    }
    if (e.parent) {
      let list = children.get(e.parent);
      if (!list) children.set(e.parent, list = []);
      list.push(e.id);
    }
  }
  const stack = [...idSet];
  while (stack.length > 0) {
    const cur = stack.pop();
    for (const kid of children.get(cur) ?? []) {
      if (!idSet.has(kid)) {
        idSet.add(kid);
        stack.push(kid);
      }
    }
  }
  return idSet;
}

// ---------------------------------------------------------------------------
// Walkability, distance, and clearance queries

function pointOnFloorRegions(px, pz, navmesh) {
  if (!navmesh._floorRegions || navmesh._floorRegions.length === 0) return true;
  const pointInAny = (x, z) => {
    for (const poly of navmesh._floorRegions) {
      if (pointInConvexPolygon(x, z, poly)) return true;
    }
    return false;
  };
  if (!pointInAny(px, pz)) return false;
  const m = navmesh.agentRadius * 0.7;
  return pointInAny(px + m, pz) && pointInAny(px - m, pz) && pointInAny(px, pz + m) && pointInAny(px, pz - m);
}

function obstacleContainsMargin(px, pz, obs, r) {
  const rLim = r - EPS;
  if (obs.kind === 'circle') {
    const dx = px - obs.center[0];
    const dz = pz - obs.center[1];
    return dx * dx + dz * dz < (obs.radius + rLim) * (obs.radius + rLim);
  }
  const q = queryPointPolygon(px, pz, obs.polygon);
  return q.inside || q.dist < rLim;
}

/**
 * Returns true if world position `point` ([x, y, z], [x, z], or { x, z })
 * is inside the walkable bounds and clear of every obstacle by `agentRadius`.
 */
export function isWalkable(navmesh, point) {
  if (!navmesh || !navmesh.walkable) {
    throw new EngineError('INVALID_ARGUMENT', 'navmesh must be a result of buildNavMesh().');
  }
  const [px, pz] = readPointXZ(point);
  const r = navmesh.agentRadius;
  const [minX, minZ, maxX, maxZ] = navmesh.bounds;
  if (px < minX + r - EPS || px > maxX - r + EPS || pz < minZ + r - EPS || pz > maxZ - r + EPS) {
    return false;
  }
  if (!pointOnFloorRegions(px, pz, navmesh)) return false;

  for (const obs of navmesh.obstacles) {
    const [ox0, oz0, ox1, oz1] = obs._aabb;
    if (px < ox0 - r || px > ox1 + r || pz < oz0 - r || pz > oz1 + r) continue;
    if (obstacleContainsMargin(px, pz, obs, r)) return false;
  }
  return true;
}

function pushOutPoint(px, pz, navmesh) {
  const r = navmesh.agentRadius;
  const [minX, minZ, maxX, maxZ] = navmesh.bounds;
  const loX = Math.min(minX + r, (minX + maxX) * 0.5);
  const hiX = Math.max(maxX - r, (minX + maxX) * 0.5);
  const loZ = Math.min(minZ + r, (minZ + maxZ) * 0.5);
  const hiZ = Math.max(maxZ - r, (minZ + maxZ) * 0.5);

  let x = Math.max(loX, Math.min(hiX, px));
  let z = Math.max(loZ, Math.min(hiZ, pz));
  const target = r + 1e-4;

  for (let pass = 0; pass < 6; pass++) {
    let moved = false;
    for (const obs of navmesh.obstacles) {
      const [ox0, oz0, ox1, oz1] = obs._aabb;
      if (x < ox0 - target || x > ox1 + target || z < oz0 - target || z > oz1 + target) continue;
      if (obs.kind === 'circle') {
        const dx = x - obs.center[0];
        const dz = z - obs.center[1];
        const dist = Math.hypot(dx, dz);
        const minDist = obs.radius + target;
        if (dist < minDist) {
          if (dist > 1e-8) {
            x = obs.center[0] + (dx / dist) * minDist;
            z = obs.center[1] + (dz / dist) * minDist;
          } else {
            x = obs.center[0] + minDist;
          }
          moved = true;
        }
      } else {
        const q = queryPointPolygon(x, z, obs.polygon);
        if (q.inside) {
          x = q.closestX + q.normalX * target;
          z = q.closestZ + q.normalZ * target;
          moved = true;
        } else if (q.dist < target) {
          x = q.closestX + q.normalX * target;
          z = q.closestZ + q.normalZ * target;
          moved = true;
        }
      }
    }
    x = Math.max(loX, Math.min(hiX, x));
    z = Math.max(loZ, Math.min(hiZ, z));
    if (!moved) break;
  }
  return [x, z];
}

function cellCenter(navmesh, c, r) {
  return [
    navmesh.origin[0] + (c + 0.5) * navmesh.cellSize,
    navmesh.origin[1] + (r + 0.5) * navmesh.cellSize,
  ];
}

function worldToCell(navmesh, x, z) {
  const c = Math.max(0, Math.min(navmesh.cols - 1, Math.floor((x - navmesh.origin[0]) / navmesh.cellSize)));
  const r = Math.max(0, Math.min(navmesh.rows - 1, Math.floor((z - navmesh.origin[1]) / navmesh.cellSize)));
  return [c, r];
}

function findNearestWalkableCell(navmesh, px, pz, maxDistSq = Infinity) {
  const { cols, rows, walkable, cellSize } = navmesh;
  const [sc, sr] = worldToCell(navmesh, px, pz);
  let bestIdx = -1;
  let bestDistSq = maxDistSq;

  // Expanding square rings around (sc, sr) with early exit once ring distance exceeds bestDistSq.
  const maxRing = Math.max(cols, rows);
  for (let ring = 0; ring <= maxRing; ring++) {
    const minRingDist = Math.max(0, (ring - 1) * cellSize);
    if (minRingDist * minRingDist > bestDistSq) break;

    const c0 = Math.max(0, sc - ring);
    const c1 = Math.min(cols - 1, sc + ring);
    const r0 = Math.max(0, sr - ring);
    const r1 = Math.min(rows - 1, sr + ring);

    for (let r = r0; r <= r1; r++) {
      for (let c = c0; c <= c1; c++) {
        if (ring > 0 && r > r0 && r < r1 && c > c0 && c < c1) continue;
        const idx = r * cols + c;
        if (!walkable[idx]) continue;
        const [cx, cz] = cellCenter(navmesh, c, r);
        const dx = cx - px;
        const dz = cz - pz;
        const dSq = dx * dx + dz * dz;
        if (dSq < bestDistSq) {
          bestDistSq = dSq;
          bestIdx = idx;
        }
      }
    }
  }
  if (bestIdx === -1) return null;
  const bc = bestIdx % cols;
  const br = (bestIdx - bc) / cols;
  return { col: bc, row: br, point: cellCenter(navmesh, bc, br), distSq: bestDistSq };
}

/**
 * Closest walkable world point [x, floorY, z] to `point`, or null if none within `maxDistance`.
 */
export function nearestWalkable(navmesh, point, options = {}) {
  if (!navmesh || !navmesh.walkable) {
    throw new EngineError('INVALID_ARGUMENT', 'navmesh must be a result of buildNavMesh().');
  }
  const [px, pz] = readPointXZ(point);
  const maxDistance = options?.maxDistance ?? Infinity;
  if (typeof maxDistance !== 'number' || Number.isNaN(maxDistance) || maxDistance < 0) {
    throw new EngineError('INVALID_ARGUMENT', 'maxDistance must be a non-negative number.');
  }

  if (isWalkable(navmesh, [px, pz])) return [px, navmesh.floorY, pz];

  const candidates = [];
  const pushed = pushOutPoint(px, pz, navmesh);
  if (isWalkable(navmesh, pushed)) candidates.push(pushed);

  // Also check nearest walkable grid cell (refined toward px, pz by binary search)
  const cellHit = findNearestWalkableCell(navmesh, px, pz);
  if (cellHit) {
    // Refine along segment from cell center toward target for smoother edge snapping
    let loX = cellHit.point[0], loZ = cellHit.point[1];
    let hiX = px, hiZ = pz;
    for (let i = 0; i < 8; i++) {
      const mx = (loX + hiX) * 0.5;
      const mz = (loZ + hiZ) * 0.5;
      if (isWalkable(navmesh, [mx, mz])) {
        loX = mx; loZ = mz;
      } else {
        hiX = mx; hiZ = mz;
      }
    }
    candidates.push([loX, loZ]);
  }

  let best = null;
  let bestDistSq = maxDistance === Infinity ? Infinity : maxDistance * maxDistance + EPS;
  for (const cand of candidates) {
    const dx = cand[0] - px;
    const dz = cand[1] - pz;
    const dSq = dx * dx + dz * dz;
    if (dSq <= bestDistSq) {
      bestDistSq = dSq;
      best = cand;
    }
  }
  return best ? [best[0], navmesh.floorY, best[1]] : null;
}

/**
 * True if the straight 2D segment from A to B stays inside walkable space.
 */
function hasLineOfSight(navmesh, ax, az, bx, bz) {
  const r = navmesh.agentRadius;
  const [minX, minZ, maxX, maxZ] = navmesh.bounds;
  if (ax < minX + r - EPS || ax > maxX - r + EPS || az < minZ + r - EPS || az > maxZ - r + EPS) return false;
  if (bx < minX + r - EPS || bx > maxX - r + EPS || bz < minZ + r - EPS || bz > maxZ - r + EPS) return false;

  const sMinX = Math.min(ax, bx) - r;
  const sMaxX = Math.max(ax, bx) + r;
  const sMinZ = Math.min(az, bz) - r;
  const sMaxZ = Math.max(az, bz) + r;
  const limitSq = (r - EPS) * (r - EPS);

  for (const obs of navmesh.obstacles) {
    const [ox0, oz0, ox1, oz1] = obs._aabb;
    if (sMaxX < ox0 || sMinX > ox1 || sMaxZ < oz0 || sMinZ > oz1) continue;
    if (obs.kind === 'circle') {
      const rSum = obs.radius + r - EPS;
      if (distSqPointSegment(obs.center[0], obs.center[1], ax, az, bx, bz) < rSum * rSum) return false;
    } else {
      if (distSqSegmentPolygon(ax, az, bx, bz, obs.polygon) < limitSq) return false;
    }
  }

  // If floor consists of multiple/custom polygons, sample along segment so it doesn't cross a void.
  if (navmesh._floorRegions && navmesh._floorRegions.length > 1) {
    const dist = Math.hypot(bx - ax, bz - az);
    const steps = Math.max(1, Math.ceil(dist / (navmesh.cellSize * 0.5)));
    for (let i = 1; i < steps; i++) {
      const t = i / steps;
      if (!pointOnFloorRegions(ax + (bx - ax) * t, az + (bz - az) * t, navmesh)) return false;
    }
  }
  return true;
}

/**
 * Clamp and slide a desired move from `from` to `to` against walls and furniture.
 * Used for smooth WASD / stick walking without passing through obstacles.
 * Returns [x, floorY, z].
 */
export function clampMove(navmesh, from, to) {
  if (!navmesh || !navmesh.walkable) {
    throw new EngineError('INVALID_ARGUMENT', 'navmesh must be a result of buildNavMesh().');
  }
  const [fx, fz] = readPointXZ(from, 'from');
  const [tx, tz] = readPointXZ(to, 'to');
  const y = navmesh.floorY;

  let curX = fx;
  let curZ = fz;
  if (!isWalkable(navmesh, [curX, curZ])) {
    const snap = nearestWalkable(navmesh, [curX, curZ]);
    if (!snap) return [fx, y, fz];
    curX = snap[0];
    curZ = snap[2];
  }

  const dx = tx - curX;
  const dz = tz - curZ;
  const dist = Math.hypot(dx, dz);
  if (dist <= 1e-9) return [curX, y, curZ];

  const maxStep = Math.max(0.04, navmesh.agentRadius * 0.4);
  const steps = Math.max(1, Math.ceil(dist / maxStep));
  const stepX = dx / steps;
  const stepZ = dz / steps;

  for (let i = 0; i < steps; i++) {
    const candX = curX + stepX;
    const candZ = curZ + stepZ;
    if (isWalkable(navmesh, [candX, candZ])) {
      curX = candX;
      curZ = candZ;
      continue;
    }
    const slid = pushOutPoint(candX, candZ, navmesh);
    if (isWalkable(navmesh, slid)) {
      curX = slid[0];
      curZ = slid[1];
    } else {
      // Corner pinch: try axis-aligned slides before stopping.
      const slideX = pushOutPoint(candX, curZ, navmesh);
      const slideZ = pushOutPoint(curX, candZ, navmesh);
      const validX = isWalkable(navmesh, slideX);
      const validZ = isWalkable(navmesh, slideZ);
      if (validX && validZ) {
        const dX = Math.hypot(slideX[0] - candX, slideX[1] - candZ);
        const dZ = Math.hypot(slideZ[0] - candX, slideZ[1] - candZ);
        if (dX <= dZ) { curX = slideX[0]; curZ = slideX[1]; }
        else { curX = slideZ[0]; curZ = slideZ[1]; }
      } else if (validX) {
        curX = slideX[0]; curZ = slideX[1];
      } else if (validZ) {
        curX = slideZ[0]; curZ = slideZ[1];
      } else {
        break;
      }
    }
  }

  return [curX, y, curZ];
}

// ---------------------------------------------------------------------------
// A* search with binary min-heap + string-pull smoothing

class MinHeap {
  constructor() {
    this.indices = [];
    this.scores = [];
  }
  get size() { return this.indices.length; }
  push(idx, score) {
    let pos = this.indices.length;
    this.indices.push(idx);
    this.scores.push(score);
    while (pos > 0) {
      const parent = (pos - 1) >> 1;
      if (this.scores[parent] <= score) break;
      this.indices[pos] = this.indices[parent];
      this.scores[pos] = this.scores[parent];
      pos = parent;
    }
    this.indices[pos] = idx;
    this.scores[pos] = score;
  }
  pop() {
    const top = this.indices[0];
    const lastIdx = this.indices.pop();
    const lastScore = this.scores.pop();
    const n = this.indices.length;
    if (n > 0) {
      let pos = 0;
      while (true) {
        const left = pos * 2 + 1;
        if (left >= n) break;
        const right = left + 1;
        let smallest = left;
        if (right < n && this.scores[right] < this.scores[left]) smallest = right;
        if (this.scores[smallest] >= lastScore) break;
        this.indices[pos] = this.indices[smallest];
        this.scores[pos] = this.scores[smallest];
        pos = smallest;
      }
      this.indices[pos] = lastIdx;
      this.scores[pos] = lastScore;
    }
    return top;
  }
}

const SQRT2 = Math.SQRT2;
const DIRS = [
  [1, 0, 1], [-1, 0, 1], [0, 1, 1], [0, -1, 1],
  [1, 1, SQRT2], [1, -1, SQRT2], [-1, 1, SQRT2], [-1, -1, SQRT2],
];

function octile(c1, r1, c2, r2) {
  const dc = Math.abs(c1 - c2);
  const dr = Math.abs(r1 - r2);
  return (dc + dr) + (SQRT2 - 2) * Math.min(dc, dr);
}

function smoothPath(navmesh, pts) {
  if (pts.length <= 2) return pts;
  const out = [pts[0]];
  let i = 0;
  while (i < pts.length - 1) {
    let next = i + 1;
    for (let j = pts.length - 1; j > i + 1; j--) {
      if (hasLineOfSight(navmesh, pts[i][0], pts[i][2], pts[j][0], pts[j][2])) {
        next = j;
        break;
      }
    }
    out.push(pts[next]);
    i = next;
  }
  return out;
}

/**
 * Find a walkable path from `from` to `to` around furniture.
 * Returns world-space waypoints [[x, floorY, z], ...], or null if unreachable.
 */
export function findPath(navmesh, from, to, options = {}) {
  if (!navmesh || !navmesh.walkable) {
    throw new EngineError('INVALID_ARGUMENT', 'navmesh must be a result of buildNavMesh().');
  }
  const nearest = options?.nearest !== false;
  const smooth = options?.smooth !== false;
  const maxSnapDistance = options?.maxSnapDistance ?? Infinity;
  const y = navmesh.floorY;

  const [rawFx, rawFz] = readPointXZ(from, 'from');
  const [rawTx, rawTz] = readPointXZ(to, 'to');

  let start = isWalkable(navmesh, [rawFx, rawFz]) ? [rawFx, y, rawFz] : null;
  if (!start) {
    if (!nearest) return null;
    start = nearestWalkable(navmesh, [rawFx, rawFz], { maxDistance: maxSnapDistance });
    if (!start) return null;
  }

  let goal = isWalkable(navmesh, [rawTx, rawTz]) ? [rawTx, y, rawTz] : null;
  if (!goal) {
    if (!nearest) return null;
    goal = nearestWalkable(navmesh, [rawTx, rawTz], { maxDistance: maxSnapDistance });
    if (!goal) return null;
  }

  if (Math.hypot(goal[0] - start[0], goal[2] - start[2]) <= 1e-6) {
    return [start];
  }

  if (hasLineOfSight(navmesh, start[0], start[2], goal[0], goal[2])) {
    return [start, goal];
  }

  const startCell = findNearestWalkableCell(navmesh, start[0], start[2]);
  const goalCell = findNearestWalkableCell(navmesh, goal[0], goal[2]);
  if (!startCell || !goalCell) return null;

  const { cols, rows, walkable } = navmesh;
  const total = cols * rows;
  const startIdx = startCell.row * cols + startCell.col;
  const goalIdx = goalCell.row * cols + goalCell.col;

  if (startIdx === goalIdx) {
    const mid = [startCell.point[0], y, startCell.point[1]];
    return [start, mid, goal];
  }

  const gScore = new Float64Array(total);
  gScore.fill(Infinity);
  const parent = new Int32Array(total);
  parent.fill(-1);
  const closed = new Uint8Array(total);

  gScore[startIdx] = 0;
  const heap = new MinHeap();
  heap.push(startIdx, octile(startCell.col, startCell.row, goalCell.col, goalCell.row));

  let reached = false;
  while (heap.size > 0) {
    const cur = heap.pop();
    if (cur === goalIdx) {
      reached = true;
      break;
    }
    if (closed[cur]) continue;
    closed[cur] = 1;

    const cc = cur % cols;
    const cr = (cur - cc) / cols;
    const curG = gScore[cur];

    for (const [dc, dr, cost] of DIRS) {
      const nc = cc + dc;
      const nr = cr + dr;
      if (nc < 0 || nc >= cols || nr < 0 || nr >= rows) continue;
      const next = nr * cols + nc;
      if (!walkable[next] || closed[next]) continue;
      // Do not cut diagonally past a blocked corner cell.
      if (dc !== 0 && dr !== 0 && (!walkable[cr * cols + nc] || !walkable[nr * cols + cc])) continue;

      const tentG = curG + cost;
      if (tentG < gScore[next]) {
        gScore[next] = tentG;
        parent[next] = cur;
        heap.push(next, tentG + octile(nc, nr, goalCell.col, goalCell.row));
      }
    }
  }

  if (!reached) return null;

  const cellChain = [];
  let cur = goalIdx;
  while (cur !== -1) {
    const c = cur % cols;
    const r = (cur - c) / cols;
    const [wx, wz] = cellCenter(navmesh, c, r);
    cellChain.push([wx, y, wz]);
    cur = parent[cur];
  }
  cellChain.reverse();

  const rawPoints = [start, ...cellChain, goal];
  // Remove exact duplicates
  const deduped = [rawPoints[0]];
  for (let i = 1; i < rawPoints.length; i++) {
    const prev = deduped[deduped.length - 1];
    if (Math.hypot(rawPoints[i][0] - prev[0], rawPoints[i][2] - prev[2]) > 1e-6) {
      deduped.push(rawPoints[i]);
    }
  }

  return smooth ? smoothPath(navmesh, deduped) : deduped;
}

// ---------------------------------------------------------------------------
// NavMesh builder

/**
 * Build a 2D floor NavMesh from a Scene or plain scene object.
 * @param {object} sceneData
 * @param {object} [options]
 */
export function buildNavMesh(sceneData, options = {}) {
  if (!sceneData || !Array.isArray(sceneData.entities)) {
    throw new EngineError('INVALID_ARGUMENT', 'buildNavMesh expects a Scene or plain scene object with entities.');
  }
  const opts = isPlainObject(options) ? options : {};
  const agentRadius = opts.agentRadius === undefined ? NAVMESH_DEFAULTS.agentRadius : requirePositive(opts.agentRadius, 'agentRadius');
  const agentHeight = opts.agentHeight === undefined ? NAVMESH_DEFAULTS.agentHeight : requirePositive(opts.agentHeight, 'agentHeight');
  const stepHeight = opts.stepHeight === undefined ? NAVMESH_DEFAULTS.stepHeight : requireNonNegative(opts.stepHeight, 'stepHeight');
  const explicitCellSize = opts.cellSize !== undefined;
  let cellSize = explicitCellSize ? requirePositive(opts.cellSize, 'cellSize') : NAVMESH_DEFAULTS.cellSize;
  const explicitFloorY = opts.floorY !== undefined && opts.floorY !== null;
  const givenFloorY = explicitFloorY ? (typeof opts.floorY === 'number' && Number.isFinite(opts.floorY) ? opts.floorY : (() => { throw new EngineError('INVALID_ARGUMENT', 'floorY must be a finite number.'); })()) : 0;
  const explicitBounds = opts.bounds !== undefined && opts.bounds !== null ? validateBounds(opts.bounds) : null;
  const excludeTags = opts.excludeTags === undefined ? ['ui'] : opts.excludeTags;
  const includeTriggers = opts.includeTriggers === true;
  const includeInvisible = opts.includeInvisible === true;

  const excluded = collectExcludedIds(sceneData.entities, opts.excludeIds, excludeTags);
  const matrices = computeWorldMatrices(sceneData.entities);
  const modelCache = new Map();

  const shapes = [];
  for (const entity of sceneData.entities) {
    if (excluded.has(entity.id)) continue;
    const m = matrices.get(entity.id);
    if (!m) continue;
    if (entity.components?.blockout) {
      // Block-outs are solid by definition: one obstacle per solid box, repeats included.
      // buildBlockOut(...).boxes is the shared solid-box list (core/block-out.js); physics reads the same.
      for (const b of buildBlockOut(normalizeBlockout(entity.components.blockout)).boxes) {
        const [sx, sy, sz] = b.size;
        const local = [-sx / 2, -sy / 2, -sz / 2, sx / 2, sy / 2, sz / 2];
        const yawDeg = (b.angle * 180) / Math.PI;
        const g = geometryFromLocalBox(entity, local, mulMatrices(m, makeMatrix(b.centre, [0, yawDeg, 0], [1, 1, 1])), {});
        if (g) shapes.push(g);
      }
      continue;
    }
    const geom = extractEntityGeometry(entity, m, sceneData, {
      includeTriggers,
      includeInvisible,
      modelBounds: opts.modelBounds,
    }, modelCache);
    if (geom) shapes.push(geom);
  }

  // 1. Resolve floorY
  const floorCandidates = shapes.filter((s) => s.flatFloorCandidate);
  let floorY = givenFloorY;
  if (!explicitFloorY && floorCandidates.length > 0) {
    let maxArea = 0;
    for (const s of floorCandidates) if (s.area > maxArea) maxArea = s.area;
    const largeFloors = floorCandidates.filter((s) => s.area >= maxArea * 0.25);
    largeFloors.sort((a, b) => a.maxY - b.maxY || b.area - a.area);
    floorY = largeFloors[0].maxY;
  }

  // 2. Collect walkable floor regions and bounds
  const bandMinY = floorY + stepHeight;
  const bandMaxY = floorY + agentHeight;
  const floorRegions = [];
  let bounds = explicitBounds;

  if (!explicitBounds) {
    const levelFloors = floorCandidates.filter((s) => s.maxY >= floorY - stepHeight - EPS && s.maxY <= floorY + stepHeight + EPS);
    if (levelFloors.length > 0) {
      let bMinX = Infinity, bMinZ = Infinity, bMaxX = -Infinity, bMaxZ = -Infinity;
      for (const s of levelFloors) {
        const hull = ensurePolygon(convexHullXZ(s.corners.map((c) => [c[0], c[2]])));
        if (hull) floorRegions.push(hull);
        if (s.minX < bMinX) bMinX = s.minX;
        if (s.minZ < bMinZ) bMinZ = s.minZ;
        if (s.maxX > bMaxX) bMaxX = s.maxX;
        if (s.maxZ > bMaxZ) bMaxZ = s.maxZ;
      }
      bounds = [bMinX, bMinZ, bMaxX, bMaxZ].map(round9);
    } else if (shapes.length > 0) {
      const pad = Math.max(2, agentRadius * 4);
      let bMinX = Infinity, bMinZ = Infinity, bMaxX = -Infinity, bMaxZ = -Infinity;
      for (const s of shapes) {
        if (s.minX < bMinX) bMinX = s.minX;
        if (s.minZ < bMinZ) bMinZ = s.minZ;
        if (s.maxX > bMaxX) bMaxX = s.maxX;
        if (s.maxZ > bMaxZ) bMaxZ = s.maxZ;
      }
      bounds = [bMinX - pad, bMinZ - pad, bMaxX + pad, bMaxZ + pad].map(round9);
    } else {
      bounds = [...DEFAULT_EMPTY_BOUNDS];
    }
  }

  // 3. Extract obstacles overlapping (floorY + stepHeight, floorY + agentHeight)
  const obstacles = [];
  for (const s of shapes) {
    if (s.maxY <= bandMinY + EPS || s.minY >= bandMaxY - EPS) continue;
    if (s.circleCenter !== null && s.worldCircleRadius > 1e-6) {
      const [cx, cz] = s.circleCenter;
      const r = s.worldCircleRadius;
      obstacles.push({
        id: s.id,
        name: s.name,
        kind: 'circle',
        center: [cx, cz],
        radius: r,
        minY: s.minY,
        maxY: s.maxY,
        _aabb: [cx - r, cz - r, cx + r, cz + r],
      });
    } else {
      const poly = clippedBoxHullXZ(s.corners, bandMinY, bandMaxY);
      if (!poly) continue;
      obstacles.push({
        id: s.id,
        name: s.name,
        kind: 'polygon',
        polygon: poly,
        minY: s.minY,
        maxY: s.maxY,
        _aabb: boundsOfPoly(poly),
      });
    }
  }

  // 4. Build rasterized walkable grid for A*
  const spanX = bounds[2] - bounds[0];
  const spanZ = bounds[3] - bounds[1];
  let cols = Math.max(1, Math.ceil(spanX / cellSize));
  let rows = Math.max(1, Math.ceil(spanZ / cellSize));

  if (cols * rows > HARD_MAX_CELLS) {
    throw new EngineError('INVALID_ARGUMENT', `NavMesh grid (${cols}x${rows}) exceeds ${HARD_MAX_CELLS} cells; increase cellSize or narrow bounds.`);
  }
  if (!explicitCellSize && cols * rows > AUTO_MAX_CELLS) {
    cellSize = Math.sqrt((spanX * spanZ) / AUTO_MAX_CELLS);
    cols = Math.max(1, Math.ceil(spanX / cellSize));
    rows = Math.max(1, Math.ceil(spanZ / cellSize));
  }

  // Check if any single floor region already covers the entire bounds rectangle.
  let activeFloorRegions = null;
  if (!explicitBounds && floorRegions.length > 1) {
    const [bx0, bz0, bx1, bz1] = bounds;
    const fullyCovered = floorRegions.some((poly) =>
      pointInConvexPolygon(bx0, bz0, poly) &&
      pointInConvexPolygon(bx1, bz0, poly) &&
      pointInConvexPolygon(bx1, bz1, poly) &&
      pointInConvexPolygon(bx0, bz1, poly));
    if (!fullyCovered) activeFloorRegions = floorRegions;
  }

  const walkable = new Uint8Array(cols * rows);
  const navmesh = {
    floorY,
    bounds,
    agentRadius,
    agentHeight,
    stepHeight,
    cellSize,
    cols,
    rows,
    origin: [bounds[0], bounds[1]],
    walkable,
    obstacles,
    walkableCells: 0,
    walkableArea: 0,
    _floorRegions: activeFloorRegions,
  };

  let count = 0;
  for (let r = 0; r < rows; r++) {
    const z = bounds[1] + (r + 0.5) * cellSize;
    for (let c = 0; c < cols; c++) {
      const x = bounds[0] + (c + 0.5) * cellSize;
      if (isWalkable(navmesh, [x, z])) {
        walkable[r * cols + c] = 1;
        count++;
      }
    }
  }
  navmesh.walkableCells = count;
  navmesh.walkableArea = Math.round(count * cellSize * cellSize * 1000) / 1000;

  return navmesh;
}
