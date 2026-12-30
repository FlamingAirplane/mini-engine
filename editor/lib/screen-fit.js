// Screen fit of the exported game (settings.screen in the scene): the editor's pure parts. The
// game's own rules are in runtime/screen-fit.js; this file checks what the author typed.

import { SCREEN_DEFAULTS, DEFAULT_KEEP_ASPECT } from '../../runtime/screen-fit.js';

export const SCREEN_FIT_CHOICES = [['fill', 'Fill the window'], ['keep', 'Keep the shape']];

/** The scene path each screen key is stored at. */
export const SCREEN_PATHS = {
  fit: 'settings.screen.fit',
  aspect: 'settings.screen.aspect',
  fullscreen: 'settings.screen.fullscreen',
  turnNotice: 'settings.screen.turnNotice',
};

/** A shape the game accepts: width divided by height, from 0.2 to 5. Anything else is null. */
export function parseAspect(text) {
  if (typeof text === 'number') return Number.isFinite(text) && text >= 0.2 && text <= 5 ? text : null;
  const typed = String(text ?? '').trim();
  if (typed === '') return null;
  const ratio = /^(\d+(?:\.\d+)?)\s*(?::|\/|x|to)\s*(\d+(?:\.\d+)?)$/i.exec(typed);
  const value = ratio ? Number(ratio[1]) / Number(ratio[2]) : /^\d+(?:\.\d+)?$/.test(typed) ? Number(typed) : NaN;
  return Number.isFinite(value) && value >= 0.2 && value <= 5 ? Math.round(value * 1000) / 1000 : null;
}

/** The text the shape box shows: empty when the author has not given one. */
export function aspectText(aspect) {
  return aspect === null || aspect === undefined ? '' : String(aspect);
}

/**
 * The change for one screen key, as { path, value }. Null when the value is not allowed or the key is unknown.
 * A blank shape means "not set" (stored as null, which removes it from the scene).
 */
export function screenChange(key, value) {
  const path = Object.hasOwn(SCREEN_PATHS, key) ? SCREEN_PATHS[key] : null;
  if (!path) return null;
  if (key === 'fit') return SCREEN_FIT_CHOICES.some(([choice]) => choice === value) ? { path, value } : null;
  if (key === 'aspect') {
    if (value === null || String(value ?? '').trim() === '') return { path, value: null };
    const shape = parseAspect(value);
    return shape === null ? null : { path, value: shape };
  }
  if (key === 'fullscreen' || key === 'turnNotice') return typeof value === 'boolean' ? { path, value } : null;
  return null;
}

/** Whether the change would change nothing, given the screen settings the scene has now. */
export function sameScreenValue(key, current, value) {
  if (key === 'aspect') return (current ?? null) === (value ?? null);
  return current === value;
}

/** The shape the game uses when it keeps the shape and the author has not given one. */
export const SHAPE_WHEN_UNSET = DEFAULT_KEEP_ASPECT;

export { SCREEN_DEFAULTS };
