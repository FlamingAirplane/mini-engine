// The Details tab: every property of the selected object, in plain words.

import { el, icon } from './dom.js';
import { numberField, vectorField, sliderField, colorField, selectField, checkField, textField, textareaField, section, groupTitle, when, sameValue, resetArrow } from './fields.js';
import { settingsOf, settingsKey, behaviourRows } from './script-settings.js';
import { prefabInfoOf, prefabSignature, overrideLabel } from './prefab.js';
import { ALIGN_AXES, ALIGN_EDGES, DISTRIBUTE_AXES, DISTRIBUTE_SPACINGS, measureWords } from './arrange.js';
import { blockoutOf, repeatKindOf } from './blockout.js';
import { createMaterialPreview } from './material-preview.js';
import { TILT_SPIN_DEFAULTS, TILT_SPIN_SAMPLING_CHOICES, createTiltSpinPreview, bakeTiltSpinToScreen } from './tilt-spin.js';
import { HELP } from './help.js';
import { DEFAULT_BEAT_KNOT } from './story.js';
import { reparentCommands } from './edits.js';
import { soundWarning } from './files.js';
import { soundCommand as soundEditCommand, effectCommand as effectEditCommand } from './sound-edits.js';
import { materialSoundCommand, ACOUSTIC_CHOICES } from './ray-edits.js';
import { absorbOf } from '../../core/audio-rays.js';
import { EFFECTS } from '../../runtime/particles/effects.js';
import { moodChange, writeAt } from './mood-view.js';
import { DEFAULTS, BLOCKOUT_DEFAULTS, AUDIO_EFFECT_DEFAULTS, AUDIO_FILTER_TYPES, SCREEN_STYLES, PANEL_DEFAULTS, PANEL_LIMITS, PARTICLE_RANGES, isSafePanelUrl, scriptRefs } from '../../core/index.js';
import { MATERIAL_GROUP_OPTIONS, loadMaterialLibrary, materialAssetUrl, materialSwatchStyle, applyMaterialPresetCommands } from './presets.js';

export const SHAPES = [
  ['cube', 'Cube'], ['sphere', 'Ball'], ['plane', 'Flat'], ['cylinder', 'Cylinder'], ['cone', 'Cone'], ['torus', 'Ring'],
];
export const LIGHTS = [
  ['point', 'Lamp'], ['spot', 'Spotlight'], ['directional', 'Sun'], ['ambient', 'Soft fill'],
];
/** The Kind list also names the light that only a ready scene brings: it is not in the Add menu. */
const KINDS = [...LIGHTS, ['hemisphere', 'Sky and floor']];
const COLLIDER_FOR = { cube: 'box', plane: 'box', sphere: 'sphere', cylinder: 'cylinder', cone: 'hull', torus: 'hull' };
const COLLIDER_NAMES = {
  box: 'Box', sphere: 'Ball', capsule: 'Capsule (for characters)', cylinder: 'Cylinder', hull: 'Wrapped around the shape', trimesh: 'Exact shape (never moves)',
};
export const BEHAVIOURS = [
  ['none', 'Nothing, other objects pass through'],
  ['static', 'Solid, never moves'],
  ['dynamic', 'Falls and gets pushed'],
  ['kinematic', 'Solid, moved by a script'],
  ['character', 'Character, walked by a script'],
  ['trigger', 'Invisible sensor, notices touches'],
];

const FADES = [['inverse', 'Naturally'], ['linear', 'Evenly, down to silence'], ['exponential', 'Sharply']];
const PANNING = [['equalpower', 'Simple (fastest)'], ['HRTF', 'Realistic, best in headphones']];
const FILTER_NAMES = {
  lowpass: 'Muffled (cuts high sounds)', highpass: 'Thin (cuts low sounds)', bandpass: 'Telephone (keeps the middle)',
  lowshelf: 'More or less bass', highshelf: 'More or less treble', peaking: 'Boost or cut one tone',
  notch: 'Remove one tone', allpass: 'Shift the phase only',
};
const WITH_GAIN = ['lowshelf', 'highshelf', 'peaking'];
const warnings = new Map(); // sound address -> what soundWarning said (or its promise)

const SCREEN_KINDS = { picture: 'textures', video: 'videos', panorama: 'environments' };
const SCREEN_LOOKS = [['clean', 'Clean'], ['led', 'LED wall'], ['broken', 'Broken']];
/** The see-through settings of a wall. They are kept when the look changes. */
const WALL_KEYS = ['see', 'glass', 'rough', 'fade'];
/** A clean wall with see-through settings: no seams, pixels, dropout, band or glitch, which the renderer would otherwise fill from the LED wall. */
const CLEAN_WALL = Object.freeze({ seams: 0, pixels: 0, dropout: 0, band: 0, glitch: false });
/** Equal for equal objects, whatever the order of their keys. */
const canon = (object) => JSON.stringify(Object.keys(object).sort().map((key) => [key, object[key]]));
const wallPart = (effects) => Object.fromEntries(WALL_KEYS.filter((key) => effects?.[key] !== undefined).map((key) => [key, effects[key]]));
const withoutWall = (effects) => Object.fromEntries(Object.entries(effects).filter(([key]) => !WALL_KEYS.includes(key)));

/** The "Screen look" choice that wrote these effects. The see-through settings do not count. */
function screenLook(effects) {
  if (!effects) return 'clean';
  const rest = canon(withoutWall(effects));
  if (rest === canon(CLEAN_WALL)) return 'clean';
  return Object.keys(SCREEN_STYLES).find((name) => SCREEN_STYLES[name] && canon(SCREEN_STYLES[name]) === rest) ?? 'own';
}

export const nameOfBehaviour = (id) => BEHAVIOURS.find(([known]) => known === id)[1];

export function behaviourOf({ collider, rigidbody }) {
  if (!collider && !rigidbody) return 'none';
  if (collider?.isTrigger && (!rigidbody || rigidbody.type === 'static')) return 'trigger';
  if (rigidbody?.type === 'kinematic' && rigidbody.character) return 'character';
  return rigidbody?.type ?? 'static';
}

/** A collision shape that fits the object's mesh. `size` is { size, center } from the 3D view. */
export function fittingCollider(entity, size) {
  const { primitive } = entity.components.mesh ?? {};
  const shape = COLLIDER_FOR[primitive] ?? 'box';
  if (primitive === 'plane') return { shape, size: [1, 0.02, 1], offset: [0, -0.01, 0] };
  if (primitive || !size) return { shape };
  return { shape, size: size.size.map((n) => Math.max(0.01, Number(n.toFixed(3)))), offset: size.center.map((n) => Number(n.toFixed(3))) };
}

/**
 * An upright capsule whose lower end is where the object ends, so a character stands on its feet.
 * In a scene, `height` is only the straight part between the two round ends.
 */
function characterShape(size) {
  if (!size) return { shape: 'capsule', radius: 0.3, height: 0.4 };
  const round = (n) => Number(n.toFixed(3)) || 0;
  const [x, y, z] = size.size;
  const wide = Math.max(x, z, 0.01);
  const tall = y > wide * 0.1 ? y : wide; // something flat gets a body above it
  const radius = Math.max(0.001, round(Math.min(tall * 0.3, wide / 2)));
  const shape = { shape: 'capsule', radius, height: Math.max(0.001, round(tall - 2 * radius)) };
  const offset = [size.center[0], size.center[1] + (tall - y) / 2, size.center[2]].map(round);
  return offset.some(Boolean) ? { ...shape, offset } : shape;
}

export function behaviourCommands(entity, next, size) {
  const set = (name, value) => ({ type: 'entity.set', id: entity.id, path: `components.${name}`, value });
  const { collider, rigidbody } = entity.components;
  if (next === 'none') return [rigidbody && set('rigidbody', null), collider && set('collider', null)].filter(Boolean);
  let shape = collider ? structuredClone(collider) : fittingCollider(entity, size);
  if (next !== 'static' && shape.shape === 'trimesh') shape = { shape: 'hull', offset: shape.offset };
  shape.isTrigger = next === 'trigger';
  if (next === 'character' && !collider) shape = { ...characterShape(size), isTrigger: false };
  const commands = [];
  // Drop the old body first: an exact shape is refused on anything that moves.
  if (rigidbody) commands.push(set('rigidbody', null));
  commands.push(set('collider', shape));
  if (next === 'trigger') return commands;
  const body = { ...(rigidbody ?? {}), type: next === 'character' ? 'kinematic' : next };
  if (next === 'character') body.character = true;
  else delete body.character;
  commands.push(set('rigidbody', body));
  return commands;
}

export function createInspector({ root, editor, run, live, pickFile, actions, setStatus, complain }) {
  let fields = [];
  let shape = null;
  /** What the empty Details last said, so a change in the picked set redraws it. */
  let emptyShape = null;
  // The arrange choices last used, kept between rebuilds of Details.
  let alignAxis = 'x';
  let alignEdge = 'centre';
  let spaceAxis = 'x';
  let spaceKind = 'centres';
  const tiltSpin = { ...TILT_SPIN_DEFAULTS };
  const preview = createMaterialPreview({ editor });

  const add = (field) => { fields.push(field); return field.node; };
  const entity = () => editor.scene.get(editor.selectedId);

  /**
   * One field a script exposes (release 1.2): this object's own value on it, with the arrow that
   * takes the override away. Every change starts an action in actions.js.
   */
  function settingField(row, src) {
    const readNow = () => {
      const ref = scriptRefs(entity() ?? {}).find((one) => one.src === src);
      return ref?.values?.[row.name] ?? row.def;
    };
    const setOwn = (value) => editor.do('script-setting.set', { id: editor.selectedId, src, name: row.name, value });
    const resetOwn = () => editor.do('script-setting.reset', { id: editor.selectedId, src, name: row.name });
    const base = { label: row.label, get: readNow, def: row.def, reset: resetOwn };
    if (row.type === 'boolean') return checkField({ ...base, commit: setOwn });
    if (row.type === 'color') return colorField({ ...base, commit: setOwn });
    if (row.type === 'text') {
      const field = textField({ label: row.label, get: () => String(readNow() ?? ''), commit: setOwn, placeholder: row.def === undefined ? '' : String(row.def) });
      const arrow = resetArrow(field.node, { label: row.label, get: () => String(readNow() ?? ''), def: String(row.def ?? ''), said: `the script's own ${row.label}`, reset: resetOwn, focus: field.input });
      return { node: field.node, refresh: () => { field.refresh(); arrow(); } }; // the arrow must follow undo and typing
    }
    return numberField({ ...base, commit: setOwn, min: row.min, max: row.max, step: 0.1 });
  }

  /** What must match for the present fields to still fit the object. */
  const layoutOf = (e) => {
    const c = e.components;
    return JSON.stringify([e.id, Object.keys(c).sort(), c.mesh && Boolean(c.mesh.model), c.light?.type, c.collider?.shape, c.rigidbody?.type,
      c.rigidbody?.character, c.screen?.show, c.screen?.sheet ? JSON.stringify(c.screen.sheet) : '',
      c.audio && [c.audio.spatial, c.audio.distanceModel, c.audio.effects?.filter?.type, Boolean(c.audio.effects?.echo), Boolean(c.audio.effects?.reverb)],
      c.panel ? c.panel.items?.length ?? 0 : -1,
      c.particles?.effect,
      // A second script can arrive without the component keys changing (it sits in "more"), so
      // its settings are part of the shape; only their values, which refresh on their own, are not.
      settingsKey(editor.scene, e),
      // A prefab link and its overrides, the objects picked in the list, and block-out holes and repeats all change the shape of Details.
      prefabSignature(e), JSON.stringify([...(editor.picked ?? [])]),
      c.blockout && JSON.stringify(c.blockout)]);
  };

  function set(path, value, message) {
    run({ type: 'entity.set', id: editor.selectedId, path, value }, message);
  }
  // During Play the fields show what the running game has (the edits sent so far), not the scene from before Play.
  const at = (path) => {
    const live = editor.playValue?.(editor.selectedId, path);
    if (live !== undefined) return live;
    return path.split('.').reduce((value, key) => value?.[key], entity());
  };
  const bind = (path) => {
    const id = editor.selectedId;
    return {
      get: () => at(path),
      commit: (value) => set(path, value),
      live: live((value) => ({ type: 'entity.set', id, path, value })),
    };
  };
  const pathGet = (path) => ({ get: () => at(path), commit: (value) => set(path, value) });
  /** Only a "Sky and floor" light has a ground colour: another kind takes it out of the moods too. */
  const dropMoodGround = (id) => Object.entries(editor.scene.moods ?? {})
    .filter(([, mood]) => mood.entities?.[id]?.light?.ground !== undefined)
    .map(([mood]) => moodChange(editor.scene, mood, (draft) => writeAt(draft.entities, [id, 'light', 'ground'], undefined)));

  /** A material field. Those of release 1.1b are not stored while they are the default. */
  const material = (key) => {
    const path = `components.material.${key}`;
    const def = DEFAULTS.material[key] !== undefined ? DEFAULTS.material[key] : DEFAULTS.materialLook[key];
    return { ...bind(path), get: () => at(path) ?? def, def, help: HELP[key] };
  };

  /** One picture of the material: what it looks like, its name, Choose and Remove. */
  function pictureField(label, key) {
    const path = `components.material.${key}`;
    const id = editor.selectedId;
    const choose = (value) => {
      // A glow picture shows nothing while the glow is black, so it turns white in the same step.
      const dark = key === 'emissiveMap' && value && sameValue(at('components.material.emissive') ?? DEFAULTS.material.emissive, DEFAULTS.material.emissive);
      run([
        ...(dark ? [{ type: 'entity.set', id, path: 'components.material.emissive', value: '#ffffff' }] : []),
        { type: 'entity.set', id, path, value: value || null },
      ]);
    };
    const field = selectField({
      label,
      help: HELP[key],
      options: () => [['', 'None'], ...Object.entries(editor.scene.assets.textures).map(([asset, { name }]) => [asset, name || asset])],
      get: () => at(path) ?? '',
      commit: choose,
    });
    const thumb = el('span', { class: 'thumb', 'aria-hidden': 'true' });
    const select = field.node.querySelector('select');
    const remove = el('button', {
      type: 'button', class: 'btn', 'aria-label': `Remove the picture: ${label}`,
      onclick: () => { choose(null); select.focus({ preventScroll: true }); },
    }, 'Remove');
    field.node.classList.add('picture-field');
    field.node.append(thumb, el('div', { class: 'picture-actions' },
      el('button', { type: 'button', class: 'btn', 'aria-label': `Choose a file: ${label}`, onclick: () => pickFile('textures', key) }, 'Choose'),
      remove));
    const refresh = () => {
      field.refresh();
      const uri = editor.scene.assets.textures[at(path)]?.uri;
      if ((thumb.dataset.asset ?? '') !== (uri ? at(path) : '')) {
        thumb.style.backgroundImage = uri ? `url(${JSON.stringify(new URL(uri, editor.baseUrl() ?? location.href).href)})` : '';
        thumb.dataset.asset = uri ? at(path) : '';
      }
      remove.hidden = !uri;
    };
    refresh();
    return { node: field.node, refresh };
  }

  /** Every field of the material, in the groups Unreal users know. */
  function materialParts(e) {
    const c = e.components;
    const parts = [];
    if (c.mesh.model) {
      parts.push(add(checkField({
        label: 'Paint over the model’s own colours',
        get: () => Boolean(at('components.material')),
        commit: (on) => set('components.material', on ? {} : null),
      })));
    }
    if (!c.material) {
      if (c.mesh.primitive) parts.push(el('button', { type: 'button', class: 'btn', onclick: () => set('components.material', {}) }, 'Add a colour'));
      parts.push(add(readyMaterialsSection(e)));
      return parts;
    }
    const has = (key) => () => Boolean(at(`components.material.${key}`));
    const changed = (key) => () => at(`components.material.${key}`) !== undefined && !sameValue(at(`components.material.${key}`), material(key).def);
    const slider = (label, key, options) => add(sliderField({ label, ...material(key), ...options }));
    /** A strength has an effect only with its picture. */
    const strength = (label, key, map, options) => add(when(sliderField({ label, ...material(key), ...options }), () => has(map)() || changed(key)()));
    const pair = (label, key, options) => add(vectorField({ label, names: ['X', 'Y'], ...material(key), live: undefined, ...options }));
    const tint = el('p', { class: 'hint' }, 'The colour tints the picture. Use white to see the picture as it is.');
    tint.hidden = !has('texture')();

    preview.refresh(); // a new row is not refreshed until the next change, and this one has nothing yet
    parts.push(
      add(preview),
      groupTitle('Colour'),
      add(colorField({ label: 'Colour', ...material('color') })),
      add(pictureField('Picture', 'texture')),
      add({ node: tint, refresh: () => { tint.hidden = !has('texture')(); } }),
      groupTitle('Surface'),
      slider('Roughness', 'roughness'),
      add(pictureField('Roughness picture', 'roughnessMap')),
      slider('Metal', 'metalness'),
      add(pictureField('Metal picture', 'metalnessMap')),
      add(pictureField('Bumps', 'normalMap')),
      strength('Strength of the bumps', 'normalStrength', 'normalMap', { max: 4, step: 0.05 }),
      add(pictureField('Height', 'heightMap')),
      strength('Strength of the height', 'heightStrength', 'heightMap', { max: 4, step: 0.05 }),
      add(when(selectField({
        label: 'How the height shows',
        options: [['parallax', 'Parallax: fake depth, shape unchanged'], ['displacement', 'Displacement: the surface moves, more triangles']],
        ...material('heightMode'),
      }), () => has('heightMap')() || changed('heightMode')())),
      groupTitle('Glow'),
      add(colorField({ label: 'Glow', ...material('emissive') })),
      add(pictureField('Glow picture (Emissive)', 'emissiveMap')),
      strength('Strength of the glow', 'emissiveStrength', 'emissiveMap', { max: 10, step: 0.1, limit: 50 }),
      add(readyMaterialsSection(e)),
      section('How it sounds', 'material-sound', [
        el('p', { class: 'hint' }, 'How much sound this surface soaks up. Left alone, it works out from the picture and the roughness.'),
        add(selectField({
          label: 'Kind of surface', options: ACOUSTIC_CHOICES,
          get: () => at('components.material.acoustic') ?? '', commit: (value) => run(materialSoundCommand(editor.scene, e.id, { acoustic: value || null })),
        })),
        add(checkField({
          label: 'Set how much it soaks up myself', hint: 'Off: the kind of surface and the picture decide',
          get: () => at('components.material.absorb') !== undefined,
          commit: (on) => run(materialSoundCommand(editor.scene, e.id, { absorb: on ? Math.round(absorbOf(at('components.material')) * 100) / 100 : null })),
        })),
        add(when(sliderField({
          label: 'Soaks up (0 = hard, 1 = all)', min: 0, max: 1, step: 0.01, digits: 2,
          get: () => at('components.material.absorb') ?? 0,
          commit: (value) => run(materialSoundCommand(editor.scene, e.id, { absorb: value })),
          // A drag previews live and becomes one undo step at the end, like the other sliders.
          live: live((value) => materialSoundCommand(editor.scene, e.id, { absorb: value })),
        }), () => at('components.material.absorb') !== undefined)),
      ], { open: false }),
      section('Advanced', 'material-advanced', [
        slider('Solidness', 'opacity'),
        slider('Glass', 'glass'),
        add(when(sliderField({ label: 'How much light bends', ...material('ior'), min: 1, max: 2.333, step: 0.001, digits: 3 }), () => at('components.material.glass') > 0 || changed('ior')())),
        slider('Lacquer', 'lacquer'),
        add(pictureField('Shade in corners (Ambient occlusion)', 'aoMap')),
        strength('Strength of the shade', 'aoStrength', 'aoMap'),
        pair('Repeat', 'tiling', { min: 0.01, max: 1000, step: 0.5 }),
        pair('Shift', 'offset', { min: -1000, max: 1000, step: 0.1 }),
        add(checkField({ label: 'Seen from both sides', ...material('doubleSided') })),
      ], { open: false }),
    );
    return parts;
  }

  const assetOptions = (kind, none) => () => [
    ['', none],
    ...Object.entries(editor.scene.assets[kind]).map(([id, asset]) => [id, asset.name || id]),
    ['__file', 'Choose a file…'],
  ];
  const assetField = (kind, label, path, none) => selectField({
    label,
    options: assetOptions(kind, none),
    get: () => at(path) ?? '',
    commit: (value) => {
      if (value === '__file') pickFile(kind);
      else set(path, value || null);
    },
  });

  /**
   * All three sizes when one is typed and the shape is kept. A size of 0, or one close to it, wipes
   * out the proportions, so they are remembered until the object gets another shape in another way.
   */
  const proportions = new Map(); // entity id -> { shape, wrote }
  const free = new Set(); // objects whose "Keep the shape" box was unticked
  function inProportion(id, now, value, changed) {
    const kept = proportions.get(id);
    const flat = now.every((n) => n === 0);
    const shape = kept && (flat || now.every((n, i) => n === kept.wrote[i])) ? kept.shape : now;
    if (shape.every((n) => n === 0)) return [value, value, value];
    if (shape[changed] === 0) return now.map((n, i) => (i === changed ? value : n));
    const wrote = shape.map((n, i) => (i === changed ? value : Number(((n * value) / shape[changed]).toFixed(6))));
    proportions.set(id, { shape, wrote });
    return wrote;
  }

  // ---- sound ----
  const soundCommand = (id, patch) => soundEditCommand(editor.scene, id, patch);
  const effectCommand = (id, name, patch) => effectEditCommand(editor.scene, id, name, patch);
  const setting = (get, command) => ({ get, commit: (value) => run(command(value)), live: live(command) });
  const sound = (key) => {
    const id = editor.selectedId;
    return { ...setting(() => at('components.audio')[key] ?? DEFAULTS.audio[key], (value) => soundCommand(id, { [key]: value })), def: DEFAULTS.audio[key] };
  };
  const effect = (name, key) => {
    const id = editor.selectedId;
    return { ...setting(() => at('components.audio').effects?.[name]?.[key] ?? AUDIO_EFFECT_DEFAULTS[name][key], (value) => effectCommand(id, name, { [key]: value })), def: AUDIO_EFFECT_DEFAULTS[name][key] };
  };
  const effectOn = (name, label, hint) => {
    const id = editor.selectedId;
    return add(checkField({ label, hint, get: () => Boolean(at('components.audio').effects?.[name]), commit: (on) => run(effectCommand(id, name, on ? {} : null)) }));
  };

  /** Says under the chosen sound when players may not hear it. */
  function soundHint() {
    const node = el('p', { class: 'hint warn', role: 'status' });
    let shown = null;
    const refresh = async () => {
      const uri = editor.scene.assets.audio[at('components.audio.sound')]?.uri ?? '';
      if (uri === shown) return;
      shown = uri;
      node.hidden = true;
      if (!uri) return;
      if (!warnings.has(uri)) warnings.set(uri, soundWarning(uri, editor.baseUrl()));
      const text = await warnings.get(uri);
      if (uri !== shown || !text) return;
      node.textContent = text;
      node.hidden = false;
    };
    refresh();
    return { node, refresh };
  }

  function soundParts(e) {
    if (!e.components.audio) return [el('button', { type: 'button', class: 'btn', onclick: () => set('components.audio', {}) }, icon('plus'), 'Add a sound')];
    actions.prepareSound();
    const audio = e.components.audio;
    const spatial = audio.spatial !== false;
    const filter = audio.effects?.filter;

    const place = [add(checkField({
      label: 'Comes from where the object is', hint: 'Off for music and menu sounds: the same everywhere', def: DEFAULTS.audio.spatial,
      get: () => at('components.audio').spatial !== false, commit: (value) => run(soundCommand(e.id, { spatial: value })),
    }))];
    place.push(add(sliderField({ label: 'Left or right', min: -1, max: 1, step: 0.05, ...sound('pan') })));
    if (spatial) {
      place.push(
        add(selectField({ label: 'Gets quieter', options: FADES, ...sound('distanceModel') })),
        add(numberField({ label: 'Full volume within', unit: 'm', step: 1, min: 0.01, max: 1000, ...sound('refDistance') })),
      );
      if (audio.distanceModel === 'linear') place.push(add(numberField({ label: 'Stops fading at', unit: 'm', step: 1, min: 1, max: 100000, ...sound('maxDistance') })));
      place.push(
        add(sliderField({ label: 'Fade strength', max: 10, step: 0.1, limit: 100, ...sound('rolloff') })),
        add(selectField({ label: '3D quality', options: PANNING, ...sound('panningModel') })),
      );
    }

    const effects = [effectOn('filter', 'Filter', 'Changes the tone')];
    if (filter) {
      effects.push(
        add(selectField({ label: 'Filter kind', options: AUDIO_FILTER_TYPES.map((type) => [type, FILTER_NAMES[type] ?? type]), ...effect('filter', 'type') })),
        add(numberField({ label: 'Frequency', unit: 'Hz', step: 100, min: 20, max: 20000, ...effect('filter', 'frequency') })),
        add(numberField({ label: 'Sharpness (Q)', step: 0.5, min: 0.0001, max: 31.6228, ...effect('filter', 'q') })),
      );
      if (WITH_GAIN.includes(filter.type)) effects.push(add(sliderField({ label: 'Boost (dB)', min: -40, max: 40, step: 1, digits: 0, ...effect('filter', 'gain') })));
    }
    effects.push(effectOn('echo', 'Echo', 'Repeats the sound'));
    if (audio.effects?.echo) {
      effects.push(
        add(numberField({ label: 'Echo gap', unit: 's', step: 0.05, min: 0.001, max: 5, ...effect('echo', 'delay') })),
        add(sliderField({ label: 'Echo repeats', max: 0.95, step: 0.05, ...effect('echo', 'feedback') })),
        add(sliderField({ label: 'Echo loudness', min: 0.05, step: 0.05, ...effect('echo', 'mix') })),
      );
    }
    effects.push(effectOn('reverb', 'Reverb', 'Sounds like a room'));
    if (audio.effects?.reverb) {
      effects.push(
        add(sliderField({ label: 'Reverb loudness', min: 0.05, step: 0.05, ...effect('reverb', 'mix') })),
        add(numberField({ label: 'Room tail', unit: 's', step: 0.1, min: 0.1, max: 10, ...effect('reverb', 'seconds') })),
        add(numberField({ label: 'Fade shape', step: 0.5, min: 0.1, max: 10, ...effect('reverb', 'decay') })),
      );
    }
    effects.push(add(checkField({
      label: 'Limiter, for every sound in the game', hint: 'Stops crackling when many loud sounds play at once',
      get: () => Boolean(editor.scene.settings.audio?.limiter),
      commit: (value) => run({ type: 'scene.set', path: 'settings.audio.limiter', value }), def: DEFAULTS.settings.audio.limiter,
    })));

    return [
      add(assetField('audio', 'Sound', 'components.audio.sound', 'No sound')),
      add(soundHint()),
      el('div', { class: 'actions' },
        el('button', { type: 'button', class: 'btn', onclick: () => actions.testSound() }, icon('play'), 'Test'),
        el('button', { type: 'button', class: 'btn', onclick: () => actions.stopSound() }, icon('stop'), 'Stop test')),
      add(sliderField({ label: 'Volume', def: DEFAULTS.audio.volume, ...bind('components.audio.volume') })),
      add(checkField({ label: 'Repeat', def: DEFAULTS.audio.loop, ...pathGet('components.audio.loop') })),
      add(checkField({ label: 'Start when Play starts', def: DEFAULTS.audio.playOnStart, ...pathGet('components.audio.playOnStart') })),
      add(checkField({
        label: "Use the room's sound", hint: 'Off: this sound ignores walls and rooms', def: DEFAULTS.audio.rays,
        get: () => at('components.audio').rays !== false, commit: (value) => run(soundCommand(e.id, { rays: value })),
      })),
      section('Place in space', 'sound-place', place, { open: false }),
      section('Speed and pitch', 'sound-pitch', [
        add(sliderField({ label: 'Speed (times)', min: 0.25, max: 4, step: 0.05, ...sound('playbackRate') })),
        add(sliderField({ label: 'Fine pitch (cents)', min: -2400, max: 2400, step: 100, digits: 0, ...sound('detune') })),
        el('p', { class: 'hint' }, 'Speed changes the pitch too. 100 cents is one semitone.'),
      ], { open: false }),
      section('Effects', 'sound-effects', effects, { open: false }),
      el('button', { type: 'button', class: 'btn', onclick: () => set('components.audio', null) }, 'Remove sound'),
    ];
  }

  // ---- visual effect ----
  const EFFECT_CHOICES = [['fire', 'Fire'], ['smoke', 'Smoke'], ['sparks', 'Sparks'], ['rain', 'Rain'], ['dust', 'Dust'], ['steam', 'Steam'], ['burst', 'Burst (one puff)']];
  function particleParts(e) {
    if (!e.components.particles) {
      return [el('button', { type: 'button', class: 'btn', onclick: () => set('components.particles', { effect: 'fire' }) }, icon('plus'), 'Add an effect')];
    }
    const id = e.id;
    const times = (label, key, hint) => add(sliderField({ label, def: 1, min: PARTICLE_RANGES[key][0], max: PARTICLE_RANGES[key][1], step: 0.05, help: hint, ...bind(`components.particles.${key}`) }));
    const usual = () => EFFECTS[at('components.particles.effect')].colors[0];
    return [
      add(selectField({ label: 'Effect', options: EFFECT_CHOICES, ...pathGet('components.particles.effect') })),
      times('Amount', 'amount'),
      times('Size', 'size'),
      times('Speed', 'speed'),
      add(colorField({
        label: 'Colour', def: EFFECTS[e.components.particles.effect].colors[0], reset: () => set('components.particles.color', null),
        get: () => at('components.particles.color') ?? usual(), commit: (value) => set('components.particles.color', value),
        live: live((value) => ({ type: 'entity.set', id, path: 'components.particles.color', value })),
      })),
      add(checkField({ label: 'Start when Play starts', ...pathGet('components.particles.playOnStart') })),
      el('p', { class: 'hint' }, 'Only the selected effect moves here. Press Play to see them all.'),
      el('button', { type: 'button', class: 'btn', onclick: () => actions.replayEffect(id) }, icon('play'), 'Play again'),
      el('button', { type: 'button', class: 'btn', onclick: () => set('components.particles', null) }, 'Remove effect'),
    ];
  }

  // ---- screen ----
  /** The screen with another thing to show. A file of the wrong kind cannot stay. */
  // ---- reflection point ----
  function reflectionParts(e) {
    const reflection = e.components.reflection;
    const now = () => entity().components.reflection;
    const own = (key) => ({
      get: () => now()?.[key] ?? reflection[key] ?? DEFAULTS.reflection[key],
      commit: (next) => set(`components.reflection.${key}`, next),
      def: DEFAULTS.reflection[key],
    });
    const parts = [];
    parts.push(add(vectorField({
      label: 'Size of the box', unit: 'm', names: ['X', 'Y', 'Z'], step: 0.1, min: 0.1, max: 200, digits: 2,
      ...own('size'),
      help: HELP.reflectionSize,
    })));
    parts.push(add(selectField({
      label: 'Detail',
      options: [['64', 'Low (64)'], ['128', 'Medium (128)'], ['256', 'High (256)']],
      get: () => String(now()?.detail ?? reflection.detail ?? DEFAULTS.reflection.detail),
      commit: (next) => set('components.reflection.detail', Number(next)),
      def: String(DEFAULTS.reflection.detail),
      help: HELP.reflectionDetail,
    })));
    parts.push(add(sliderField({
      label: 'Strength', min: 0, max: 10, step: 0.1, digits: 1,
      ...own('strength'),
      help: HELP.reflectionStrength,
    })));
    parts.push(el('button', { type: 'button', class: 'btn', id: 'btn-update-reflection', onclick: () => editor.captureReflections() }, 'Update')); // retakes the pictures
    parts.push(el('button', { type: 'button', class: 'btn danger', id: 'btn-remove-reflection', onclick: () => set('components.reflection', null) }, 'Remove')); // removes the probe
    return parts;
  }

  function showOnScreen(value) {
    const now = entity().components.screen;
    if (!value) return set('components.screen', null, 'The screen is gone.');
    const next = { ...now, show: value };
    const kind = SCREEN_KINDS[value];
    if (kind && !Object.hasOwn(editor.scene.assets[kind] ?? {}, next.asset ?? '')) delete next.asset;
    if ((value === 'picture' || value === 'video') && !next.asset) {
      next.asset = Object.keys(editor.scene.assets[kind] ?? {})[0];
      if (!next.asset) return pickFile(kind, 'screen'); // the file brings the screen with it
    }
    if (value !== 'panorama') delete next.effects;
    return set('components.screen', next);
  }

  function screenParts(e) {
    const screen = e.components.screen;
    const now = () => entity().components.screen;
    const value = (key) => () => now()?.[key] ?? DEFAULTS.screen[key];
    const own = (key) => ({ get: value(key), commit: (next) => set(`components.screen.${key}`, next), def: DEFAULTS.screen[key] });
    const parts = [add(selectField({
      label: 'Screen shows',
      options: () => [
        ['', 'No screen'], ['picture', 'A picture'], ['video', 'A video'], ['drawing', 'A drawing made by a script'],
        ...(Object.keys(editor.scene.assets.environments ?? {}).length || now()?.show === 'panorama' ? [['panorama', 'The surroundings, like a window']] : []),
        ...(now() ? [['off', 'Switched off']] : []),
      ],
      get: () => now()?.show ?? '',
      commit: showOnScreen,
    }))];
    if (!screen) {
      parts.push(el('p', { class: 'hint' }, 'Turns this object into a TV, a sign or a game machine. You can also drop a video file on the editor.'));
      return parts;
    }
    const { show } = screen;
    if (show === 'picture' || show === 'video') {
      const kind = SCREEN_KINDS[show];
      parts.push(add(selectField({
        label: show === 'picture' ? 'Picture' : 'Video',
        options: () => assetOptions(kind, '')().slice(1),
        get: () => now()?.asset ?? '',
        commit: (next) => {
          if (next === '__file') return pickFile(kind, 'screen');
          const cur = now();
          if (cur?.sheet) {
            const updated = { ...cur, asset: next };
            delete updated.sheet;
            return set('components.screen', updated);
          }
          return set('components.screen.asset', next);
        },
      })));
    }
    if (show === 'picture' && screen.sheet) {
      const frames = screen.sheet.frames ?? screen.sheet.cols * screen.sheet.rows;
      parts.push(el('p', { class: 'hint' }, `Showing sprite sheet (${screen.sheet.cols}×${screen.sheet.rows}, ${frames} frames at ${screen.rate ?? DEFAULTS.screen.rate} fps).`));
      parts.push(add(numberField({ label: 'Frames per second', step: 1, min: 1, max: 30, ...own('rate') })));
      parts.push(add(checkField({ label: 'Repeat', ...own('loop') })));
      parts.push(el('button', {
        type: 'button', class: 'btn', id: 'btn-clear-tilt-spin',
        onclick: () => {
          const next = { ...now() };
          delete next.sheet;
          set('components.screen', next);
        },
      }, 'Clear sprite sheet'));
    }
    if (show === 'drawing') parts.push(el('p', { class: 'hint' }, 'Dark here. In Play, a script on this object draws on it with this.screen.draw(…).'));
    if (show === 'video') {
      parts.push(add(checkField({ label: 'Repeat', ...own('loop') })));
      parts.push(add(checkField({
        label: 'Sound in the game', hint: 'Browsers play it only after a click. Always silent in the editor.', def: !DEFAULTS.screen.muted,
        get: () => !value('muted')(), commit: (on) => set('components.screen.muted', !on),
      })));
    }
    if (show !== 'off') {
      parts.push(add(sliderField({
        label: 'Screen brightness', max: 3, step: 0.05, limit: 10, ...own('glow'),
        live: live((next) => ({ type: 'entity.set', id: e.id, path: 'components.screen.glow', value: next })),
      })));
    }
    if (show === 'video' || show === 'panorama') {
      parts.push(add(checkField({
        label: 'Show movement', hint: 'Plays here while you build. It always moves in Play.',
        get: () => actions.movement(), commit: (on) => actions.movement(on),
      })));
    }
    if (show === 'picture' || show === 'video' || show === 'drawing') {
      parts.push(add(checkField({ label: 'Stay sharp', hint: 'Drawn at full resolution over the retro look.', ...own('sharp') })));
    }
    const more = [add(selectField({
      label: 'On which sides', options: [['front', 'The front only'], ['all', 'Every side']], ...own('face'),
    }))];
    if (show === 'picture' || show === 'video' || show === 'drawing') {
      more.push(add(checkField({ label: 'Hard pixels', hint: 'Sharp squares, for pixel art', ...own('pixelated') })));
    }
    if (show === 'drawing') {
      const size = (i) => numberField({
        label: i ? 'Drawing height' : 'Drawing width', unit: 'px', step: 10, min: 1, max: 2048, digits: 0,
        get: () => value('size')()[i],
        commit: (next) => set('components.screen.size', value('size')().map((old, at) => (at === i ? Math.round(next) : old))), def: DEFAULTS.screen.size[i],
      });
      more.push(add(size(0)), add(size(1)), add(numberField({ label: 'Redraws each second', step: 1, min: 1, max: 30, ...own('rate') })));
    }
    if (show === 'panorama') {
      more.push(add(selectField({
        label: 'Screen look',
        options: () => [...SCREEN_LOOKS, ...(screenLook(now()?.effects) === 'own' ? [['own', 'Own settings']] : [])],
        get: () => screenLook(now()?.effects),
        // Clean removes everything; the other looks keep the see-through settings of the wall.
        commit: (name) => {
          if (name === 'own') return;
          if (name === 'clean') set('components.screen.effects', null);
          else set('components.screen.effects', { ...structuredClone(SCREEN_STYLES[name]), ...wallPart(now()?.effects) });
        },
      })));
    }
    if (show === 'panorama') {
      // The see-through wall: each field is one key of the screen's effects, written in one undo step.
      // A wall with no effects yet starts clean, so its see-through does not bring the LED grid.
      const write = (key, next) => set('components.screen.effects', { ...(now()?.effects ?? CLEAN_WALL), [key]: next });
      const wall = (key, def) => ({
        get: () => now()?.effects?.[key] ?? def,
        commit: (next) => write(key, next),
        def,
      });
      parts.push(section('See-through and glass', 'screen-glass', [
        add(sliderField({ label: 'See-through', min: 0, max: 1, step: 0.05, digits: 2, ...wall('see', 0), help: HELP.wallSee })),
        add(sliderField({ label: 'Glass reflection', min: 0, max: 1, step: 0.05, digits: 2, ...wall('glass', 0.5), help: HELP.wallGlass })),
        add(sliderField({ label: 'Blur of reflection', min: 0, max: 1, step: 0.05, digits: 2, ...wall('rough', 0.35), help: HELP.wallRough })),
        add(checkField({
          label: 'Glitch fade', hint: 'The flicker becomes a quick fade into a moving glitch. Off keeps the old drop-outs.',
          get: () => now()?.effects?.fade ?? false,
          commit: (on) => write('fade', on),
          def: false, help: HELP.wallFade,
        })),
      ], { open: false }));
    }
    if (show === 'picture' && screen.asset) {
      const tiltPreview = createTiltSpinPreview({
        editor,
        getSettings: () => tiltSpin,
        getAssetId: () => now()?.asset,
      });
      const tsField = (key, opts) => add(opts.type === 'number'
        ? numberField({ ...opts, get: () => tiltSpin[key], commit: (v) => { tiltSpin[key] = v; tiltPreview.refresh(); }, def: TILT_SPIN_DEFAULTS[key] })
        : opts.type === 'select'
          ? selectField({ ...opts, get: () => tiltSpin[key], commit: (v) => { tiltSpin[key] = v; tiltPreview.refresh(); }, def: TILT_SPIN_DEFAULTS[key] })
          : sliderField({
            ...opts,
            get: () => tiltSpin[key],
            commit: (v) => { tiltSpin[key] = v; tiltPreview.refresh(); },
            live: (v) => { tiltSpin[key] = v; tiltPreview.refresh(); },
            def: TILT_SPIN_DEFAULTS[key],
          }));
      const playBtn = el('button', {
        type: 'button', class: 'btn', id: 'btn-tilt-spin-play',
        onclick: () => {
          const next = !tiltPreview.isPlaying();
          tiltPreview.setPlaying(next);
          playBtn.textContent = next ? 'Pause preview' : 'Play preview';
        },
      }, 'Pause preview');
      const bakeBtn = el('button', {
        type: 'button', class: 'btn', id: 'btn-bake-tilt-spin',
        onclick: async () => {
          const sourceAssetId = now()?.asset;
          if (!sourceAssetId) return;
          bakeBtn.disabled = true;
          bakeBtn.textContent = 'Baking…';
          try {
            await bakeTiltSpinToScreen({
              editor,
              entity: entity(),
              sourceAssetId,
              settings: tiltSpin,
              run,
              setStatus,
              complain,
            });
          } finally {
            bakeBtn.disabled = false;
            bakeBtn.textContent = 'Bake to sprite sheet';
          }
        },
      }, 'Bake to sprite sheet');
      const tiltSection = section('Tilt-spin (sprite sheet)', 'screen-tilt-spin', [
        el('div', { class: 'tilt-spin-preview-wrap' }, tiltPreview.canvas, tiltPreview.info),
        el('div', { class: 'tilt-spin-actions' }, playBtn, bakeBtn),
        tsField('squash', { label: 'Squash', min: 0, max: 0.95, step: 0.01, digits: 2, help: HELP.tiltSquash }),
        tsField('tiltDirection', { label: 'Tilt direction', min: 0, max: 360, step: 1, digits: 0, unit: '°', help: HELP.tiltDirection }),
        tsField('centreX', { label: 'Centre X', min: 0, max: 1, step: 0.01, digits: 2, help: HELP.tiltCentre }),
        tsField('centreY', { label: 'Centre Y', min: 0, max: 1, step: 0.01, digits: 2, help: HELP.tiltCentre }),
        tsField('frameCount', { type: 'number', label: 'Frame count', min: 4, max: 64, step: 1, digits: 0, help: HELP.tiltFrames }),
        tsField('spinSpeed', { label: 'Spin speed', min: 0.1, max: 5, step: 0.1, digits: 1, unit: 'turns/s', help: HELP.tiltSpeed }),
        tsField('sampling', { type: 'select', label: 'Sampling', options: TILT_SPIN_SAMPLING_CHOICES, help: HELP.tiltSampling }),
      ], { open: false });
      tiltSection.addEventListener('toggle', () => {
        if (tiltSection.open) tiltPreview.start();
        else tiltPreview.stop();
      });
      parts.push(tiltSection);
    }
    if (show !== 'off') parts.push(section('More', 'screen-more', more, { open: false }));
    return parts;
  }

  /** The story beat of this object: the knot of the story it starts, and when. The knot must be in the story file. */
  function storyBeatParts(e) {
    const beat = e.components.story;
    if (!beat) {
      return [
        editor.scene.story
          ? el('button', { type: 'button', class: 'btn', id: 'btn-add-story-beat', onclick: () => set('components.story', { knot: editor.scene.story.startKnot ?? DEFAULT_BEAT_KNOT }, 'Story beat added.') }, 'Add story beat')
          : el('p', { class: 'hint' }, 'Turn on a story in Scene, Story first. Then this object can start a part of it.'),
        el('p', { class: 'hint' }, 'A story beat starts one part of the story (a knot) when this object is clicked or walked up to.'),
      ];
    }
    const now = () => entity().components.story;
    return [
      add(textField({
        label: 'Starts at knot', placeholder: DEFAULT_BEAT_KNOT, maxlength: 128, help: HELP.storyKnot,
        get: () => now()?.knot ?? '',
        commit: (v) => set('components.story.knot', v.trim()),
      })),
      add(checkField({ label: 'When clicked', get: () => now()?.onClick ?? true, commit: (v) => set('components.story.onClick', v), help: HELP.storyOnClick })),
      add(checkField({ label: 'When walked up to', get: () => now()?.onArrive ?? true, commit: (v) => set('components.story.onArrive', v), help: HELP.storyOnArrive })),
      add(checkField({ label: 'Only once', get: () => now()?.once ?? false, commit: (v) => set('components.story.once', v), help: HELP.storyOnce })),
      add(checkField({ label: 'Pause the world', get: () => now()?.pause ?? false, commit: (v) => set('components.story.pause', v), help: HELP.storyPause })),
      el('button', { type: 'button', class: 'btn danger', id: 'btn-remove-story-beat', onclick: () => set('components.story', null, 'Story beat removed. Undo brings it back.') }, 'Remove story beat'),
    ];
  }

  function panelParts(e) {
    const now = () => entity().components.panel;
    const panel = e.components.panel;
    if (!panel) {
      return [
        el('button', { type: 'button', class: 'btn', id: 'btn-add-panel', onclick: () => set('components.panel', {}) }, 'Add side panel'),
        el('p', { class: 'hint' }, 'Adds a readable screen-reader hotspot label and an optional side drawer with text and links.'),
      ];
    }
    const setPanelField = (key, value) => {
      const next = structuredClone(now() ?? {});
      if (value === undefined) delete next[key];
      else next[key] = value;
      set('components.panel', next);
    };
    const setItemField = (index, key, value) => {
      const next = structuredClone(now() ?? {});
      const items = [...(next.items ?? [])];
      const item = { ...(items[index] ?? {}) };
      if (value === undefined) delete item[key];
      else item[key] = value;
      items[index] = item;
      next.items = items;
      set('components.panel', next);
    };
    const parts = [
      add(textField({
        label: 'Label', placeholder: e.name, maxlength: PANEL_LIMITS.labelMax, help: HELP.panelLabel,
        get: () => now()?.label ?? '',
        commit: (v) => setPanelField('label', v.trim() || undefined),
      })),
      add(textField({
        label: 'Heading', placeholder: panel.label || e.name, maxlength: PANEL_LIMITS.titleMax, help: HELP.panelTitle,
        get: () => now()?.title ?? '',
        commit: (v) => setPanelField('title', v.trim() || undefined),
      })),
      add(textareaField({
        label: 'Text', placeholder: 'What this hotspot is about.', maxlength: PANEL_LIMITS.textMax, help: HELP.panelText,
        get: () => now()?.text ?? '',
        commit: (v) => setPanelField('text', v || undefined),
      })),
      groupTitle('List items'),
    ];
    const items = panel.items ?? [];
    items.forEach((_, index) => {
      const urlNote = el('p', { class: 'hint warn', role: 'status', hidden: true });
      const titleField = add(textField({
        label: `Item ${index + 1} title`, maxlength: PANEL_LIMITS.itemTitleMax, help: HELP.panelItems,
        get: () => now()?.items?.[index]?.title ?? '',
        commit: (v) => { const trimmed = v.trim(); if (trimmed) setItemField(index, 'title', trimmed); },
      }));
      const noteField = add(textField({
        label: 'Note', maxlength: PANEL_LIMITS.itemNoteMax,
        get: () => now()?.items?.[index]?.note ?? '',
        commit: (v) => setItemField(index, 'note', v || undefined),
      }));
      const linkLabelField = add(textField({
        label: 'Link label', placeholder: 'Open link', maxlength: PANEL_LIMITS.itemLinkLabelMax,
        get: () => now()?.items?.[index]?.linkLabel ?? '',
        commit: (v) => setItemField(index, 'linkLabel', v.trim() || undefined),
      }));
      const urlField = add(textField({
        label: 'Link address', placeholder: 'https://… or #', maxlength: PANEL_LIMITS.urlMax,
        get: () => now()?.items?.[index]?.url ?? '',
        commit: (v) => {
          const trimmed = v.trim();
          if (!trimmed) {
            urlNote.hidden = true;
            setItemField(index, 'url', undefined);
            return;
          }
          if (!isSafePanelUrl(trimmed)) {
            urlNote.textContent = 'Link must start with http://, https://, or # (no spaces).';
            urlNote.hidden = false;
            return;
          }
          urlNote.hidden = true;
          setItemField(index, 'url', trimmed);
        },
      }));
      parts.push(el('div', { class: 'panel-item' },
        titleField, noteField, linkLabelField, urlField, urlNote,
        el('button', {
          type: 'button',
          class: 'btn danger',
          onclick: () => {
            const next = structuredClone(now() ?? {});
            const list = [...(next.items ?? [])];
            list.splice(index, 1);
            if (list.length) next.items = list;
            else delete next.items;
            set('components.panel', next);
          },
        }, 'Remove item'),
      ));
    });
    parts.push(el('button', {
      type: 'button',
      class: 'btn',
      id: 'btn-add-panel-item',
      disabled: items.length >= PANEL_LIMITS.itemsMax,
      onclick: () => {
        const next = structuredClone(now() ?? {});
        next.items = [...(next.items ?? []), { title: 'Example: Item' }];
        set('components.panel', next);
      },
    }, 'Add item'));
    parts.push(section('More', 'panel-more', [
      add(checkField({
        label: 'Open drawer on click', hint: 'Turn off for action-only hotspots that keep a screen-reader label.',
        def: PANEL_DEFAULTS.openOnClick, help: HELP.panelOpenOnClick,
        get: () => now()?.openOnClick ?? PANEL_DEFAULTS.openOnClick,
        commit: (v) => set('components.panel.openOnClick', v),
      })),
      add(checkField({
        label: 'Pause game while open', hint: 'Pauses Play while open and resumes when closed.',
        def: PANEL_DEFAULTS.pause, help: HELP.panelPause,
        get: () => now()?.pause ?? PANEL_DEFAULTS.pause,
        commit: (v) => set('components.panel.pause', v),
      })),
    ], { open: false }));
    parts.push(el('button', { type: 'button', class: 'btn danger', id: 'btn-remove-panel', onclick: () => set('components.panel', null) }, 'Remove side panel'));
    return parts;
  }

  // ---- ready materials ----
  let materialGroup = 'all';
  let materialLibrary = null;
  let materialError = null;
  const materialWanted = new Map(); // object id -> what was clicked last; that one wins while pictures load

  function readyMaterialsSection(e) {
    const body = el('div', { class: 'preset-picker' });
    const status = el('p', { class: 'hint warn', role: 'status', hidden: true });
    const grid = el('div', { class: 'preset-grid', role: 'group', 'aria-label': 'Ready materials' });

    const matches = (preset) => {
      const m = entity()?.components.material;
      if (!m) return false;
      const pm = preset.material ?? {};
      if ((m.color ?? DEFAULTS.material.color).toLowerCase() !== (pm.color ?? '#ffffff').toLowerCase()) return false;
      if (Math.abs((m.roughness ?? DEFAULTS.material.roughness) - (pm.roughness ?? 1)) > 0.01) return false;
      if (Math.abs((m.metalness ?? DEFAULTS.material.metalness) - (pm.metalness ?? 0)) > 0.01) return false;
      if (Boolean(m.texture) !== Boolean(preset.textures?.texture)) return false;
      if ((m.glass ?? 0) !== (pm.glass ?? 0)) return false;
      if ((m.lacquer ?? 0) !== (pm.lacquer ?? 0)) return false;
      return true;
    };

    const use = async (preset) => {
      const { scene } = editor;
      materialWanted.set(e.id, preset);
      const wanted = () => materialWanted.get(e.id) === preset && scene === editor.scene;
      materialError = null;
      try {
        const commands = await applyMaterialPresetCommands(scene, e.id, preset);
        const dark = preset.material.metalness > 0.5 && !scene.settings.environment?.light;
        if (wanted()) run(commands, `Used ${preset.name}.${dark ? ' To make metal shine, pick Ready surroundings in the Scene tab.' : ''}`);
      } catch (error) {
        if (wanted()) materialError = `${preset.name} could not be used. ${error.message}`;
      }
      render();
    };

    let shownGroup = null;
    const updateStates = () => {
      for (const button of grid.querySelectorAll('button[data-preset]')) {
        const preset = materialLibrary.presets.find((p) => p.id === button.dataset.preset);
        button.setAttribute('aria-pressed', matches(preset) ? 'true' : 'false');
      }
    };
    const render = () => {
      status.hidden = !materialError;
      status.textContent = materialError ?? '';
      if (materialLibrary && shownGroup === materialGroup) { updateStates(); return; }
      if (!materialLibrary) {
        grid.replaceChildren(el('p', { class: 'hint' }, materialError ? '' : 'Loading ready materials…'));
        return;
      }
      shownGroup = materialGroup;
      const list = materialLibrary.presets.filter((p) => materialGroup === 'all' || p.group === materialGroup);
      grid.replaceChildren(...list.map((preset) => {
        const swatch = el('span', { class: 'preset-swatch', 'aria-hidden': 'true' });
        if (preset.textures?.texture) {
          swatch.style.backgroundColor = preset.material?.color ?? '#ffffff';
          swatch.append(el('img', {
            src: materialAssetUrl(preset.textures.texture),
            alt: '',
            loading: 'lazy',
            decoding: 'async',
            class: 'preset-img-multiply',
          }));
        } else {
          swatch.setAttribute('style', materialSwatchStyle(preset));
        }
        return el('button', {
          type: 'button',
          id: `ready-material-${preset.id}`, // keeps the focus when the panel is built anew
          class: 'preset-card',
          'aria-pressed': matches(preset) ? 'true' : 'false',
          dataset: { preset: preset.id },
          onclick: () => use(preset),
        }, swatch, el('span', { class: 'preset-name' }, preset.name));
      }));
    };

    const filter = selectField({
      label: 'Kind of material',
      options: MATERIAL_GROUP_OPTIONS,
      get: () => materialGroup,
      commit: (next) => { materialGroup = next; render(); },
    });

    const node = section('Ready materials', 'ready-materials', [body], { open: false });
    body.append(filter.node, status, grid);
    const loadOnce = () => {
      if (materialLibrary) { render(); return; }
      loadMaterialLibrary()
        .then((lib) => { materialLibrary = lib; materialError = null; render(); })
        .catch((error) => { materialError = error?.message || 'Could not load ready materials.'; render(); });
    };
    node.addEventListener('toggle', () => { if (node.open) loadOnce(); });
    if (node.open) loadOnce();
    else render();
    return { node, refresh: () => { filter.refresh(); if (materialLibrary) render(); } };
  }

  function build(e) {
    const c = e.components;
    const parts = [];
    const name = textField({ label: 'Name', get: () => entity().name, commit: (value) => value.trim() && set('name', value.trim()) });
    parts.push(el('div', { class: 'block' },
      add(name),
      el('div', { class: 'actions' },
        el('button', { type: 'button', class: 'btn', onclick: () => actions.duplicate() }, icon('copy'), 'Duplicate'),
        el('button', { type: 'button', class: 'btn', onclick: () => actions.floor() }, icon('floor'), 'Put on floor'),
        el('button', { type: 'button', class: 'btn danger', onclick: () => actions.remove() }, icon('trash'), 'Delete'))));

    // ---- place ----
    let together = !free.has(e.id);
    const scaleTogether = checkField({
      label: 'Keep the shape when resizing', get: () => together,
      commit: (value) => { together = value; if (value) free.delete(e.id); else free.add(e.id); },
    });
    parts.push(section('Place and size', 'place', [
      add(vectorField({ label: 'Place (metres)', step: 0.1, names: ['X', 'Y', 'Z'], def: DEFAULTS.transform.position, help: HELP.place, get: () => at('transform.position'), commit: (to) => run({ type: 'entity.move', id: e.id, to }) })),
      add(vectorField({ label: 'Turn (degrees)', step: 5, digits: 1, def: DEFAULTS.transform.rotation, help: HELP.turn, get: () => at('transform.rotation'), commit: (to) => run({ type: 'entity.rotate', id: e.id, to }) })),
      add(vectorField({
        label: 'Size (times)', step: 0.1, get: () => at('transform.scale'), def: DEFAULTS.transform.scale, help: HELP.size,
        reset: () => { proportions.delete(e.id); run({ type: 'entity.scale', id: e.id, to: [...DEFAULTS.transform.scale] }); },
        commit: (to, changed) => {
          if (!together) proportions.delete(e.id);
          run({ type: 'entity.scale', id: e.id, to: together ? inProportion(e.id, at('transform.scale'), to[changed], changed) : to });
        },
      })),
      add(scaleTogether),
      add(selectField({
        label: 'Inside of',
        get: () => entity().parent ?? '',
        options: () => {
          const inside = new Set([editor.selectedId, ...editor.scene.descendants(editor.selectedId).map((x) => x.id)]);
          return [['', 'Nothing'], ...editor.scene.entities.filter((x) => !inside.has(x.id)).map((x) => [x.id, x.name])];
        },
        commit: (value) => run(reparentCommands(editor.sceneView, entity(), value || null)),
      })),
    ]));

    // ---- arranging (release 1.2.1): what to do with several objects picked in the list ----
    const picks = [...(editor.picked ?? [])];
    if (picks.length >= 2) {
      // The measure words follow moves and aligns, so they refresh with the panel, not only on rebuild.
      const measureHint = el('p', { class: 'hint' });
      const refreshMeasure = () => {
        const two = [...(editor.picked ?? [])];
        measureHint.textContent = two.length === 2 ? measureWords(editor.scene, two) : 'Measuring works with one object, or two to measure between.';
      };
      refreshMeasure();
      parts.push(section('Line up and space', 'arrange', [
        el('p', { class: 'hint' }, `${picks.length} objects are picked in the list. The bar in Objects lines them up quickly; here you can choose how.`),
        el('div', { class: 'actions' },
          el('button', { type: 'button', class: 'btn', onclick: () => editor.do('align', { axis: alignAxis, edge: alignEdge }) }, 'Line them up'),
          el('button', { type: 'button', class: 'btn', onclick: () => editor.do('distribute', { axis: spaceAxis, spacing: spaceKind }) }, 'Space them evenly'),
          el('button', { type: 'button', class: 'btn', onclick: () => editor.do('measure') }, 'Measure')),
        add(selectField({ label: 'Line up along', options: ALIGN_AXES, get: () => alignAxis, commit: (value) => { alignAxis = value; } })),
        add(selectField({ label: 'Line up by', options: ALIGN_EDGES, get: () => alignEdge, commit: (value) => { alignEdge = value; } })),
        add(selectField({ label: 'Space evenly along', options: DISTRIBUTE_AXES, get: () => spaceAxis, commit: (value) => { spaceAxis = value; } })),
        add(selectField({ label: 'Evenly means', options: DISTRIBUTE_SPACINGS, get: () => spaceKind, commit: (value) => { spaceKind = value; } })),
        add({ node: measureHint, refresh: refreshMeasure }),
      ], { open: true, help: HELP.arrange }));
    }

    // ---- shape and material ----
    if (c.mesh) {
      const form = [];
      if (c.mesh.primitive) form.push(add(selectField({ label: 'Shape', options: SHAPES, help: HELP.shape, ...pathGet('components.mesh.primitive') })));
      form.push(
        add(checkField({ label: 'Casts a shadow', def: DEFAULTS.mesh.castShadow, help: HELP.castShadow, ...pathGet('components.mesh.castShadow') })),
        add(checkField({ label: 'Shows shadows of others', def: DEFAULTS.mesh.receiveShadow, help: HELP.receiveShadow, ...pathGet('components.mesh.receiveShadow') })),
      );
      parts.push(section('Shape', 'shape', form));
      parts.push(section('Material', 'material', materialParts(e)));
      parts.push(section('Screen', 'screen', screenParts(e), { open: Boolean(c.screen) }));
    }

    // ---- block-out wall (release 1.2.1): a solid wall with holes, in rows or rings ----
    if (c.blockout) parts.push(...blockoutParts(e));

    // ---- light ----
    if (c.light) {
      const type = c.light.type;
      const light = [
        add(selectField({
          label: 'Kind', options: KINDS, get: () => at('components.light.type'),
          commit: (value) => run([
            ...(value === 'hemisphere' ? [] : dropMoodGround(e.id)),
            ...(value === 'ambient' && at('components.light.castShadow') ? [{ type: 'entity.set', id: e.id, path: 'components.light.castShadow', value: false }] : []),
            { type: 'entity.set', id: e.id, path: 'components.light.type', value },
          ]),
        })),
        // "Light colour", not "Colour": the game cannot change a light's colour during Play, so it stays greyed out then.
        add(colorField({ label: 'Light colour', def: DEFAULTS.light.color, help: HELP.lightColor, ...bind('components.light.color') })),
        ...(type === 'hemisphere' ? [add(colorField({ label: 'Ground colour', def: DEFAULTS.light.ground, help: HELP.groundColor, ...bind('components.light.ground') }))] : []),
        add(sliderField({ label: 'Brightness', max: type === 'point' || type === 'spot' ? 60 : 6, step: 0.1, limit: 10000, def: DEFAULTS.light.intensity, help: HELP.intensity, ...bind('components.light.intensity') })),
      ];
      if (type === 'point' || type === 'spot') light.push(add(numberField({ label: 'Reach', unit: 'm, 0 = far', step: 0.5, min: 0, def: DEFAULTS.light.distance, help: HELP.distance, ...pathGet('components.light.distance') })));
      if (type === 'spot') {
        light.push(
          add(sliderField({ label: 'Cone width', min: 1, max: 89, step: 1, digits: 0, def: DEFAULTS.light.angle, help: HELP.angle, ...bind('components.light.angle') })),
          add(sliderField({ label: 'Soft edge', def: DEFAULTS.light.penumbra, help: HELP.penumbra, ...bind('components.light.penumbra') })),
        );
      }
      if (type !== 'ambient' && type !== 'hemisphere') light.push(add(checkField({ label: 'Casts shadows', hint: 'Looks better, costs speed on phones', def: DEFAULTS.light.castShadow, help: HELP.lightShadow, ...pathGet('components.light.castShadow') })));
      if (type === 'directional') light.push(el('p', { class: 'hint' }, 'A sun shines from where it stands towards the middle of the scene. Move it to change the direction.'));
      if (type === 'spot') light.push(el('p', { class: 'hint' }, 'A spotlight shines down. Turn it to aim it.'));
      parts.push(section('Light', 'light', light));
    }

    // ---- physics ----
    const physics = [add(selectField({
      label: 'When something touches it',
      options: BEHAVIOURS,
      get: () => behaviourOf(entity().components),
      commit: (value) => run(behaviourCommands(entity(), value, editor.sizeOf(e.id))),
    }))];
    if (c.collider) {
      const shapes = Object.entries(COLLIDER_NAMES).filter(([id]) => (c.mesh || (id !== 'hull' && id !== 'trimesh'))
        && (id !== 'trimesh' || !c.rigidbody || c.rigidbody.type === 'static'));
      const more = [add(selectField({
        label: 'Solid shape', options: shapes, get: () => at('components.collider.shape'),
        commit: (value) => run({ type: 'entity.set', id: e.id, path: 'components.collider.shape', value }),
      }))];
      if (c.collider.size) more.push(add(vectorField({ label: 'Box size', step: 0.1, min: 0.001, def: DEFAULTS.collider.box.size, ...pathGet('components.collider.size') })));
      if (c.collider.radius !== undefined) more.push(add(numberField({ label: 'Radius', unit: 'm', step: 0.05, min: 0.001, def: DEFAULTS.collider[c.collider.shape]?.radius, ...pathGet('components.collider.radius') })));
      if (c.collider.height !== undefined) more.push(add(numberField({ label: 'Height', unit: 'm', step: 0.1, min: 0.001, def: DEFAULTS.collider[c.collider.shape]?.height, ...pathGet('components.collider.height') })));
      more.push(
        add(vectorField({ label: 'Shift from the middle', step: 0.05, def: DEFAULTS.collider.offset, ...pathGet('components.collider.offset') })),
        add(checkField({ label: 'Notice touches only, do not block', def: DEFAULTS.collider.isTrigger, ...pathGet('components.collider.isTrigger') })),
      );
      physics.push(...more);
    }
    if (c.rigidbody) {
      const body = 'components.rigidbody';
      physics.push(
        add(numberField({ label: 'Weight', unit: 'kg', step: 0.5, min: 0.001, def: DEFAULTS.rigidbody.mass, ...pathGet(`${body}.mass`) })),
        add(sliderField({ label: 'Grip', max: 2, def: DEFAULTS.rigidbody.friction, ...bind(`${body}.friction`), limit: 100 })),
        add(sliderField({ label: 'Bounce', def: DEFAULTS.rigidbody.restitution, ...bind(`${body}.restitution`) })),
        section('More physics', 'physics-more', [
          add(numberField({ label: 'Gravity', unit: 'times', step: 0.1, def: DEFAULTS.rigidbody.gravityScale, ...pathGet(`${body}.gravityScale`) })),
          add(numberField({ label: 'Slows down', step: 0.1, min: 0, def: DEFAULTS.rigidbody.linearDamping, ...pathGet(`${body}.linearDamping`) })),
          add(numberField({ label: 'Stops spinning', step: 0.1, min: 0, def: DEFAULTS.rigidbody.angularDamping, ...pathGet(`${body}.angularDamping`) })),
          add(selectField({
            label: 'Layer', options: Array.from({ length: 16 }, (_, i) => [String(i), `Layer ${i}`]), def: DEFAULTS.rigidbody.layer,
            get: () => String(at(`${body}.layer`)), commit: (value) => set(`${body}.layer`, Number(value)),
          })),
          el('div', { class: 'field' }, el('span', { class: 'label' }, 'Touches layers'),
            el('div', { class: 'layers', role: 'group', 'aria-label': 'Touches layers' }, ...Array.from({ length: 16 }, (_, i) => {
              const box = el('input', { type: 'checkbox', 'aria-label': `Layer ${i}` });
              const field = { node: el('label', null, box, String(i)), refresh: () => { box.checked = Boolean(at(`${body}.mask`) & (1 << i)); } };
              box.addEventListener('change', () => set(`${body}.mask`, box.checked ? at(`${body}.mask`) | (1 << i) : at(`${body}.mask`) & ~(1 << i)));
              field.refresh();
              return add(field);
            }))),
        ], { open: false }),
      );
    }
    parts.push(section('Physics', 'physics', physics, { open: Boolean(c.collider || c.rigidbody) }));

    parts.push(section('Sound', 'sound', soundParts(e), { open: Boolean(c.audio) }));

    parts.push(section('Visual effect', 'effect', particleParts(e), { open: Boolean(c.particles) }));

    parts.push(section('Side panel', 'panel', panelParts(e), { open: Boolean(c.panel), help: HELP.panel }));

    // ---- story beat (Pen to Ink): the knot of the story this object starts ----
    parts.push(section('Story beat', 'story-beat', storyBeatParts(e), { open: Boolean(c.story), help: HELP.storyBeat }));

    // ---- reflection point ----
    if (c.reflection) parts.push(section('Reflection point', 'reflection', reflectionParts(e), { open: true }));

    // ---- script settings (release 1.2): the fields a script on this object exposes ----
    for (const { src, name, rows } of settingsOf(editor.scene, e)) {
      parts.push(section(`Settings of ${name}`, `script-settings-${src}`, rows.map((row) => add(settingField(row, src))), { open: true }));
    }

    // ---- reusable object (release 1.2.1): a prefab copy, its own changes, and the buttons ----
    parts.push(...prefabParts(e));

    // ---- ready-made behaviours (release 1.2): one press puts a whole way of moving on the object ----
    parts.push(section('Ready-made behaviours', 'behaviours', behaviourRows().map((row) => el('button', {
      type: 'button', class: 'btn behaviour-add', dataset: { behaviour: row.id }, title: row.description,
      onclick: () => editor.do('behaviour.add', { behaviour: row.id }),
    }, el('strong', null, row.name), el('small', null, row.description))), { open: false }));

    // ---- tags ----
    parts.push(section('Labels for scripts', 'tags', [
      add(textField({
        label: 'Tags, separated by commas', placeholder: 'coin, red', maxlength: 1600,
        get: () => entity().tags.join(', '),
        commit: (value) => set('tags', [...new Set(value.split(',').map((tag) => tag.trim().slice(0, 48)).filter(Boolean))].slice(0, 32)),
      })),
    ], { open: false }));
    return parts;
  }

  /** The prefab section of Details: make one, or work with the copy this object is. */
  function prefabParts(e) {
    const info = prefabInfoOf(editor.scene, e);
    if (info.kind === 'none') {
      const make = () => editor.do('prefab.create', { name: e.name });
      return [section('Reusable object', 'prefab', [
        el('p', { class: 'hint' }, 'A prefab is a reusable object: change it once and every copy takes it. Its parts come along, one level deep.'),
        el('div', { class: 'prefab-actions' }, el('button', { type: 'button', class: 'btn', onclick: make }, icon('copy'), ` Make "${e.name}" a prefab`)),
      ], { open: false, help: HELP.prefab })];
    }
    const own = info.overrides.map(overrideLabel);
    const where = info.kind === 'root'
      ? `A copy of the prefab "${info.name}".`
      : `A part of the prefab "${info.name}".`;
    const buttons = [];
    if (info.kind === 'root') buttons.push(el('button', { type: 'button', class: 'btn', onclick: () => editor.do('prefab.instantiate', { id: info.id }) }, icon('copy'), ' Put another copy in the scene'));
    buttons.push(
      el('button', { type: 'button', class: 'btn', disabled: own.length === 0, onclick: () => editor.do('prefab.apply') }, 'Give the changes to the prefab'),
      el('button', { type: 'button', class: 'btn', disabled: own.length === 0, onclick: () => editor.do('prefab.revert') }, 'Take the prefab again'),
    );
    return [section('Reusable object', 'prefab', [
      el('p', { class: 'hint' }, `${where} ${own.length ? `Changed on its own: ${own.join(', ')}.` : 'No changes of its own.'}`),
      el('div', { class: 'prefab-actions' }, ...buttons),
    ], { open: true, help: HELP.prefab })];
  }

  /** The block-out wall section of Details: size, holes and repeats. */
  function blockoutParts(e) {
    const spec = () => blockoutOf(editor.scene.get(e.id)?.components.blockout);
    const set = (args) => editor.do('blockout.set', args);
    const holeField = (index, field, label, args) => add(numberField({
      label, unit: 'm', step: 0.05,
      get: () => spec().holes[index]?.[field],
      commit: (value) => set({ key: 'hole', index, field, value }),
      ...args,
    }));
    const body = [
      add(numberField({ label: 'Width (m)', unit: 'm', min: 0.05, max: 200, step: 0.1, def: BLOCKOUT_DEFAULTS.width, help: HELP.blockoutWidth, ...pathGet('components.blockout.width') })),
      add(numberField({ label: 'Height (m)', unit: 'm', min: 0.05, max: 200, step: 0.1, def: BLOCKOUT_DEFAULTS.height, help: HELP.blockoutHeight, ...pathGet('components.blockout.height') })),
      add(numberField({ label: 'Depth (m)', unit: 'm', min: 0.05, max: 50, step: 0.05, def: BLOCKOUT_DEFAULTS.depth, help: HELP.blockoutDepth, ...pathGet('components.blockout.depth') })),
    ];
    const holes = spec().holes;
    body.push(el('p', { class: 'hint' }, holes.length
      ? `Holes are cut through from the front, measured from the bottom-left corner.`
      : 'A door or window hole is cut through from the front.'));
    holes.forEach((_, index) => body.push(section(`Hole ${index + 1}`, `blockout-hole-${index}`, [
      holeField(index, 'x', 'From the left', { min: 0, step: 0.05 }),
      holeField(index, 'y', 'From the floor', { min: 0, step: 0.05 }),
      holeField(index, 'width', 'Width', { min: 0.01, step: 0.05 }),
      holeField(index, 'height', 'Height', { min: 0.01, step: 0.05 }),
      el('button', { type: 'button', class: 'btn danger', onclick: () => set({ key: 'hole-remove', value: index }) }, 'Fill this hole in'),
    ], { open: true })));
    body.push(el('div', { class: 'actions' },
      el('button', { type: 'button', class: 'btn', onclick: () => set({ key: 'hole-add', value: 'door' }) }, 'Cut a door hole'),
      el('button', { type: 'button', class: 'btn', onclick: () => set({ key: 'hole-add', value: 'window' }) }, 'Cut a window hole')));
    const kind = repeatKindOf(spec());
    body.push(add(selectField({
      label: 'Repeat the wall', options: [['none', 'No, one wall'], ['row', 'A row of copies'], ['ring', 'A ring of copies']],
      get: () => repeatKindOf(editor.scene.get(e.id)?.components.blockout),
      commit: (value) => set({ key: 'repeat', value: value || null }),
    })));
    if (kind !== 'none') {
      body.push(add(numberField({
        label: 'Copies', min: 1, max: 64, step: 1, digits: 0,
        get: () => spec().repeat?.[kind]?.count,
        commit: (value) => set({ key: 'count', value }),
      })));
      if (kind === 'row') body.push(add(numberField({
        label: 'Step between (m)', unit: 'm', min: 0.05, max: 200, step: 0.1,
        get: () => spec().repeat?.row?.spacing,
        commit: (value) => set({ key: 'spacing', value }),
      })));
      if (kind === 'ring') body.push(add(numberField({
        label: 'Radius (m)', unit: 'm', min: 0.05, max: 200, step: 0.1,
        get: () => spec().repeat?.ring?.radius,
        commit: (value) => set({ key: 'radius', value }),
      })));
    }
    return [section('Block-out wall', 'blockout', body, { open: true, help: HELP.blockout })];
  }

  function update() {
    const e = entity();
    if (!e) {
      // On a phone during Play neither the 3D view nor the list can pick, so say the plain truth.
      const hint = editor.isPlaying && matchMedia('(max-width: 899px)').matches
        ? 'On a phone, pick the object before you press Play: the view and the list stay locked while it plays.'
        : 'Tap an object in the 3D view or in the list to change it. Tap twice to pick one part of a group.';
      // Picked objects with nothing selected can still be arranged from the bar; say where the buttons are.
      const many = editor.picked?.size ?? 0;
      const arrangeHint = many >= 2 ? `${many} objects are picked. Line them up or space them from the bar in Objects, or select one for the full choices.` : '';
      // The empty details may already be drawn (Play starts without a redraw), so redraw when the text differs.
      const want = `${hint}|${arrangeHint}`;
      if (shape !== '' || want !== emptyShape) {
        emptyShape = want;
        shape = '';
        fields = [];
        root.replaceChildren(el('div', { class: 'empty' }, el('p', null, 'Nothing is selected.'), el('p', null, hint),
          arrangeHint && el('p', { class: 'arrange-empty' }, arrangeHint)));
      }
      return;
    }
    emptyShape = null;
    const next = layoutOf(e);
    if (next === shape) {
      for (const field of fields) field.refresh();
      return;
    }
    const keep = root.contains(document.activeElement) ? document.activeElement.id : null;
    shape = next;
    fields = [];
    root.replaceChildren(...build(e));
    if (keep) root.querySelector(`[id="${CSS.escape(keep)}"]`)?.focus();
  }

  return { update, reset() { shape = null; proportions.clear(); free.clear(); } };
}
