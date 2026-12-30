// Smooth changes (tween) for typed scripts: the pure parts. The World keeps the running list
// (world.js); this file only has the curves and the blending, so it is easy to test by itself.
// See docs/design/tween.md.

/** Easing curves: each takes progress 0..1 and gives 0..1. */
export const EASES = Object.freeze({
  'in out': (t) => t * t * (3 - 2 * t),
  in: (t) => t * t * t,
  out: (t) => 1 - (1 - t) ** 3,
  linear: (t) => t,
});

/** The fields a tween can change, in the words that scripts use. */
export const TWEEN_FIELDS = Object.freeze(['position', 'rotation', 'scale', 'color', 'opacity']);

/** Progress from 0 to 1 of a tween that has run `elapsed` seconds, after `delay` seconds of waiting. */
export function progressAt(elapsed, delay, seconds) {
  if (seconds <= 0) return elapsed >= delay ? 1 : 0;
  const t = (elapsed - delay) / seconds;
  return t <= 0 ? 0 : t >= 1 ? 1 : t;
}

/** Blends two [x, y, z] vectors. `k` is the eased progress. */
export function lerpVector(from, to, k) {
  return [from[0] + (to[0] - from[0]) * k, from[1] + (to[1] - from[1]) * k, from[2] + (to[2] - from[2]) * k];
}

/** Blends two numbers (opacity from 0 to 1). `k` is the eased progress. */
export function lerpNumber(from, to, k) {
  return from + (to - from) * k;
}

/** Blends two '#rrggbb' colours in sRGB, the way they are written. Returns '#rrggbb'. */
export function lerpColour(from, to, k) {
  const a = hexParts(from);
  const b = hexParts(to);
  const parts = a.map((value, i) => Math.round(value + (b[i] - value) * k));
  return `#${parts.map((value) => value.toString(16).padStart(2, '0')).join('')}`;
}

function hexParts(hex) {
  const text = String(hex);
  return [1, 3, 5].map((i) => Number.parseInt(text.slice(i, i + 2), 16));
}
