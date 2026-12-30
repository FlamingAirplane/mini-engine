// The numbers behind the basic visual effects (docs/design/particles.md). Plain data and sums, no three.js.
// Distances are metres and times seconds, at Size 1 and Speed 1.

/**
 * count: particles at Amount 1. life: how long one lives. area: half the box it comes from (sized with the
 * object). rise: speed along the object's up. spread: sideways speed. radial: speed in every direction.
 * gravity: pull towards the ground (negative: floats up). wobble: how far it sways. size: [born, dying].
 * tall: height divided by width. glow: adds light instead of covering. down: rain speed, straight down.
 */
export const EFFECTS = Object.freeze({
  fire: { count: 60, life: 1, area: [0.2, 0.03, 0.2], rise: 0.9, spread: 0.12, radial: 0, gravity: -0.5, wobble: 0.05, size: [0.38, 0.08], tall: 1.25, glow: true, opacity: 0.8, colors: ['#ffc34d', '#ff3300'], down: 0 },
  smoke: { count: 40, life: 4, area: [0.15, 0.05, 0.15], rise: 0.55, spread: 0.2, radial: 0, gravity: -0.02, wobble: 0.15, size: [0.3, 1.2], tall: 1, glow: false, opacity: 0.35, colors: ['#55565a', '#a6a8ad'], down: 0 },
  sparks: { count: 50, life: 0.9, area: [0.03, 0.03, 0.03], rise: 2.4, spread: 1.4, radial: 0, gravity: 6, wobble: 0, size: [0.06, 0.02], tall: 1, glow: true, opacity: 1, colors: ['#fff0b0', '#ff7a1a'], down: 0 },
  rain: { count: 400, life: 0.75, area: [3, 0.3, 3], rise: 0, spread: 0, radial: 0, gravity: 0, wobble: 0, size: [0.018, 0.018], tall: 18, glow: false, opacity: 0.55, colors: ['#b8cdea', '#b8cdea'], down: 8 },
  dust: { count: 80, life: 8, area: [1.5, 1, 1.5], rise: 0.02, spread: 0.06, radial: 0, gravity: 0, wobble: 0.2, size: [0.025, 0.025], tall: 1, glow: true, opacity: 0.55, colors: ['#fff0c8', '#fff0c8'], down: 0 },
  steam: { count: 30, life: 2, area: [0.08, 0.02, 0.08], rise: 0.6, spread: 0.12, radial: 0, gravity: -0.1, wobble: 0.08, size: [0.1, 0.45], tall: 1, glow: false, opacity: 0.32, colors: ['#e6ecf0', '#ffffff'], down: 0 },
  burst: { count: 60, life: 1.2, area: [0.05, 0.05, 0.05], rise: 0, spread: 0, radial: 3, gravity: 4, wobble: 0, size: [0.13, 0.03], tall: 1, glow: true, opacity: 1, colors: ['#ffe27a', '#ff4d6d'], down: 0 },
});

/** Most particles of one emitter. */
export const EMITTER_MAX = 800;
/** Most particles of one scene, and the share of its own count an emitter gets, by quality level. */
export const SCENE_MAX = Object.freeze({ high: 3000, medium: 1500, low: 1500 });
export const QUALITY_SHARE = Object.freeze({ high: 1, medium: 0.7, low: 0.4 });
/** The tallest one particle may be drawn, as a share of the screen's height. Big soft ones cost by area. */
export const SCREEN_CAP = Object.freeze({ high: 0.25, medium: 0.2, low: 0.15 });

/** The particles one emitter asks for at Amount `amount`, before quality. */
export function wantedCount(effect, amount = 1) {
  return Math.min(EMITTER_MAX, Math.max(1, Math.round(EFFECTS[effect].count * amount)));
}

/** How many each emitter draws: quality thins all alike, and so does the limit of the whole scene. */
export function drawnCounts(wanted, level = 'high') {
  const share = QUALITY_SHARE[level] ?? 1;
  const thinned = wanted.map((n) => n * share);
  const total = thinned.reduce((sum, n) => sum + n, 0);
  const fit = Math.min(1, (SCENE_MAX[level] ?? SCENE_MAX.high) / (total || 1));
  return thinned.map((n) => Math.max(1, Math.floor(n * fit)));
}

/** How far from the object a particle can get, in metres, for the culling bounds. `scale` is the object's. */
export function reachOf(effect, size, scale) {
  const e = EFFECTS[effect];
  const t = e.life;
  const travel = (Math.abs(e.rise) + e.spread + e.radial + e.down) * t + 0.5 * Math.abs(e.gravity) * t * t + e.wobble;
  return Math.hypot(...e.area.map((half, i) => half * Math.abs(scale[i]))) + travel + Math.max(...e.size) * size * e.tall;
}
