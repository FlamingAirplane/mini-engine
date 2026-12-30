// First-person walking of the exported game, in the editor: what the author types becomes a scene change or is refused.
// The runtime defaults (speed 3 m/s, eyes 1.6 m) are in runtime/player.js; this file only reads and checks them.

export const WALK_PATHS = Object.freeze({ enabled: 'settings.walk.enabled', speed: 'settings.walk.speed', eye: 'settings.walk.eye' });
export const WALK_DEFAULTS = Object.freeze({ enabled: false, speed: 3, eye: 1.6 });
// The same limits core/schema.js checks: metres per second, and metres of eye height.
export const WALK_LIMITS = Object.freeze({ speed: [0.5, 10], eye: [0.5, 2.5] });

/** The walking settings of a scene as the panel shows them, with the defaults where the scene is silent. */
export function walkOf(settings) {
  const walk = settings?.walk ?? {};
  return {
    enabled: walk.enabled === true,
    speed: typeof walk.speed === 'number' ? walk.speed : WALK_DEFAULTS.speed,
    eye: typeof walk.eye === 'number' ? walk.eye : WALK_DEFAULTS.eye,
  };
}

/** True when the scene turns walking on, so the export must carry the walking part. */
export function walkNeeded(scene) {
  return scene?.settings?.walk?.enabled === true;
}

/**
 * One key of settings.walk becomes one scene change, or null when refused.
 * null (or blank for a number) means "take it out", so the scene keeps only what differs from the default.
 */
export function walkChange(key, value) {
  if (!Object.hasOwn(WALK_PATHS, key)) return null;
  const path = WALK_PATHS[key];
  if (value === null) return { path, value: null };
  if (key === 'enabled') return typeof value === 'boolean' ? { path, value } : null;
  const [min, max] = WALK_LIMITS[key];
  const text = typeof value === 'string' ? value.trim() : value;
  if (text === '') return { path, value: null };
  const number = typeof text === 'number' ? text : Number(text);
  if (!Number.isFinite(number) || number < min || number > max) return null;
  return { path, value: Math.round(number * 100) / 100 };
}

/** A value already set is not a change, so the action does nothing and adds no undo step. */
export function sameWalkValue(key, current, value) {
  if (value === null) return current === undefined || current === null;
  return current === value;
}
