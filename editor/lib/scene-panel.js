// The Scene tab: sky, fog, light level, gravity, the game's start view and imported files.

import { DEFAULTS } from '../../core/index.js';
import { LOOK_KEYS } from '../../core/schema-look.js';
// Imported from here only: the list of ready looks is no part of an exported game.
import { LOOK_STYLES } from '../../core/look-styles.js';
import { HELP } from './help.js';
import { el, icon } from './dom.js';
import { numberField, vectorField, sliderField, colorField, checkField, selectField, textField, section, groupTitle, when } from './fields.js';
import { createMoodSection } from './mood-section.js';
import { SCREEN_FIT_CHOICES, aspectText } from './screen-fit.js';
import { walkOf, WALK_DEFAULTS } from './walk.js';
import { prefabRows, prefabListKey } from './prefab.js';
import { HUD_CHOICES, DEFAULT_BEAT_KNOT, storyChoices, newCharacterId } from './story.js';
import { screenOf } from '../../runtime/screen-fit.js';
import { loadEnvironmentLibrary, environmentAssetUrl, applyEnvironmentPresetCommands } from './presets.js';
import { BASS_MONO_DEFAULT, BASS_MONO_RANGE, bassMonoValue } from './ray-edits.js';
import { PLERIA_DEFAULTS, PLERIA_EMPTY_SPACE_CHOICES, PLERIA_STYLE_CHOICES, pleriaOf, pleriaValue, pleriaToggleCommand, pleriaFieldCommand } from './pleria.js';

export function sizeText(uri) {
  if (!uri.startsWith('data:')) return 'separate file';
  const bytes = (uri.length - uri.indexOf(',')) * 0.75;
  return bytes > 1e6 ? `${(bytes / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1000))} KB`;
}

const PIXEL_SIZES = [['120', 'Very chunky'], ['200', 'Chunky'], ['320', 'Fine'], ['480', 'Very fine']];
const EDGE_CHOICES = [['auto', 'Automatic'], ['smooth', 'Smooth'], ['fast', 'Fast'], ['off', 'Off']];
// 'none' and 'film' draw the same film curve while the retro look is off, so neither promises untouched colours.
const TONE_CHOICES = [['none', 'Usual'], ['film', 'Film'], ['neutral', 'Neutral']];
export const QUALITY_CHOICES = [['auto', 'Automatic'], ['high', 'High'], ['medium', 'Medium'], ['low', 'Low']];

export function createScenePanel({ root, editor, run, live, view, stage, preview }) {
  let fields = [];
  let built = null;
  const moods = createMoodSection({ editor, run, live });
  const add = (field) => { fields.push(field); return field.node; };
  const at = (path) => path.split('.').reduce((value, key) => value?.[key], editor.scene);
  const set = (path, value) => run({ type: 'scene.set', path, value });
  const plain = (path) => ({ get: () => at(path), commit: (value) => set(path, value), def: path.split('.').reduce((value, key) => value?.[key], DEFAULTS) });
  const bind = (path) => ({ ...plain(path), live: live((value) => ({ type: 'scene.set', path, value })) });
  const noLight = el('p', { class: 'hint' }, 'This scene has no lights yet. The editor lends you some while you work; add a light so it is bright in Play too.');

  // ---- the look of the whole picture ----
  const lookValue = (key) => () => editor.scene.settings.look?.[key] ?? DEFAULTS.look[key];
  /** What every look field has: its value, its help, and a reset that takes the field out. */
  const look = (key) => ({ get: lookValue(key), def: DEFAULTS.look[key], help: HELP[key], commit: (value) => set(`settings.look.${key}`, value), reset: () => set(`settings.look.${key}`, null) });
  const lookSlider = (label, key, options) => add(sliderField({ label, ...look(key), live: live((value) => ({ type: 'scene.set', path: `settings.look.${key}`, value })), ...options }));
  const retro = () => editor.scene.settings.look?.retro;
  const retroValue = (key) => retro()?.[key] ?? DEFAULTS.retro[key];
  /** These fields show only with the retro look on; off, a value turns it on. */
  const setRetro = (key, value) => (retro() ? set(`settings.look.retro.${key}`, value) : set('settings.look.retro', { [key]: value }));

  /**
   * "Measure cost": times each look effect on and off on this computer. The measuring itself is
   * in lib/look-cost.js; this is only the button and the list of results, and nothing the scene
   * keeps (no undo step, nothing in an export).
   */
  function measureCost() {
    const LABELS = {
      exposure: 'Exposure', tone: 'Tone', brightness: 'Brightness', contrast: 'Contrast',
      saturation: 'Saturation', warmth: 'Warmth', bloom: 'Glow', contact: 'Contact shadows',
      vignette: 'Dark corners', edges: 'Smooth edges',
    };
    const list = el('ul', { class: 'cost-list', role: 'status', 'aria-label': 'Measured cost of each effect', hidden: true });
    const button = el('button', { type: 'button', class: 'btn', id: 'btn-measure-cost' }, 'Measure cost');
    button.addEventListener('click', async () => {
      if (button.disabled) return;
      button.disabled = true;
      list.hidden = false;
      list.replaceChildren(el('li', {}, 'Measuring…'));
      await new Promise((resolve) => setTimeout(resolve, 60)); // so "Measuring…" is drawn
      try {
        const { costs } = editor.measureLookCost();
        list.replaceChildren(...Object.entries(costs).map(([name, text]) => el('li', {}, `${LABELS[name] ?? name}: ${text}`)));
      } catch (error) {
        list.replaceChildren(el('li', { class: 'warn' }, `Could not measure: ${error.message}`));
      }
      button.disabled = false;
    });
    return el('div', { class: 'measure-cost' }, el('div', { class: 'actions' }, button), list);
  }

  /** Ready looks, and the button that shows the picture without any while it is held. */
  function readyLooks() {
    const matches = (style) => LOOK_KEYS.every((key) => lookValue(key)() === (style.look[key] ?? DEFAULTS.look[key]));
    const styles = LOOK_STYLES.map((style) => el('button', {
      type: 'button', class: 'btn',
      onclick: () => {
        if (matches(style)) return;
        run(LOOK_KEYS.map((key) => ({ type: 'scene.set', path: `settings.look.${key}`, value: style.look[key] ?? null })), `Used the ${style.name} look.`);
      },
    }, style.name));

    const before = el('button', { type: 'button', class: 'btn hold', 'aria-pressed': 'false', title: 'Hold to see the picture without the look' }, icon('eye'), 'Before');
    before.setAttribute('aria-description', 'Hold to see the picture without the look');
    let shown = null; // what to go back to while the button is held
    const hold = (on) => {
      if (on === (shown !== null)) return;
      if (on) { shown = preview.lookShown; preview.lookShown = false; } else { preview.lookShown = shown; shown = null; }
      before.setAttribute('aria-pressed', String(on));
    };
    before.addEventListener('pointerdown', (event) => {
      if (event.button !== 0) return;
      before.setPointerCapture(event.pointerId); // so that letting go anywhere counts
      hold(true);
    });
    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture', 'blur']) before.addEventListener(type, () => hold(false));
    const holds = (event) => event.key === ' ' || event.key === 'Enter';
    before.addEventListener('keydown', (event) => { if (holds(event)) { event.preventDefault(); event.stopPropagation(); hold(true); } });
    before.addEventListener('keyup', (event) => { if (holds(event)) { event.preventDefault(); event.stopPropagation(); hold(false); } });
    before.addEventListener('contextmenu', (event) => event.preventDefault()); // a long press of a finger

    const node = el('div', { class: 'looks' },
      el('div', { class: 'actions', role: 'group', 'aria-label': 'Ready looks' }, ...styles),
      el('div', { class: 'actions' }, before));
    const refresh = () => styles.forEach((button, i) => button.setAttribute('aria-pressed', String(matches(LOOK_STYLES[i]))));
    refresh();
    return { node, refresh };
  }

  function lookParts() {
    const pixelSize = selectField({
      label: 'Pixel size',
      options: () => {
        const lines = String(retroValue('lines'));
        return PIXEL_SIZES.some(([value]) => value === lines) ? PIXEL_SIZES : [...PIXEL_SIZES, [lines, `${lines} lines`]];
      },
      get: () => String(retroValue('lines')),
      def: String(DEFAULTS.retro.lines),
      commit: (value) => setRetro('lines', Number(value)),
    });
    const dither = sliderField({
      label: 'Colour speckle', max: 8, step: 0.5, limit: 32, get: () => retroValue('dither'), def: DEFAULTS.retro.dither,
      commit: (value) => setRetro('dither', value),
      live: live((value) => ({ type: 'scene.set', path: retro() ? 'settings.look.retro.dither' : 'settings.look.retro', value: retro() ? value : { dither: value } })),
    });
    return [
      add(readyLooks()),
      add(checkField({ label: 'Show the look while editing', hint: 'Untick to compare with the plain picture', get: () => preview.lookShown, commit: (value) => { preview.lookShown = value; } })),
      groupTitle('Exposure'),
      lookSlider('Exposure', 'exposure', { max: 3, step: 0.05, limit: 8 }),
      groupTitle('Colour'),
      add(selectField({ label: 'Tone', options: TONE_CHOICES, hint: 'Usual and Film draw the same while the retro look is off. Neutral changes colours least.', ...look('tone') })),
      lookSlider('Brightness', 'brightness', { min: -1, max: 1, step: 0.05 }),
      lookSlider('Contrast', 'contrast', { min: -1, max: 1, step: 0.05 }),
      lookSlider('Saturation', 'saturation', { max: 2, step: 0.05 }),
      lookSlider('Warmth', 'warmth', { min: -1, max: 1, step: 0.05 }),
      groupTitle('Glow'),
      lookSlider('Glow around bright things', 'bloom', { max: 3, step: 0.05 }),
      lookSlider('Glow starts at brightness', 'bloomFrom', { max: 2, step: 0.05, limit: 10 }),
      groupTitle('Contact shadows'),
      lookSlider('Contact shadows', 'contact', { max: 1, step: 0.05 }),
      lookSlider('Contact shadow reach', 'contactSize', { min: 0.02, max: 2, step: 0.02 }),
      el('p', { class: 'hint' }, 'Soft dark where things touch. Phones leave it out, to stay quick.'),
      groupTitle('Dark corners'),
      lookSlider('Dark corners', 'vignette', { max: 1, step: 0.05 }),
      groupTitle('Edges'),
      add(selectField({ label: 'Smooth edges', options: EDGE_CHOICES, ...look('edges') })),
      groupTitle('Retro look'),
      add(checkField({
        label: 'Retro look', hint: 'Big pixels and few colours, like an old game', help: HELP.retro,
        get: () => Boolean(retro()), commit: (on) => set('settings.look.retro', on ? {} : null),
      })),
      add(when(pixelSize, () => Boolean(retro()))),
      add(when(dither, () => Boolean(retro()))),
      ...(() => {
        const pleriaOn = () => Boolean(pleriaOf(editor.scene.settings));
        const pleriaSlider = (label, key, help, options) => sliderField({
          label, def: PLERIA_DEFAULTS[key], help,
          get: () => pleriaValue(editor.scene.settings, key),
          commit: (value) => run(pleriaFieldCommand(editor.scene.settings, key, value)),
          live: live((value) => pleriaFieldCommand(editor.scene.settings, key, value)),
          ...options,
        });
        const minShape = pleriaSlider('Smallest shape', 'minShape', HELP.pleriaMinShape, { min: 0, max: 1, step: 0.05, digits: 2 });
        const shapeContrast = pleriaSlider('Shape contrast', 'shapeContrast', HELP.pleriaShapeContrast, { min: 0, max: 2, step: 0.05, digits: 2 });
        const lineDarkness = pleriaSlider('Line darkness', 'lineDarkness', HELP.pleriaLineDarkness, { min: 0, max: 1, step: 0.05, digits: 2 });
        const shadeVariety = pleriaSlider('Shade variety', 'shadeVariety', HELP.pleriaShadeVariety, { min: 0, max: 1, step: 0.05, digits: 2 });
        const unevenness = pleriaSlider('Unevenness', 'unevenness', HELP.pleriaUnevenness, { min: 0, max: 1, step: 0.05, digits: 2 });
        const advFields = [minShape, shapeContrast, lineDarkness, shadeVariety, unevenness];
        const advanced = section('Advanced', 'pleria-advanced', [
          minShape.node,
          el('p', { class: 'hint' }, '0 lets tiles appear at any size.'),
          shapeContrast.node,
          lineDarkness.node,
          shadeVariety.node,
          unevenness.node,
        ], { open: false, help: 'Settings that most people leave as they are.' });
        return [
          groupTitle('Pleria'),
          add(checkField({
            label: 'Pleria', hint: 'Turns the picture into a mosaic of coloured tiles', help: HELP.pleria, def: false,
            get: pleriaOn,
            commit: (on) => run(pleriaToggleCommand(on)),
          })),
          add(when(checkField({
            label: 'Follow shapes', hint: 'Pieces follow object outlines; off for plain squares', help: HELP.pleriaFollowShapes, def: PLERIA_DEFAULTS.followShapes,
            get: () => pleriaValue(editor.scene.settings, 'followShapes'),
            commit: (value) => run(pleriaFieldCommand(editor.scene.settings, 'followShapes', value)),
          }), pleriaOn)),
          add(when(selectField({
            label: 'Style', options: PLERIA_STYLE_CHOICES, def: PLERIA_DEFAULTS.style, help: HELP.pleriaStyle,
            get: () => pleriaValue(editor.scene.settings, 'style'),
            commit: (value) => run(pleriaFieldCommand(editor.scene.settings, 'style', value)),
          }), pleriaOn)),
          add(when(pleriaSlider('Smallest piece', 'minPieceSize', HELP.pleriaMinPieceSize, { min: 2, max: 24, step: 1, digits: 0 }), pleriaOn)),
          add(when(pleriaSlider('Largest piece', 'maxPieceSize', HELP.pleriaMaxPieceSize, { min: 4, max: 48, step: 1, digits: 0 }), pleriaOn)),
          add(when(checkField({
            label: 'Raised pieces', hint: 'Bevel edges and shine from scene lights', help: HELP.pleriaRaised, def: PLERIA_DEFAULTS.raised,
            get: () => pleriaValue(editor.scene.settings, 'raised'),
            commit: (value) => run(pleriaFieldCommand(editor.scene.settings, 'raised', value)),
          }), pleriaOn)),
          add(when(selectField({
            label: 'Empty space', options: PLERIA_EMPTY_SPACE_CHOICES, def: PLERIA_DEFAULTS.emptySpace, help: HELP.pleriaEmptySpace,
            get: () => pleriaValue(editor.scene.settings, 'emptySpace'),
            commit: (value) => run(pleriaFieldCommand(editor.scene.settings, 'emptySpace', value)),
          }), pleriaOn)),
          add(when(pleriaSlider('Square size', 'size', HELP.pleriaSize, { min: 2, max: 32, step: 1, digits: 0 }), pleriaOn)),
          add(when({ node: advanced, refresh() { for (const f of advFields) f.refresh(); } }, pleriaOn)),
        ];
      })(),
      groupTitle('Quality'),
      add(selectField({
        label: 'Quality', options: QUALITY_CHOICES, help: HELP.quality, def: 'auto',
        get: () => editor.scene.settings.quality ?? 'auto', commit: (value) => set('settings.quality', value),
      })),
      groupTitle('Screen'),
      add(selectField({
        label: 'Fit in the window', options: SCREEN_FIT_CHOICES, def: 'fill',
        hint: 'Fill: the picture covers the window. Keep the shape: bars where it does not fit.',
        get: () => screenOf(editor.scene.settings).fit, commit: (value) => editor.do('set-screen', { key: 'fit', value }),
      })),
      add(textField({
        label: 'Shape (width to height)', placeholder: '16:9',
        get: () => aspectText(screenOf(editor.scene.settings).aspect), commit: (text) => editor.do('set-screen', { key: 'aspect', value: text }),
      })),
      add(checkField({
        label: 'Full-screen button', hint: 'Shows a button that makes the game full screen',
        get: () => screenOf(editor.scene.settings).fullscreen, commit: (on) => editor.do('set-screen', { key: 'fullscreen', value: on }),
      })),
      add(checkField({
        label: 'Turn-phone notice', hint: 'Says "turn your phone" for a wide game held upright',
        get: () => screenOf(editor.scene.settings).turnNotice, commit: (on) => editor.do('set-screen', { key: 'turnNotice', value: on }),
      })),
      groupTitle('Walking'),
      add(checkField({
        label: 'Walk in first person', hint: 'WASD or arrows walk, drag to look, click to walk there',
        help: HELP.walk, def: WALK_DEFAULTS.enabled,
        get: () => walkOf(editor.scene.settings).enabled,
        commit: (on) => editor.do('set-walk', { key: 'enabled', value: on }),
        reset: () => editor.do('set-walk', { key: 'enabled', value: null }),
      })),
      add(numberField({
        label: 'Speed (m/s)', unit: 'm/s', min: 0.5, max: 10, step: 0.5, def: WALK_DEFAULTS.speed, help: HELP.walkSpeed,
        get: () => walkOf(editor.scene.settings).speed,
        commit: (value) => editor.do('set-walk', { key: 'speed', value }),
        reset: () => editor.do('set-walk', { key: 'speed', value: null }),
      })),
      add(numberField({
        label: 'Eye height (m)', unit: 'm', min: 0.5, max: 2.5, step: 0.1, def: WALK_DEFAULTS.eye, help: HELP.walkEye,
        get: () => walkOf(editor.scene.settings).eye,
        commit: (value) => editor.do('set-walk', { key: 'eye', value }),
        reset: () => editor.do('set-walk', { key: 'eye', value: null }),
      })),
      groupTitle('Speed on this computer'),
      measureCost(),
    ];
  }

  // ---- ready surroundings ----
  let envLibrary = null;
  let envError = null;
  let envWanted = null; // what was clicked last; that one wins while files load

  function readySurroundingsField() {
    const body = el('div', { class: 'preset-picker' });
    const status = el('p', { class: 'hint warn', role: 'status', hidden: true });
    const grid = el('div', { class: 'preset-grid env-grid', role: 'group', 'aria-label': 'Ready surroundings' });

    const currentAsset = () => editor.scene.settings.environment?.asset ?? '';
    const use = async (preset) => {
      const { scene } = editor;
      envWanted = preset;
      const wanted = () => envWanted === preset && scene === editor.scene;
      envError = null;
      try {
        const commands = await applyEnvironmentPresetCommands(scene, preset);
        if (wanted()) run(commands, `Used ${preset.name} surroundings.`);
      } catch (error) {
        if (wanted()) envError = `${preset.name} could not be used. ${error.message}`;
      }
      render();
    };

    let complete = false; // the cards of the library are there
    const updateStates = () => {
      const active = currentAsset();
      for (const button of grid.querySelectorAll('button[data-env]')) {
        const isActive = button.dataset.env === 'none' ? !active : active === button.dataset.env;
        button.setAttribute('aria-pressed', isActive ? 'true' : 'false');
      }
    };
    const render = () => {
      status.hidden = !envError;
      status.textContent = envError ?? '';
      if (complete) { updateStates(); return; }
      const active = currentAsset();
      const noneBtn = el('button', {
        type: 'button',
        class: 'preset-card',
        'aria-pressed': !active ? 'true' : 'false',
        dataset: { env: 'none' },
        onclick: () => {
          envWanted = null;
          envError = null;
          if (currentAsset()) run({ type: 'scene.set', path: 'settings.environment', value: null }, 'Surroundings turned off.');
          render();
        },
      }, el('span', { class: 'preset-swatch env-swatch env-none', 'aria-hidden': 'true' }), el('span', { class: 'preset-name' }, 'None'));

      if (!envLibrary) {
        grid.replaceChildren(noneBtn, el('p', { class: 'hint' }, envError ? '' : 'Loading surroundings…'));
        return;
      }
      complete = true;
      grid.replaceChildren(noneBtn, ...envLibrary.presets.map((preset) => {
        const swatch = el('span', { class: 'preset-swatch env-swatch', 'aria-hidden': 'true' });
        swatch.style.background = `linear-gradient(180deg, ${preset.sky ?? '#405070'} 0%, ${preset.ground ?? '#20242c'} 100%)`;
        if (preset.uri) {
          swatch.append(el('img', {
            src: environmentAssetUrl(preset.uri),
            alt: '',
            loading: 'lazy',
            decoding: 'async',
          }));
        }
        return el('button', {
          type: 'button',
          class: 'preset-card',
          'aria-pressed': active === preset.id ? 'true' : 'false',
          dataset: { env: preset.id },
          onclick: () => use(preset),
        }, swatch, el('span', { class: 'preset-name' }, preset.name));
      }));
    };

    const showSky = checkField({
      label: 'Show as sky', hint: 'Covers the sky colour below',
      def: DEFAULTS.environment.show,
      get: () => editor.scene.settings.environment?.show ?? DEFAULTS.environment.show,
      commit: (on) => set('settings.environment.show', on),
    });
    const envLight = sliderField({
      label: 'Surroundings light',
      max: 3,
      step: 0.05,
      def: DEFAULTS.environment.light,
      get: () => editor.scene.settings.environment?.light ?? DEFAULTS.environment.light,
      commit: (value) => set('settings.environment.light', value),
      live: live((value) => ({ type: 'scene.set', path: 'settings.environment.light', value })),
    });
    const controls = el('div', { class: 'env-controls' }, showSky.node, envLight.node);

    const refresh = () => {
      controls.hidden = !currentAsset();
      showSky.refresh();
      envLight.refresh();
      render();
    };

    body.append(el('span', { class: 'label' }, 'Ready surroundings'), status, grid, controls);
    if (!envLibrary) {
      loadEnvironmentLibrary()
        .then((lib) => { envLibrary = lib; envError = null; render(); })
        .catch((error) => { envError = error?.message || 'Could not load ready surroundings.'; render(); });
    }
    refresh();
    return { node: body, refresh };
  }

  /** The prefab list: one row per template, fresh whenever the table or its copies change. */
  function prefabGroup() {
    const list = el('div', { class: 'prefab-list' });
    const empty = el('p', { class: 'hint' }, 'None yet. Pick an object and press its Make "<name>" a prefab button in Details.');
    let key = null;
    const render = () => {
      const next = prefabListKey(editor.scene);
      if (next === key) return;
      key = next;
      const rows = prefabRows(editor.scene);
      empty.hidden = rows.length > 0;
      list.replaceChildren(...rows.map((row) => el('div', { class: 'prefab-row' },
        el('strong', null, row.name),
        el('small', null, `${row.copies} cop${row.copies === 1 ? 'y' : 'ies'} in the scene${row.parts ? `, ${row.parts} part${row.parts === 1 ? '' : 's'}` : ''}${row.nested.length ? ', holds other prefabs' : ''}`),
        el('div', { class: 'prefab-actions' },
          el('button', { type: 'button', class: 'btn', onclick: () => editor.do('prefab.instantiate', { id: row.id }) }, 'Put one more'),
          el('button', { type: 'button', class: 'btn danger', onclick: () => editor.do('prefab.remove', { id: row.id }) }, 'Remove')))));
    };
    render();
    return { node: el('div', null, empty, list), refresh: render };
  }

  /**
   * The Story part of the Scene tab: the story file, where it starts, its text box, and its
   * characters. Drawn again only when the story, its files, pictures or objects change.
   */
  function storyGroup() {
    const list = el('div', { class: 'story-group' });
    let key = null;
    const render = () => {
      const scene = editor.scene;
      const next = JSON.stringify([scene.story ?? null, storyChoices(scene), Object.keys(scene.assets?.textures ?? {}), scene.entities.map((e) => [e.id, e.name])]);
      if (next === key) return;
      key = next;
      list.replaceChildren(...storyRows());
    };
    render();
    return { node: list, refresh: render };
  }

  function storyRows() {
    const scene = editor.scene;
    const story = scene.story;
    const stories = storyChoices(scene);
    if (!story) {
      if (!stories.length) {
        return [
          el('p', { class: 'hint' }, 'No story in this scene yet. Import a Pen to Ink or Ink story first; it then shows here to turn on.'),
          el('div', { class: 'actions' }, el('button', { type: 'button', class: 'btn', id: 'btn-story-import', onclick: () => editor.do('story.pick') }, icon('folder'), 'Import a story')),
        ];
      }
      const pick = el('select', { id: 'story-pick', 'aria-label': 'Story file' }, ...stories.map(([id, name]) => el('option', { value: id }, name)));
      return [
        el('p', { class: 'hint' }, 'No story is on in this scene. Pick a story file and turn it on: it starts when Play begins.'),
        el('div', { class: 'field' }, el('label', { for: 'story-pick' }, 'Story file'), pick),
        el('div', { class: 'actions' }, el('button', {
          type: 'button', class: 'btn', id: 'btn-story-on', title: HELP.storyScene,
          onclick: () => run({ type: 'story.set', story: { asset: pick.value, startKnot: null, autoStart: true, hud: 'bottom' } }, 'Story turned on for this scene.'),
        }, 'Turn on story')),
      ];
    }
    const characters = story.characters ?? {};
    const textures = scene.assets?.textures ?? {};
    const portraitChoices = [['', 'None'], ...Object.keys(textures).map((id) => [id, textures[id].name || id])];
    const objectChoices = [['', 'None'], ...scene.entities.map((e) => [e.id, e.name || e.id])];
    const rows = [
      selectField({ label: 'Story file', options: stories, get: () => story.asset, commit: (value) => run({ type: 'story.set', path: 'asset', value }), help: HELP.storyFile }).node,
      textField({ label: 'Start at knot', placeholder: 'The top of the story', maxlength: 128, get: () => story.startKnot ?? '', commit: (value) => run({ type: 'story.set', path: 'startKnot', value: value.trim() || null }), help: HELP.storyStart }).node,
      checkField({ label: 'Start when Play begins', get: () => story.autoStart !== false, commit: (value) => run({ type: 'story.set', path: 'autoStart', value }), help: HELP.storyAuto }).node,
      selectField({ label: 'Text box', options: HUD_CHOICES, get: () => story.hud ?? 'bottom', commit: (value) => run({ type: 'story.set', path: 'hud', value }), help: HELP.storyHud }).node,
      groupTitle('Characters'),
    ];
    for (const [cid, char] of Object.entries(characters)) {
      rows.push(el('div', { class: 'story-character', dataset: { character: cid } },
        textField({ label: `${char.name} name`, maxlength: 120, get: () => characters[cid]?.name ?? '', commit: (value) => { const name = value.trim(); if (name) run({ type: 'story.set', path: `characters.${cid}.name`, value: name }); }, help: HELP.storyCharacters }).node,
        textField({ label: 'Colour', placeholder: '#7fd4d8', maxlength: 7, get: () => characters[cid]?.color ?? '', commit: (value) => run({ type: 'story.set', path: `characters.${cid}.color`, value: value.trim() || null }) }).node,
        selectField({ label: 'Picture', options: portraitChoices, get: () => characters[cid]?.portrait ?? '', commit: (value) => run({ type: 'story.set', path: `characters.${cid}.portrait`, value: value || null }) }).node,
        selectField({ label: 'Object it stands by', options: objectChoices, get: () => characters[cid]?.entityId ?? '', commit: (value) => run({ type: 'story.set', path: `characters.${cid}.entityId`, value: value || null }) }).node,
        el('button', { type: 'button', class: 'btn danger', onclick: () => run({ type: 'story.set', path: `characters.${cid}`, value: null }, 'Character removed. Undo brings it back.') }, 'Remove character'),
      ));
    }
    rows.push(el('div', { class: 'actions' },
      el('button', { type: 'button', class: 'btn', id: 'btn-story-character', onclick: () => run({ type: 'story.set', path: `characters.${newCharacterId(characters)}`, value: { name: 'New character' } }, 'Character added.') }, 'Add character'),
      el('button', { type: 'button', class: 'btn danger', id: 'btn-story-off', onclick: () => run({ type: 'story.clear' }, 'Story turned off. Undo brings it back.') }, 'Turn off story')));
    return rows;
  }

  function build() {
    fields = [];
    root.replaceChildren(
      el('div', { class: 'block' }, add(textField({ label: 'Scene name', get: () => editor.scene.name, commit: (value) => value.trim() && set('name', value.trim()) }))),
      section('Sky and light', 'sky', [
        add(readySurroundingsField()),
        add(colorField({ label: 'Sky', def: DEFAULTS.settings.sky.color, ...bind('settings.sky.color') })),
        add(colorField({ label: 'Overall light', def: DEFAULTS.settings.ambient.color, ...bind('settings.ambient.color') })),
        add(sliderField({ label: 'Light level', max: 3, step: 0.05, limit: 100, def: DEFAULTS.settings.ambient.intensity, ...bind('settings.ambient.intensity') })),
        noLight,
        add(checkField({ label: 'Fog', ...plain('settings.fog.enabled') })),
        add(colorField({ label: 'Fog colour', def: DEFAULTS.settings.fog.color, ...bind('settings.fog.color') })),
        add(numberField({ label: 'Fog starts at', unit: 'm', min: 0, step: 1, ...plain('settings.fog.near') })),
        add(numberField({ label: 'Fog hides all at', unit: 'm', min: 0.1, step: 1, ...plain('settings.fog.far') })),
      ]),
      section('Look of the picture', 'scene-look', lookParts(), { open: Boolean(editor.scene.settings.look) }),
      add(moods.mount()),
      section('Start view', 'camera', [
        el('p', { class: 'hint' }, 'What people see first when the game starts.'),
        el('div', { class: 'actions' },
          el('button', { type: 'button', class: 'btn', onclick: () => {
            const now = view.current();
            run([
              { type: 'scene.set', path: 'settings.camera.position', value: now.position },
              { type: 'scene.set', path: 'settings.camera.target', value: now.target },
            ], 'The game now starts from this view.');
          } }, icon('camera'), 'Use this view'),
          el('button', { type: 'button', class: 'btn', onclick: () => view.from(editor.scene.settings.camera) }, icon('eye'), 'Show it')),
        add(sliderField({ label: 'Zoom angle', min: 15, max: 110, step: 1, digits: 0, limit: 179, def: DEFAULTS.settings.camera.fov, ...bind('settings.camera.fov') })),
        add(vectorField({ label: 'Stands at', step: 0.1, ...plain('settings.camera.position') })),
        add(vectorField({ label: 'Looks at', step: 0.1, ...plain('settings.camera.target') })),
      ]),
      section('Sound', 'scene-sound', [
        add(checkField({
          label: 'Limiter', hint: 'Stops crackling when many loud sounds play at once', def: DEFAULTS.settings.audio.limiter,
          get: () => Boolean(editor.scene.settings.audio?.limiter), commit: (value) => set('settings.audio.limiter', value),
        })),
        add(checkField({
          label: 'Ray-traced sound', hint: 'Walls, doors and rooms change how sounds reach the player. Old scenes keep it off.', def: DEFAULTS.settings.audio.rays,
          get: () => Boolean(editor.scene.settings.audio?.rays), commit: (value) => set('settings.audio.rays', value),
        })),
        add(selectField({
          label: 'Ray quality', hint: 'Low is for phones. High traces more rays and adds early echoes.', def: 'low',
          options: [['low', 'Low (phones)'], ['high', 'High (more work)']],
          get: () => editor.scene.settings.audio?.raysQuality ?? 'low', commit: (value) => set('settings.audio.raysQuality', value),
        })),
        add(checkField({
          label: 'Bass to mono', hint: 'Low sounds come from the middle, the same in both ears. On by default when room sound or effects are on (helps headphones).', def: BASS_MONO_DEFAULT.enabled,
          get: () => editor.scene.settings.audio?.bassMono?.enabled !== false,
          // Core allows the two leaves only (settings.audio.bassMono.enabled and .crossover), so each is its own change.
          commit: (value) => set('settings.audio.bassMono.enabled', Boolean(value)),
        })),
        add(when(numberField({
          label: 'Bass to mono cut-off', unit: 'Hz', step: 1, min: BASS_MONO_RANGE.min, max: BASS_MONO_RANGE.max, digits: 0, def: BASS_MONO_DEFAULT.crossover,
          get: () => editor.scene.settings.audio?.bassMono?.crossover ?? BASS_MONO_DEFAULT.crossover,
          commit: (value) => set('settings.audio.bassMono.crossover', bassMonoValue(editor.scene.settings.audio?.bassMono, { crossover: value }).crossover),
        }), () => editor.scene.settings.audio?.bassMono?.enabled !== false)),
        add(checkField({
          label: 'Show the sound rays of the selected object', hint: 'For checking only, not in the game. Green: a clear path. Red: blocked. Amber: round by a door.',
          get: () => stage.raysShown, commit: (value) => stage.setRays(value),
        })),
      ], { open: false }),
      section('Gravity', 'gravity', [add(vectorField({ label: 'Pull (m/s²)', step: 0.5, ...plain('settings.gravity') }))], { open: false }),
      section('Story', 'scene-story', [add(storyGroup())], { open: Boolean(editor.scene.story), help: HELP.storyScene }),
      section('Files', 'files', [
        el('p', { class: 'hint' }, 'Pictures, models, sounds, videos and scripts of this scene are listed in Files, with what uses each one.'),
        el('div', { class: 'actions' }, el('button', { type: 'button', class: 'btn', id: 'btn-show-files', onclick: () => editor.do('files.show') }, icon('folder'), 'Show in Files')),
      ]),
      section('Reusable objects (prefabs)', 'prefabs', [
        el('p', { class: 'hint' }, 'A prefab is changed once and every copy takes it.'),
        add(prefabGroup()),
      ], { open: prefabRows(editor.scene).length > 0, help: HELP.prefab }),
      section('Editor view', 'view', [
        add(checkField({ label: 'Show the floor grid', get: () => stage.gridShown, commit: (value) => stage.setGrid(value) })),
        add(checkField({ label: 'Show all solid shapes', hint: 'Green lines around everything that can be touched', get: () => stage.solidsShown, commit: (value) => stage.setSolids(value) })),
        add(selectField({
          label: 'Snap step', get: () => String(view.snapStep()), commit: (value) => view.setSnapStep(Number(value)),
          options: [['0', 'Off'], ['0.05', '5 cm'], ['0.1', '10 cm'], ['0.25', '25 cm'], ['0.5', '50 cm'], ['1', '1 metre']],
        })),
      ]),
    );
  }

  return {
    update() {
      if (built !== editor.scene) {
        built = editor.scene;
        build();
      } else for (const field of fields) field.refresh();
      noLight.hidden = editor.scene.size === 0 || editor.scene.settings.environment?.light > 0 || editor.scene.entities.some((entity) => entity.components.light);
    },
  };
}
