// Splits a list of parts into compact groups, so that the camera can skip whole groups
// that are out of view. Runs only when batches are built, never per frame.

/**
 * @param {Array<{elements: number[]}>} parts parts with a world matrix
 * @param {(part) => number} weight
 * @param {number} limit largest total weight of one group (a single heavy part may exceed it)
 * @returns {Array<Array>} groups
 */
export function splitSpatially(parts, weight, limit) {
  const out = [];
  const stack = [parts.slice()];
  while (stack.length) {
    const list = stack.pop();
    let total = 0;
    for (const part of list) total += weight(part);
    if (total <= limit || list.length < 2) {
      out.push(list);
      continue;
    }
    let axis = 12;
    let widest = -1;
    for (let a = 12; a <= 14; a++) {
      let min = Infinity;
      let max = -Infinity;
      for (const part of list) {
        const v = part.elements[a];
        if (v < min) min = v;
        if (v > max) max = v;
      }
      if (max - min > widest) {
        widest = max - min;
        axis = a;
      }
    }
    list.sort((p, q) => p.elements[axis] - q.elements[axis]);
    // Cut so that both sides fill whole groups: 5 groups become 2 and 3, not 2.5 each.
    const groups = Math.ceil(total / limit);
    const cut = Math.min(list.length - 1, Math.max(1, Math.ceil(list.length * Math.floor(groups / 2) / groups)));
    stack.push(list.slice(cut), list.slice(0, cut));
  }
  return out;
}

/**
 * Can this world matrix be drawn by an instanced batch? Mirrored objects need the other
 * winding order, and sheared ones would get wrong shading, so both are drawn on their own.
 */
export function isBatchableMatrix(e) {
  const l0 = e[0] * e[0] + e[1] * e[1] + e[2] * e[2];
  const l1 = e[4] * e[4] + e[5] * e[5] + e[6] * e[6];
  const l2 = e[8] * e[8] + e[9] * e[9] + e[10] * e[10];
  const d01 = e[0] * e[4] + e[1] * e[5] + e[2] * e[6];
  const d02 = e[0] * e[8] + e[1] * e[9] + e[2] * e[10];
  const d12 = e[4] * e[8] + e[5] * e[9] + e[6] * e[10];
  if (d01 * d01 > 1e-6 * l0 * l1 || d02 * d02 > 1e-6 * l0 * l2 || d12 * d12 > 1e-6 * l1 * l2) return false;
  const det = e[0] * (e[5] * e[10] - e[6] * e[9])
    - e[4] * (e[1] * e[10] - e[2] * e[9])
    + e[8] * (e[1] * e[6] - e[2] * e[5]);
  return det > 0;
}
