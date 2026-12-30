// Mini Engine ray-traced sound: the runtime part (docs/design/ray-sound.md, sections 4 to 7, 15 and 16).
// It turns the pure model of core/audio-rays.js into a plan for each sound: how much gets through, how
// muffled it is, where it seems to come from, and the room's echo. Plain ES module, no DOM, no audio nodes.
//
// This file is the export part mini-engine.audio-rays.js. runtime/audio/import-rays.js gets it, so a page
// without rays never carries the model (core/audio-parts.js asks for this part only when a sound uses rays).

import { RAYS, RAY_QUALITY, buildRayModel, directPath, needsTrace, openingPaths, roomEstimate, slabHit, thicknessLossDb } from '../../core/audio-rays.js';

// The filter stays off above this: a sound with nothing in its way is not filtered.
const OPEN_HZ = 20000;
const MIN_HZ = 20;
// The position and the gain glide to a new plan over about this many seconds, so a sound does not jump.
const GLIDE_SECONDS = 0.15;
const SOUND_SPEED = 343; // metres per second
// Air dims the top end by one octave per this many metres, from AIR_START_M on.
const AIR_METRES_PER_OCTAVE = 40;
const AIR_START_M = 10;
// The solid loss that takes a thick wall down to the muffled cutoff, so the two agree (about 7.8 dB per octave).
const SOLID_DB_PER_OCTAVE = RAYS.thickLossDb / Math.log2(OPEN_HZ / RAYS.muffledHz);
// Flat loss (glass, panels) takes a little off the top: a gentler slope.
const FLAT_DB_PER_OCTAVE = 3 * SOLID_DB_PER_OCTAVE;
// Early reflections: the taps a quality uses, and their limits.
const TAP_COUNT = { low: 0, high: 4 };
const TAP = { minDelay: 0.001, maxDelay: 0.02, capGain: 10 ** (-10 / 20), floorGain: 10 ** (-60 / 20), total: 0.5 };
const EPS = 1e-6;
const AXES = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];

const lerp = (a, b, t) => a + (b - a) * t;
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const minus = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const len = (v) => Math.hypot(...v);
const inside = (box, p) => {
  const offset = minus(p, box.centre);
  return box.axes.every((axis, i) => Math.abs(dot(offset, axis)) <= box.half[i]);
};

/** The metres of solid material on the straight path (what thicknessLossDb charges for; glass and flat loss are left out). */
function solidMetres(model, from, to) {
  const dir = minus(to, from);
  const length = len(dir);
  let metres = 0;
  for (const box of model.boxes) {
    if (box.transmit !== undefined || box.see || inside(box, from) || inside(box, to)) continue;
    const hit = slabHit(box, from, dir, 1);
    if (hit && (hit[1] - hit[0]) * length > EPS) metres += (hit[1] - hit[0]) * length;
  }
  return metres;
}

/** The share of the top end that air keeps over a path of this many metres. */
const airOf = (metres) => 2 ** (-Math.max(0, metres - AIR_START_M) / AIR_METRES_PER_OCTAVE);

/**
 * Beaming, as a factor on the cutoff: 1 straight in front of the source, down to 1/4 (two octaves) directly
 * behind it, with a smooth cone between. Without a forward direction, no beaming.
 */
function beamOf(forward, from, to) {
  if (!forward) return 1;
  const f = len(forward);
  const d = len(minus(to, from));
  if (!(f > EPS) || !(d > EPS)) return 1;
  const cos = dot(forward, minus(to, from)) / (f * d);
  return 2 ** (-(1 - cos));
}

/** The angle at `p` between the legs to `a` and `b`, in radians (pi = straight through). */
function angleAt(p, a, b) {
  const u = minus(a, p);
  const v = minus(b, p);
  const denominator = len(u) * len(v);
  if (!(denominator > EPS)) return Math.PI / 2;
  return Math.acos(Math.min(1, Math.max(-1, dot(u, v) / denominator)));
}

/** The nearest box along a unit direction from `origin`, or null. */
function nearestWall(boxes, origin, dir) {
  let hit = null;
  for (const box of boxes) {
    const t = slabHit(box, origin, dir, hit ? hit.distance : RAYS.openReach);
    if (t) hit = { distance: t[0], absorb: box.absorb };
  }
  return hit;
}

/**
 * First-order early reflections: the walls the six axis rays from the listener hit, each seen as a mirror
 * image of the source. A tap is kept when its extra path lands 1 to 20 ms after the direct sound, and its
 * gain is (1 - absorb) of the wall times the distance ratio. Taps are capped at -10 dB, the ones below -60 dB
 * are dropped, the largest `count` are kept, and the total is held at TAP.total. The image path is not
 * checked against other objects (a rough first pass).
 */
function earlyTaps(model, source, listener, count) {
  if (count <= 0) return [];
  const around = model.boxes.filter((box) => !inside(box, listener));
  const direct = len(minus(source, listener));
  const taps = [];
  for (const dir of AXES) {
    const hit = nearestWall(around, listener, dir);
    if (!hit) continue;
    const k = dir.findIndex((v) => v !== 0);
    const plane = listener[k] + dir[k] * hit.distance;
    if ((source[k] - plane) * dir[k] > 0) continue; // the source is beyond this wall
    const image = source.slice();
    image[k] = 2 * plane - source[k];
    const path = len(minus(image, listener));
    if (!(path > EPS)) continue;
    const delay = (path - direct) / SOUND_SPEED;
    if (delay < TAP.minDelay || delay > TAP.maxDelay) continue;
    const gain = (1 - hit.absorb) * (direct / path);
    if (gain < TAP.floorGain) continue;
    taps.push({ delay, gain: Math.min(gain, TAP.capGain) });
  }
  const kept = taps.sort((a, b) => b.gain - a.gain).slice(0, count);
  const sum = kept.reduce((total, tap) => total + tap.gain, 0);
  const scale = sum > TAP.total ? TAP.total / sum : 1;
  return kept.map((tap) => ({ delay: tap.delay, gain: tap.gain * scale }));
}

/**
 * The plan of one sound at one moment, from the model: the direct path, the nearest doorway, and the room.
 * @param {object} model from buildRayModel
 * @param {number[]} source
 * @param {number[]} listener
 * @param {{openings: number, taps?: number}} quality what RAY_QUALITY says to try, plus the early taps
 * @param {{seconds: number, mix: number}} room the room's echo for this listener
 * @param {{forward?: number[]}} [opts] `forward`: the direction the source faces, if it has one (for beaming)
 * @returns {{gain: number, cutoff: number, position: number[], doorway: number, room: object, taps: Array<{delay: number, gain: number}>}}
 *   `doorway` is the share of the sound that comes through the doorway (0 when there is none).
 */
export function planSound(model, source, listener, quality, room, { forward } = {}) {
  const direct = directPath(model, source, listener);
  const [door] = openingPaths(model, source, listener, quality.openings);
  // Through the doorway goes whatever the direct path does not carry. A clear path carries it all, so no doorway.
  const share = door ? 1 - direct.gain : 0;
  const dist = len(minus(listener, source));
  // Solid material muffles hard (tilt set by the thick-wall anchor); flat loss takes a gentler slice off the top.
  const solid = thicknessLossDb(solidMetres(model, source, listener));
  const flat = Math.max(0, direct.lossDb - solid);
  const directCut = OPEN_HZ * 2 ** (-solid / SOLID_DB_PER_OCTAVE - flat / FLAT_DB_PER_OCTAVE)
    * airOf(dist) * beamOf(forward, source, listener);
  let gain = direct.gain;
  let cutoff = directCut;
  let position = source.slice();
  if (door) {
    // The doorway path is longer than the straight one, so it carries less (never more energy than the sound had).
    const weight = Math.min(1, dist / door.length);
    gain = (1 - share) * direct.gain + share * weight;
    // A sharper bend at the doorway lets less of the top end through: a right angle costs one octave.
    const bend = Math.PI - angleAt(door.point, source, listener);
    const doorCut = OPEN_HZ * 2 ** (-bend / (Math.PI / 2)) * airOf(door.length) * beamOf(forward, source, door.point);
    cutoff = (1 - share) * directCut + share * doorCut;
    position = source.map((v, i) => lerp(v, door.point[i], share));
  }
  return {
    gain,
    cutoff: Math.min(OPEN_HZ, Math.max(MIN_HZ, cutoff)),
    position,
    doorway: share,
    room,
    taps: earlyTaps(model, source, listener, quality.taps ?? 0),
  };
}

/**
 * The tracer of one scene: its model, the quality limits, and the state each sound keeps between passes.
 * Build it when the scene starts. The state of a sound is `tracer.newState()`, owned by the caller.
 * @param {object} sceneData the scene (or plain scene data)
 * @param {'low'|'high'} [quality] which RAY_QUALITY row to use
 */
export function createRayTracer(sceneData, quality = 'high') {
  const name = RAY_QUALITY[quality] ? quality : 'high';
  const q = { ...RAY_QUALITY[name], taps: TAP_COUNT[name] };
  const model = buildRayModel(sceneData);
  let roomKey = null;
  let room = null;
  // The room depends on the listener only, so one estimate serves every sound that moves with it.
  const roomFor = (listener) => {
    const key = listener.join(',');
    if (key !== roomKey) {
      roomKey = key;
      room = roomEstimate(model, listener, { spread: q.spread });
    }
    return room;
  };

  return {
    model,
    limits: { sounds: q.sounds, updatesPerSecond: q.updatesPerSecond },

    newState() {
      return { last: null, when: -Infinity, target: null, at: null, gain: 1, fx: null, fxKey: '' };
    },

    /** Whether this sound should be traced now: its shapes, source or listener changed, and it is not too soon after the last trace. */
    due(state, source, listener, time) {
      return time - state.when >= 1 / q.updatesPerSecond && needsTrace(state.last, model, source, listener);
    },

    /**
     * Traces one sound and stores the plan as its target. `opts.forward` is the direction the source faces, if known.
     * Returns true when the sound's filter, reverb or taps must change (`state.fx`), so the caller can hand the new values to its effects.
     */
    trace(state, source, listener, time, opts) {
      state.last = { key: model.key, source: source.slice(), listener: listener.slice() };
      state.when = time;
      const plan = planSound(model, source, listener, q, roomFor(listener), opts);
      state.target = plan;
      const fx = {
        cutoff: plan.cutoff < OPEN_HZ ? plan.cutoff : null,
        reverb: plan.room.seconds > 0 && plan.room.mix > 0 ? { seconds: plan.room.seconds, mix: plan.room.mix } : null,
        taps: plan.taps,
      };
      const key = JSON.stringify(fx);
      const changed = key !== state.fxKey;
      state.fxKey = key;
      state.fx = fx;
      return changed;
    },

    /**
     * Glides the sound's position and gain towards its target. `dt` is the seconds since the last glide.
     * Returns true when the position or gain moved, so the caller can place its panner and gain again.
     */
    follow(state, dt) {
      const target = state.target;
      if (!target) return false;
      if (!state.at) {
        state.at = target.position.slice();
        state.gain = target.gain;
        return true;
      }
      const k = dt > 0 ? 1 - Math.exp(-dt / GLIDE_SECONDS) : 1;
      let moved = false;
      for (let i = 0; i < 3; i++) {
        const next = lerp(state.at[i], target.position[i], k);
        if (next !== state.at[i]) moved = true;
        state.at[i] = next;
      }
      const gain = lerp(state.gain, target.gain, k);
      if (gain !== state.gain) moved = true;
      state.gain = gain;
      return moved;
    },
  };
}
