// Look inside while playing: the parts the editor shows. The game (runtime/player.js) does the work:
// the collision wireframe, slow motion and the object list. This file only checks and words them.

export const SLOW_MOTION_MIN = 0.05;
export const SLOW_MOTION_MAX = 1;

/** A slow-motion value from the slider: a number from 0.05 to 1. Anything else is normal speed. */
export function slowMotionValue(value) {
  if (value === null || value === undefined || value === '') return SLOW_MOTION_MAX;
  const number = Number(value);
  if (!Number.isFinite(number)) return SLOW_MOTION_MAX;
  return Math.min(SLOW_MOTION_MAX, Math.max(SLOW_MOTION_MIN, number));
}

/** The words beside the slider, such as "50% speed". */
export function slowMotionLabel(value) {
  return `${Math.round(slowMotionValue(value) * 100)}% speed`;
}

// Two decimals is enough to read a position; +0 turns -0 into 0.
const rounded = (number) => String(Math.round(number * 100) / 100 + 0);

/** One row per live object from player.inspectEntities(): its name and where it is. Bad rows are skipped. */
export function inspectRows(entities) {
  if (!Array.isArray(entities)) return [];
  const rows = [];
  for (const entity of entities) {
    if (!entity || typeof entity !== 'object' || entity.id === null || entity.id === undefined) continue;
    const at = entity.position;
    const placed = Array.isArray(at) && at.length === 3 && at.every((n) => Number.isFinite(n));
    rows.push({
      id: String(entity.id),
      name: String(entity.name ?? entity.id),
      position: placed ? `${rounded(at[0])}, ${rounded(at[1])}, ${rounded(at[2])}` : 'no position',
    });
  }
  return rows;
}

/** The slow motion the game should use after Look inside changes: normal speed once it is off. */
export function slowMotionAfterLook(on, current) {
  return on ? slowMotionValue(current) : SLOW_MOTION_MAX;
}

/** What the slider and its words show for a value: the slider's text value and the label. */
export function slowMotionView(value) {
  const applied = slowMotionValue(value);
  return { value: String(applied), label: slowMotionLabel(applied) };
}
