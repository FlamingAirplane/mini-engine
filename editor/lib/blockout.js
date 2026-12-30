// Block-out walls in the editor: the plain words, the checks and the command each button runs.
// The rules themselves are core's (core/blockout-format.js and the components.blockout leaves of
// entity.set); this file only reads the component and plans, so the panels stay free of logic.

import { BLOCKOUT_DEFAULTS, BLOCKOUT_LIMITS } from '../../core/index.js';
import { tidy } from './dom.js';

/** The wall the Add tray makes: room-sized, free of holes, one copy. */
export const WALL_DEFAULTS = Object.freeze({ width: 4, height: 2.6, depth: 0.2 });

/** The holes the two buttons cut, in metres from the bottom-left corner of the front face. */
export const HOLE_KINDS = Object.freeze({
  door: Object.freeze({ width: 1, height: 2.1, y: 0 }),
  window: Object.freeze({ width: 1.2, height: 1, y: 1 }),
});

/** The block-out component with its defaults filled, as the panels read it. */
export function blockoutOf(blockout) {
  return {
    width: blockout?.width ?? BLOCKOUT_DEFAULTS.width,
    height: blockout?.height ?? BLOCKOUT_DEFAULTS.height,
    depth: blockout?.depth ?? BLOCKOUT_DEFAULTS.depth,
    holes: Array.isArray(blockout?.holes) ? blockout.holes : [],
    repeat: blockout?.repeat ?? null,
  };
}

/** 'none', 'row' or 'ring'. */
export function repeatKindOf(blockout) {
  const repeat = blockout?.repeat;
  if (!repeat) return 'none';
  return repeat.row ? 'row' : 'ring';
}

/** Holes block each other when they overlap or touch, exactly as core refuses them. */
const EPS = 1e-9;
const holesTouch = (a, b) => a.x <= b.x + b.width + EPS && b.x <= a.x + a.width + EPS
  && a.y <= b.y + b.height + EPS && b.y <= a.y + a.height + EPS;

/** One hole change: the whole `holes` list for entity.set, or a plain reason not to. */
export function holesChange(blockout, args = {}) {
  const spec = blockoutOf(blockout);
  if (args.key === 'hole-add') {
    const kind = HOLE_KINDS[args.value];
    if (!kind) return { problem: 'That is not a kind of hole.' };
    if (spec.holes.length >= BLOCKOUT_LIMITS.holes) return { problem: `The wall already has ${BLOCKOUT_LIMITS.holes} holes; that is the limit.` };
    const hole = { x: 0, y: kind.y, width: kind.width, height: kind.height };
    // Scan from the left in 10 cm steps for the first place the hole fits without touching another.
    for (let x = 0; x + hole.width <= spec.width + EPS; x = Math.round((x + 0.1) * 10) / 10) {
      const at = { ...hole, x };
      if (spec.holes.some((other) => holesTouch(at, other))) continue;
      return { value: [...spec.holes, at], message: `Cut a ${args.value} hole in the wall.` };
    }
    return { problem: `No room left for a ${args.value} hole on this wall. Make it wider, or move or fill a hole.` };
  }
  if (args.key === 'hole-remove') {
    if (!spec.holes[args.value]) return { problem: 'That hole is not on this wall.' };
    return {
      value: spec.holes.filter((_, i) => i !== args.value),
      message: `Filled hole ${args.value + 1} back in.`,
    };
  }
  if (args.key === 'hole') {
    const hole = spec.holes[args.index];
    if (!hole) return { problem: 'That hole is not on this wall.' };
    const words = { x: 'place from the left', y: 'height from the floor', width: 'width', height: 'height' };
    const value = Number(args.value);
    if (!Number.isFinite(value)) return { problem: `The ${words[args.field] ?? 'value'} of a hole is a number of metres.` };
    return {
      value: spec.holes.map((h, i) => (i === args.index ? { ...h, [args.field]: value } : h)),
      message: `Changed hole ${args.index + 1}.`,
    };
  }
  return null;
}

/** One repeat change: the whole `repeat` value for entity.set, or a plain reason not to. */
export function repeatChange(blockout, args = {}) {
  const kind = repeatKindOf(blockout);
  const row = kind === 'row' ? blockout.repeat.row : null;
  const ring = kind === 'ring' ? blockout.repeat.ring : null;
  if (args.key === 'repeat') {
    // A row starts as a fence of touching walls; a ring as a small round room.
    if (args.value === 'row') {
      const spacing = Math.round((blockoutOf(blockout).width + 0.4) * 10) / 10;
      return { value: { row: { count: 3, spacing } }, message: `The wall is now a row of copies, ${tidy(spacing, 2)} m apart from middle to middle.` };
    }
    if (args.value === 'ring') return { value: { ring: { count: 6, radius: 3 } }, message: 'The wall is now a ring of 6 copies around the middle.' };
    if (args.value === null || args.value === '' || args.value === 'none') return { value: null, message: 'The wall is one copy again.' };
    return { problem: 'A wall repeats as a row or a ring.' };
  }
  if (args.key === 'count' || args.key === 'spacing' || args.key === 'radius') {
    if (kind === 'none') return { problem: 'Choose a row or a ring first; then the copies can be told apart.' };
    if (args.key === 'spacing' && kind !== 'row') return { problem: 'The step between copies belongs to a row. Choose a row first.' };
    if (args.key === 'radius' && kind !== 'ring') return { problem: 'The radius belongs to a ring. Choose a ring first.' };
    const value = Number(args.value);
    if (args.key === 'count') {
      const count = value;
      if (!Number.isInteger(count) || count < 1 || count > BLOCKOUT_LIMITS.copies) {
        return { problem: `The number of copies is a whole number from 1 to ${BLOCKOUT_LIMITS.copies}.` };
      }
      return { value: kind === 'row' ? { row: { ...row, count } } : { ring: { ...ring, count } }, message: `${count} copies now.` };
    }
    const [lo, hi] = args.key === 'spacing' ? BLOCKOUT_LIMITS.spacing : BLOCKOUT_LIMITS.radius;
    if (!(value >= lo && value <= hi)) {
      return { problem: args.key === 'spacing'
        ? `The step between copies is ${lo} to ${hi} m, from one middle to the next.`
        : `The copies stand ${lo} to ${hi} m from the middle of the ring.` };
    }
    return {
      value: args.key === 'spacing' ? { row: { ...row, spacing: value } } : { ring: { ...ring, radius: value } },
      message: args.key === 'spacing' ? `The copies are ${tidy(value, 2)} m apart, from one middle to the next.` : `The copies stand ${tidy(value, 2)} m from the middle of the ring.`,
    };
  }
  return null;
}

/**
 * One blockout.set from Details: the holes list or the repeat, as one entity.set of the whole
 * leaf, or a plain reason nothing changed. Core checks the rest (a hole that ends up outside
 * the wall, or two holes touching, is refused with its own words).
 */
export function blockoutChange(entity, args = {}) {
  const blockout = entity?.components?.blockout;
  if (!blockout) return { problem: 'This object is not a block-out wall.' };
  const isHoles = args.key === 'hole-add' || args.key === 'hole' || args.key === 'hole-remove';
  const plan = isHoles ? holesChange(blockout, args) : repeatChange(blockout, args);
  if (!plan) return { problem: 'That is not something a block-out wall does.' };
  if (plan.problem) return { problem: plan.problem };
  return {
    command: { type: 'entity.set', id: entity.id, path: isHoles ? 'components.blockout.holes' : 'components.blockout.repeat', value: plan.value },
    message: plan.message,
  };
}
