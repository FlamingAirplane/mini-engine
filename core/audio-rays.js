// Ray-traced sound, the pure part (docs/design/ray-sound.md): the scene's solid boxes and wall openings,
// the slab test, the two paths of a sound and the size of the room. Plain ES module, no DOM, no audio.
// core/index.js does not re-export it, so a game without rays does not carry it.

import { blockOutBoxes, repeatCopies } from './block-out.js';

/** Starting values, to be tuned by ear. */
export const RAYS = Object.freeze({
  thinLossDb: 20, // through thinWall metres; less material loses in proportion
  thickLossDb: 35, // through thickWall metres or more
  thinWall: 0.2,
  thickWall: 0.5,
  moved: 0.05, // metres a source or listener moves before a sound is traced again
  floorDb: -30, // a blocked sound is never quieter than this
  muffledHz: 900,
  openingRange: 15, // metres from the listener
  openReach: 40, // a room ray that hits nothing this near has escaped
  openDry: 0.3, // with this share of rays escaped there is no room echo
});

/** What each quality traces (design, section 7). */
export const RAY_QUALITY = Object.freeze({
  low: Object.freeze({ sounds: 4, updatesPerSecond: 4, openings: 4, spread: 0 }),
  high: Object.freeze({ sounds: 8, updatesPerSecond: 10, openings: 8, spread: 16 }),
});

const EPS = 1e-6;
const dbGain = (db) => 10 ** (db / 20);

/**
 * The named surfaces of material.acoustic. These are starting values to tune by ear, not measured or
 * sourced figures. `transmit` (the share that passes) gives thin glass and panels one flat loss;
 * A material's `scatter` is stored for later and not used yet, so no preset sets it.
 */
export const ACOUSTIC_PRESETS = Object.freeze({
  stone: { absorb: 0.02 }, // and concrete
  brick: { absorb: 0.04 },
  wood: { absorb: 0.1 },
  drywall: { absorb: 0.08, transmit: 0.1 },
  glass: { absorb: 0.04, transmit: 0.15 },
  cloth: { absorb: 0.35 }, // and carpet
});

/** How see-through a material looks, 0..1: the larger of `glass` and what `opacity` leaves. */
const seeThrough = (material) => Math.max(material?.glass ?? 0, 1 - (material?.opacity ?? 1));
const mix = (a, b, t) => a + (b - a) * t;

/**
 * How much a surface soaks up, 0..1: its own `absorb`, else its preset, else worked out from the PBR
 * material (design, section 16; starting values): rougher soaks up more, metal reflects, see-through tends to glass.
 */
export function absorbOf(material) {
  const set = material?.absorb ?? ACOUSTIC_PRESETS[material?.acoustic]?.absorb;
  if (set !== undefined) return set;
  const rough = mix(0.02 + 0.1 * (material?.roughness ?? 0.7), 0.02, material?.metalness ?? 0);
  return mix(rough, ACOUSTIC_PRESETS.glass.absorb, seeThrough(material));
}

/**
 * The share a surface lets through as one flat loss: its own `transmit`, else its preset's; undefined when not
 * set. Never more than what is not soaked up (1 - absorb). 0 blocks fully, down to the gain floor.
 */
export function transmitOf(material) {
  const set = material?.transmit ?? ACOUSTIC_PRESETS[material?.acoustic]?.transmit;
  return set === undefined ? undefined : Math.min(set, 1 - absorbOf(material));
}

// ---------------------------------------------------------------------------
// World transforms. An affine is { cols: the three scaled axes, t }. Rotation in degrees, order XYZ.

const apply = ({ cols }, v) => [0, 1, 2].map((r) => cols[0][r] * v[0] + cols[1][r] * v[1] + cols[2][r] * v[2]);
const point = (m, v) => apply(m, v).map((x, i) => x + m.t[i]);

function localAffine({ position = [0, 0, 0], rotation = [0, 0, 0], scale = [1, 1, 1] } = {}) {
  const [x, y, z] = rotation.map((deg) => (deg * Math.PI) / 180);
  const cx = Math.cos(x), sx = Math.sin(x), cy = Math.cos(y), sy = Math.sin(y), cz = Math.cos(z), sz = Math.sin(z);
  const cols = [
    [cy * cz, cx * sz + sx * sy * cz, sx * sz - cx * sy * cz],
    [-cy * sz, cx * cz - sx * sy * sz, sx * cz + cx * sy * sz],
    [sy, -sx * cy, cx * cy],
  ].map((col, i) => col.map((v) => v * scale[i]));
  return { cols, t: position };
}

function worldAffines(entities) {
  const byId = new Map(entities.map((e) => [e.id, e]));
  const done = new Map();
  const of = (entity, seen = new Set()) => {
    let world = done.get(entity.id);
    if (world) return world;
    seen.add(entity.id);
    world = localAffine(entity.transform);
    const parent = byId.get(entity.parent);
    if (parent && !seen.has(parent.id)) {
      const up = of(parent, seen);
      world = { cols: world.cols.map((col) => apply(up, col)), t: point(up, world.t) };
    }
    done.set(entity.id, world);
    return world;
  };
  return of;
}

/** A box in world space: centre, half sizes and unit axes. A shear (uneven scale on a turned child) is only approximated. */
function worldBox(world, centre, half, yaw = 0) {
  const c = Math.cos(yaw), s = Math.sin(yaw);
  const axes = [[c, 0, -s], [0, 1, 0], [s, 0, c]].map((axis) => apply(world, axis));
  const lengths = axes.map((axis) => Math.hypot(...axis));
  if (lengths.some((n) => !(n > EPS))) return null;
  return {
    centre: point(world, centre),
    half: half.map((h, i) => h * lengths[i]),
    axes: axes.map((axis, i) => axis.map((v) => v / lengths[i])),
  };
}

// ---------------------------------------------------------------------------
// The model

/** Local half sizes of a collider, or null when its shape comes from a mesh that is not a built-in one. */
function colliderHalf(collider, mesh) {
  const r = collider.radius ?? 0.5;
  const h = collider.height ?? 1;
  switch (collider.shape) {
    case 'box': return (collider.size ?? [1, 1, 1]).map((v) => v / 2);
    case 'sphere': return [r, r, r];
    case 'cylinder': return [r, h / 2, r];
    case 'capsule': return [r, h / 2 + r, r];
    default: // hull, trimesh
      if (mesh?.primitive === 'plane') return [0.5, 0.01, 0.5];
      return mesh?.primitive ? [0.5, 0.5, 0.5] : null;
  }
}

/**
 * The shapes that sound meets. Solid colliders and block-out walls; triggers and player characters are left
 * out. Build it again when a shape moves.
 * @param {object} sceneData a Scene or plain scene data
 * @returns {{key: string, boxes: Array<{id: string, centre: number[], half: number[], axes: number[][], absorb: number, transmit?: number, see?: number}>,
 *   openings: Array<{id: string, centre: number[], size: number[]}>}} `key` changes when any shape or surface does
 */
export function buildRayModel(sceneData) {
  const entities = Array.isArray(sceneData?.entities) ? sceneData.entities : [];
  const worldOf = worldAffines(entities);
  const boxes = [];
  const openings = [];
  for (const entity of entities) {
    const { collider, blockout, material, mesh, rigidbody } = entity.components ?? {};
    if ((!collider && !blockout) || rigidbody?.character === true) continue;
    const world = worldOf(entity);
    const absorb = absorbOf(material);
    const transmit = transmitOf(material);
    // A preset or an own `transmit` decides alone; else a see-through look lets sound through as glass does.
    const see = transmit === undefined && material?.acoustic === undefined ? seeThrough(material) : 0;
    const passes = transmit !== undefined ? { transmit } : see > 0 ? { see } : {};
    const add = (centre, half, yaw) => {
      const box = worldBox(world, centre, half, yaw);
      if (box) boxes.push({ id: entity.id, ...box, absorb, ...passes });
    };
    if (collider && !collider.isTrigger) {
      const half = colliderHalf(collider, mesh);
      if (half) add(collider.offset ?? [0, 0, 0], half);
    }
    if (!blockout) continue;
    let solid;
    try {
      solid = blockOutBoxes(blockout);
    } catch {
      continue; // a wall that cannot be built is not drawn either
    }
    for (const box of solid) add(box.centre, box.size.map((v) => v / 2), box.angle);
    for (const copy of repeatCopies(blockout.repeat)) {
      for (const hole of blockout.holes ?? []) {
        const x = hole.x + hole.width / 2 - blockout.width / 2;
        const frame = worldBox(world, [copy.x + x * Math.cos(copy.angle), copy.y + hole.y + hole.height / 2, copy.z - x * Math.sin(copy.angle)], [hole.width / 2, hole.height / 2, 0], copy.angle);
        if (frame) openings.push({ id: entity.id, centre: frame.centre, size: [frame.half[0] * 2, frame.half[1] * 2] });
      }
    }
  }
  return { key: JSON.stringify([boxes, openings]), boxes, openings };
}

/**
 * Whether a sound has to be traced again: the shapes changed, or the source or listener moved. `last` is
 * `{ key: model.key, source, listener }` as it was at the last trace, or nothing.
 */
export function needsTrace(last, model, source, listener) {
  return !last || last.key !== model.key
    || Math.hypot(...minus(last.source, source)) > RAYS.moved || Math.hypot(...minus(last.listener, listener)) > RAYS.moved;
}

// ---------------------------------------------------------------------------
// Rays

const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const minus = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];

/**
 * Slab test: where the ray from `origin` along `dir` enters and leaves the box, as [entry, exit] in lengths
 * of `dir`, or null when it misses it or enters beyond `max`. The exit is cut off at `max`, and a ray that
 * starts inside enters at 0.
 */
export function slabHit(box, origin, dir, max = Infinity) {
  const offset = minus(origin, box.centre);
  let near = 0;
  let far = max;
  for (let i = 0; i < 3; i++) {
    const o = dot(offset, box.axes[i]);
    const d = dot(dir, box.axes[i]);
    if (Math.abs(d) < EPS) {
      if (Math.abs(o) > box.half[i]) return null;
      continue;
    }
    const a = (-box.half[i] - o) / d;
    const b = (box.half[i] - o) / d;
    near = Math.max(near, Math.min(a, b));
    far = Math.min(far, Math.max(a, b));
    if (near > far) return null;
  }
  return [near, far];
}

const contains = (box, p) => {
  const offset = minus(p, box.centre);
  return box.axes.every((axis, i) => Math.abs(dot(offset, axis)) <= box.half[i]);
};

/** The loss through `metres` of solid material. */
export function thicknessLossDb(metres) {
  const { thinWall, thickWall, thinLossDb, thickLossDb } = RAYS;
  if (metres <= thinWall) return thinLossDb * (metres / thinWall);
  return Math.min(thickLossDb, thinLossDb + (thickLossDb - thinLossDb) * ((metres - thinWall) / (thickWall - thinWall)));
}

/**
 * The straight path between two points. The metres passed inside solid boxes add up to one loss; an object
 * with `transmit` adds one flat loss instead, and a partly see-through object passes a share between what its
 * thickness and glass would. A box that holds either end does not block (a sound inside its own object).
 * `gain` never falls below the floor.
 * @returns {{clear: boolean, gain: number, lossDb: number}}
 */
export function directPath(model, from, to) {
  const dir = minus(to, from);
  const length = Math.hypot(...dir);
  const flat = new Map(); // object id → its one loss
  const seen = new Map(); // object id → { see, absorb, metres }
  const lossOf = (share) => -20 * Math.log10(Math.max(share, EPS));
  let metres = 0;
  for (const box of model.boxes) {
    const hit = slabHit(box, from, dir, 1);
    if (!hit || contains(box, from) || contains(box, to)) continue;
    const passed = (hit[1] - hit[0]) * length;
    if (!(passed > EPS)) continue; // only touched
    if (box.transmit !== undefined) flat.set(box.id, lossOf(box.transmit));
    else if (box.see) seen.set(box.id, { see: box.see, absorb: box.absorb, metres: passed + (seen.get(box.id)?.metres ?? 0) });
    else metres += passed;
  }
  for (const [id, part] of seen) {
    flat.set(id, lossOf(mix(dbGain(-thicknessLossDb(part.metres)), Math.min(ACOUSTIC_PRESETS.glass.transmit, 1 - part.absorb), part.see)));
  }
  let lossDb = thicknessLossDb(metres);
  for (const loss of flat.values()) lossDb += loss;
  return { clear: lossDb === 0, gain: dbGain(Math.max(-lossDb, RAYS.floorDb)), lossDb };
}

/**
 * The ways round through an opening: the nearest `count` openings to the listener, within range, that both
 * the source and the listener can reach. Shortest first.
 * @returns {Array<{point: number[], length: number}>}
 */
export function openingPaths(model, source, listener, count = RAY_QUALITY.high.openings) {
  return model.openings
    .map(({ centre }) => ({ point: centre, near: Math.hypot(...minus(centre, listener)) }))
    .filter((o) => o.near <= RAYS.openingRange)
    .sort((a, b) => a.near - b.near)
    .slice(0, count)
    .filter((o) => directPath(model, source, o.point).clear && directPath(model, o.point, listener).clear)
    .map((o) => ({ point: o.point, length: o.near + Math.hypot(...minus(source, o.point)) }))
    .sort((a, b) => a.length - b.length);
}

const AXES = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];

/** The nearest box along a unit direction, or null. */
function nearest(boxes, origin, dir, max) {
  let hit = null;
  for (const box of boxes) {
    const t = slabHit(box, origin, dir, hit ? hit.distance : max);
    if (t) hit = { distance: t[0], absorb: box.absorb };
  }
  return hit;
}

/**
 * The room around the listener, from six axis rays (and `spread` more). A ray that hits nothing has escaped:
 * what it left through soaks up everything, and `open`, the share of rays that escaped, makes the echo
 * shorter and quieter. From `openDry` on (2 of the 6 sides, or out of doors) there is no echo: `seconds` and `mix` are 0.
 * @returns {{hits: number, open: number, size: number[], absorb: number, seconds: number, mix: number}}
 */
export function roomEstimate(model, listener, { spread = 0 } = {}) {
  const boxes = model.boxes.filter((box) => !contains(box, listener));
  const rays = AXES.map((dir) => nearest(boxes, listener, dir, RAYS.openReach));
  // An escaped side counts as far as the side opposite it, so a missing wall or roof never makes the room bigger.
  const reach = (i) => rays[i]?.distance ?? rays[i ^ 1]?.distance ?? RAYS.openReach;
  const size = [0, 2, 4].map((i) => reach(i) + reach(i + 1));
  let area = 0;
  let soaked = 0;
  rays.forEach((hit, i) => {
    const a = i >> 1;
    const face = size[(a + 1) % 3] * size[(a + 2) % 3];
    area += face;
    soaked += face * (hit ? hit.absorb : 1);
  });
  let absorb = soaked / area;
  const hits = rays.filter(Boolean).length;
  let escaped = 6 - hits;
  if (spread > 0) {
    let sum = 0;
    for (let i = 0; i < spread; i++) { // points spread evenly over a sphere
      const y = 1 - (2 * i + 1) / spread;
      const r = Math.sqrt(1 - y * y);
      const a = i * 2.399963229728653;
      const hit = nearest(boxes, listener, [r * Math.cos(a), y, r * Math.sin(a)], RAYS.openReach);
      if (!hit) escaped += 1;
      sum += hit?.absorb ?? 1;
    }
    absorb = (absorb * 6 + sum) / (6 + spread);
  }
  const open = escaped / (6 + spread);
  if (hits < 2 || open >= RAYS.openDry) return { hits, open, size, absorb, seconds: 0, mix: 0 };
  // Sabine: RT60 = 0.161 V / A, in steps of 0.05 s so that few reverb impulses are ever made.
  const rt60 = ((0.161 * size[0] * size[1] * size[2]) / Math.max(area * absorb, EPS)) * (1 - open);
  const seconds = Math.min(10, Math.max(0.1, Math.round(rt60 * 20) / 20));
  return { hits, open, size, absorb, seconds, mix: 0.4 * Math.max(0, 1 - absorb) * (1 - open) };
}
