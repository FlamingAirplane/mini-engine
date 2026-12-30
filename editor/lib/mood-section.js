// The Moods section of the Scene tab: the mood on show and what it changes.
//
// It works as a post process volume does in Unreal: every value has a tick. Unticked, the value
// shows greyed as the plain scene (or the base mood) has it. Ticked, the mood has its own.
// Each tick and each value is one undo step. Names come from scene files: text only.

import { DEFAULTS, LIMITS, withMood } from '../../core/index.js';
import { LOOK_KEYS } from '../../core/schema-look.js';
import { HELP } from './help.js';
import { el, uid } from './dom.js';
import { numberField, vectorField, sliderField, colorField, checkField, selectField, textField, section, groupTitle } from './fields.js';
import { freeMood, moodChange, moodIds, writeAt } from './mood-view.js';
import { loadEnvironmentLibrary, applyEnvironmentPresetCommands } from './presets.js';

// Name and slider of each look value; 'tone' and 'edges' are lists.
const LOOK_ROWS = {
  exposure: ['Exposure', { max: 3, step: 0.05, limit: 8 }],
  tone: ['Tone', { options: [['none', 'Usual'], ['film', 'Film'], ['neutral', 'Neutral']] }],
  brightness: ['Brightness', { min: -1, max: 1, step: 0.05 }],
  contrast: ['Contrast', { min: -1, max: 1, step: 0.05 }],
  saturation: ['Saturation', { max: 2, step: 0.05 }],
  warmth: ['Warmth', { min: -1, max: 1, step: 0.05 }],
  bloom: ['Glow around bright things', { max: 3, step: 0.05 }],
  bloomFrom: ['Glow starts at brightness', { max: 2, step: 0.05, limit: 10 }],
  contact: ['Contact shadows', { max: 1, step: 0.05 }],
  contactSize: ['Contact shadow reach', { min: 0.02, max: 2, step: 0.02 }],
  vignette: ['Dark corners', { max: 1, step: 0.05 }],
  edges: ['Smooth edges', { options: [['auto', 'Automatic'], ['smooth', 'Smooth'], ['fast', 'Fast'], ['off', 'Off']] }],
};

const read = (target, keys) => keys.reduce((part, key) => part?.[key], target);

export function createMoodSection({ editor, run, live }) {
  let fields = [];
  let built = '';
  let base = null; // the plain scene, or the plain scene in the base mood
  let library = [];
  const view = editor.mood;
  const id = () => view.shown;
  const mood = () => editor.scene.moods[id()];

  const top = el('div', { class: 'mood-top' });
  const body = el('div', { class: 'mood-body' });
  let node = null;

  const change = (mutate) => moodChange(editor.scene, id(), mutate);
  const write = (keys, value) => run(change((draft) => writeAt(draft, keys, value)));

  /**
   * One value the mood may change. `make({ get, commit, live })` builds its row; `from()` is the
   * value without this mood's own.
   */
  function override({ label, keys, from, make, shown }) {
    const own = () => read(mood(), keys);
    const get = () => (own() === undefined ? from() : own());
    const row = make({
      get,
      commit: (value) => write(keys, value),
      live: live((value) => change((draft) => writeAt(draft, keys, value))),
    });
    const box = el('input', { type: 'checkbox', 'aria-label': `Change ${label} in this mood`, title: `Change ${label} in this mood` });
    box.addEventListener('change', () => {
      if (box.checked) write(keys, structuredClone(from()));
      else write(keys, undefined);
    });
    const wrap = el('div', { class: 'override', dataset: { mood: keys.join('.') } }, el('label', { class: 'tick' }, box), row.node);
    const refresh = () => {
      wrap.hidden = shown ? !shown() : false;
      box.checked = own() !== undefined;
      row.refresh();
      wrap.classList.toggle('unset', !box.checked);
      for (const control of row.node.querySelectorAll('input, select, button')) control.disabled = !box.checked;
    };
    fields.push({ refresh });
    return wrap;
  }

  // ---- sky, light, surroundings, fog ----
  const setting = (...keys) => ['settings', ...keys];
  const inBase = (keys, fallback) => () => read(base, keys) ?? fallback;
  /** What is drawn: the mood's own value, else what it lays over. */
  const effective = (keys, fallback) => read(mood(), keys) === undefined ? inBase(keys, fallback)() : read(mood(), keys);

  const colorRow = (label, keys, fallback) => override({
    label, keys, from: inBase(keys, fallback),
    make: (bind) => colorField({ label, ...bind }),
  });
  const sliderRow = (label, keys, fallback, options, shown) => override({
    label, keys, from: inBase(keys, fallback), shown,
    make: (bind) => sliderField({ label, ...options, ...bind }),
  });

  const surroundings = () => {
    const own = read(mood(), ['settings', 'environment']);
    if (own === null) return null;
    return own?.asset ?? base.settings.environment?.asset ?? null;
  };
  const surroundingOptions = () => {
    const have = editor.scene.assets.environments;
    return [['none', 'None'],
      ...Object.entries(have).map(([asset, entry]) => [asset, entry.name || asset]),
      ...library.filter((preset) => !Object.hasOwn(have, preset.id)).map((preset) => [`ready:${preset.id}`, preset.name])];
  };
  async function useSurroundings(value) {
    const moodId = id();
    const { scene } = editor;
    const put = (asset) => (draft) => {
      if (asset === null) draft.settings.environment = null;
      else draft.settings.environment = { ...draft.settings.environment, asset };
    };
    if (value === 'none') { run(change(put(null))); return; }
    if (!value.startsWith('ready:')) { run(change(put(value))); return; }
    const preset = library.find((entry) => `ready:${entry.id}` === value);
    if (!preset) return;
    editor.setStatus(`Getting ${preset.name}…`);
    try {
      const files = (await applyEnvironmentPresetCommands(scene, preset)).filter((command) => command.type === 'asset.add');
      if (scene !== editor.scene || id() !== moodId) return;
      run([...files, change(put(preset.id))], `${preset.name} surroundings in ${mood().name}.`);
    } catch (error) {
      editor.setStatus(`${preset.name} could not be used. ${error.message}`, { problem: true });
    }
  }

  function surroundingsRow() {
    const keys = ['settings', 'environment'];
    const own = () => read(mood(), keys);
    const chosen = () => surroundings() ?? 'none';
    const row = selectField({ label: 'Surroundings', options: surroundingOptions, get: chosen, commit: useSurroundings });
    const box = el('input', { type: 'checkbox', 'aria-label': 'Change Surroundings in this mood', title: 'Change Surroundings in this mood' });
    const named = () => own() === null || own()?.asset !== undefined;
    box.addEventListener('change', () => {
      if (box.checked) {
        const asset = base.settings.environment?.asset;
        run(change((draft) => { draft.settings.environment = asset ? { ...draft.settings.environment, asset } : null; }));
      } else write(['settings', 'environment', 'asset'], undefined);
      if (!box.checked && own() === null) write(keys, undefined);
    });
    const wrap = el('div', { class: 'override', dataset: { mood: 'settings.environment' } }, el('label', { class: 'tick' }, box), row.node);
    fields.push({ refresh: () => {
      box.checked = named();
      row.refresh();
      wrap.classList.toggle('unset', !box.checked);
      for (const control of row.node.querySelectorAll('select')) control.disabled = !box.checked;
    } });
    return wrap;
  }

  function skyRows() {
    const environment = DEFAULTS.environment;
    const lit = () => surroundings() !== null;
    return [
      colorRow('Sky', setting('sky', 'color'), DEFAULTS.settings.sky.color),
      colorRow('Overall light', setting('ambient', 'color'), DEFAULTS.settings.ambient.color),
      sliderRow('Light level', setting('ambient', 'intensity'), DEFAULTS.settings.ambient.intensity, { max: 3, step: 0.05, limit: 100 }),
      surroundingsRow(),
      sliderRow('Surroundings light', setting('environment', 'light'), environment.light, { max: 3, step: 0.05 }, lit),
      override({
        label: 'Show as sky', keys: setting('environment', 'show'), from: inBase(setting('environment', 'show'), environment.show), shown: lit,
        make: (bind) => checkField({ label: 'Show as sky', get: bind.get, commit: bind.commit }),
      }),
    ];
  }

  function fogRows() {
    const fog = DEFAULTS.settings.fog;
    const on = () => Boolean(effective(setting('fog', 'enabled'), false));
    const thick = () => effective(setting('fog', 'density'), 0) > 0;
    const number = (label, key, fallback, shown, options) => override({
      label, keys: setting('fog', key), from: inBase(setting('fog', key), fallback), shown,
      make: (bind) => numberField({ label, get: bind.get, commit: bind.commit, ...options }),
    });
    return [
      override({
        label: 'Fog', keys: setting('fog', 'enabled'), from: inBase(setting('fog', 'enabled'), false),
        make: (bind) => checkField({ label: 'Fog', get: bind.get, commit: bind.commit }),
      }),
      override({
        label: 'Fog colour', keys: setting('fog', 'color'), from: inBase(setting('fog', 'color'), fog.color), shown: on,
        make: (bind) => colorField({ label: 'Fog colour', ...bind }),
      }),
      number('Fog starts at', 'near', fog.near, () => on() && !thick(), { unit: 'm', min: 0, step: 1 }),
      number('Fog hides all at', 'far', fog.far, () => on() && !thick(), { unit: 'm', min: 0.1, step: 1 }),
      number('Fog thickness', 'density', 0, () => on() && thick(), { min: 0, max: 1, step: 0.01, digits: 4 }),
    ];
  }

  // ---- the look of the picture ----
  function lookRows() {
    const rows = LOOK_KEYS.filter((key) => LOOK_ROWS[key]).map((key) => {
      const [label, options] = LOOK_ROWS[key];
      const keys = setting('look', key);
      return override({
        label, keys, from: inBase(keys, DEFAULTS.look[key]),
        make: (bind) => (options.options
          ? selectField({ label, options: options.options, get: bind.get, commit: bind.commit, help: HELP[key] })
          : sliderField({ label, help: HELP[key], ...options, ...bind })),
      });
    });
    const retroKeys = setting('look', 'retro');
    const retroOn = () => Boolean(effective(retroKeys, null));
    const lines = setting('look', 'retro', 'lines');
    const dither = setting('look', 'retro', 'dither');
    return [
      ...rows,
      override({
        label: 'Retro look', keys: retroKeys, from: inBase(retroKeys, null),
        make: (bind) => selectField({
          label: 'Retro look', options: [['off', 'Off'], ['on', 'On']], help: HELP.retro,
          get: () => (bind.get() ? 'on' : 'off'), commit: (value) => bind.commit(value === 'on' ? {} : null),
        }),
      }),
      override({
        label: 'Pixel size', keys: lines, from: inBase(lines, DEFAULTS.retro.lines), shown: retroOn,
        make: (bind) => numberField({ label: 'Pixel rows', min: 60, step: 20, digits: 0, get: bind.get, commit: (value) => bind.commit(Math.round(value)) }),
      }),
      sliderRow('Colour speckle', dither, DEFAULTS.retro.dither, { max: 8, step: 0.5, limit: 32 }, retroOn),
    ];
  }

  // ---- objects ----
  /** The objects the mood changes, and the selected one, in the order of the scene. */
  function objectIds() {
    const own = mood().entities ?? {};
    return editor.scene.entities.map((entity) => entity.id).filter((entity) => Object.hasOwn(own, entity) || entity === editor.selectedId);
  }

  function objectBlock(entityId) {
    const entity = () => editor.scene.get(entityId);
    const before = () => base.entities.find((other) => other.id === entityId);
    const at = (...keys) => ['entities', entityId, ...keys];
    const { mesh, light } = entity().components;
    const color = (label, keys, from) => override({ label, keys, from, make: (bind) => colorField({ label, ...bind }) });
    const baseVisible = () => {
      const like = mood().like;
      return like ? editor.scene.moods[like].entities?.[entityId]?.visible ?? true : true;
    };
    const takeOut = el('button', { type: 'button', class: 'btn', onclick: () => {
      run(change((draft) => { delete draft.entities[entityId]; }), `${entity().name} is as in the plain scene again.`);
      // The button is gone now: the focus goes to this object, or to the top when its rows are gone too.
      const left = body.querySelector(`.mood-entry[data-entity="${CSS.escape(entityId)}"] .mood-object`);
      (left ?? picker.node.querySelector('select')).focus({ preventScroll: true });
    } }, 'Take out of this mood');
    const name = el('button', { type: 'button', class: 'btn quiet mood-object', title: 'Select this object', onclick: () => editor.select(entityId) });
    fields.push({ refresh: () => {
      name.textContent = entity().name;
      takeOut.hidden = !mood().entities?.[entityId];
    } });
    return el('div', { class: 'mood-entry', role: 'group', 'aria-label': entity().name, dataset: { entity: entityId } },
      name,
      override({
        label: 'Shown', keys: at('visible'), from: baseVisible,
        make: (bind) => selectField({
          label: 'Shown', options: [['yes', 'Shown'], ['no', 'Hidden']],
          get: () => (bind.get() ? 'yes' : 'no'), commit: (value) => bind.commit(value === 'yes'),
        }),
      }),
      mesh && color('Colour', at('color'), () => before()?.components.material?.color ?? DEFAULTS.material.color),
      mesh && color('Glow colour', at('emissive'), () => before()?.components.material?.emissive ?? DEFAULTS.material.emissive),
      light && color('Light colour', at('light', 'color'), () => before()?.components.light?.color ?? DEFAULTS.light.color),
      light?.type === 'hemisphere' && color('Ground colour', at('light', 'ground'), () => before()?.components.light?.ground ?? DEFAULTS.light.ground),
      light && override({
        label: 'Light strength', keys: at('light', 'intensity'), from: () => before()?.components.light?.intensity ?? DEFAULTS.light.intensity,
        make: (bind) => numberField({ label: 'Light strength', min: 0, step: 0.1, get: bind.get, commit: bind.commit }),
      }),
      override({
        label: 'Position', keys: at('position'), from: () => before().transform.position,
        make: (bind) => vectorField({ label: 'Position', step: 0.1, get: bind.get, commit: bind.commit }),
      }),
      takeOut);
  }

  // ---- the mood itself ----
  function add() {
    if (moodIds(editor.scene).length >= LIMITS.moodsMax) {
      editor.setStatus(`A scene can hold ${LIMITS.moodsMax} moods. Delete one first.`, { problem: true });
      return;
    }
    const { id: next, name } = freeMood(editor.scene);
    if (run({ type: 'mood.add', id: next, name }, `Added ${name}. Tick what it should change.`) === null) return;
    view.show(next);
  }

  function remove() {
    const moodId = id();
    const { name } = mood();
    const user = Object.values(editor.scene.moods).find((other) => other.like === moodId);
    if (user) {
      editor.setStatus(`${user.name} is based on ${name}. Change that first, then delete ${name}.`, { problem: true });
      return;
    }
    if (run({ type: 'mood.remove', id: moodId }, `Deleted ${name}. Undo brings it back.`) !== null) node.querySelector('.mood-pick select')?.focus();
  }

  function aboutRows() {
    const like = selectField({
      label: 'Based on',
      options: () => [['', 'The plain scene'], ...Object.entries(editor.scene.moods).filter(([other, entry]) => other !== id() && !entry.like).map(([other, entry]) => [other, entry.name])],
      get: () => mood().like ?? '',
      commit: (value) => run({ type: 'mood.set', id: id(), like: value || null }),
    });
    const locked = el('p', { class: 'hint' }, 'Other moods are based on this one, so it stays on the plain scene.');
    const seconds = sliderField({
      label: 'Change time (s)', max: 10, step: 0.1, digits: 1, def: DEFAULTS.moodSeconds,
      help: 'How long the game takes to fade into this mood. The editor switches at once.',
      get: () => mood().seconds ?? DEFAULTS.moodSeconds,
      commit: (value) => run({ type: 'mood.set', id: id(), seconds: value }),
      live: live((value) => ({ type: 'mood.set', id: id(), seconds: value })),
    });
    const list = [
      textField({ label: 'Mood name', maxlength: LIMITS.moodNameMax, get: () => mood().name, commit: (value) => value.trim() && run({ type: 'mood.set', id: id(), name: value.trim() }) }),
      checkField({
        label: 'The game starts in this mood', get: () => editor.scene.settings.mood === id(),
        commit: (on) => run({ type: 'scene.set', path: 'settings.mood', value: on ? id() : null }),
      }),
      like,
      seconds,
      { node: locked, refresh: () => {
        const used = Object.values(editor.scene.moods).some((other) => other.like === id());
        locked.hidden = !used;
        like.node.querySelector('select').disabled = used;
      } },
    ];
    fields.push(...list);
    return list.map((field) => field.node);
  }

  // ---- the whole section ----
  const picker = selectField({
    label: 'Mood shown',
    options: () => [['', 'Plain scene'], ...Object.entries(editor.scene?.moods ?? {}).map(([moodId, entry]) => [moodId, entry.name])],
    get: () => view.shown ?? '',
    commit: (value) => view.show(value || null),
  });
  picker.node.classList.add('mood-pick');
  const addButton = el('button', { type: 'button', class: 'btn', onclick: add }, 'New mood');
  const note = el('p', { class: 'hint', id: uid('mood-note') });
  top.append(picker.node, el('div', { class: 'actions' }, addButton), note);

  function build() {
    fields = [];
    if (!id()) { body.replaceChildren(); return; }
    const ids = objectIds();
    body.replaceChildren(
      ...aboutRows(),
      el('p', { class: 'hint' }, 'Tick a value to give this mood its own. Greyed values follow the plain scene.'),
      groupTitle('Sky and light'), ...skyRows(),
      groupTitle('Fog'), ...fogRows(),
      section('Look in this mood', 'mood-look', lookRows(), { open: Boolean(mood().settings?.look) }),
      groupTitle('Objects in this mood'),
      ...ids.map(objectBlock),
      el('p', { class: 'hint' }, ids.length && editor.selectedId ? 'Select another object to add it.' : 'Select an object to change it in this mood.'),
      el('div', { class: 'actions' }, el('button', { type: 'button', class: 'btn danger', onclick: remove }, 'Delete mood')),
    );
  }

  function refresh() {
    const shown = view.shown;
    if (shown) base = withMood({ settings: editor.scene.settings, entities: editor.scene.entities, moods: editor.scene.moods }, mood().like ?? null);
    const key = JSON.stringify([shown, shown ? objectIds().map((entity) => [entity, editor.scene.get(entity).components.light?.type]) : [], shown ? Boolean(editor.selectedId) : false]);
    if (key !== built) {
      built = key;
      // A rebuilt row keeps the keyboard where it was.
      const held = body.contains(document.activeElement) ? document.activeElement : null;
      const label = held?.getAttribute('aria-label');
      const owner = held?.closest('.mood-entry')?.dataset.entity;
      build();
      if (held) {
        // The same control of the same object: every object has rows with the same names.
        const home = owner ? body.querySelector(`.mood-entry[data-entity="${CSS.escape(owner)}"]`) : body;
        const again = label ? home?.querySelector(`[aria-label="${CSS.escape(label)}"]`) : owner && home?.querySelector('.mood-object');
        (again ?? picker.node.querySelector('select')).focus({ preventScroll: true });
      }
    }
    picker.refresh();
    addButton.disabled = view.recording;
    picker.node.querySelector('select').disabled = view.recording;
    note.textContent = view.recording ? 'A new mood is being made. Keep or stop it first, over the 3D view.'
      : shown ? 'Only this section changes the mood. The other sections still change the plain scene.'
        : moodIds(editor.scene).length ? 'Pick a mood to see and change it.' : 'A mood is another sky, light and colours for the same scene.';
    for (const field of fields) field.refresh();
  }

  /** The section, made again when the Scene tab is built. */
  function mount() {
    built = '';
    node = section('Moods', 'moods', [top, body], { open: moodIds(editor.scene).length > 0 });
    node.id = 'scene-moods';
    loadEnvironmentLibrary().then((lib) => { library = lib.presets; if (view.shown) refresh(); }).catch(() => {});
    return { node, refresh };
  }

  editor.on('edit-moods', () => {
    if (!node) return;
    node.open = true;
    node.scrollIntoView({ block: 'start' });
    node.querySelector('.mood-pick select').focus({ preventScroll: true });
  });

  return { mount };
}
