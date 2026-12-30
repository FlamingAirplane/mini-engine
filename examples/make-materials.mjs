// Draws the pictures of the material library and the four surroundings from scratch
// (pure math, nothing downloaded or bought). Run from the mini-engine folder:
//   flock -w 1800 .locks/browser.lock node examples/make-materials.mjs [name ...]
// The pixels are the same on every run. The test browser only packs them as WebP.
//
// Materials:     examples/assets/materials/<preset>/color.webp, normal.webp, orm.webp
// Surroundings:  examples/assets/environments/<id>/sky.webp, light.hdr, and library.json
//
// A colour picture is multiplied by the preset colour (core/material-library.json), in
// linear light. So each material is designed in the colours it should end up with, and
// the picture stores "wanted / preset colour". Nothing can get lighter than the preset.

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { withBrowser } from '../tests/browser/harness.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const MATERIALS = join(HERE, 'assets', 'materials');
const ENVIRONMENTS = join(HERE, 'assets', 'environments');
const LIBRARY = JSON.parse(readFileSync(join(HERE, '..', 'core', 'material-library.json'), 'utf8'));

const SIZE = 512; // colour, normal and height pictures
const ORM_SIZE = 256; // shade, roughness and metal change slowly
const HEIGHT_MATERIALS = new Set(['brick', 'deck']);

// ---------------------------------------------------------------------------
// Numbers

const clamp = (x, lo = 0, hi = 1) => (x < lo ? lo : x > hi ? hi : x);
const mix = (a, b, t) => a + (b - a) * t;
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };
const fract = (x) => x - Math.floor(x);
const wrap = (i, n) => ((i % n) + n) % n;

function hash(x, y, seed) {
  let h = Math.imul(x | 0, 0x27d4eb2d) ^ Math.imul(y | 0, 0x165667b1) ^ Math.imul(seed | 0, 0x9e3779b9);
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** Smooth noise, -1 to 1, that repeats over the picture: fx and fy are whole cells per tile. */
function noise(u, v, fx, fy, seed) {
  const x = u * fx;
  const y = v * fy;
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const tx = x - ix;
  const ty = y - iy;
  const corner = (cx, cy) => {
    const angle = hash(wrap(ix + cx, fx), wrap(iy + cy, fy), seed) * Math.PI * 2;
    return Math.cos(angle) * (tx - cx) + Math.sin(angle) * (ty - cy);
  };
  const sx = tx * tx * tx * (tx * (tx * 6 - 15) + 10);
  const sy = ty * ty * ty * (ty * (ty * 6 - 15) + 10);
  return 1.5 * mix(mix(corner(0, 0), corner(1, 0), sx), mix(corner(0, 1), corner(1, 1), sx), sy);
}

/** Several layers of noise, each twice as fine and half as strong. About -1 to 1. */
function fbm(u, v, fx, fy, layers, seed) {
  let sum = 0;
  let total = 0;
  let level = 1;
  for (let i = 0; i < layers; i++) {
    sum += level * noise(u, v, fx << i, fy << i, seed + i * 17);
    total += level;
    level *= 0.5;
  }
  return sum / total;
}

/** Repeating cells: distance to the nearest and second nearest point, and a number per cell. */
function cells(u, v, n, seed) {
  const x = u * n;
  const y = v * n;
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  let first = 9;
  let second = 9;
  let id = 0;
  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -1; dx <= 1; dx++) {
      const cx = wrap(ix + dx, n);
      const cy = wrap(iy + dy, n);
      const px = ix + dx + hash(cx, cy, seed);
      const py = iy + dy + hash(cx, cy, seed + 1);
      const d = Math.hypot(px - x, py - y);
      if (d < first) {
        second = first;
        first = d;
        id = hash(cx, cy, seed + 2);
      } else if (d < second) second = d;
    }
  }
  return { first, second, id };
}

const hex = (word) => [1, 3, 5].map((i) => parseInt(word.slice(i, i + 2), 16) / 255);
const toLinear = (c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const toSrgb = (c) => (c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055);
const blend = (a, b, t) => [mix(a[0], b[0], t), mix(a[1], b[1], t), mix(a[2], b[2], t)];
const scale = (a, k) => [a[0] * k, a[1] * k, a[2] * k];

// ---------------------------------------------------------------------------
// Materials. u runs right and v runs DOWN the picture, both 0 to 1. Each returns
//   c: wanted colour (sRGB, 0 to 1)   h: height, about 0 to 1
//   r: roughness factor, m: metal factor (both multiply the preset numbers), ao: 1 is open
// `bump` is how steep the height is read for the normal picture.

/** Wood grain that runs sideways. */
function grain(u, v, { rings, warp, seed }) {
  const bend = fbm(u, v, 2, 3, 4, seed) * warp + fbm(u, v, 5, 9, 2, seed + 40) * warp * 0.25;
  const t = fract((v + bend) * rings);
  const line = smooth(0.45, 0.92, t) * (1 - smooth(0.92, 1, t)); // the dark late wood of one year
  const fibre = fbm(u, v + bend, 6, 160, 3, seed + 80);
  const pore = smooth(0.28, 0.62, noise(u, v + bend, 24, 192, seed + 90));
  const tone = fbm(u, v + bend * 0.5, 2, 10, 3, seed + 120);
  return { line, fibre, pore, tone };
}

const MATERIAL_ART = {
  oak: {
    bump: 2.2,
    at(u, v) {
      const g = grain(u, v, { rings: 11, warp: 0.09, seed: 3 });
      let c = blend(hex('#b78a5d'), hex('#8f643e'), g.line * 0.85);
      c = scale(c, 1 + g.tone * 0.09 + g.fibre * 0.07 - g.pore * 0.14);
      const h = 0.6 - g.line * 0.12 - g.pore * 0.3 + g.fibre * 0.08;
      return { c, h, r: clamp(0.88 + g.line * 0.05 + g.pore * 0.12), ao: 1 - g.pore * 0.15 };
    },
  },
  walnut: {
    bump: 1.8,
    at(u, v) {
      const g = grain(u, v, { rings: 9, warp: 0.12, seed: 11 });
      const streak = smooth(0.0, 0.7, fbm(u, v + fbm(u, v, 2, 3, 3, 12) * 0.12, 1, 14, 3, 13));
      let c = blend(hex('#69452f'), hex('#3b261b'), clamp(streak * 0.65 + g.line * 0.55));
      c = scale(c, 1 + g.tone * 0.1 + g.fibre * 0.12 - g.pore * 0.15);
      const h = 0.6 - g.line * 0.1 - g.pore * 0.25 + g.fibre * 0.08;
      return { c, h, r: clamp(0.88 + streak * 0.08 + g.pore * 0.1), ao: 1 - g.pore * 0.12 };
    },
  },
  plywood: {
    bump: 1.3,
    at(u, v) {
      // Rotary cut veneer: broad, soft, wandering loops.
      const field = fbm(u, v, 1, 2, 3, 21) * 1.1 + v * 4 + fbm(u, v, 1, 6, 2, 22) * 0.15;
      const t = fract(field);
      const band = smooth(0.35, 0.85, t) * (1 - smooth(0.85, 1, t));
      const fibre = fbm(u, v, 8, 192, 3, 23);
      const fleck = smooth(0.4, 0.7, noise(u, v, 48, 160, 24));
      let c = blend(hex('#c79e69'), hex('#ad8252'), band * 0.6);
      c = scale(c, 1 + fibre * 0.06 - fleck * 0.08 + fbm(u, v, 3, 3, 3, 25) * 0.05);
      return { c, h: 0.55 + fibre * 0.1 - fleck * 0.15, r: clamp(0.93 + fleck * 0.07) };
    },
  },
  deck: {
    bump: 3,
    at(u, v) {
      const planks = 6;
      const row = Math.floor(v * planks);
      const inRow = fract(v * planks);
      const shift = hash(row, 1, 31);
      const gap = 1 - smooth(0.02, 0.055, Math.min(inRow, 1 - inRow));
      const g = grain(fract(u + shift), v, { rings: 26, warp: 0.035, seed: 32 + row });
      const crack = smooth(0.52, 0.72, noise(fract(u + shift), v, 5, 96, 33)) * (1 - gap);
      const worn = fbm(u, v, 3, 6, 4, 34);
      let c = blend(hex('#8a8070'), hex('#6a6052'), clamp(g.line * 0.7 + worn * 0.5));
      c = blend(c, hex('#756351'), smooth(0.05, 0.55, fbm(u, v, 4, 8, 3, 35)) * 0.5); // wood showing through
      c = scale(c, 0.93 + hash(row, 2, 31) * 0.09 + g.fibre * 0.14 - crack * 0.4);
      // Two nail heads at each end of a board.
      let nail = 0;
      for (const nx of [0.035, 0.965]) {
        for (const ny of [0.27, 0.73]) {
          const dx = Math.abs(fract(u + shift - nx + 0.5) - 0.5);
          nail = Math.max(nail, 1 - smooth(0.007, 0.01, Math.hypot(dx, (inRow - ny) / planks)));
        }
      }
      c = blend(c, hex('#3b332c'), nail);
      c = blend(c, hex('#1d1915'), gap);
      const h = gap > 0.5 ? 0 : 0.62 - gap * 0.4 - crack * 0.25 - g.line * 0.08 + g.fibre * 0.12 + nail * 0.08;
      return { c, h, r: clamp(0.92 + worn * 0.08 - nail * 0.3), m: nail, ao: 1 - gap * 0.7 - crack * 0.25 };
    },
  },
  denim: {
    bump: 2.4,
    at(u, v) {
      const n = 64; // diagonal ribs across the tile
      const rib = fract((u + v) * n);
      const ridge = Math.sin(Math.PI * rib) ** 0.7;
      // Short stitches along each rib; the pale weft shows between them.
      const stitch = Math.sin(Math.PI * fract((u - v) * n * 0.75 + hash(wrap(Math.floor((u + v) * n), n), 0, 41)));
      const slub = fbm(u, v, 4, 128, 2, 42) * 0.6 + fbm(u, v, 128, 4, 2, 43) * 0.4;
      const fade = fbm(u, v, 3, 3, 4, 44);
      const speck = hash(Math.floor(u * 256), Math.floor(v * 256), 45);
      let c = blend(hex('#24394f'), hex('#3a587c'), ridge * (0.55 + 0.45 * stitch));
      if (speck > 0.9) c = blend(c, hex('#3a5a80'), (speck - 0.9) * 10);
      c = scale(c, 1 + slub * 0.22 + fade * 0.14);
      return { c, h: 0.2 + ridge * 0.6 * (0.6 + 0.4 * stitch) + slub * 0.15, r: clamp(0.95 + slub * 0.05), ao: 0.82 + ridge * 0.18 };
    },
  },
  leather: {
    bump: 2,
    at(u, v) {
      const du = fbm(u, v, 8, 8, 3, 51) * 0.02;
      const dv = fbm(u, v, 8, 8, 3, 52) * 0.02;
      const pebble = cells(fract(u + du), fract(v + dv), 52, 53);
      const fine = cells(fract(u + du * 2), fract(v + dv * 2), 120, 54);
      const crease = 1 - smooth(0.02, 0.28, pebble.second - pebble.first);
      const small = 1 - smooth(0.02, 0.3, fine.second - fine.first);
      const tone = fbm(u, v, 3, 3, 4, 55);
      let c = blend(hex('#67472f'), hex('#3f2a1b'), clamp(crease * 0.55 + small * 0.15));
      c = scale(c, 1 + tone * 0.16 + (pebble.id - 0.5) * 0.08);
      const h = 0.65 - crease * 0.45 - small * 0.12 - pebble.first * 0.12;
      return { c, h, r: clamp(0.82 + crease * 0.18 + tone * 0.08), ao: 1 - crease * 0.3 };
    },
  },
  fleece: {
    bump: 4,
    at(u, v) {
      const columns = 24;
      const rows = 32;
      const fuzz = fbm(u, v, 160, 160, 2, 61);
      const x = fract(u * columns + fuzz * 0.06);
      // One knit stitch is a V: two slanted strands of yarn in each column.
      const side = x < 0.5 ? 0 : 1;
      const local = side ? (1 - x) * 2 : x * 2; // 0 at the edge of the column, 1 in its middle
      const y = fract(v * rows - local * 0.75 + fuzz * 0.08);
      const across = Math.sin(Math.PI * clamp(local * 0.92 + 0.04));
      const along = Math.sin(Math.PI * y);
      const yarn = Math.sqrt(Math.max(0, across * along));
      const twist = noise(u, v, 96, 192, 62);
      const tone = fbm(u, v, 4, 4, 3, 63);
      let c = blend(hex('#9d988c'), hex('#d8d2c4'), clamp(yarn * 1.25));
      c = scale(c, 0.97 + twist * 0.04 + tone * 0.04 + fuzz * 0.04);
      return { c, h: yarn * 0.75 + twist * 0.08 + fuzz * 0.1, r: clamp(0.96 + fuzz * 0.04), ao: 0.65 + yarn * 0.35 };
    },
  },
  steel: {
    bump: 0.5,
    at(u, v) {
      // Brushed sideways: long thin scratches.
      const brush = noise(u, v, 2, 256, 71) * 0.5 + noise(u, v, 6, 180, 72) * 0.3 + noise(u, v, 3, 96, 73) * 0.2;
      const scratch = smooth(0.45, 0.8, noise(u, v, 4, 224, 74));
      const cloud = fbm(u, v, 3, 3, 3, 75);
      const c = scale(hex('#b8bcc0'), clamp(0.93 + brush * 0.09 + scratch * 0.07 + cloud * 0.03, 0, 1));
      return { c, h: 0.5 + brush * 0.3 - scratch * 0.2, r: clamp(0.86 + brush * 0.18 + cloud * 0.1 - scratch * 0.2), m: 1 };
    },
  },
  rust: {
    bump: 3,
    at(u, v) {
      const du = fbm(u, v, 6, 6, 4, 81) * 0.08;
      const patch = fbm(fract(u + du), fract(v + du), 4, 4, 6, 82);
      const rusted = smooth(-0.3, 0.05, patch);
      const speck = smooth(0.15, 0.6, fbm(u, v, 40, 40, 3, 83));
      const deep = smooth(0.0, 0.5, fbm(u, v, 9, 9, 4, 84));
      const pit = cells(u, v, 48, 85);
      const hole = (1 - smooth(0.1, 0.35, pit.first)) * (pit.id > 0.6 ? 1 : 0) * rusted;
      const metal = scale(hex('#72482a'), 1 + fbm(u, v, 2, 128, 3, 86) * 0.14 + fbm(u, v, 24, 24, 3, 87) * 0.1);
      let oxide = blend(hex('#8a4a2a'), hex('#54280f'), deep);
      oxide = blend(oxide, hex('#8a3c12'), speck);
      oxide = scale(oxide, 1 + noise(u, v, 128, 128, 88) * 0.18 - hole * 0.4);
      const c = blend(metal, oxide, rusted);
      const h = 0.35 + rusted * (0.25 + speck * 0.15 + fbm(u, v, 32, 32, 3, 89) * 0.25) - hole * 0.3;
      return { c, h, r: clamp(mix(0.55, 1, rusted)), m: clamp(mix(0.6, 0.2, rusted)), ao: 1 - hole * 0.45 };
    },
  },
  marble: {
    bump: 0.25,
    at(u, v) {
      const du = fbm(u, v, 3, 3, 5, 91) * 0.22;
      const dv = fbm(u, v, 3, 3, 5, 92) * 0.22;
      const a = fbm(fract(u + du), fract(v + dv), 3, 3, 4, 93);
      const vein = (1 - smooth(0.0, 0.11, Math.abs(a))) * smooth(-0.35, 0.35, fbm(u, v, 2, 2, 3, 94));
      const b = fbm(fract(u + dv * 1.6), fract(v + du * 1.6), 7, 7, 4, 95);
      const thread = (1 - smooth(0.0, 0.05, Math.abs(b))) * smooth(-0.1, 0.45, fbm(u, v, 3, 3, 3, 96));
      const cloud = smooth(-0.5, 0.6, fbm(fract(u + du), fract(v + dv), 4, 4, 5, 97));
      let c = blend(hex('#e6e2dc'), hex('#cbc8c3'), cloud * 0.8);
      c = blend(c, hex('#77787c'), vein * 0.85);
      c = blend(c, hex('#98969a'), thread * 0.6);
      return { c, h: 0.5, r: clamp(0.85 + vein * 0.15 + cloud * 0.05) };
    },
  },
  brick: {
    bump: 4.5,
    at(u, v) {
      const rows = 12;
      const across = 4;
      const row = Math.floor(v * rows);
      const x = u * across + (row % 2) * 0.5;
      const column = wrap(Math.floor(x), across);
      const rough = fbm(u, v, 24, 24, 3, 101);
      // Distance to the edge of the brick, in tile units, with a ragged outline.
      const edge = Math.min(Math.min(fract(x), 1 - fract(x)) / across, Math.min(fract(v * rows), 1 - fract(v * rows)) / rows) + rough * 0.0022;
      const face = smooth(0.0045, 0.0085, edge);
      const kiln = hash(column, row, 102);
      const mottled = fbm(u, v, 12, 24, 4, 103);
      const pit = smooth(0.3, 0.6, noise(u, v, 110, 110, 104));
      let brick = blend(hex('#a06048'), hex('#7a3f30'), clamp(kiln * 0.85 + mottled * 0.6));
      if (hash(column, row, 105) > 0.8) brick = blend(brick, hex('#5c362d'), 0.65); // over-fired
      brick = scale(brick, 1 + rough * 0.1 - pit * 0.18);
      const mortar = scale(hex('#645349'), 1 + noise(u, v, 128, 128, 106) * 0.2 + fbm(u, v, 8, 8, 3, 107) * 0.12);
      const c = blend(mortar, brick, face);
      const h = mix(0.15 + noise(u, v, 96, 96, 108) * 0.08, 0.75 + rough * 0.16 - pit * 0.12 + (kiln - 0.5) * 0.08, face);
      return { c, h, r: clamp(mix(1, 0.93 + mottled * 0.07, face)), ao: mix(0.72, 1, face) };
    },
  },
  concrete: {
    bump: 1.6,
    at(u, v) {
      const cloud = fbm(u, v, 3, 3, 6, 111);
      const sand = noise(u, v, 160, 160, 112);
      const hole = cells(u, v, 22, 113);
      const pit = (1 - smooth(0.06, 0.16, hole.first)) * (hole.id > 0.62 ? 1 : 0);
      const stone = cells(u, v, 40, 114);
      const speck = (1 - smooth(0.15, 0.3, stone.first)) * (stone.id > 0.7 ? 1 : 0);
      let c = scale(hex('#97978f'), 1 + cloud * 0.16 + sand * 0.06);
      c = blend(c, stone.id > 0.85 ? hex('#a0a09a') : hex('#72716b'), speck * 0.55);
      c = blend(c, hex('#4f4e4a'), pit * 0.8);
      const h = 0.6 + cloud * 0.12 + sand * 0.07 - pit * 0.45 + speck * 0.03;
      return { c, h, r: clamp(0.94 + cloud * 0.08), ao: 1 - pit * 0.45 };
    },
  },
  plaster: {
    bump: 2,
    at(u, v) {
      const trowel = fbm(fract(u + fbm(u, v, 3, 3, 3, 121) * 0.12), v, 6, 9, 4, 122);
      const ridge = 1 - Math.abs(fbm(u, v, 9, 9, 3, 123));
      const sand = noise(u, v, 140, 140, 124);
      const c = scale(hex('#e0ddd8'), clamp(0.955 + trowel * 0.04 + sand * 0.025 + fbm(u, v, 2, 2, 3, 125) * 0.025, 0, 1));
      const h = 0.45 + trowel * 0.35 + ridge * ridge * 0.15 + sand * 0.06;
      return { c, h, r: clamp(0.96 + sand * 0.04), ao: clamp(0.93 + trowel * 0.12) };
    },
  },
};

// ---------------------------------------------------------------------------
// From the description to three pictures (RGB bytes)

function renderMaterial(name) {
  const art = MATERIAL_ART[name];
  const preset = LIBRARY.presets.find((entry) => entry.id === name);
  const tint = hex(preset.material.color).map(toLinear);
  const n = SIZE;
  const count = n * n;
  const color = Buffer.alloc(count * 3);
  const normal = Buffer.alloc(count * 3);
  const height = new Float32Array(count);
  const rough = new Float32Array(count);
  const metal = new Float32Array(count);
  const shade = new Float32Array(count);

  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      const i = y * n + x;
      const p = art.at((x + 0.5) / n, (y + 0.5) / n);
      for (let k = 0; k < 3; k++) color[i * 3 + k] = Math.round(255 * toSrgb(clamp(toLinear(clamp(p.c[k])) / tint[k])));
      height[i] = p.h;
      rough[i] = p.r ?? 1;
      metal[i] = p.m ?? (preset.material.metalness ? 1 : 0);
      shade[i] = p.ao ?? 1;
    }
  }

  // Slopes from the height. In the normal picture green points up the picture.
  const at = (x, y) => height[wrap(y, n) * n + wrap(x, n)];
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      const nx = -(at(x + 1, y) - at(x - 1, y)) * art.bump;
      const ny = (at(x, y + 1) - at(x, y - 1)) * art.bump;
      const length = Math.hypot(nx, ny, 1);
      const o = (y * n + x) * 3;
      normal[o] = Math.round((nx / length) * 127.5 + 127.5);
      normal[o + 1] = Math.round((ny / length) * 127.5 + 127.5);
      normal[o + 2] = Math.round((1 / length) * 127.5 + 127.5);
    }
  }

  const step = n / ORM_SIZE;
  const orm = Buffer.alloc(ORM_SIZE * ORM_SIZE * 3);
  for (let y = 0; y < ORM_SIZE; y++) {
    for (let x = 0; x < ORM_SIZE; x++) {
      const sum = [0, 0, 0];
      for (let dy = 0; dy < step; dy++) {
        for (let dx = 0; dx < step; dx++) {
          const i = (y * step + dy) * n + x * step + dx;
          sum[0] += shade[i];
          sum[1] += rough[i];
          sum[2] += metal[i];
        }
      }
      for (let k = 0; k < 3; k++) orm[(y * ORM_SIZE + x) * 3 + k] = Math.round(255 * clamp(sum[k] / (step * step)));
    }
  }

  const out = [
    { file: 'color.webp', width: n, height: n, rgb: color, quality: 0.82 },
    { file: 'normal.webp', width: n, height: n, rgb: normal, quality: 0.9 },
    { file: 'orm.webp', width: ORM_SIZE, height: ORM_SIZE, rgb: orm, quality: 0.85 },
  ];
  if (HEIGHT_MATERIALS.has(name)) {
    const grey = Buffer.alloc(count * 3);
    for (let i = 0; i < count; i++) {
      const v = Math.round(clamp(height[i]) * 255);
      grey[i * 3] = v;
      grey[i * 3 + 1] = v;
      grey[i * 3 + 2] = v;
    }
    out.push({ file: 'height.webp', width: n, height: n, rgb: grey, quality: 0.9 });
  }
  return out;
}

// ---------------------------------------------------------------------------
// Surroundings. Each gives the light arriving from a direction, in linear light.
// y is up. The picture wraps left to right and row 0 is straight up.

function noise3(x, y, z, seed) {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const iz = Math.floor(z);
  const s = (t) => t * t * (3 - 2 * t);
  const tx = s(x - ix);
  const ty = s(y - iy);
  const tz = s(z - iz);
  const value = (dx, dy, dz) => hash(ix + dx, iy + dy, seed + Math.imul(iz + dz, 7919));
  const plane = (dz) => mix(mix(value(0, 0, dz), value(1, 0, dz), tx), mix(value(0, 1, dz), value(1, 1, dz), tx), ty);
  return mix(plane(0), plane(1), tz) * 2 - 1;
}

function fbm3(x, y, z, layers, seed) {
  let sum = 0;
  let level = 0.5;
  for (let i = 0; i < layers; i++) {
    sum += level * noise3(x * 2 ** i, y * 2 ** i, z * 2 ** i, seed + i * 31);
    level *= 0.5;
  }
  return sum;
}

const unit = (azimuth, elevation) => {
  const a = (azimuth * Math.PI) / 180;
  const e = (elevation * Math.PI) / 180;
  return [Math.cos(e) * Math.cos(a), Math.sin(e), Math.cos(e) * Math.sin(a)];
};
const degrees = (a, b) => (Math.acos(clamp(a[0] * b[0] + a[1] * b[1] + a[2] * b[2], -1, 1)) * 180) / Math.PI;
const linear = (word) => hex(word).map(toLinear);
const add = (a, b, k = 1) => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];

/** Flat land to the horizon, with patches, fading into the haze far away. */
function land(d, near, far, haze) {
  const reach = 1 / Math.max(0.03, -d[1]); // how far along the ground this direction lands
  const patch = fbm3(d[0] * reach * 0.6, 0, d[2] * reach * 0.6, 4, 201);
  const c = scale(blend(near, far, smooth(-0.3, 0.3, patch)), 1 + patch * 0.3);
  return blend(c, haze, smooth(0.16, 0.0, -d[1]));
}

function clouds(d, cover, seed) {
  const h = Math.max(0.08, d[1]);
  const density = fbm3((d[0] / h) * 0.9, 0.5, (d[2] / h) * 0.9, 5, seed);
  return smooth(cover, cover + 0.28, density) * smooth(0.02, 0.22, d[1]);
}

const SUN_DAY = unit(35, 48);
const SUN_SET = unit(20, 6);
const MOON = unit(-40, 34);

/** A soft rectangle of light on a studio wall: centre and size in degrees. */
function panel(d, azimuth, elevation, wide, tall) {
  const a = (Math.atan2(d[2], d[0]) * 180) / Math.PI;
  const e = (Math.asin(clamp(d[1], -1, 1)) * 180) / Math.PI;
  const da = Math.abs(((a - azimuth + 540) % 360) - 180) * Math.cos((elevation * Math.PI) / 180);
  return (1 - smooth(wide / 2 - 3, wide / 2 + 3, da)) * (1 - smooth(tall / 2 - 3, tall / 2 + 3, Math.abs(e - elevation)));
}

const SURROUNDINGS = {
  day: {
    name: 'Day',
    exposure: 1,
    at(d) {
      const haze = linear('#c9dbea');
      if (d[1] < 0) return land(d, linear('#5f6b3c'), linear('#7a6f55'), scale(haze, 0.85));
      let c = blend(haze, linear('#4f86cf'), smooth(0, 0.35, d[1]));
      c = blend(c, linear('#2c5ea8'), smooth(0.35, 1, d[1]));
      const angle = degrees(d, SUN_DAY);
      c = add(c, [1, 0.9, 0.7], 0.35 * Math.exp(-angle / 9));
      const cloud = clouds(d, -0.02, 211) * smooth(3, 16, angle); // the sun stays clear
      c = blend(c, scale([1, 1, 1.02], 0.85 + 0.6 * Math.exp(-angle / 30)), cloud * 0.92);
      return add(c, [1, 0.93, 0.82], 400 * (1 - smooth(1.6, 2.6, angle)));
    },
  },
  sunset: {
    name: 'Sunset',
    exposure: 1,
    at(d) {
      const toSun = 1 - degrees([d[0], 0, d[2]].map((x) => x / Math.max(1e-6, Math.hypot(d[0], d[2]))), unit(20, 0)) / 180;
      const horizon = blend(linear('#7a6a8c'), linear('#f59a4a'), toSun ** 2);
      if (d[1] < 0) return land(d, linear('#2a211c'), linear('#3d2c20'), scale(horizon, 0.45));
      let c = blend(horizon, blend(linear('#6f6798'), linear('#d97a72'), toSun ** 3), smooth(0.02, 0.22, d[1]));
      c = blend(c, linear('#2b3a6b'), smooth(0.18, 0.75, d[1]));
      const angle = degrees(d, SUN_SET);
      c = add(c, [1.2, 0.55, 0.15], 0.9 * Math.exp(-angle / 12));
      const cloud = clouds(d, 0.02, 221);
      const lit = blend(linear('#4a3552'), linear('#ffae62'), Math.exp(-angle / 55));
      c = blend(c, lit, cloud * 0.88);
      return add(c, [1, 0.55, 0.2], 110 * (1 - smooth(2, 3, angle)) * (1 - cloud * 0.8));
    },
  },
  night: {
    name: 'Night',
    exposure: 1.6,
    at(d) {
      const haze = linear('#1b2740');
      if (d[1] < 0) return land(d, linear('#0b0e10'), linear('#12141a'), scale(haze, 0.7));
      let c = blend(haze, linear('#0a1028'), smooth(0, 0.4, d[1]));
      c = blend(c, linear('#05081a'), smooth(0.4, 1, d[1]));
      const angle = degrees(d, MOON);
      c = add(c, [0.25, 0.32, 0.5], 0.14 * Math.exp(-angle / 10));
      const cloud = clouds(d, 0.1, 231);
      c = blend(c, add(linear('#161d30'), [0.1, 0.12, 0.18], Math.exp(-angle / 30)), cloud * 0.8);
      const moon = 1 - smooth(2.6, 3.4, angle);
      const face = 0.85 + 0.3 * fbm3(d[0] * 40, d[1] * 40, d[2] * 40, 3, 232);
      return add(c, [0.82, 0.86, 0.95], 6 * moon * face * (1 - cloud * 0.6));
    },
    // Stars are single points, drawn after the sky so that they stay sharp.
    stars: true,
  },
  studio: {
    name: 'Studio',
    exposure: 1,
    at(d) {
      let c = blend(linear('#8d8f92'), linear('#3a3c40'), smooth(0, 0.8, d[1]));
      if (d[1] < 0) c = blend(linear('#8d8f92'), linear('#5a5b5e'), smooth(0, 0.5, -d[1]));
      c = add(c, [1, 0.97, 0.93], 7 * panel(d, 40, 38, 46, 30)); // key light
      c = add(c, [0.9, 0.94, 1], 2.4 * panel(d, -75, 14, 26, 56)); // fill from the side
      c = add(c, [1, 1, 1], 4 * panel(d, 172, 30, 16, 62)); // rim from behind
      return add(c, [1, 1, 1], 1.6 * panel(d, 0, 84, 360, 14)); // ceiling
    },
  },
};

/** Equirectangular picture of linear light, each pixel the mean of samples x samples directions. */
function renderSurroundings(art, width, height, samples) {
  const out = new Float32Array(width * height * 3);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const sum = [0, 0, 0];
      for (let sy = 0; sy < samples; sy++) {
        for (let sx = 0; sx < samples; sx++) {
          const u = (x + (sx + 0.5) / samples) / width;
          const v = (y + (sy + 0.5) / samples) / height;
          // The mapping three.js uses: u = atan(z, x) / 2 pi + 0.5.
          const c = art.at(unit((u - 0.5) * 360, (0.5 - v) * 180));
          for (let k = 0; k < 3; k++) sum[k] += c[k];
        }
      }
      for (let k = 0; k < 3; k++) out[(y * width + x) * 3 + k] = sum[k] / (samples * samples);
    }
  }
  if (art.stars) {
    for (let i = 0; i < 900; i++) {
      const up = hash(i, 1, 241); // even over the upper half of the ball
      const x = Math.floor(hash(i, 2, 241) * width);
      const y = Math.floor((0.5 - Math.asin(up) / Math.PI) * height);
      if (up < 0.06 || y < 0) continue;
      const bright = 0.04 + 0.9 * hash(i, 3, 241) ** 5;
      for (let k = 0; k < 3; k++) out[(y * width + x) * 3 + k] += bright * [0.85, 0.9, 1][k];
    }
  }
  return out;
}

/** What the eye sees: exposure, a soft shoulder for very bright parts, then sRGB bytes. */
function toPicture(light, exposure) {
  const out = Buffer.alloc(light.length);
  for (let i = 0; i < light.length; i++) {
    let c = light[i] * exposure;
    if (c > 0.8) c = 0.8 + 0.2 * (1 - Math.exp(-(c - 0.8) / 0.2));
    // A little fixed grain hides the bands of a smooth 8 bit sky.
    out[i] = Math.round(clamp(toSrgb(c) * 255 + hash(i, 0, 251) - 0.5, 0, 255));
  }
  return out;
}

/** Radiance .hdr (RGBE), with the run length packing every reader knows. */
function encodeHdr(light, width, height) {
  const chunks = [Buffer.from(`#?RADIANCE\nFORMAT=32-bit_rle_rgbe\n\n-Y ${height} +X ${width}\n`, 'ascii')];
  for (let y = 0; y < height; y++) {
    const planes = [0, 1, 2, 3].map(() => new Uint8Array(width));
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 3;
      const top = Math.max(light[i], light[i + 1], light[i + 2]);
      if (top < 1e-32) continue;
      let e = Math.ceil(Math.log2(top));
      if (top / 2 ** e >= 1) e += 1;
      const k = 256 / 2 ** e;
      for (let c = 0; c < 3; c++) planes[c][x] = Math.min(255, Math.floor(light[i + c] * k));
      planes[3][x] = e + 128;
    }
    const line = [2, 2, width >> 8, width & 255];
    for (const plane of planes) {
      let x = 0;
      while (x < width) {
        // Find the next run of 4 or more equal bytes.
        let start = x;
        let run = 0;
        while (start < width) {
          run = 1;
          while (run < 127 && start + run < width && plane[start + run] === plane[start]) run += 1;
          if (run >= 4) break;
          start += run;
          run = 0;
        }
        while (x < start) {
          const count = Math.min(128, start - x);
          line.push(count);
          for (let i = 0; i < count; i++) line.push(plane[x + i]);
          x += count;
        }
        if (run >= 4) {
          line.push(128 + run, plane[start]);
          x += run;
        }
      }
    }
    chunks.push(Buffer.from(line));
  }
  return Buffer.concat(chunks);
}

/** Mean colour of the upper or lower half, as #rrggbb, for cheap lighting on weak devices. */
function meanColour(light, width, height, upper) {
  const sum = [0, 0, 0];
  let total = 0;
  for (let y = upper ? 0 : height / 2; y < (upper ? height / 2 : height); y++) {
    const weight = Math.sin((Math.PI * (y + 0.5)) / height); // rows near the poles cover less
    for (let x = 0; x < width; x++) {
      for (let k = 0; k < 3; k++) sum[k] += weight * Math.min(1, light[(y * width + x) * 3 + k]); // without the sun
      total += weight;
    }
  }
  return `#${sum.map((v) => Math.round(255 * toSrgb(v / total)).toString(16).padStart(2, '0')).join('')}`;
}

// ---------------------------------------------------------------------------
// Writing

async function webp(page, { width, height, rgb, quality }) {
  const url = await page.evaluate((data, w, h, q) => {
    const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
    const image = new ImageData(w, h);
    for (let i = 0, j = 0; i < bytes.length; i += 3, j += 4) {
      image.data.set([bytes[i], bytes[i + 1], bytes[i + 2], 255], j);
    }
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    canvas.getContext('2d').putImageData(image, 0, 0);
    return canvas.toDataURL('image/webp', q);
  }, rgb.toString('base64'), width, height, quality);
  if (!url.startsWith('data:image/webp;base64,')) throw new Error('The browser did not make a WebP picture.');
  return bare(Buffer.from(url.slice(url.indexOf(',') + 1), 'base64'));
}

/** Keep only the picture: the browser adds a colour profile, which data pictures must not have. */
function bare(file) {
  for (let at = 12; at < file.length; ) {
    const length = file.readUInt32LE(at + 4);
    const end = at + 8 + length + (length & 1);
    if (file.toString('latin1', at, at + 4) === 'VP8 ') {
      const head = Buffer.from('RIFF....WEBP', 'latin1');
      head.writeUInt32LE(4 + end - at, 4);
      return Buffer.concat([head, file.subarray(at, end)]);
    }
    at = end;
  }
  throw new Error('No picture inside the WebP file.');
}

const wanted = process.argv.slice(2);
const pick = (name) => wanted.length === 0 || wanted.includes(name);
const unknown = wanted.filter((name) => !MATERIAL_ART[name] && !SURROUNDINGS[name]);
if (unknown.length) throw new Error(`Unknown name: ${unknown.join(', ')}`);

await withBrowser({ width: 400, height: 300 }, async (page) => {
  for (const name of Object.keys(MATERIAL_ART).filter(pick)) {
    mkdirSync(join(MATERIALS, name), { recursive: true });
    const sizes = [];
    for (const picture of renderMaterial(name)) {
      const body = await webp(page, picture);
      writeFileSync(join(MATERIALS, name, picture.file), body);
      sizes.push(`${picture.file} ${body.length}`);
    }
    console.log(name, sizes.join(', '));
  }

  for (const [id, art] of Object.entries(SURROUNDINGS).filter(([name]) => pick(name))) {
    mkdirSync(join(ENVIRONMENTS, id), { recursive: true });
    const sky = renderSurroundings(art, 512, 256, 2);
    const picture = await webp(page, { width: 512, height: 256, rgb: toPicture(sky, art.exposure), quality: 0.85 });
    writeFileSync(join(ENVIRONMENTS, id, 'sky.webp'), picture);
    const light = renderSurroundings(art, 256, 128, 4);
    const hdr = encodeHdr(light, 256, 128);
    writeFileSync(join(ENVIRONMENTS, id, 'light.hdr'), hdr);
    console.log(id, `sky.webp ${picture.length}, light.hdr ${hdr.length}`);
  }
});

// The surroundings library: one entry per folder, in the shape of assets.environments.
// Paths are relative to this file.
const entries = Object.entries(SURROUNDINGS).map(([id, art]) => {
  const light = renderSurroundings(art, 128, 64, 4);
  return {
    id,
    name: art.name,
    uri: `${id}/sky.webp`,
    light: `${id}/light.hdr`,
    sky: meanColour(light, 128, 64, true),
    ground: meanColour(light, 128, 64, false),
    credit: 'Made for Mini Engine by examples/make-materials.mjs',
  };
});
mkdirSync(ENVIRONMENTS, { recursive: true });
writeFileSync(join(ENVIRONMENTS, 'library.json'), `${JSON.stringify({ version: 1, presets: entries }, null, 2)}\n`);
