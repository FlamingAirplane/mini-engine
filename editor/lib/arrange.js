// Arranging several objects in the editor: the plain words, the checks and the undoable commands
// each button runs. The rules themselves are core's (the planners in core/geometry.js and the
// entity.align / entity.distribute commands); this file only reads the scene and plans, so the
// panels stay free of logic. measureObjects only reads: nothing to undo.

import { resolveSelection, measureObjects } from '../../core/geometry.js';
import { tidy } from './dom.js';

/** The axis lists the Details choices show, in plain words. */
export const ALIGN_AXES = [['x', 'Left and right (X)'], ['y', 'Up and down (Y)'], ['z', 'Near and far (Z)']];
export const ALIGN_EDGES = [['centre', 'By the middle'], ['min', 'By the low edge'], ['max', 'By the high edge']];
export const DISTRIBUTE_AXES = [['x', 'Left and right (X)'], ['y', 'Up and down (Y)'], ['z', 'Near and far (Z)']];
export const DISTRIBUTE_SPACINGS = [['centres', 'Same step between their middles'], ['gaps', 'Same empty space between them']];

const EDGE_WORDS = { centre: 'by the middle', min: 'by the low edge', max: 'by the high edge' };
const SPACING_WORDS = { centres: 'the same step between their middles', gaps: 'the same empty space between them' };
const METRES = (n) => `${tidy(n, 2)} m`;

/** Adds or removes one object from the picked set, in place. */
export function togglePick(picked, id) {
  if (picked.has(id)) picked.delete(id);
  else picked.add(id);
}

/**
 * Lining up the picked objects along one axis. A pick inside another pick is dropped first
 * (as core drops it), so the count is of whole objects; two are the least it can work with.
 */
export function alignPlan(scene, ids, { axis, edge = 'centre', reference = 'selection' }) {
  const roots = resolveSelection(scene, ids ?? []);
  if (roots.length < 2) return { problem: 'Pick at least two objects that are not inside one another.' };
  return {
    command: { type: 'entity.align', ids: [...ids], axis, edge, reference },
    message: `Lined up ${roots.length} objects ${EDGE_WORDS[edge] ?? 'by the middle'} along ${String(axis).toUpperCase()}.`,
  };
}

/** Spacing the picked objects evenly along one axis; the first and last stay where they are. */
export function distributePlan(scene, ids, { axis, spacing = 'centres' }) {
  const roots = resolveSelection(scene, ids ?? []);
  if (roots.length < 3) return { problem: 'Space evenly needs at least three objects that are not inside one another.' };
  return {
    command: { type: 'entity.distribute', ids: [...ids], axis, spacing },
    message: `Spaced ${roots.length} objects evenly along ${String(axis).toUpperCase()}, ${SPACING_WORDS[spacing] ?? 'the same step between their middles'}.`,
  };
}

/**
 * Measuring in plain words: one object's size, or the distance between two. More than two, or
 * none, has nothing to say yet (core measures two; more is a list of sizes nobody asked for).
 */
export function measureWords(scene, ids) {
  const list = ids ?? [];
  if (list.length === 0 || list.length > 2) return null;
  const result = measureObjects(scene, list);
  if (list.length === 1) {
    const [o] = result.objects;
    return `${o.name} is ${METRES(o.size[0])} wide, ${METRES(o.size[1])} tall and ${METRES(o.size[2])} deep.`;
  }
  const [p, q] = result.objects;
  const [gx, gy, gz] = result.gap;
  const widest = Math.max(gx, gy, gz);
  const space = widest > 0 ? `, ${METRES(widest)} of empty space between them along ${'XYZ'[result.gap.indexOf(widest)]}` : ', and they touch or overlap';
  return `From ${p.name} to ${q.name}: ${METRES(result.distance)} between their middles${space}.`;
}
