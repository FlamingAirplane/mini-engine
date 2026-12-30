// Help for typing a script: suggestions for the engine API, and find in the text.
// Pure functions only (no DOM, no network), so they work offline and are unit tested.
// Every name below is taken from docs/SCRIPT_API.md; tests/editor/script-tools.test.mjs checks
// that each one is documented there and used in runtime/, so a made-up name fails the test.

// [name, parameters]. A name that starts with `game.` is also offered as `this.game.` (both work).
const ENTRIES = [
  // Event functions the engine calls.
  ['onStart', '()'], ['onUpdate', '(dt)'], ['onClick', '(hit)'], ['onCollision', '(other)'],
  ['onCollisionEnd', '(other)'], ['onTriggerEnter', '(other)'], ['onTriggerExit', '(other)'],
  ['onMessage', '(name, data)'], ['onAnimationFinished', '(clip)'], ['onMood', '(mood)'], ['onDestroy', '()'],
  // The object the script is on.
  ['this.entity.id', ''], ['this.entity.name', ''], ['this.entity.tags', ''],
  ['this.entity.position', ''], ['this.entity.rotation', ''], ['this.entity.scale', ''], ['this.entity.visible', ''],
  ['this.entity.setColor', '(color)'], ['this.entity.height', ''], ['this.entity.setHeight', '(settings)'],
  ['this.entity.lookAt', '(target)'], ['this.entity.distanceTo', '(other)'], ['this.entity.moveToward', '(goal, step, stopAt)'],
  ['this.entity.tween', '(fields, options)'], ['this.entity.playAnimation', '(clip, options)'],
  ['this.entity.stopAnimation', '(options)'], ['this.entity.isPlaying', '(clip)'],
  ['this.entity.playSound', '(sound, options)'], ['this.entity.stopSound', '(sound)'],
  ['this.entity.setSoundEffect', '(sound, effects)'], ['this.entity.screen', ''],
  ['this.entity.velocity', ''], ['this.entity.applyForce', '(v)'], ['this.entity.applyImpulse', '(v)'],
  ['this.entity.moveCharacter', '(step)'], ['this.entity.send', '(name, data)'], ['this.entity.destroy', '()'],
  ['this.entity.getScript', '(className)'], ['this.entity.openPanel', '(override)'], ['this.entity.state', ''],
  // The exposed fields of this script.
  ['this.settings', ''],
  // Everything else, through game (or this.game).
  ['game.find', '(nameOrId)'], ['game.findByTag', '(tag)'], ['game.spawn', '(what, options)'],
  ['game.raycast', '(origin, direction, maxDistance, mask)'], ['game.input.key', '(name, when)'],
  ['game.input.axis', '(name)'], ['game.input.pointer', ''], ['game.camera', ''], ['game.time', ''],
  ['game.state', ''], ['game.random', '(seed)'], ['game.log', '(...values)'], ['game.broadcast', '(name, data)'],
  ['game.setMood', '(id)'], ['game.mood', ''], ['game.setQuality', '(level)'], ['game.quality', ''],
  ['game.setAudioRays', '(on)'], ['game.setRetroLook', '(on)'], ['game.retroLook', ''], ['game.openPanel', '(entityOrId, override)'],
  ['game.closePanel', '()'], ['game.announce', '(text)'], ['game.arriveAt', '(entityOrId)'],
  ['game.loadScene', '(id)'], ['game.keep', '(entityOrId)'], ['game.showMenu', '({ title, items })'],
  ['game.closeMenu', '()'],
];

/** Every suggestion: the full name as typed and its parameters as shown. */
export const API_ENTRIES = ENTRIES.flatMap(([name, params]) => (name.startsWith('game.')
  ? [{ name, params }, { name: `this.${name}`, params }]
  : [{ name, params }]));

const WORD = /[A-Za-z0-9_$.]/;

/** The word being typed just before the caret: letters, digits, `_`, `$` and dots. */
export function tokenBefore(text, caret) {
  let start = caret;
  while (start > 0 && WORD.test(text[start - 1])) start -= 1;
  return { start, end: caret, token: text.slice(start, caret) };
}

/**
 * Suggestions for the word before the caret: API names that start with it (not the same name),
 * case-insensitively. Nothing for less than two letters, or with text selected.
 */
export function suggestionsFor(text, caret, { selectionEnd = caret, selectionStart = caret, limit = 8 } = {}) {
  if (selectionStart !== selectionEnd) return null;
  const { start, end, token } = tokenBefore(text, caret);
  if (token.length < 2) return null;
  const wanted = token.toLowerCase();
  const items = API_ENTRIES.filter((entry) => entry.name.toLowerCase().startsWith(wanted) && entry.name !== token);
  if (items.length === 0) return null;
  return { start, end, items: items.slice(0, limit), more: Math.max(0, items.length - limit) };
}

/** The text with the word before the caret replaced by `name`, and the new caret place. */
export function insertCompletion(text, { start, end }, name) {
  const next = text.slice(0, start) + name + text.slice(end);
  return { text: next, caret: start + name.length };
}

/** Every place `query` appears in `text`, case-insensitive, without overlaps. */
export function findAll(text, query) {
  if (!query) return [];
  const haystack = text.toLowerCase();
  const needle = query.toLowerCase();
  const found = [];
  let at = haystack.indexOf(needle);
  while (at !== -1) {
    found.push({ start: at, end: at + needle.length });
    at = haystack.indexOf(needle, at + needle.length);
  }
  return found;
}

/**
 * The index of the match after (dir 1) or before (dir -1) the current selection, wrapping round
 * at the ends; -1 when there are no matches.
 */
export function nextMatch(matches, selection, dir) {
  if (matches.length === 0) return -1;
  if (dir >= 0) {
    const after = matches.findIndex((m) => m.start >= selection.end);
    return after === -1 ? 0 : after;
  }
  for (let i = matches.length - 1; i >= 0; i -= 1) {
    if (matches[i].start < selection.start) return i;
  }
  return matches.length - 1;
}

/** The small status text beside the find box. */
export function findLabel(index, count, query) {
  if (!query) return '';
  if (count === 0) return 'No matches';
  if (index < 0) return `${count} found`;
  return `${index + 1} of ${count}`;
}
