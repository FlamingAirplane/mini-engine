// Built-in shapes. One geometry per shape is shared by every entity that uses it.
// Pure three.js, no DOM, so physics in Node can use it as well.

import {
  BoxGeometry, ConeGeometry, CylinderGeometry, PlaneGeometry, SphereGeometry, TorusGeometry,
} from '../../vendor/three/three.module.js';

export const PRIMITIVE_NAMES = Object.freeze(['cube', 'sphere', 'plane', 'cylinder', 'cone', 'torus']);

const MIN_SIZE = 1e-5;
const ELLIPSE_STEPS = 64;

function clampScale(v) {
  const a = Math.abs(v);
  return a > MIN_SIZE ? a : MIN_SIZE;
}

/** Seamless tile repeat count: snaps to an integer when >= 0.75 tiles so aspect stays <= 1.49:1. */
function wrapRepeats(length, tileSize) {
  const raw = length / tileSize;
  return raw >= 0.75 ? Math.round(raw) : raw;
}

/** Cumulative arc lengths along an ellipse (rx * cos(t), rz * sin(t)) for t in [0, 2*PI]. */
function ellipseArcTable(rx, rz) {
  const table = new Float64Array(ELLIPSE_STEPS + 1);
  let px = rx;
  let pz = 0;
  for (let i = 1; i <= ELLIPSE_STEPS; i++) {
    const t = (i / ELLIPSE_STEPS) * Math.PI * 2;
    const x = rx * Math.cos(t);
    const z = rz * Math.sin(t);
    table[i] = table[i - 1] + Math.hypot(x - px, z - pz);
    px = x;
    pz = z;
  }
  return table;
}

function sampleArc(table, u) {
  const f = Math.min(1, Math.max(0, u)) * ELLIPSE_STEPS;
  const i = Math.min(ELLIPSE_STEPS - 1, Math.floor(f));
  const t = f - i;
  return table[i] * (1 - t) + table[i + 1] * t;
}

/** Vertex ids of each flat face, grouped by their (rounded) normal. */
function faceGroups(ids, norm) {
  const groups = new Map();
  for (const i of ids) {
    const key = `${Math.round(norm.getX(i))},${Math.round(norm.getY(i))},${Math.round(norm.getZ(i))}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(i);
  }
  return [...groups.values()];
}

/**
 * Sizes one flat face (a cube side, a plane, a cap). The picture keeps the face's own UVs and only
 * scales them: metres per unit of the UV are fitted from the vertex positions (least squares). A
 * scale never reflects, so the picture stays the right way round. When the face is longer across
 * V, the picture turns by a quarter turn (u' = V - v, v' = u), so the long side runs along u.
 */
function sizeFlatFace(pos, uv, ids, sx, sy, sz, tileSize) {
  const n = ids.length;
  let mu = 0;
  let mv = 0;
  const mx = [0, 0, 0];
  for (const i of ids) {
    mu += uv.getX(i);
    mv += uv.getY(i);
    mx[0] += pos.getX(i) * sx;
    mx[1] += pos.getY(i) * sy;
    mx[2] += pos.getZ(i) * sz;
  }
  mu /= n;
  mv /= n;
  for (let k = 0; k < 3; k++) mx[k] /= n;
  let cuu = 0;
  let cvv = 0;
  let cuv = 0;
  const cku = [0, 0, 0];
  const ckv = [0, 0, 0];
  let minU = Infinity;
  let maxU = -Infinity;
  let minV = Infinity;
  let maxV = -Infinity;
  for (const i of ids) {
    const u = uv.getX(i);
    const v = uv.getY(i);
    const du = u - mu;
    const dv = v - mv;
    const m = [pos.getX(i) * sx - mx[0], pos.getY(i) * sy - mx[1], pos.getZ(i) * sz - mx[2]];
    cuu += du * du;
    cvv += dv * dv;
    cuv += du * dv;
    for (let k = 0; k < 3; k++) {
      cku[k] += m[k] * du;
      ckv[k] += m[k] * dv;
    }
    minU = Math.min(minU, u);
    maxU = Math.max(maxU, u);
    minV = Math.min(minV, v);
    maxV = Math.max(maxV, v);
  }
  const det = cuu * cvv - cuv * cuv;
  const a0 = [0, 0, 0];
  const a1 = [0, 0, 0];
  if (Math.abs(det) > 1e-12) {
    for (let k = 0; k < 3; k++) {
      a0[k] = (cvv * cku[k] - cuv * ckv[k]) / det;
      a1[k] = (cuu * ckv[k] - cuv * cku[k]) / det;
    }
  }
  const lenU = Math.hypot(...a0);
  const lenV = Math.hypot(...a1);
  const swap = lenV * (maxV - minV) > lenU * (maxU - minU) * 1.01;
  for (const i of ids) {
    const u = uv.getX(i);
    const v = uv.getY(i);
    if (swap) uv.setXY(i, ((maxV - v) * lenV) / tileSize, (u * lenU) / tileSize);
    else uv.setXY(i, (u * lenU) / tileSize, (v * lenV) / tileSize);
  }
}

function allIds(count) {
  return Array.from({ length: count }, (_, i) => i);
}

function sizeCube(geometry, sx, sy, sz, tileSize) {
  const pos = geometry.attributes.position;
  for (const ids of faceGroups(allIds(pos.count), geometry.attributes.normal)) {
    sizeFlatFace(pos, geometry.attributes.uv, ids, sx, sy, sz, tileSize);
  }
  geometry.attributes.uv.needsUpdate = true;
  return geometry;
}

function sizePlane(geometry, sx, sz, tileSize) {
  const pos = geometry.attributes.position;
  sizeFlatFace(pos, geometry.attributes.uv, allIds(pos.count), sx, 1, sz, tileSize);
  geometry.attributes.uv.needsUpdate = true;
  return geometry;
}

function sizeCylinder(geometry, sx, sy, sz, tileSize) {
  const pos = geometry.attributes.position;
  const norm = geometry.attributes.normal;
  const uv = geometry.attributes.uv;
  const arc = ellipseArcTable(sx * 0.5, sz * 0.5);
  const perimeter = arc[ELLIPSE_STEPS];
  const uScale = wrapRepeats(perimeter, tileSize) / perimeter;
  const sideSwap = sy > perimeter * 1.01;
  const sides = [];
  for (let i = 0; i < pos.count; i++) {
    const ny = Math.abs(norm.getY(i));
    if (ny <= 0.9) sides.push(i);
  }
  const caps = allIds(pos.count).filter((i) => Math.abs(norm.getY(i)) > 0.9);
  for (const ids of faceGroups(caps, norm)) sizeFlatFace(pos, uv, ids, sx, sy, sz, tileSize);
  // The side keeps the picture's own (arc, height) order: arc length around, height up.
  for (const i of sides) {
    const nu = uv.getX(i);
    const nv = uv.getY(i);
    const around = sampleArc(arc, nu) * uScale;
    if (sideSwap) uv.setXY(i, ((1 - nv) * sy) / tileSize, around);
    else uv.setXY(i, around, (nv * sy) / tileSize);
  }
  uv.needsUpdate = true;
  return geometry;
}

function sizeCone(geometry, sx, sy, sz, tileSize) {
  const pos = geometry.attributes.position;
  const norm = geometry.attributes.normal;
  const uv = geometry.attributes.uv;
  const arc = ellipseArcTable(sx * 0.5, sz * 0.5);
  const perimeter = arc[ELLIPSE_STEPS];
  const slantAvg = Math.hypot(perimeter / (2 * Math.PI), sy);
  const sectorAngle = perimeter / slantAvg;
  const base = allIds(pos.count).filter((i) => norm.getY(i) < -0.9);
  for (const ids of faceGroups(base, norm)) sizeFlatFace(pos, uv, ids, sx, sy, sz, tileSize);
  for (let i = 0; i < pos.count; i++) {
    if (norm.getY(i) < -0.9) continue;
    const t = 0.5 - pos.getY(i);
    const u0 = uv.getX(i);
    const theta = u0 * Math.PI * 2;
    const rLocal = Math.hypot(0.5 * sx * Math.sin(theta), 0.5 * sz * Math.cos(theta));
    const slant = Math.hypot(rLocal, sy);
    const rho = t * slant;
    const phi = (sampleArc(arc, u0) / perimeter - 0.5) * sectorAngle;
    uv.setXY(i, (slantAvg + rho * Math.sin(phi)) / tileSize, (slantAvg - rho * Math.cos(phi)) / tileSize);
  }
  uv.needsUpdate = true;
  return geometry;
}

/**
 * A sphere has no flat face, so its picture scales the sphere's own UVs: around by the equator's
 * length, up by half a meridian (both measured on the scaled shape). Scaling never reflects.
 * Approximate on a stretched sphere, but the same picture size all around.
 */
function sizeSphere(geometry, sx, sy, sz, tileSize) {
  const uv = geometry.attributes.uv;
  const equator = ellipseArcTable(sx * 0.5, sz * 0.5)[ELLIPSE_STEPS];
  const halfMeridian = Math.PI * (sy * 0.5 + (sx + sz) * 0.25) * 0.5;
  for (let i = 0; i < uv.count; i++) {
    uv.setXY(i, (uv.getX(i) * equator) / tileSize, (uv.getY(i) * halfMeridian) / tileSize);
  }
  uv.needsUpdate = true;
  return geometry;
}

function sizeTorus(geometry, sx, sy, sz, tileSize) {
  const uv = geometry.attributes.uv;
  const majorArc = ellipseArcTable(0.5 * sx, 0.5 * sy);
  const majorPerimeter = majorArc[ELLIPSE_STEPS];
  const uScale = wrapRepeats(majorPerimeter, tileSize) / majorPerimeter;
  const avgInPlane = 0.18 * (sx + sy) * 0.5;
  const avgMinorPerim = ellipseArcTable(avgInPlane, 0.18 * sz)[ELLIPSE_STEPS];
  const minorRepeats = wrapRepeats(avgMinorPerim, tileSize);
  for (let i = 0; i < uv.count; i++) {
    const u0 = uv.getX(i);
    const v0 = uv.getY(i);
    const phi = u0 * Math.PI * 2;
    const rIn = 0.18 * Math.hypot(sx * Math.cos(phi), sy * Math.sin(phi));
    const minorArc = ellipseArcTable(rIn, 0.18 * sz);
    const minorPerim = minorArc[ELLIPSE_STEPS];
    const uVal = sampleArc(majorArc, u0) * uScale;
    const vVal = (sampleArc(minorArc, v0) / minorPerim) * minorRepeats;
    uv.setXY(i, uVal, vVal);
  }
  uv.needsUpdate = true;
  return geometry;
}

/**
 * Built-in shape with UVs sized face by face in world metres (`tileSize` metres per repeat),
 * so non-uniformly scaled shapes keep consistent texture scale without stretching.
 */
export function createSizedPrimitiveGeometry(primitive, scaleX, scaleY, scaleZ, tileSize, dense = false) {
  const geometry = createPrimitiveGeometry(primitive, dense);
  if (!geometry) return null;
  const sx = clampScale(scaleX);
  const sy = clampScale(scaleY);
  const sz = clampScale(scaleZ);
  switch (primitive) {
    case 'cube': return sizeCube(geometry, sx, sy, sz, tileSize);
    case 'plane': return sizePlane(geometry, sx, sz, tileSize);
    case 'cylinder': return sizeCylinder(geometry, sx, sy, sz, tileSize);
    case 'cone': return sizeCone(geometry, sx, sy, sz, tileSize);
    case 'sphere': return sizeSphere(geometry, sx, sy, sz, tileSize);
    case 'torus': return sizeTorus(geometry, sx, sy, sz, tileSize);
    default: return geometry;
  }
}

/**
 * A built-in shape. `dense` gives more triangles, for a height picture to move (the plain shape
 * has too few to show it). Every dense shape stays under 12,300 triangles.
 */
export function createPrimitiveGeometry(primitive, dense = false) {
  switch (primitive) {
    case 'cube':
      return dense ? new BoxGeometry(1, 1, 1, 32, 32, 32) : new BoxGeometry(1, 1, 1);
    case 'sphere':
      return dense ? new SphereGeometry(0.5, 64, 32) : new SphereGeometry(0.5, 32, 16);
    case 'plane': {
      // Flat on the ground (XZ plane) facing up, like most game engines.
      const geometry = dense ? new PlaneGeometry(1, 1, 64, 64) : new PlaneGeometry(1, 1);
      geometry.rotateX(-Math.PI / 2);
      return geometry;
    }
    case 'cylinder':
      return dense ? new CylinderGeometry(0.5, 0.5, 1, 48, 24) : new CylinderGeometry(0.5, 0.5, 1, 24);
    case 'cone':
      return dense ? new ConeGeometry(0.5, 1, 48, 24) : new ConeGeometry(0.5, 1, 24);
    case 'torus':
      return dense ? new TorusGeometry(0.5, 0.18, 24, 48) : new TorusGeometry(0.5, 0.18, 12, 32);
    default:
      return null;
  }
}

/** { positions, indices } of a built-in shape in entity space, for colliders without a SceneView. */
export function primitiveTriangles(primitive) {
  const geometry = createPrimitiveGeometry(primitive);
  if (!geometry) return null;
  const result = {
    positions: new Float32Array(geometry.attributes.position.array),
    indices: new Uint32Array(geometry.index.array),
  };
  geometry.dispose();
  return result;
}
