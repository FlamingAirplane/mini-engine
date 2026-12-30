// Mini Engine core: block-out scene format (components.blockout): checks and defaults only.
// The geometry and solid boxes are in core/block-out.js (buildBlockOut). Zero dependencies.
// Contract: docs/CORE_API.md ("Block-outs").
//
// Frame (metres, the block-out's own frame): x in [-width/2, width/2], y in [0, height],
// z in [-depth/2, depth/2]. The pivot is the bottom centre. Holes are measured from the
// bottom-left corner of the front face, and must lie fully inside it.

export const BLOCKOUT_DEFAULTS = Object.freeze({
  width: 1,
  height: 1,
  depth: 0.2,
});

export const BLOCKOUT_LIMITS = Object.freeze({
  size: Object.freeze([0.05, 200]),
  depth: Object.freeze([0.05, 50]),
  holes: 12,
  copies: 64,
  spacing: Object.freeze([0.05, 200]),
  radius: Object.freeze([0.05, 200]),
});

export const BLOCKOUT_REPEAT_KINDS = Object.freeze(['row', 'ring']);

import { buildBlockOut, BlockOutError } from './block-out.js';

const EPS = 1e-9;

function isNum(v) {
  return typeof v === 'number' && Number.isFinite(v);
}

function inRange(v, [lo, hi]) {
  return isNum(v) && v >= lo && v <= hi;
}

function show(v) {
  if (v === undefined) return 'undefined';
  try {
    return JSON.stringify(v) ?? String(v);
  } catch {
    return String(v);
  }
}

function isObj(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

function holeOverlapsOrTouches(a, b) {
  return a.x <= b.x + b.width + EPS && b.x <= a.x + a.width + EPS
    && a.y <= b.y + b.height + EPS && b.y <= a.y + a.height + EPS;
}

// Same rounding as core/block-out.js, so the checks here and the builder agree on every edge.
const round = (v) => Math.round(v * 1e6) / 1e6;

function validateHoles(spec, errors) {
  if (!Array.isArray(spec.holes)) {
    errors.push({ path: 'holes', message: `must be an array of holes, got ${show(spec.holes)}` });
    return;
  }
  if (spec.holes.length > BLOCKOUT_LIMITS.holes) {
    errors.push({ path: 'holes', message: `has ${spec.holes.length} holes; the limit is ${BLOCKOUT_LIMITS.holes}` });
    return; // stop here: checking every pair of a huge list is wasted work
  }
  const W = round(spec.width);
  const H = round(spec.height);
  const valid = [];
  spec.holes.forEach((h, i) => {
    const p = `holes[${i}]`;
    if (!isObj(h)) {
      errors.push({ path: p, message: `must be an object {x, y, width, height}, got ${show(h)}` });
      return;
    }
    for (const k of ['x', 'y', 'width', 'height']) {
      if (!isNum(h[k])) errors.push({ path: `${p}.${k}`, message: `must be a finite number in metres, got ${show(h[k])}` });
    }
    if (!isNum(h.x) || !isNum(h.y) || !isNum(h.width) || !isNum(h.height)) return;
    // Raw checks first, as the builder does: a negative edge is refused before rounding.
    if (h.width <= 0) errors.push({ path: `${p}.width`, message: `must be greater than 0, got ${h.width}` });
    if (h.height <= 0) errors.push({ path: `${p}.height`, message: `must be greater than 0, got ${h.height}` });
    if (h.x < 0 || h.y < 0) errors.push({ path: p, message: `x and y must be 0 or more, got ${show({ x: h.x, y: h.y })}` });
    if (h.width <= 0 || h.height <= 0 || h.x < 0 || h.y < 0) return;
    // Round the far edges, then take the size as their difference (as the builder does).
    const x0 = round(h.x); const y0 = round(h.y);
    const hole = { x: x0, y: y0, width: round(h.x + h.width) - x0, height: round(h.y + h.height) - y0 };
    if (!(hole.width > 0 && hole.height > 0)) {
      errors.push({ path: p, message: `is too small to measure at 1e-6 m precision` });
      return;
    }
    if (hole.x + hole.width > W + EPS || hole.y + hole.height > H + EPS) {
      errors.push({ path: p, message: `must lie fully inside the front face (0..${W} by 0..${H} m)` });
      return;
    }
    valid.push([i, hole]);
  });
  for (let a = 0; a < valid.length; a++) {
    for (let b = a + 1; b < valid.length; b++) {
      if (holeOverlapsOrTouches(valid[a][1], valid[b][1])) {
        errors.push({ path: `holes[${valid[b][0]}]`, message: `overlaps or touches holes[${valid[a][0]}]; holes must be apart` });
      }
    }
  }
}

function validateRepeat(repeat, errors) {
  if (repeat === null || repeat === undefined) return;
  if (!isObj(repeat)) {
    errors.push({ path: 'repeat', message: `must be null or an object {row} or {ring}, got ${show(repeat)}` });
    return;
  }
  const kinds = Object.keys(repeat);
  const unknown = kinds.filter((k) => !BLOCKOUT_REPEAT_KINDS.includes(k));
  if (unknown.length > 0 || kinds.length !== 1) {
    errors.push({ path: 'repeat', message: `needs exactly one of ${BLOCKOUT_REPEAT_KINDS.join(' or ')}, got ${show(kinds)}` });
    return;
  }
  const kind = kinds[0];
  const r = repeat[kind];
  if (!isObj(r)) {
    errors.push({ path: `repeat.${kind}`, message: `must be an object, got ${show(r)}` });
    return;
  }
  const allowed = kind === 'row' ? ['count', 'spacing'] : ['count', 'radius'];
  for (const k of Object.keys(r)) {
    if (!allowed.includes(k)) errors.push({ path: `repeat.${kind}.${k}`, message: `is not a field of ${kind}; use ${allowed.join(' and ')}` });
  }
  if (!Number.isInteger(r.count) || r.count < 1 || r.count > BLOCKOUT_LIMITS.copies) {
    errors.push({ path: `repeat.${kind}.count`, message: `must be a whole number from 1 to ${BLOCKOUT_LIMITS.copies}, got ${show(r.count)}` });
  }
  if (kind === 'row') {
    if (!inRange(r.spacing, BLOCKOUT_LIMITS.spacing)) {
      errors.push({ path: 'repeat.row.spacing', message: `must be a number of metres from ${BLOCKOUT_LIMITS.spacing[0]} to ${BLOCKOUT_LIMITS.spacing[1]}, got ${show(r.spacing)}` });
    }
  } else if (!inRange(r.radius, BLOCKOUT_LIMITS.radius)) {
    errors.push({ path: 'repeat.ring.radius', message: `must be a number of metres from ${BLOCKOUT_LIMITS.radius[0]} to ${BLOCKOUT_LIMITS.radius[1]}, got ${show(r.radius)}` });
  }
}

/**
 * Check a block-out spec. Returns an array of { path, message } (empty when valid).
 * Paths are relative to the component ('width', 'holes[0]', 'repeat.row.count').
 */
export function validateBlockout(spec) {
  const errors = [];
  if (!isObj(spec)) return [{ path: '', message: `must be an object, got ${show(spec)}` }];
  for (const k of ['width', 'height']) {
    if (spec[k] !== undefined && !inRange(spec[k], BLOCKOUT_LIMITS.size)) {
      errors.push({ path: k, message: `must be a number of metres from ${BLOCKOUT_LIMITS.size[0]} to ${BLOCKOUT_LIMITS.size[1]}, got ${show(spec[k])}` });
    }
  }
  if (spec.depth !== undefined && !inRange(spec.depth, BLOCKOUT_LIMITS.depth)) {
    errors.push({ path: 'depth', message: `must be a number of metres from ${BLOCKOUT_LIMITS.depth[0]} to ${BLOCKOUT_LIMITS.depth[1]}, got ${show(spec.depth)}` });
  }
  // Hole checks need a valid face; skip them when width or height is already refused.
  if (!errors.some((e) => e.path === 'width' || e.path === 'height')) {
    validateHoles({
      width: spec.width ?? BLOCKOUT_DEFAULTS.width,
      height: spec.height ?? BLOCKOUT_DEFAULTS.height,
      holes: spec.holes ?? [],
    }, errors);
  }
  validateRepeat(spec.repeat, errors);
  // Final word: the builder's own refusals (whole-face hole, touching holes, copy limits).
  // Run only when everything above passed, so the messages do not repeat.
  if (errors.length === 0) {
    try {
      buildBlockOut({
        width: spec.width ?? BLOCKOUT_DEFAULTS.width,
        height: spec.height ?? BLOCKOUT_DEFAULTS.height,
        depth: spec.depth ?? BLOCKOUT_DEFAULTS.depth,
        holes: spec.holes ?? [],
        repeat: spec.repeat ?? null,
      });
    } catch (err) {
      if (!(err instanceof BlockOutError)) throw err;
      errors.push({ path: '', message: err.message });
    }
  }
  return errors;
}

/** Fill defaults and drop empty optional fields: holes [] and repeat null are omitted. */
export function normalizeBlockout(spec) {
  const out = {
    width: spec.width ?? BLOCKOUT_DEFAULTS.width,
    height: spec.height ?? BLOCKOUT_DEFAULTS.height,
    depth: spec.depth ?? BLOCKOUT_DEFAULTS.depth,
  };
  if (Array.isArray(spec.holes) && spec.holes.length > 0) {
    out.holes = spec.holes.map((h) => ({ x: h.x, y: h.y, width: h.width, height: h.height }));
  }
  if (spec.repeat) {
    if (spec.repeat.row) {
      out.repeat = { row: { count: spec.repeat.row.count, spacing: spec.repeat.row.spacing } };
    } else {
      out.repeat = { ring: { count: spec.repeat.ring.count, radius: spec.repeat.ring.radius } };
    }
  }
  return out;
}
