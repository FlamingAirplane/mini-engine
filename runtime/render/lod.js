// Level of detail for heavy static meshes. A mesh with many triangles gets simpler copies, made by
// vertex clustering: the bounding box is cut into grid cells and all vertices in one cell become one.
// The camera uses a coarser copy only while that copy's error is under LOD_PIXEL_ERROR pixels on screen,
// so a switch moves less than a pixel of the picture. Pure: no DOM and no renderer, so tests can run it.
import { BufferAttribute, BufferGeometry } from '../../vendor/three/three.module.js';

export const LOD_MIN_TRIANGLES = 4000; // smaller meshes are drawn whole; the copies would not pay
export const LOD_RATIOS = [0.3, 0.08]; // triangles of each coarser copy, as a share of the whole
export const LOD_PIXEL_ERROR = 1; // a coarser copy is used only when its error is below this many pixels
export const LOD_KEEP_PIXELS = 1.25; // a finer copy comes back only when the current one is above this many pixels

/** Triangles of a geometry, indexed or not. */
export function triangleCount(geometry) {
  return (geometry.index ? geometry.index.count : geometry.attributes.position.count) / 3;
}

/** Pixels per world unit at distance 1 for a perspective camera with this height and vertical field of view (degrees). */
export function focalPixels(heightPx, fovDegrees) {
  return heightPx / (2 * Math.tan((fovDegrees * Math.PI) / 360));
}

/** Projected size of a world-space error at this distance, in pixels. */
export function pixelError(error, distance, focal) {
  return (error * focal) / Math.max(distance, 1e-6);
}

/**
 * One copy of a geometry with its cells averaged. Every original vertex lies within `error` of the vertex
 * that replaces it. Attributes are averaged per cell (normals are renormalised); other attributes come along.
 */
export function clusterCopy(geometry, cell) {
  const position = geometry.attributes.position;
  const n = position.count;
  if (!geometry.boundingBox) geometry.computeBoundingBox();
  const box = geometry.boundingBox;
  const minX = box.min.x;
  const minY = box.min.y;
  const minZ = box.min.z;
  const nx = Math.floor((box.max.x - minX) / cell) + 1;
  const ny = Math.floor((box.max.y - minY) / cell) + 1;
  const names = Object.keys(geometry.attributes);
  const strides = names.map((name) => geometry.attributes[name].itemSize);
  const offsets = [];
  let stride = 0;
  for (const size of strides) {
    offsets.push(stride);
    stride += size + 1; // the last slot counts the vertices in the cell
  }

  const cellOf = new Int32Array(n);
  const slot = new Map();
  const acc = new Float64Array(n * stride);
  let count = 0;
  for (let i = 0; i < n; i++) {
    const ix = Math.floor((position.getX(i) - minX) / cell);
    const iy = Math.floor((position.getY(i) - minY) / cell);
    const iz = Math.floor((position.getZ(i) - minZ) / cell);
    const key = (iz * ny + iy) * nx + ix;
    let v = slot.get(key);
    if (v === undefined) {
      v = count++;
      slot.set(key, v);
    }
    cellOf[i] = v;
    for (let a = 0; a < names.length; a++) {
      const attribute = geometry.attributes[names[a]];
      const base = v * stride + offsets[a];
      for (let k = 0; k < strides[a]; k++) acc[base + k] += attribute.getComponent(i, k);
      acc[base + strides[a]] += 1;
    }
  }

  const out = {};
  for (let a = 0; a < names.length; a++) {
    const attribute = geometry.attributes[names[a]];
    out[names[a]] = new Float32Array(count * strides[a]);
    for (let v = 0; v < count; v++) {
      const base = v * stride + offsets[a];
      const total = acc[base + strides[a]];
      for (let k = 0; k < strides[a]; k++) out[names[a]][v * strides[a] + k] = acc[base + k] / total;
      if (names[a] === 'normal') {
        const o = v * strides[a];
        const len = Math.hypot(out.normal[o], out.normal[o + 1], out.normal[o + 2]) || 1;
        out.normal[o] /= len;
        out.normal[o + 1] /= len;
        out.normal[o + 2] /= len;
      }
    }
  }

  // Error: the largest distance from an original vertex to its cell's vertex.
  const rep = out.position;
  let error = 0;
  for (let i = 0; i < n; i++) {
    const r = cellOf[i] * 3;
    const d = Math.hypot(position.getX(i) - rep[r], position.getY(i) - rep[r + 1], position.getZ(i) - rep[r + 2]);
    if (d > error) error = d;
  }

  // Triangles whose corners land in one cell vanish.
  const index = geometry.index;
  const total = index ? index.count : n;
  const kept = [];
  for (let t = 0; t < total; t += 3) {
    const a = cellOf[index ? index.getX(t) : t];
    const b = cellOf[index ? index.getX(t + 1) : t + 1];
    const c = cellOf[index ? index.getX(t + 2) : t + 2];
    if (a !== b && b !== c && a !== c) kept.push(a, b, c);
  }

  const copy = new BufferGeometry();
  for (const name of names) copy.setAttribute(name, new BufferAttribute(out[name], geometry.attributes[name].itemSize));
  copy.setIndex(count > 65535 ? new BufferAttribute(Uint32Array.from(kept), 1) : new BufferAttribute(Uint16Array.from(kept), 1));
  copy.computeBoundingSphere();
  copy.computeBoundingBox();
  return { geometry: copy, error, triangles: kept.length / 3 };
}

/** The copy whose triangle count is closest to `target` (not above it, when one can be found). */
export function simplifyTo(geometry, target) {
  if (!geometry.boundingBox) geometry.computeBoundingBox();
  const box = geometry.boundingBox;
  const diagonal = box.min.distanceTo(box.max) || 1;
  let cell = diagonal / Math.sqrt(target);
  let best = null;
  let last = null;
  for (let attempt = 0; attempt < 14; attempt++) {
    last = clusterCopy(geometry, cell);
    if (last.triangles > 0 && last.triangles <= target && (best === null || last.triangles > best.triangles)) best = last;
    if (best !== null && best.triangles >= target * 0.8) break;
    // Triangles fall off with the square of the cell size, so one step lands close.
    cell *= Math.sqrt(Math.max(last.triangles, 1) / target);
  }
  return best ?? last;
}

const chains = new WeakMap(); // geometry -> chain (or null when it has none)

/**
 * The levels of a geometry: level 0 is the geometry itself, then coarser copies in order. Each level's error
 * is never below the one before it. Null when the geometry is too small or has several materials.
 * Cached per geometry, so meshes that share one share its copies.
 */
export function buildLodChain(geometry, ratios = LOD_RATIOS) {
  if (chains.has(geometry)) return chains.get(geometry);
  let chain = null;
  const triangles = triangleCount(geometry);
  if (triangles >= LOD_MIN_TRIANGLES && geometry.groups.length <= 1 && geometry.attributes.position) {
    if (!geometry.boundingBox) geometry.computeBoundingBox();
    if (!geometry.boundingSphere) geometry.computeBoundingSphere();
    const levels = [{ geometry, error: 0, triangles }];
    for (const ratio of ratios) {
      const copy = simplifyTo(geometry, Math.max(4, Math.round(triangles * ratio)));
      const prev = levels[levels.length - 1];
      if (!copy || copy.triangles >= prev.triangles) continue;
      levels.push({ geometry: copy.geometry, error: Math.max(copy.error, prev.error), triangles: copy.triangles });
    }
    if (levels.length > 1) chain = levels;
  }
  chains.set(geometry, chain);
  return chain;
}

/** Drop a geometry's cached chain once its copies are disposed, so a later mesh builds fresh ones. */
export function forgetLodChain(geometry) {
  chains.delete(geometry);
}

/**
 * The level to draw at this distance. `current` is the level drawn now: a coarser level is taken as soon as
 * it is under LOD_PIXEL_ERROR pixels, a finer one only when the current one is over LOD_KEEP_PIXELS.
 * Chain errors are in the mesh's own units, so `scale` (its world scale) is applied before projecting.
 */
export function pickLodLevel(chain, distance, focal, current, scale = 1) {
  let want = 0;
  for (let i = 1; i < chain.length; i++) if (pixelError(chain[i].error * scale, distance, focal) < LOD_PIXEL_ERROR) want = i;
  if (want === current) return current;
  if (want > current) return want;
  return pixelError(chain[current].error * scale, distance, focal) > LOD_KEEP_PIXELS ? want : current;
}
