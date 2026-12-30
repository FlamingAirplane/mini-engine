// Hidden-object culling for the main camera. Closed boxes, such as walls, are drawn into a small depth
// buffer on the CPU. An object counts as hidden only when every sample its screen box covers lies behind
// a wall (with a margin). Anything unsure stays visible, so the picture never loses an object it should show.
// Pure: no DOM and no renderer, so tests can run it.

export const OCCLUDER_SAMPLES = 96; // samples along the longer side of the picture
const MAX_TEST_SAMPLES = 4096; // an object covering more samples than this is never judged hidden
const MARGIN = 0.01; // a wall must be this much closer than the object, relative to its distance

// The six faces of a box, as quads of corner numbers. Corner n is at x = n & 1, y = (n >> 1) & 1, z = (n >> 2) & 1,
// each taken as the min or max of the box.
const FACES = [[0, 2, 6, 4], [1, 3, 7, 5], [0, 1, 5, 4], [2, 3, 7, 6], [0, 1, 3, 2], [4, 5, 7, 6]];

/** True when the geometry is a closed box: 12 triangles, and every vertex is one of its 8 corners. */
export function isBoxGeometry(geometry) {
  const position = geometry.attributes.position;
  let ok = position !== undefined && (geometry.index ? geometry.index.count : position.count) === 36;
  if (ok) {
    if (!geometry.boundingBox) geometry.computeBoundingBox();
    const b = geometry.boundingBox;
    const size = Math.max(b.max.x - b.min.x, b.max.y - b.min.y, b.max.z - b.min.z, 1e-9);
    const tol = size * 1e-6;
    const near = (v, lo, hi) => Math.abs(v - lo) <= tol || Math.abs(v - hi) <= tol;
    const used = new Set();
    for (let i = 0; i < position.count && ok; i++) {
      const x = position.getX(i);
      const y = position.getY(i);
      const z = position.getZ(i);
      if (!near(x, b.min.x, b.max.x) || !near(y, b.min.y, b.max.y) || !near(z, b.min.z, b.max.z)) ok = false;
      else used.add((Math.abs(x - b.max.x) <= tol ? 1 : 0) | (Math.abs(y - b.max.y) <= tol ? 2 : 0) | (Math.abs(z - b.max.z) <= tol ? 4 : 0));
    }
    ok = ok && used.size === 8;
  }
  return ok;
}

/**
 * The 8 corners of a box's bounds, carried into the world by a matrix (column-major elements).
 * Writes 24 numbers into `out` and returns it.
 */
export function boxCorners(bounds, e, out = new Float64Array(24)) {
  for (let n = 0; n < 8; n++) {
    const x = n & 1 ? bounds.max.x : bounds.min.x;
    const y = n & 2 ? bounds.max.y : bounds.min.y;
    const z = n & 4 ? bounds.max.z : bounds.min.z;
    out[n * 3] = e[0] * x + e[4] * y + e[8] * z + e[12];
    out[n * 3 + 1] = e[1] * x + e[5] * y + e[9] * z + e[13];
    out[n * 3 + 2] = e[2] * x + e[6] * y + e[10] * z + e[14];
  }
  return out;
}

export class OcclusionBuffer {
  constructor() {
    this.w = 0;
    this.h = 0;
    this.depth = new Float32Array(0);
    this.vp = new Float64Array(16);
    this.p00 = 1;
    this.p11 = 1;
    this.near = 0;
    this.sx = new Float64Array(8);
    this.sy = new Float64Array(8);
    this.iw = new Float64Array(8);
    this.walls = 0; // boxes drawn in this picture
  }

  /**
   * Start a picture. `viewProjection` and `projection` are column-major (three.js elements); `aspect` is the
   * width over the height of the picture; `near` is the camera's near distance.
   */
  begin(viewProjection, projection, aspect, near) {
    const long = OCCLUDER_SAMPLES;
    if (aspect >= 1) {
      this.w = long;
      this.h = Math.max(1, Math.round(long / aspect));
    } else {
      this.h = long;
      this.w = Math.max(1, Math.round(long * aspect));
    }
    if (this.depth.length !== this.w * this.h) this.depth = new Float32Array(this.w * this.h);
    this.depth.fill(Infinity);
    this.vp.set(viewProjection);
    this.p00 = projection[0];
    this.p11 = projection[5];
    this.near = near;
    this.walls = 0;
  }

  /**
   * Draw a closed box into the buffer. `corners` are its 8 world corners (boxCorners). Returns false, and draws
   * nothing, when a corner is behind the near distance: such a box is not used to hide anything.
   */
  addBox(corners) {
    const { sx, sy, iw, w, h } = this;
    const m = this.vp;
    for (let n = 0; n < 8; n++) {
      const x = corners[n * 3];
      const y = corners[n * 3 + 1];
      const z = corners[n * 3 + 2];
      const cw = m[3] * x + m[7] * y + m[11] * z + m[15];
      if (cw <= this.near) return false;
      const cx = m[0] * x + m[4] * y + m[8] * z + m[12];
      const cy = m[1] * x + m[5] * y + m[9] * z + m[13];
      sx[n] = (cx / cw + 1) * 0.5 * w;
      sy[n] = (1 - cy / cw) * 0.5 * h;
      iw[n] = 1 / cw;
    }
    for (const [a, b, c, d] of FACES) {
      this.triangle(a, b, c);
      this.triangle(a, c, d);
    }
    this.walls += 1;
    return true;
  }

  /** Scan one triangle of projected corners: each sample centre inside it keeps the nearest depth. */
  triangle(i0, i1, i2) {
    const { sx, sy, iw, w, h, depth } = this;
    const x0 = sx[i0];
    const y0 = sy[i0];
    const x1 = sx[i1];
    const y1 = sy[i1];
    const x2 = sx[i2];
    const y2 = sy[i2];
    const denom = (y1 - y2) * (x0 - x2) + (x2 - x1) * (y0 - y2);
    if (Math.abs(denom) < 1e-12) return;
    const minX = Math.max(0, Math.floor(Math.min(x0, x1, x2) - 0.5));
    const maxX = Math.min(w - 1, Math.ceil(Math.max(x0, x1, x2) - 0.5));
    const minY = Math.max(0, Math.floor(Math.min(y0, y1, y2) - 0.5));
    const maxY = Math.min(h - 1, Math.ceil(Math.max(y0, y1, y2) - 0.5));
    const eps = -1e-9;
    for (let j = minY; j <= maxY; j++) {
      const py = j + 0.5;
      for (let i = minX; i <= maxX; i++) {
        const px = i + 0.5;
        const l0 = ((y1 - y2) * (px - x2) + (x2 - x1) * (py - y2)) / denom;
        const l1 = ((y2 - y0) * (px - x2) + (x0 - x2) * (py - y2)) / denom;
        const l2 = 1 - l0 - l1;
        if (l0 < eps || l1 < eps || l2 < eps) continue;
        const inv = l0 * iw[i0] + l1 * iw[i1] + l2 * iw[i2];
        if (!(inv > 0)) continue;
        const d = 1 / inv;
        const at = j * w + i;
        if (d < depth[at]) depth[at] = d;
      }
    }
  }

  /**
   * Is a sphere (world centre and radius) hidden behind the walls drawn so far? True only when every sample its
   * screen box covers is closer than the sphere's nearest point. A sphere that reaches the near distance is not hidden.
   */
  occludes(cx, cy, cz, radius) {
    const m = this.vp;
    const w = m[3] * cx + m[7] * cy + m[11] * cz + m[15];
    if (w - radius <= this.near) return false;
    const x = m[0] * cx + m[4] * cy + m[8] * cz + m[12];
    const y = m[1] * cx + m[5] * cy + m[9] * cz + m[13];
    const W = this.w;
    const H = this.h;
    const sx = (x / w + 1) * 0.5 * W;
    const sy = (1 - y / w) * 0.5 * H;
    const rx = (radius * this.p00 * 0.5 * W) / w + 1;
    const ry = (radius * this.p11 * 0.5 * H) / w + 1;
    const x0 = Math.max(0, Math.floor(sx - rx));
    const x1 = Math.min(W - 1, Math.ceil(sx + rx));
    const y0 = Math.max(0, Math.floor(sy - ry));
    const y1 = Math.min(H - 1, Math.ceil(sy + ry));
    if (x0 > x1 || y0 > y1) return false;
    if ((x1 - x0 + 1) * (y1 - y0 + 1) > MAX_TEST_SAMPLES) return false;
    const nearest = (w - radius) * (1 - MARGIN);
    const { depth } = this;
    for (let j = y0; j <= y1; j++) {
      for (let i = x0; i <= x1; i++) if (!(depth[j * W + i] < nearest)) return false;
    }
    return true;
  }
}
