// World position, rotation and scale of every entity, from scene JSON alone (no three.js).
// Mirrored (negative) scales keep their sign, so an entity at the root gives back its own values.

import { quatFromEuler } from './math.js';

function columns(position, rotation, scale) {
  const [x, y, z, w] = quatFromEuler(rotation);
  const [sx, sy, sz] = scale;
  return [
    (1 - 2 * (y * y + z * z)) * sx, 2 * (x * y + w * z) * sx, 2 * (x * z - w * y) * sx,
    2 * (x * y - w * z) * sy, (1 - 2 * (x * x + z * z)) * sy, 2 * (y * z + w * x) * sy,
    2 * (x * z + w * y) * sz, 2 * (y * z - w * x) * sz, (1 - 2 * (x * x + y * y)) * sz,
    position[0], position[1], position[2],
  ];
}

function multiply(a, b) {
  const out = new Array(12);
  for (let c = 0; c < 4; c += 1) {
    for (let r = 0; r < 3; r += 1) {
      out[c * 3 + r] = a[r] * b[c * 3] + a[3 + r] * b[c * 3 + 1] + a[6 + r] * b[c * 3 + 2] + (c === 3 ? a[9 + r] : 0);
    }
  }
  return out;
}

function multiplyQuat(a, b) {
  return [
    a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
    a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
    a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
    a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2],
  ];
}

// Rotation of three axes, made square first: a turned child of a stretched parent is skewed.
function quatFromAxes(x, y) {
  const norm = (v) => { const l = Math.hypot(v[0], v[1], v[2]); return [v[0] / l, v[1] / l, v[2] / l]; };
  const a = norm(x);
  const d = a[0] * y[0] + a[1] * y[1] + a[2] * y[2];
  const b = norm([y[0] - a[0] * d, y[1] - a[1] * d, y[2] - a[2] * d]);
  const c = [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const trace = a[0] + b[1] + c[2];
  let q;
  if (trace > 0) {
    const s = 0.5 / Math.sqrt(trace + 1);
    q = [(b[2] - c[1]) * s, (c[0] - a[2]) * s, (a[1] - b[0]) * s, 0.25 / s];
  } else if (a[0] > b[1] && a[0] > c[2]) {
    const s = 2 * Math.sqrt(1 + a[0] - b[1] - c[2]);
    q = [0.25 * s, (b[0] + a[1]) / s, (c[0] + a[2]) / s, (b[2] - c[1]) / s];
  } else if (b[1] > c[2]) {
    const s = 2 * Math.sqrt(1 + b[1] - a[0] - c[2]);
    q = [(b[0] + a[1]) / s, 0.25 * s, (c[1] + b[2]) / s, (c[0] - a[2]) / s];
  } else {
    const s = 2 * Math.sqrt(1 + c[2] - a[0] - b[1]);
    q = [(c[0] + a[2]) / s, (c[1] + b[2]) / s, 0.25 * s, (a[1] - b[0]) / s];
  }
  return q;
}

/** Map of entity id -> { position: [3], quaternion: [4], scale: [3] } in world space. */
export function worldTransforms(entities) {
  const byId = new Map(entities.map((entity) => [entity.id, entity]));
  const done = new Map();
  const place = (entity, parent) => {
    const t = entity.transform ?? {};
    const position = t.position ?? [0, 0, 0];
    const rotation = t.rotation ?? [0, 0, 0];
    const scale = t.scale ?? [1, 1, 1];
    const own = { matrix: columns(position, rotation, scale), position: [...position], quaternion: quatFromEuler(rotation), scale: [...scale], sign: scale.map((s) => (s < 0 ? -1 : 1)), turn: quatFromEuler(rotation) };
    if (!parent) return own;
    const m = multiply(parent.matrix, own.matrix);
    own.matrix = m;
    own.position = [m[9], m[10], m[11]];
    own.sign = own.sign.map((s, i) => s * parent.sign[i]);
    own.turn = multiplyQuat(parent.turn, own.turn);
    const lengths = [0, 3, 6].map((c) => Math.hypot(m[c], m[c + 1], m[c + 2]));
    own.scale = lengths.map((l, i) => l * own.sign[i]);
    own.quaternion = lengths[0] > 1e-9 && lengths[1] > 1e-9
      ? quatFromAxes(m.slice(0, 3).map((v) => v * own.sign[0]), m.slice(3, 6).map((v) => v * own.sign[1]))
      : own.turn;
    return own;
  };
  for (const entity of entities) {
    // Up to the first parent that is placed already, then back down. No recursion: files can be deep.
    const chain = [];
    const inChain = new Set(); // stops a parent loop in a broken file
    let at = entity;
    while (at && !done.has(at.id) && !inChain.has(at.id)) {
      chain.push(at);
      inChain.add(at.id);
      at = at.parent ? byId.get(at.parent) : null;
    }
    let parent = at ? done.get(at.id) : null;
    for (let i = chain.length - 1; i >= 0; i -= 1) {
      parent = place(chain[i], parent);
      done.set(chain[i].id, parent);
    }
  }
  return done;
}
