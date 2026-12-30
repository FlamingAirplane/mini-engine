// The Console panel's plain helpers: what scripts said while the game ran, what went wrong, and
// what the scene holds. No DOM here: panels/console-panel.js draws, this file decides what to show.

import { sceneStats } from '../../core/stats.js';
//
// The store (createConsole) keeps the messages of the present Play run. It lives in editor.js, so
// panels that mount again for another scene see the same list.
//
// The scene statistics come from Engine Core's helper: sceneStats() in core/stats.js counts, and
// this file only adapts (statsFor) and formats (statsRows, statsText) what came out, so the panel
// stays a view of Core's numbers. sceneNumbers(scene) is the one call the panel makes.

/** How many messages the Console keeps; the oldest go first. */
export const ENTRY_CAP = 200;

/** One message of the Console, in shape. `kind` is 'log', 'warning' or 'problem'. */
export function consoleEntry({ kind = 'log', text = '', entityId = null, scriptId = null, line = null, at = 0, seq = 0 } = {}) {
  const number = Number(line);
  const serial = Number(seq);
  return {
    kind: kind === 'warning' || kind === 'problem' ? kind : 'log',
    text: String(text ?? '').trim().slice(0, 2000),
    entityId: entityId ?? null,
    scriptId: scriptId ?? null,
    line: Number.isFinite(number) && number > 0 ? Math.floor(number) : null,
    at: Number.isFinite(Number(at)) ? at : 0,
    /** Rises with every message the store takes, so two that say the same still differ. */
    seq: Number.isInteger(serial) && serial > 0 ? serial : 0,
  };
}

/** Adds one message to a list (newest last) and keeps at most `cap` of them. */
export function addConsoleEntry(list, entry, cap = ENTRY_CAP) {
  const next = [...(Array.isArray(list) ? list : []), consoleEntry(entry)];
  return next.length > cap ? next.slice(next.length - cap) : next;
}

/**
 * The words before a message: the object's name and the line, when known, '' when neither.
 * `nameOf(entityId)` says the name; anything else than a string counts as unknown.
 */
export function entryWhere(entry, nameOf = () => null) {
  if (!entry) return '';
  const parts = [];
  const name = entry.entityId ? nameOf(entry.entityId) : null;
  if (typeof name === 'string' && name.trim()) parts.push(name.trim());
  if (entry.line) parts.push(`line ${entry.line}`);
  return parts.join(', ');
}

// -----------------------------------------------------------------------------------------------
// The scene statistics: Core counts, this file picks and words the numbers.
// -----------------------------------------------------------------------------------------------

/**
 * Core's numbers (core/stats.js sceneStats()) as the flat keys the Console shows. Missing parts
 * simply give null, and statsRows() leaves a null out, so half an object still shows half a line.
 */
export function statsFor(stats) {
  return {
    objects: stats?.entities?.total ?? null,
    lights: stats?.components?.light ?? null,
    scripts: stats?.scripts?.attached ?? null, // the objects with a script, not the shelf of spare ones
    models: stats?.assets?.models ?? null,
    pictures: stats?.assets?.textures ?? null,
    sounds: stats?.assets?.audio ?? null,
    videos: stats?.assets?.videos ?? null,
    prefabs: stats?.prefabs ?? null,
    moods: stats?.moods ?? null,
    views: stats?.views ?? null,
  };
}

/** [key, one of them, more of them]: the words beside each number. */
const STAT_WORDS = [
  ['objects', 'object', 'objects'],
  ['lights', 'light', 'lights'],
  ['scripts', 'script on objects', 'scripts on objects'],
  ['models', '3D model', '3D models'],
  ['pictures', 'picture', 'pictures'],
  ['sounds', 'sound', 'sounds'],
  ['videos', 'video', 'videos'],
  ['prefabs', 'prefab', 'prefabs'],
  ['moods', 'mood', 'moods'],
  ['views', 'saved view', 'saved views'],
];

/**
 * The flat statistics as rows to show: [{ label, value }], in the order above. A count that is not
 * a whole number is left out, and an object with no known keys gives no rows.
 */
export function statsRows(stats) {
  const rows = [];
  for (const [key, one, many] of STAT_WORDS) {
    const value = stats?.[key];
    if (Number.isInteger(value) && value >= 0) rows.push({ label: value === 1 ? one : many, value });
  }
  return rows;
}

/**
 * The statistics as one sentence, '' when there is nothing to say. Zeros are left out: a line
 * of "0 models, 0 sounds…" says nothing, and an empty scene says "This scene is empty." instead.
 */
export function statsText(stats) {
  return statsRows(stats).filter(({ value }) => value > 0).map(({ label, value }) => `${value} ${label}`).join(', ');
}

/**
 * The scene's numbers for the Console: Core's sceneStats(), picked and flattened by statsFor().
 * A scene the helper cannot read (null while none is open) gives empty statistics, not a crash.
 */
export function sceneNumbers(scene) {
  try {
    return statsFor(sceneStats(scene));
  } catch {
    return {};
  }
}

/**
 * The Console's message store. editor.js makes one and adds to it as the game runs; the panel
 * listens. `subscribe(fn)` calls fn() after every change and returns the way to stop listening.
 */
export function createConsole() {
  let entries = [];
  let seq = 0; // rises with every message, even when two say exactly the same
  const listeners = new Set();
  const tell = () => { for (const fn of [...listeners]) { try { fn(entries); } catch { /* a listener of ours */ } } };
  return {
    /** A copy of the messages, oldest first. */
    entries: () => [...entries],
    /** One message in; see consoleEntry() for the shape it takes. */
    add(entry) { seq += 1; entries = addConsoleEntry(entries, { ...entry, seq }); tell(); },
    /** Empties the list (a new Play run begins). */
    clear() { entries = []; tell(); },
    subscribe(fn) {
      if (typeof fn !== 'function') return () => {};
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
  };
}
