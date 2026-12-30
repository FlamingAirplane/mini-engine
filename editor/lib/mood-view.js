// Which mood the editor is showing, and making a new one from what you change.
//
// Showing a mood is only a way of looking: no scene data changes and there is nothing to undo.
// The 3D view and the look preview draw `scene()`: the plain scene with the mood laid over it
// (core withMood). Play gets the plain scene, because the game starts its own mood.

import { DEFAULTS, LIMITS, moodHidden, withMood } from '../../core/index.js';

const copy = (value) => (value === undefined ? undefined : structuredClone(value));
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const has = (value, key) => Boolean(value) && Object.hasOwn(value, key);
const filled = (value) => Object.keys(value ?? {}).length > 0;

export const moodIds = (scene) => Object.keys(scene.moods ?? {});

/** A free id and name for a new mood: "mood-1" and "Mood 1". */
export function freeMood(scene) {
  const names = new Set(Object.values(scene.moods).map((mood) => mood.name));
  let n = 1;
  while (has(scene.moods, `mood-${n}`) || names.has(`Mood ${n}`)) n += 1;
  return { id: `mood-${n}`, name: `Mood ${n}` };
}

/** Takes out what names nothing any more. `look.retro: {}` stays: it means the retro look is on. */
function prune(draft) {
  for (const [id, change] of Object.entries(draft.entities ?? {})) {
    if (change.light && !filled(change.light)) delete change.light;
    if (!filled(change)) delete draft.entities[id];
  }
  for (const key of ['sky', 'fog', 'ambient', 'look', 'environment']) {
    const part = draft.settings?.[key];
    if (part && !filled(part)) delete draft.settings[key];
  }
}

/**
 * The command that changes a mood. `mutate` gets a copy with `settings` and `entities` always there.
 */
export function moodChange(scene, id, mutate) {
  const mood = scene.moods[id];
  const draft = { settings: copy(mood.settings) ?? {}, entities: copy(mood.entities) ?? {} };
  mutate(draft);
  prune(draft);
  return {
    type: 'mood.set', id,
    settings: filled(draft.settings) ? draft.settings : null,
    entities: filled(draft.entities) ? draft.entities : null,
  };
}

/** Writes one value at a path of keys; `undefined` takes it out. */
export function writeAt(target, keys, value) {
  let part = target;
  for (const key of keys.slice(0, -1)) {
    if (!part[key] || typeof part[key] !== 'object') {
      if (value === undefined) return;
      part[key] = {};
    }
    part = part[key];
  }
  if (value === undefined) delete part[keys.at(-1)];
  else part[keys.at(-1)] = value;
}

/**
 * What a mood can hold of the changes made since `before` (plain scene data): the commands that put
 * those values back into the plain scene, and the mood that keeps them.
 */
export function moodFromChanges(before, scene) {
  const restore = [];
  const settings = {};
  const entities = {};
  const now = scene.settings;
  const old = before.settings;

  for (const [part, keys] of [['sky', ['color']], ['ambient', ['color', 'intensity']], ['fog', ['enabled', 'color', 'near', 'far', 'density']]]) {
    for (const key of keys) {
      const fallback = DEFAULTS.settings[part][key] ?? (key === 'density' ? 0 : undefined);
      const was = old[part]?.[key] ?? fallback;
      const is = now[part]?.[key] ?? fallback;
      if (same(was, is)) continue;
      (settings[part] ??= {})[key] = is;
      restore.push({ type: 'scene.set', path: `settings.${part}.${key}`, value: was });
    }
  }

  if (!same(old.environment, now.environment)) {
    if (!now.environment) settings.environment = null;
    else {
      const part = {};
      for (const key of new Set([...Object.keys(now.environment), ...Object.keys(old.environment ?? {})])) {
        const is = now.environment[key] ?? DEFAULTS.environment[key];
        if (!old.environment || !same(old.environment[key] ?? DEFAULTS.environment[key], is)) if (is !== undefined) part[key] = copy(is);
      }
      if (filled(part)) settings.environment = part;
    }
    restore.push({ type: 'scene.set', path: 'settings.environment', value: copy(old.environment) ?? null });
  }

  if (!same(old.look, now.look)) {
    const look = {};
    for (const key of new Set([...Object.keys(now.look ?? {}), ...Object.keys(old.look ?? {})])) {
      if (key === 'retro') continue;
      const is = now.look?.[key] ?? DEFAULTS.look[key];
      if (same(old.look?.[key] ?? DEFAULTS.look[key], is)) continue;
      look[key] = is;
      restore.push({ type: 'scene.set', path: `settings.look.${key}`, value: old.look?.[key] ?? null });
    }
    if (!same(old.look?.retro, now.look?.retro)) {
      look.retro = now.look?.retro ? { lines: DEFAULTS.retro.lines, dither: DEFAULTS.retro.dither, ...copy(now.look.retro) } : null;
      restore.push({ type: 'scene.set', path: 'settings.look.retro', value: copy(old.look?.retro) ?? null });
    }
    if (filled(look)) settings.look = look;
  }

  const earlier = new Map(before.entities.map((entity) => [entity.id, entity]));
  for (const entity of scene.entities) {
    const was = earlier.get(entity.id);
    if (!was) continue;
    const change = {};

    const { material } = entity.components;
    if (entity.components.mesh && !same(was.components.material, material)) {
      const back = { ...copy(material) };
      let differs = false;
      for (const key of ['color', 'emissive']) {
        const is = material?.[key] ?? DEFAULTS.material[key];
        if (same(was.components.material?.[key] ?? DEFAULTS.material[key], is)) continue;
        change[key] = is;
        differs = true;
        if (has(was.components.material, key)) back[key] = was.components.material[key];
        else delete back[key];
      }
      if (differs) restore.push({ type: 'entity.set', id: entity.id, path: 'components.material', value: !was.components.material && !filled(back) ? null : back });
    }

    const { light } = entity.components;
    if (light && was.components.light) {
      for (const key of light.type === 'hemisphere' ? ['color', 'intensity', 'ground'] : ['color', 'intensity']) {
        const is = light[key] ?? DEFAULTS.light[key];
        const then = was.components.light[key] ?? DEFAULTS.light[key];
        if (same(then, is)) continue;
        (change.light ??= {})[key] = is;
        restore.push({ type: 'entity.set', id: entity.id, path: `components.light.${key}`, value: then });
      }
    }

    if (!same(was.transform.position, entity.transform.position)) {
      change.position = [...entity.transform.position];
      restore.push({ type: 'entity.move', id: entity.id, to: [...was.transform.position] });
    }
    if (filled(change)) entities[entity.id] = change;
  }

  const mood = {};
  if (filled(settings)) mood.settings = settings;
  if (filled(entities)) mood.entities = entities;
  return { restore, mood };
}

/** `changed()` is called when what should be drawn is another thing now. */
export function createMoodView({ editor, changed }) {
  let shown = null; // a mood id
  let gone = null; // the mood that was shown when Undo took it away; Redo brings it back on show
  let playing = false;
  let before = null; // the plain scene when a new mood was begun
  let cache = null; // { data, byId, hidden }
  let drawn = null; // { of, facade }

  const active = () => (!playing && shown !== null && has(editor.scene.moods, shown) ? shown : null);

  function dressed() {
    if (cache) return cache;
    const { scene } = editor;
    const data = withMood({ settings: scene.settings, entities: scene.entities, moods: scene.moods }, shown);
    cache = { data, byId: new Map(data.entities.map((entity) => [entity.id, entity])), hidden: new Set(moodHidden(scene, shown)) };
    return cache;
  }

  /** One object per opened scene that always reads as what should be drawn now. */
  function facade() {
    const of = editor.scene;
    if (drawn?.of === of) return drawn.facade;
    drawn = {
      of,
      facade: {
        get name() { return of.name; },
        get settings() { return active() ? dressed().data.settings : of.settings; },
        get entities() { return active() ? dressed().data.entities : of.entities; },
        get assets() { return of.assets; },
        get scripts() { return of.scripts; },
        get moods() { return of.moods; },
        get size() { return of.size; },
        get: (id) => (active() ? dressed().byId.get(id) ?? null : of.get(id)),
        has: (id) => of.has(id),
        descendants: (id) => of.descendants(id),
      },
    };
    return drawn.facade;
  }

  const view = {
    scene: facade,
    /** The mood on show, or null for the plain scene. */
    get shown() { return active(); },
    get recording() { return before !== null; },
    hides: (id) => Boolean(active()) && dressed().hidden.has(id),

    /** After any change to the scene. A mood that is gone is shown no longer. */
    invalidate() {
      cache = null;
      if (shown !== null && !has(editor.scene.moods, shown)) {
        gone = shown;
        shown = null;
      } else if (shown === null && gone !== null && has(editor.scene.moods, gone) && !before) {
        // Undo and then Redo of "New mood": the mood is back, so it is shown again.
        shown = gone;
        gone = null;
        changed();
      }
    },

    show(id) {
      const next = id && has(editor.scene.moods, id) ? id : null;
      gone = null; // a choice of your own, also when it is what shows already
      if (next === shown || (next && before)) return;
      shown = next;
      cache = null;
      changed();
    },

    /** The game draws the plain scene and starts its own mood. */
    setPlaying(value) {
      playing = value;
      cache = null;
    },

    /** Another scene was opened. */
    reset() {
      shown = null;
      gone = null;
      before = null;
      cache = null;
    },

    /**
     * Moving things while a mood is shown: a place the mood gives an object is changed in the
     * mood. Everything else goes into the plain scene. -> commands
     */
    moveCommands(id, next, plainCommands) {
      const entity = editor.scene.get(id);
      const mood = active();
      const place = mood ? dressed().byId.get(id)?.transform.position : null;
      const own = mood && (has(editor.scene.moods[mood].entities?.[id], 'position') || !same(place, entity.transform.position));
      if (!own) return plainCommands(entity, next);
      const commands = plainCommands(entity, { ...next, position: undefined });
      if (next.position && !same(next.position, place)) {
        commands.push(moodChange(editor.scene, mood, (draft) => writeAt(draft.entities, [id, 'position'], [...next.position])));
      }
      return commands;
    },
    /** Where an object is drawn. */
    positionOf: (id) => (active() ? dressed().byId.get(id) : editor.scene.get(id))?.transform.position,

    /** A new mood with what the shown one changes. -> the new id, or null */
    duplicate() {
      const from = active();
      if (!from || full()) return null;
      const source = editor.scene.moods[from];
      const { id, name } = freeMood(editor.scene);
      editor.execute({ ...copy(source), type: 'mood.add', id, name });
      view.show(id);
      editor.setStatus(`Saved as ${name}. It is a copy of ${source.name}.`);
      return id;
    },

    /** From here on, what you change can be kept as a mood. */
    begin() {
      if (before || full()) return false;
      view.show(null);
      before = editor.scene.toJSON();
      changed();
      return true;
    },

    /** Stops without a mood. What was changed stays in the plain scene. */
    stop() {
      if (!before) return;
      before = null;
      changed();
      editor.setStatus('No mood was made. Your changes are still in the plain scene, and Undo takes them back.');
    },

    /** One undo step: the plain scene gets its values back and the mood keeps the new ones. */
    keep() {
      if (!before) return null;
      const { restore, mood } = moodFromChanges(before, editor.scene);
      if (!mood.settings && !mood.entities) {
        editor.setStatus('Nothing a mood can hold has changed yet. Change the sky, the lights, colours, the look or where something stands.', { warning: true });
        return null;
      }
      const { id, name } = freeMood(editor.scene);
      editor.execute([...restore, { type: 'mood.add', id, name, ...mood }]);
      before = null;
      view.show(id);
      editor.setStatus(`Kept as ${name}. The plain scene is as it was before.`);
      return id;
    },
  };

  function full() {
    if (moodIds(editor.scene).length < LIMITS.moodsMax) return false;
    editor.setStatus(`A scene can hold ${LIMITS.moodsMax} moods. Delete one first.`, { problem: true });
    return true;
  }

  return view;
}
