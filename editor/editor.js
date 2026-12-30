// Mini Engine editor. Wires the core (scene + history), the 3D stage and the panels together.
//
// The `editor` object below is what panels get (docs/SWARM_PLAN.md, section 4):
//   core, scene, history, execute(commands), selectedId, select(id), on(event, fn),
//   viewport, sceneView, animation, loader, setStatus(text)
// Events: change, select, play, stop, pause, script-error, log, scene (another scene was opened).
// `scene`, `history`, `sceneView` and `loader` are replaced when another scene is opened; the
// panels are mounted again at that moment, so they may keep what they read while mounting.

import * as core from '../core/index.js';
import { NOT_BUILT, syncGraphs } from '../runtime/scripting/graph/sync.js';
import { SceneView } from '../runtime/scene-view.js';
import { createAssetLoader, describeClips } from '../runtime/assets.js';
import { createAnimationSystem } from '../runtime/animation/animation.js';
import { resolveQuality } from '../runtime/quality.js';
import { clone as cloneModel } from '../vendor/three/utils/SkeletonUtils.js';
import { TABS, PANELS } from './panels/registry.js';
import { $, el, icon, isTyping, tidy, downloadText, slugify } from './lib/dom.js';
import { createLayout } from './lib/layout.js';
import { createWindowMenu } from './lib/window-menu.js';
import { actionFor, keyMap } from './lib/keys.js';
import { createSettingFind } from './lib/find-setting.js';
import { createStage } from './lib/stage.js';
import { mountDrops } from './lib/asset-drop.js';
import { createOutliner } from './lib/outliner.js';
import { MATERIAL_MAP_KEYS } from '../core/schema-look.js';
import { createInspector } from './lib/inspector.js';
import { createScenePanel, QUALITY_CHOICES } from './lib/scene-panel.js';
import { walkNeeded } from './lib/walk.js';
import { createPreview } from './lib/preview.js';
import { addAndSelect, createActions, freeSpot, MENUS, sunIfDark, TOOL_NAMES } from './actions.js';
import { createBreakpointStore, breakpointProblem, clearAllStops } from './lib/breakpoints.js';
import { createConsole } from './lib/console.js';
import { measureLookCost } from './lib/look-cost.js';
import { createMoodView } from './lib/mood-view.js';
import { createAutosave } from './lib/autosave.js';
import { ACCEPT, kindOfFile, readAssetFile, freeId, shrinkPicture, blobToDataUri, pictureAddress, inlineAssets, hasRelativeAssets, soundWarning } from './lib/files.js';
import { BUDGETS, budgetRows, findings, measureScene, measureTriangles, optimizePlan, pictureSize, usedPictureIds } from './lib/budget.js';
import { plainError } from './lib/plain-errors.js';
import { playSceneSet } from './lib/play-scenes.js';
import { slowMotionValue, slowMotionAfterLook, slowMotionView, inspectRows } from './lib/look-inside.js';
import { frameLine, partRows, restLine, slowRows, slowChanges, reportFileText } from './lib/profile-view.js';
import { createProjectPanel } from './lib/project-panel.js';
import {
  newProjectModel, addSceneToModel, openProjectModel, withOpenName, projectForRecord, projectFromRecord, projectFiles, findProjectText, projectScenes,
  removeSceneFromModel,
} from './lib/project-model.js';
import { copySubtree, copyBelongings, pasteCommands, freePasteOffset, reparentCommands, uniqueName, freeName, transformCommands } from './lib/edits.js';
import { keepCommands, liveOps } from './lib/live-edits.js';
import { exportNote, megabytes } from './lib/export-note.js';

const PLAYER_URL = '../runtime/player.js';
const RUNTIME_FILE = '../runtime/dist/mini-engine.runtime.js';
const PHYSICS_FILE = '../runtime/dist/mini-engine.physics.js';
const UI_FILE = '../runtime/dist/mini-engine.ui.js';
const WALK_FILE = '../runtime/dist/mini-engine.walk.js';
const PARTICLE_FILE = '../runtime/dist/mini-engine.particles.js';
const OCCLUSION_FILE = '../runtime/dist/mini-engine.occlusion.js';
const lookFile = (part) => `../runtime/dist/mini-engine.look-${part}.js`;
const audioFile = (part) => `../runtime/dist/mini-engine.audio-${part}.js`;
const modelFile = (part) => `../runtime/dist/mini-engine.models-${part}.js`;
const AUDIO_URL = '../runtime/audio/audio.js';
const WATCH_URL = '../runtime/scripting/graph/watch.js';
// The collision wireframe is the editor's own overlay class: exports never load it.
const LOOK_URL = '../runtime/render/collision-wireframe.js';
// The same size at which the CLI warns (docs/design/audio-dsp.md, section 6).
const VIDEO_WARNING_BYTES = 20 * 1000 * 1000; // D24
const EXAMPLES_FILE = '../examples/index.json';

// ---------------------------------------------------------------------------
// Messages
// ---------------------------------------------------------------------------

let toastTimer = 0;
function setStatus(text, { problem = false, warning = false } = {}) {
  const toast = $('toast');
  if (toast.textContent !== text) toast.textContent = text;
  toast.classList.toggle('problem', problem);
  toast.classList.toggle('warning', warning);
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { toast.textContent = ''; toast.className = 'toast'; }, problem ? 9000 : 4000);
}

/**
 * What scripts write with game.log(), over the game. Always the newest line, and at most one new
 * line a second however much a script writes. A warning or an error stays until its time is over.
 */
const LOG_EVERY = 1000;
let nextLog = '';
let logTimer = 0;
let lastLog = -Infinity;
function showLog(text) {
  if (!text.trim()) return;
  nextLog = text.length > 200 ? `${text.slice(0, 200)}…` : text;
  if (!logTimer) logTimer = setTimeout(drawLog, Math.max(0, lastLog + LOG_EVERY - performance.now()));
}
function drawLog() {
  const { classList, textContent } = $('toast');
  if (textContent && (classList.contains('problem') || classList.contains('warning'))) {
    logTimer = setTimeout(drawLog, LOG_EVERY / 4);
    return;
  }
  logTimer = 0;
  lastLog = performance.now();
  setStatus(nextLog);
}
function forgetLog() {
  clearTimeout(logTimer);
  logTimer = 0;
}
const firstLine = (error) => String(error?.message ?? error).split('\n')[0].slice(0, 300);
const complain = (what, error) => setStatus(error ? `${what} ${firstLine(error)}` : what, { problem: true });

// ---------------------------------------------------------------------------
// The editor object
// ---------------------------------------------------------------------------

const listeners = new Map();
function emit(event, payload) {
  for (const fn of [...(listeners.get(event) ?? [])]) {
    try { fn(payload); } catch (error) { console.error(error); }
  }
}

/** Where panels put their toolbar buttons: the end of the toolbar over the 3D view. */
const viewTools = el('span', { id: 'view-tools', class: 'tool-slot' });

/** The Console's messages: what scripts said and what went wrong, kept for the present Play run. */
const consoleLog = createConsole();

const editor = {
  core,
  /** The element for a named place a panel may put a control in; see panels/registry.js. */
  slot: (name) => (name === 'view-tools' ? viewTools : null),
  scene: null,
  /** The open project model (editor/lib/project-model.js) for game.loadScene; null while no project is open. */
  project: null,
  history: null,
  playValue: (id, path) => playValue(id, path),
  sceneView: null,
  loader: null,
  viewport: null,
  animation: createAnimationSystem(),
  selectedId: null,
  /** Objects picked in the list for arranging (multi-select): a Set of entity ids. */
  picked: new Set(),
  isPlaying: false,
  /** Runs one command or a list of them as one undo step. Throws when the core refuses. */
  execute(commands) {
    stage.letGo(); // a handle that is still held: its drag is a step of its own, before this one
    if (editor.isPlaying) return playEdit(commands);
    return editor.history.execute(commands);
  },
  select,
  on(event, fn) {
    if (!listeners.has(event)) listeners.set(event, new Set());
    listeners.get(event).add(fn);
    return () => listeners.get(event).delete(fn);
  },
  setStatus,
  /** The Console's message store (lib/console.js): add, clear, entries, subscribe. */
  console: consoleLog,
  /** The mood on show and the making of a new one (lib/mood-view.js). */
  mood: null,
  emit,
  /** Opens a tab by its id. */
  showTab: (id) => layout.show(id),
  sizeOf: (id) => stage.sizeOf(id),
  /** Where the editor looks from: { position, target, fov }. */
  cameraView: () => stage.exactView(),
  /** Looks from a saved view. Not an edit, so there is nothing to undo. */
  jumpTo(view) {
    if (stage.navigation.mode === 'fly') setFly(false);
    stage.jumpTo(view);
  },
  /** What the addresses in the scene are relative to. */
  baseUrl: () => sceneBase ?? location.href,
  /** Phone only: closes the panel below the 3D view, so something over the view has room. */
  closeSheet: () => { if (phone.matches) layout.closeSheet(); },
  /** Shows the block canvas of one object's visual script. */
  openBlocks(entityId, scriptId) {
    select(entityId);
    layout.show('blocks');
    emit('open-blocks', { entityId, scriptId });
  },
  /** What says which blocks run; null until the player is loaded. See graph/watch.js. */
  watch: () => watch,
  /** The breakpoints kept for a script, and the stop the game is on now (null when none). For the Breakpoints box. */
  breakpointsOf: (scriptId) => breakpointStore.list(scriptId),
  breakHit: () => breakHit,
  valueText: (value) => (watching ? watching.valueText(value) : ''),
};
window.miniEngine = editor;

/** Runs commands and shows a refusal as a message. Returns the result, or null. */
function run(commands, message) {
  if (Array.isArray(commands) && commands.length === 0) return null;
  try {
    const result = editor.execute(commands);
    if (message) setStatus(message);
    return result;
  } catch (error) {
    complain('That did not work:', error);
    return null;
  }
}

/**
 * For sliders and colour pickers: the scene follows the drag, and the whole drag is one undo
 * step. live(make) returns a function to call with each value; call its end() when done.
 */
let quiet = false;
function live(make) {
  let depth = -1;
  const push = (value) => {
    stage.letGo();
    if (depth >= 0 && editor.history.undoDepth === depth) {
      quiet = true;
      try { editor.history.undo(); } finally { quiet = false; }
    }
    depth = run(make(value)) === null ? -1 : editor.history.undoDepth;
  };
  push.end = () => { depth = -1; };
  /** The drag was not meant: its step is taken back. */
  push.cancel = () => {
    if (depth >= 0 && editor.history.undoDepth === depth) editor.history.undo();
    depth = -1;
  };
  return push;
}

// ---------------------------------------------------------------------------
// The 3D view. The rest of the editor must keep working without it.
// ---------------------------------------------------------------------------

editor.mood = createMoodView({ editor, changed: showMood });

/** Draws what the mood view says now: another mood, the plain scene, or a mood being made. */
function showMood() {
  stage.letGo();
  stage.sync();
  refresh();
  emit('mood', editor.mood.shown);
}

const canvas = $('viewport');
let stage;
let has3D = true;
try {
  stage = createStage({ canvas, onPick, onTransform: commitHandle, onStats: showStats, mood: editor.mood, onHoldFly: (on) => setFly(on, { held: true }) });
} catch (error) {
  console.warn('[Mini Engine] No 3D view:', firstLine(error));
  has3D = false;
  const nothing = new Proxy(() => null, { get: (_, key) => (key === Symbol.toPrimitive ? () => '' : key === 'then' ? undefined : nothing), apply: () => null, set: () => true });
  stage = nothing;
}
editor.viewport = has3D ? stage.viewport : null;

let snapOn = false;
let snapStep = 0.25;
const view = {
  current: () => (has3D ? stage.currentView() : editor.scene.settings.camera),
  from: (camera) => stage.viewFrom(camera),
  /** 0 = off. The magnet button brings the last step back. */
  snapStep: () => (snapOn ? snapStep : 0),
  setSnapStep(value) { if (value) snapStep = value; setSnap(Boolean(value)); },
};

function showStats(stats) {
  $('stats').textContent = editor.isPlaying ? `${stats.fps} fps, ${stats.draws} draws` : `${stats.draws} draws, ${stats.triangles.toLocaleString('en')} triangles`;
}

// ---------------------------------------------------------------------------
// Panels
// ---------------------------------------------------------------------------

const phone = matchMedia('(max-width: 899px)');
const layout = createLayout({
  tabs: TABS,
  boxes: { left: $('side-left'), rightTop: $('side-top'), right: $('side-right'), bottom: $('side-wide') },
  strips: { right: $('side-tabs'), bottom: $('wide-tabs') },
  splitter: $('side-splitter'), dock: $('dock'), phone,
  behind: { add: $('btn-add').parentElement },
  run: (id, args) => editor.do(id, args),
  moved: (label, area) => setStatus(`${label} is now at the ${area.toLowerCase()}.`),
});
for (const tab of TABS) layout.addTab(tab);
// A phone's only way in during Play: opens Details, and a second tap closes it again.
$('btn-edit-play').addEventListener('click', () => (layout.pane('object').hidden ? layout.show('object') : layout.closeSheet()));
// One box holds everything that can be added. It is in the Add sheet on a phone; on a computer it
// is behind the Add button, and large in the middle of the view while the scene is empty.
layout.pane('add').append(el('h2', null, 'Add'), el('div', { id: 'add-box' },
  el('input', { type: 'search', id: 'add-search', placeholder: 'Find what to add', 'aria-label': 'Find what to add', autocomplete: 'off' }),
  el('div', { class: 'tray', id: 'tray' }),
  el('p', { class: 'hint', id: 'add-none', role: 'status', hidden: true }, 'Nothing by that name.')));
// "Pick several": the bar of arrange buttons for the objects picked in the list.
const pickedCount = el('span', { class: 'picked-count', id: 'picked-count' });
const pickedBar = el('div', { class: 'picked-many', id: 'picked-many', role: 'group', 'aria-label': 'Picked objects', hidden: true },
  pickedCount,
  el('button', { type: 'button', class: 'btn', onclick: () => editor.do('align', { axis: 'x' }) }, 'Line up X'),
  el('button', { type: 'button', class: 'btn', onclick: () => editor.do('align', { axis: 'y' }) }, 'Y'),
  el('button', { type: 'button', class: 'btn', onclick: () => editor.do('align', { axis: 'z' }) }, 'Z'),
  el('button', { type: 'button', class: 'btn', onclick: () => editor.do('distribute', { axis: 'x' }) }, 'Space evenly'),
  el('button', { type: 'button', class: 'btn', onclick: () => editor.do('measure') }, 'Measure'),
  el('button', { type: 'button', class: 'btn', onclick: () => clearPicks() }, 'Clear'));
layout.pane('objects').append(
  el('div', { class: 'pane-head' }, el('h2', null, 'Objects'), el('span', { id: 'entity-count' }),
    el('button', { type: 'button', class: 'btn', id: 'btn-pick-several', 'aria-pressed': 'false', onclick: () => setPickMode(!pickMode) }, 'Pick several')),
  el('input', { type: 'search', id: 'object-search', placeholder: 'Find an object', 'aria-label': 'Find an object', autocomplete: 'off' }),
  pickedBar,
  el('div', { class: 'tree' },
    el('p', { class: 'hint', id: 'outliner-empty' }, 'Nothing here yet. Add a shape to begin.'),
    el('ul', { id: 'outliner-list', role: 'tree', 'aria-label': 'Objects in the scene' })),
);
layout.pane('object').append(el('div', { id: 'object-fields' }));
layout.pane('scene').append(el('div', { id: 'scene-fields' }), el('div', { id: 'project-fields' }));
const finds = { object: createSettingFind({ pane: layout.pane('object') }), scene: createSettingFind({ pane: layout.pane('scene') }) };

let pickMode = false; // "Pick several" is on: a tap in the list picks an object instead of selecting it
const outliner = createOutliner({
  list: $('outliner-list'),
  search: $('object-search'),
  getScene: () => editor.scene,
  getSelected: () => editor.selectedId,
  isHidden: (id) => has3D && stage.isHidden(id),
  isPicked: (id) => editor.picked.has(id),
  pickMode: () => pickMode,
  onTogglePick: togglePick,
  onSelect: select,
  onHide: (id, value) => editor.do('hide', { id, value }),
  onRename: (id, value) => run({ type: 'entity.set', id, path: 'name', value }),
  onReparent: (id, parent) => run(reparentCommands(editor.sceneView, editor.scene.get(id), parent),
    parent ? `Moved inside ${editor.scene.get(parent).name}.` : 'Moved to the top of the list.'),
});

/** Picks or unpicks one object for arranging. Ctrl-click in the list, or the Pick-several mode. */
function togglePick(id) {
  if (!id || !editor.scene.has(id)) return;
  if (editor.picked.has(id)) editor.picked.delete(id);
  else editor.picked.add(id);
  refresh();
}

/** Unpicks everything. Esc does this together with deselecting. */
function clearPicks() {
  if (editor.picked.size === 0) return;
  editor.picked.clear();
  refresh();
}

/** Turns the Pick-several mode of the list on and off. */
function setPickMode(on) {
  pickMode = on;
  $('btn-pick-several').setAttribute('aria-pressed', String(on));
  setStatus(on ? 'Pick several: tap objects in the list; line them up or space them evenly from the bar.' : 'Picking is off again.');
}
const preview = createPreview({ editor, mood: editor.mood, warn: (message) => setStatus(message, { warning: true }) });
editor.captureReflections = () => preview.captureReflections?.();
/** Times each look effect on and off on this computer; see editor/lib/look-cost.js. */
editor.measureLookCost = () => measureLookCost({
  viewport: editor.viewport,
  quality: resolveQuality(editor.scene.settings.quality),
  warn: (message) => setStatus(message, { warning: true }),
});
/** "Show movement" for screens: read it without an argument, set it with one. */
function movement(value) {
  if (value !== undefined) preview.moving = value;
  return preview.moving;
}
const actions = { replayEffect: (id) => { editor.sceneView.effects?.get(id)?.begin(); editor.viewport?.requestRender(); }, duplicate: () => editor.do('duplicate'), remove: () => editor.do('remove'), floor: () => editor.do('put-on-floor'), prepareSound: () => { loadSound(); }, testSound, stopSound, movement };
const inspector = createInspector({ root: $('object-fields'), editor, run, live, actions, pickFile: (kind, use) => pickFile(kind, true, use), setStatus, complain });
const scenePanel = createScenePanel({ root: $('scene-fields'), editor, run, live, view, stage, preview });
// The project's changes are kept in the project, not in the scene, so one flag (`unsaved`) covers all of them.
// `removed` is the project from before the last Remove, for Put back; any other project change clears it.
let removed = null;
/** The scene's name when it was shown. refresh() compares against it, so a row changes only on a real rename. */
let shownSceneName = null;
/** Stores a project change: marks it unsaved, keeps it in the browser copy and redraws the panel. */
function setProject(model, { keepPutBack = false } = {}) {
  editor.project = model;
  if (!keepPutBack) removed = null;
  unsaved = true;
  autosave.touch();
  projectPanel.render();
}
/** Saves the open scene into the project, then shows the listed scene. Nothing is lost, so it does not ask. */
async function switchProjectScene(id) {
  const model = editor.project;
  if (!model || model.current === id) return;
  removed = null;
  stopPlay();
  flushPanels();
  try {
    const data = projectScenes(model, editor.scene.toJSON());
    await replaceScene(data[id], { base: model.base, dirty: unsaved, project: { ...model, data, current: id } }, `Opened scene "${id}".`);
  } catch (error) {
    complain(`Scene "${id}" could not be opened.`, error);
  }
}
function makeProjectFromScene() {
  const scene = editor.scene.toJSON();
  removed = null;
  setProject(addSceneToModel(newProjectModel({ name: editor.scene.name || 'Project', base: sceneBase }), { id: 'main', file: 'main.json', name: scene.name, scene }));
  setStatus('Made a project from this scene. Add more scenes in the Project part.');
}
/** Asks, then removes a listed scene. Put back brings it back until another project change. */
async function removeProjectScene(row) {
  const model = editor.project;
  if (!model) return;
  const name = row.name || row.id;
  const count = model.data[row.id]?.entities?.length ?? 0;
  const answer = await ask({
    title: `Remove “${name}”?`,
    text: `${count === 1 ? 'Its one object goes' : `Its ${count} objects go`} with it. Put back, under the scene list, brings it back until you change something else in the project.`,
    buttons: [['cancel', 'Cancel', 'quiet'], ['remove', 'Remove scene', 'primary']],
  });
  if (answer !== 'remove' || editor.project !== model) return;
  try {
    const next = removeSceneFromModel(model, row.id);
    setProject(next);
    removed = { model, name };
    projectPanel.render();
    setStatus(`Removed “${name}”. Put back is under the scene list until you change something else.`);
  } catch (error) {
    complain('That scene could not be removed.', error);
  }
}
function putBackScene() {
  if (!removed) return;
  const { model, name } = removed;
  // The open scene may have changed since the removal, so its live data is kept.
  setProject({ ...model, data: projectScenes(model, editor.scene.toJSON()) });
  setStatus(`Put back “${name}”.`);
}
const projectPanel = createProjectPanel({
  root: $('project-fields'),
  getModel: () => editor.project,
  setModel: (model) => setProject(model),
  switchTo: (id) => { switchProjectScene(id); },
  emptyScene: (name) => core.createEmptyScene({ name }),
  makeProject: makeProjectFromScene,
  status: (text, problem) => setStatus(text, { problem }),
  removeScene: (row) => { removeProjectScene(row); },
  getPutBack: () => (removed ? { label: `Put back “${removed.name}”` } : null),
  putBack: putBackScene,
});
projectPanel.render();
const registered = []; // { def, root }
let panels = []; // what is mounted for the present scene

function mountPanel({ def, root }) {
  try {
    panels.push(def.mount({ root, editor }));
  } catch (error) {
    console.error(error);
    root.textContent = 'This panel could not start.';
  }
}
/** Adds a panel; see panels/registry.js for the fields. */
editor.addPanel = (def) => {
  const overView = def.tab === 'stage';
  const root = el('div', { id: `${def.id}-panel`, class: overView ? 'over-view' : 'panel' });
  if (overView) canvas.after(root);
  else (layout.pane(def.tab) ?? layout.pane('object')).append(root);
  const entry = { def, root };
  registered.push(entry);
  if (editor.scene) mountPanel(entry);
};
editor.addTab = (def) => { layout.addTab(def); };
for (const def of PANELS) editor.addPanel(def);

function unmountPanels() {
  for (const panel of panels) {
    try { panel.dispose(); } catch (error) { console.error(error); }
  }
  panels = [];
}
/** Puts work that is still under way into the scene: a handle that is held, text in a panel. */
const flushPanels = () => { stage.letGo(); for (const panel of panels) panel.flush?.(); };

const messages = el('details', { class: 'section', id: 'messages', hidden: true }, el('summary', null, 'Messages from scripts'), el('ol', { id: 'message-list' }));
layout.pane('script').append(messages);

function refresh() {
  const { scene, history, selectedId } = editor;
  const selected = selectedId ? scene.get(selectedId) : null;
  for (const id of editor.picked) if (!scene.has(id)) editor.picked.delete(id); // a deleted pick goes
  $('picked-many').hidden = editor.picked.size === 0;
  $('picked-count').textContent = editor.picked.size === 0 ? '' : `${editor.picked.size} picked`;
  $('scene-name').textContent = scene.name;
  document.title = `${scene.name}, Mini Engine`;
  $('entity-count').textContent = String(scene.size);
  $('outliner-empty').hidden = scene.size > 0;
  $('btn-undo').disabled = editor.isPlaying || !history.canUndo;
  $('btn-redo').disabled = editor.isPlaying || !history.canRedo;
  $('welcome').hidden = scene.size > 0 || !has3D;
  const picked = $('picked');
  picked.hidden = !selected || !has3D;
  if (selected) picked.firstElementChild.textContent = selected.name;
  // A renamed open scene keeps its row in the project list up to date. The row name is not the
  // test: a project list may name a scene unlike its file, and that is not a rename.
  if (editor.project && scene.name !== shownSceneName) {
    editor.project = withOpenName(editor.project, scene.name);
    projectPanel.render();
  }
  shownSceneName = scene.name;
  for (const { def, root } of registered) if (def.when) root.hidden = !def.when(selected);
  outliner.update();
  inspector.update();
  scenePanel.update();
  preview.update();
  finds.object.show(Boolean(selected));
  finds.object.apply();
  finds.scene.apply();
  placeAdd();
}

// The particle renderer is fetched only for a scene that has visual effects.
async function showEffects(scene, view) {
  if (!has3D || view.effects || !core.needsParticles(scene)) return;
  const { createParticles } = await import('../runtime/particles/particles.js');
  if (editor.sceneView !== view || view.effects) return;
  view.setEffects(createParticles());
  editor.viewport.requestRender();
}

// Outside Play only the selected effect moves, so an idle editor does not keep drawing.
if (has3D) {
  stage.viewport.addFrameCallback((dt) => {
    const effects = editor.sceneView?.effects;
    if (!effects || editor.isPlaying) return;
    if (effects.preview(dt, new Set(editor.selectedId ? [editor.selectedId] : []))) editor.viewport.requestRender();
  });
}

// ---------------------------------------------------------------------------
// Selection
// ---------------------------------------------------------------------------

function select(id) {
  const next = id && editor.scene.has(id) ? id : null;
  if (next === editor.selectedId) return;
  stage.letGo();
  editor.selectedId = next;
  stage.select(next);
  watch?.follow(next); // while a game plays, lit wires and values are those of the selected object
  if (next) outliner.reveal(next);
  refresh();
  emit('select', next);
}

/**
 * A click picks the whole group a part belongs to (the chair, not its leg). A second click in
 * the same place goes one level deeper. Once inside a group, its other parts are one click away.
 */
function onPick(hitId, { marker, again }) {
  if (!hitId) { select(null); return; }
  if (marker) { select(hitId); return; }
  const chain = [];
  for (let entity = editor.scene.get(hitId); entity; entity = editor.scene.get(entity.parent)) chain.unshift(entity);
  const at = chain.findIndex((entity) => entity.id === editor.selectedId);
  if (again && at >= 0) { select(chain[Math.min(at + 1, chain.length - 1)].id); return; }
  if (at >= 0) return;
  const level = editor.selectedId ? editor.scene.get(editor.selectedId)?.parent : null;
  const sibling = level ? chain.find((entity) => entity.parent === level) : null;
  select((sibling ?? chain[0]).id);
}

function commitHandle(id, next) {
  const entity = editor.scene.get(id);
  if (!entity) return;
  const commands = editor.mood.moveCommands(id, next, transformCommands);
  if (commands.length && run(commands) === null) stage.putBack(id);
}


// ---------------------------------------------------------------------------
// Building
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// Files into the scene
// ---------------------------------------------------------------------------

const fileInput = $('file-input');
let onFile = null;
function pickFile(kind, forSelected = false, use = null) {
  fileInput.accept = kind === 'scene' ? '.json,application/json' : ACCEPT[kind];
  onFile = (file) => (kind === 'scene' ? editor.do('open-file', { file }) : importFile(file, { kind, use, targetId: forSelected ? editor.selectedId : null }));
  fileInput.value = '';
  fileInput.click();
}
fileInput.addEventListener('change', () => { if (fileInput.files[0]) onFile?.(fileInput.files[0]); });
// A project is several json files picked together, so it has its own input behind the menu entry.
const projectInput = $('project-input');
function pickProject() {
  projectInput.value = '';
  projectInput.click();
}
projectInput.addEventListener('change', () => { if (projectInput.files.length) editor.do('open-project', { files: [...projectInput.files] }); });

/**
 * Files are added one after the other, in the order they came, so that each finds the names of the
 * ones before it. `targetId` is the object a picture or sound is for. Another scene starts a new
 * queue, and what is still on its way into the old one is dropped without a word.
 */
let imports = Promise.resolve();
function importFile(file, { kind, targetId = null, use = null } = {}) {
  if (editor.isPlaying) return imports;
  const { scene } = editor;
  imports = imports.then(() => (scene === editor.scene ? readAndAdd(file, scene, kind, targetId, use) : null));
  return imports;
}

async function readAndAdd(file, scene, kind, targetId, use) {
  try {
    const found = kindOfFile(file);
    if (kind && found !== kind) throw new Error(`“${file.name}” is not a ${{ models: '3D model (GLB, glTF or FBX)', textures: 'picture', audio: 'sound', videos: 'video (MP4 or WebM)' }[kind]}.`);
    setStatus(`Reading ${file.name}…`);
    const asset = await readAssetFile(found === 'textures' ? await shrinkPicture(file) : file, (k, id) => Object.hasOwn(scene.assets[k], id));
    if (scene !== editor.scene) return;
    // The same picture once more is not stored twice.
    const same = asset.kind === 'textures' && Object.entries(scene.assets.textures).find(([, known]) => known.uri === asset.uri);
    if (same) Object.assign(asset, { id: same[0], name: same[1].name || same[0], existing: true });
    else asset.name = freeName(Object.values(scene.assets[asset.kind]), asset.name);
    if (asset.kind === 'models') await addModel(asset);
    else if (asset.kind === 'videos') await addVideo(asset, targetId);
    else if (use === 'screen') putOnScreen(asset, targetId, 'picture');
    else if (MATERIAL_MAP_KEYS.includes(use)) putOnMaterial(asset, targetId, use);
    else addPictureOrSound(asset, targetId);
    if (asset.kind === 'audio') {
      const warning = await soundWarning(asset.uri);
      if (warning && scene === editor.scene) setStatus(`Added ${asset.name}. ${warning}`, { warning: true });
    }
  } catch (error) {
    if (scene === editor.scene) complain('The file could not be added.', error);
  }
}

async function addModel(asset) {
  const { scene, loader } = editor;
  // Load it first: a broken file must not end up in the scene, and its size decides how it is placed.
  const loaded = await loader.loadModel(asset.id, asset.uri);
  if (scene !== editor.scene) return;
  const taken = (id) => Object.hasOwn(scene.assets.models, id);
  if (taken(asset.id)) { // pasted or brought back by Redo while this one was loading
    loader.release('models', asset.id);
    await addModel({ ...asset, id: freeId(asset.id, taken), name: freeName(Object.values(scene.assets.models), asset.name) });
    return;
  }
  const { animations } = loaded;
  const holder = has3D ? stage.measure(loaded.scene) : null;
  const biggest = holder ? Math.max(...holder.size) : 1;
  // Files made in centimetres arrive 100 times too big; tiny ones would be invisible.
  const factor = biggest > 25 ? tidy(2 / biggest, 5) : biggest > 0 && biggest < 0.05 ? tidy(1 / biggest, 3) : 1;
  const [x, , z] = freeSpot(actionApi);
  const id = scene.nextId();
  const commands = sunIfDark(actionApi, [{
    type: 'entity.add', kind: 'glb', id, src: asset.uri, asset: asset.id, assetName: asset.name, name: uniqueName(scene, asset.name),
    animations: describeClips(animations),
    pos: [x, holder ? tidy(-holder.min[1] * factor) : 0, z], scale: [factor, factor, factor],
  }]);
  addAndSelect(actionApi, id, commands, `Added ${asset.name}${factor === 1 ? '' : ', resized to fit the scene'}${animations?.length ? `, with ${animations.length} animation${animations.length === 1 ? '' : 's'}` : ''}.`);
  if (holder && scene.has(id)) {
    const at = [x, tidy(-holder.min[1] * factor), z];
    const min = at.map((v, i) => v + holder.min[i] * factor);
    stage.makeRoomFor(min, holder.size.map((v) => v * factor));
    if (phone.matches) stage.reveal(id, { min, max: min.map((v, i) => v + holder.size[i] * factor) });
  }
  loader.release('models', asset.id);
}

/** The size of the files of one kind that are packed into a scene. */
const packedBytes = (data, kind) => Object.values(data.assets[kind] ?? {})
  .reduce((sum, { uri }) => sum + (uri.startsWith('data:') ? Math.floor((uri.length - uri.indexOf(',') - 1) * 0.75) : 0), 0);

/** Makes an object show a new picture or video. What else the screen says is kept. */
function putOnScreen(asset, targetId, show, message) {
  const target = targetId ? editor.scene.get(targetId) : null;
  if (!target?.components.mesh) return false;
  const screen = { ...target.components.screen, show, asset: asset.id };
  delete screen.effects;
  run([
    ...bring(asset),
    { type: 'entity.set', id: target.id, path: 'components.screen', value: screen },
  ], message ?? `${target.name} now shows ${asset.name}.`);
  return true;
}

/** A video becomes the screen of the chosen object, or a new standing screen. */
async function addVideo(asset, targetId) {
  const { scene, loader } = editor;
  // Play it first: a file this browser cannot show must not end up in the scene.
  const video = await loader.loadVideo(asset.id, asset.uri);
  const ratio = video.videoWidth && video.videoHeight ? video.videoWidth / video.videoHeight : 16 / 9;
  loader.release('videos', asset.id);
  if (scene !== editor.scene) return;
  const bytes = (asset.uri.length - asset.uri.indexOf(',') - 1) * 0.75;
  const big = bytes > VIDEO_WARNING_BYTES ? ` It is ${megabytes(bytes)}: over 20 MB makes a page that is slow to open.` : '';
  const target = targetId ? scene.get(targetId) : null;
  if (!putOnScreen(asset, targetId, 'video', `${target?.name} now shows ${asset.name}.${big}`)) {
    const id = scene.nextId();
    const [x, , z] = freeSpot(actionApi);
    const width = ratio >= 1 ? 1.6 : tidy(1.6 * ratio);
    const height = tidy(width / ratio);
    addAndSelect(actionApi, id, sunIfDark(actionApi, [
      { type: 'asset.add', kind: 'videos', id: asset.id, uri: asset.uri, name: asset.name },
      { type: 'entity.add', kind: 'cube', id, name: uniqueName(scene, asset.name), color: '#15161a', pos: [x, tidy(height / 2 + 0.6), z], scale: [width, height, 0.06] },
      { type: 'entity.set', id, path: 'components.screen', value: { show: 'video', asset: asset.id } },
    ]), `Added a screen showing ${asset.name}.${big}`);
    if (big) setStatus(`Added a screen showing ${asset.name}.${big}`, { warning: true });
  } else if (big) setStatus(`${target.name} now shows ${asset.name}.${big}`, { warning: true });
}

/** The commands that bring a new file into the scene. One that is there already is used again. */
const bring = (asset) => (asset.existing ? [] : [{ type: 'asset.add', kind: asset.kind, id: asset.id, uri: asset.uri, name: asset.name }]);

/** A picture chosen for one slot of the object's material. */
function putOnMaterial(asset, targetId, slot) {
  const target = targetId ? editor.scene.get(targetId) : null;
  if (!target?.components.material) return;
  const set = (key, value) => ({ type: 'entity.set', id: target.id, path: `components.material.${key}`, value });
  const { emissive = core.DEFAULTS.material.emissive } = target.components.material;
  run([
    ...bring(asset),
    set(slot, asset.id),
    ...(slot === 'texture' ? [set('color', '#ffffff')] : []), // the picture as it is
    ...(slot === 'emissiveMap' && emissive === core.DEFAULTS.material.emissive ? [set('emissive', '#ffffff')] : []),
  ], `Put ${asset.name} on ${target.name}.`);
}

function addPictureOrSound(asset, targetId) {
  const { scene } = editor;
  const add = { type: 'asset.add', kind: asset.kind, id: asset.id, uri: asset.uri, name: asset.name };
  const target = targetId ? scene.get(targetId) : null;
  if (asset.kind === 'audio') {
    if (!target) { run(add, `Added the sound ${asset.name}. Select an object to use it.`); return; }
    run([add, { type: 'entity.set', id: target.id, path: 'components.audio', value: { ...(target.components.audio ?? {}), sound: asset.id } }], `${target.name} now has the sound ${asset.name}.`);
    return;
  }
  // A screen covers the material, so there the picture is what the screen shows.
  if ((target?.components.screen?.show ?? 'off') !== 'off' && putOnScreen(asset, targetId, 'picture')) return;
  if (target?.components.mesh) {
    run([...bring(asset), { type: 'entity.set', id: target.id, path: 'components.material', value: { ...(target.components.material ?? {}), color: '#ffffff', texture: asset.id } }], `Put ${asset.name} on ${target.name}.`);
    return;
  }
  // No object chosen: hang the picture up as a standing panel of the right proportions.
  const id = scene.nextId();
  const [x, , z] = freeSpot(actionApi);
  const width = asset.ratio >= 1 ? 1.6 : tidy(1.6 * asset.ratio);
  const height = tidy(width / asset.ratio);
  addAndSelect(actionApi, id, sunIfDark(actionApi, [
    ...bring(asset),
    { type: 'entity.add', kind: 'plane', id, name: uniqueName(scene, asset.name), pos: [x, tidy(height / 2 + 0.6), z], rot: [90, 0, 0], scale: [width, 1, height] },
    { type: 'entity.set', id, path: 'components.material', value: { color: '#ffffff', texture: asset.id, roughness: 0.9 } },
  ]), `Added ${asset.name} as a picture.`);
}

// ---------------------------------------------------------------------------
// Scenes: open, new, save, autosave
// ---------------------------------------------------------------------------

const autosave = createAutosave({
  getRecord: () => ({ data: editor.scene.toJSON(), baseUrl: baseUrl(), unsaved, project: projectForRecord(editor.project) }),
  onState(state, error) {
    const label = $('save-state');
    label.classList.toggle('problem', state === 'failed' || state === 'elsewhere');
    label.textContent = {
      saving: 'Keeping a copy…', saved: 'Copy kept in this browser', elsewhere: 'Open in another tab too', failed: 'Not kept, save a file', idle: '',
    }[state];
    if (state === 'failed') complain('This browser could not keep a copy of your work. Use File, Save to keep a file.', error);
    if (state === 'elsewhere') complain('The editor is open in another tab. Only one tab keeps a copy, so save a file before you close this one.');
  },
});
let unsaved = false; // changed since the last file save
let sceneBase = null; // address of the scene file, when it was opened from one
const baseUrl = () => sceneBase;

/** Shows another scene. `data` is checked by the core before anything of the old scene goes. */
function setScene(data, { base = null, dirty = false } = {}) {
  let scene = data instanceof core.Scene ? data : new core.Scene(data);
  // Visual scripts: the blocks are the truth, so their text is built again.
  const synced = syncGraphs({ scripts: scene.scripts });
  if (synced.rebuilt.length || synced.broken.length) scene = new core.Scene({ ...scene.toJSON(), scripts: synced.sceneData.scripts });
  unmountPanels();
  preview.stop();
  imports = Promise.resolve();
  const old = { view: editor.sceneView, loader: editor.loader };
  select(null);

  sceneBase = base;
  pictureSizes.clear(); // sizes were read from the old scene's addresses
  budgetResult = null;
  editor.scene = scene;
  clearBreakpoints(); // stops belong to the scene they were set in
  editor.mood.reset();
  editor.history = new core.History(scene, { limit: 500 });
  // Files are added one after the other, so a video that never answers must not hold up the rest.
  const loader = createAssetLoader({ baseUrl: base ?? undefined, videoPatience: 20, onError: (error) => { if (editor.loader === loader) complain(firstLine(error)); } });
  editor.loader = loader;
  loader.setScene(scene);
  editor.sceneView = new SceneView({
    loader,
    loadModel: loader.loadModel,
    getTexture: loader.getTexture,
    cloneModel,
    requestRender: () => editor.viewport?.requestRender(),
    warn: () => {}, // loading problems are already shown through the loader's onError
  });
  const showScene = () => (has3D ? stage.setScene(scene, editor.sceneView) : editor.sceneView.sync(scene));
  showScene();
  showEffects(scene, editor.sceneView);
  // A model that arrives changes sizes, markers and solid lines.
  let settle = 0;
  editor.sceneView.onModelReady?.(refreshBudget);
  editor.sceneView.onModelReady?.(() => {
    clearTimeout(settle);
    settle = setTimeout(() => { if (editor.loader === loader && !editor.isPlaying) { stage.sync(); refresh(); preview.reshape(); } }, 0);
  });
  old.view?.dispose();
  old.loader?.dispose();

  editor.history.subscribe(({ event }) => {
    if (quiet || editor.scene !== scene) return;
    if (event === 'clear') return;
    loader.setScene(scene);
    editor.mood.invalidate();
    if (editor.selectedId && !scene.has(editor.selectedId)) {
      editor.selectedId = null;
      stage.select(null);
      emit('select', null);
    }
    if (has3D) stage.sync();
    else editor.sceneView.sync(scene);
    showEffects(scene, editor.sceneView);
    unsaved = true;
    autosave.touch();
    refresh();
    emit('change', event);
  });

  unsaved = dirty;
  outliner.reset();
  inspector.reset();
  if (has3D) {
    stage.sync();
    stage.openView();
  }
  registered.forEach(mountPanel);
  refresh();
  if (has3D) preview.start();
  emit('scene', scene);
  // Later, so that the message about opening does not come after it.
  if (synced.rebuilt.length || synced.broken.length || synced.warnings.length) setTimeout(() => tellRepairs(scene, synced), 0);
}

/** Says what was wrong with the visual scripts of the scene, and offers the text from the file instead. */
async function tellRepairs(scene, { rebuilt, broken, warnings }) {
  if (editor.scene !== scene) return;
  const lines = [
    ...rebuilt.map(({ name }) => `The code of “${name}” did not match its blocks. The blocks were used.`),
    ...broken.map(({ name, problems }) => `The blocks of “${name}” have a mistake, so it does nothing: ${problems[0]?.message ?? ''}`),
    ...warnings.map(({ message }) => message),
  ];
  // A text that is only the builder's "does nothing" holds nothing worth keeping.
  const kept = [...rebuilt, ...broken.filter(({ source }) => source !== NOT_BUILT)];
  if (!rebuilt.length && !broken.length) { setStatus(lines.join(' '), { warning: true }); return; }
  const answer = await ask({
    title: 'Visual scripts',
    body: el('div', {}, ...lines.slice(0, 8).map((line) => el('p', {}, line)), lines.length > 8 && el('p', {}, `And ${lines.length - 8} more.`),
      kept.length > 0 && el('p', {}, '“Keep the code instead” makes a normal script from the code in the file. Keep it only if you trust where the scene came from.')),
    buttons: [...(kept.length ? [['keep', 'Keep the code instead', 'quiet']] : []), ['ok', 'OK', 'primary']],
  });
  if (answer !== 'keep' || editor.scene !== scene) return;
  run(kept.map(({ src, source }) => ({ type: 'script.update', src, source, graph: null })),
    kept.length === 1 ? `“${kept[0].name}” is now a normal script with the code from the file.` : `${kept.length} scripts are now normal scripts with the code from the file.`);
}

function ask({ title, text, buttons, body }) {
  const dialog = $('dialog');
  return new Promise((resolve) => {
    const finish = (value) => { dialog.onclose = null; dialog.close(); resolve(value); };
    dialog.replaceChildren(
      el('h2', { id: 'dialog-title' }, title), text && el('p', null, text), body,
      el('div', { class: 'actions' }, ...buttons.map(([value, label, look]) => el('button', { type: 'button', class: `btn ${look ?? ''}`, onclick: () => finish(value) }, label))),
    );
    for (const node of [...dialog.childNodes]) if (node.nodeType === 3) node.remove();
    // The close event of a dialog shown just before may arrive after this one has opened.
    dialog.onclose = () => { if (!dialog.open) resolve(null); };
    dialog.showModal();
  });
}

/** Before the present scene goes away. Resolves to false when the user changes their mind. */
async function mayLeaveScene() {
  stopPlay();
  await keepPrompt;
  flushPanels();
  if (!unsaved || (editor.scene.size === 0 && !editor.project)) return true;
  const answer = await ask({
    title: `Save “${editor.project ? editor.project.list.name : editor.scene.name}” first?`,
    text: editor.project ? 'The project has changes that are not saved to a file yet.' : 'You changed it since you last saved a file.',
    buttons: [['cancel', 'Cancel', 'quiet'], ['skip', 'Do not save'], ['save', 'Save a file', 'primary']],
  });
  if (answer === 'save') return save();
  return answer === 'skip';
}

async function replaceScene(data, options, message) {
  const { project = null, ...sceneOptions } = options; // no project unless the caller brings one
  const scene = data instanceof core.Scene ? data : new core.Scene(data); // throws before anything is lost
  if (editor.scene.size > 0 || editor.project) await autosave.keepPrevious().catch(() => {});
  setScene(scene, sceneOptions);
  consoleLog.clear(); // another scene: its errors name objects that are no longer here
  shownSceneName = scene.name; // a scene file may hold a name unlike its row; only a later change is a rename
  editor.project = project;
  removed = null; // Put back belongs to the project it was removed from; another scene or project ends it
  projectPanel.render();
  autosave.touch();
  if (phone.matches) { if (scene.size) layout.closeSheet(); else layout.show('add'); }
  setStatus(message);
}

/** The scene with every file inside it, so one saved file is all there is. */
async function completeData({ forGame = false } = {}) {
  flushPanels();
  const whole = editor.scene.toJSON();
  if (forGame) {
    // Saved views and their pictures are for editing only, so none of them is fetched or missed.
    delete whole.bookmarks;
    delete whole.assets.references;
  }
  const { data, missing } = await inlineAssets(whole, sceneBase);
  return { data, missing };
}
const missingText = (missing) => (missing.length ? ` These files could not be packed in: ${missing.join(', ')}.` : '');

/**
 * The scenes of a project other than the open one, with their files packed in, from the project's base address.
 * `forGame` drops what a game does not need (saved views and reference pictures), as the export does.
 */
async function packOtherScenes(model, { forGame = false } = {}) {
  const data = {};
  const missing = [];
  for (const [id, scene] of Object.entries(model.data)) {
    if (id === model.current) continue;
    const copy = structuredClone(scene);
    if (forGame) { delete copy.bookmarks; if (copy.assets) delete copy.assets.references; }
    const packed = await inlineAssets(copy, model.base ?? null);
    data[id] = packed.data;
    missing.push(...packed.missing);
  }
  return { data, missing };
}

async function save() {
  const { scene, history } = editor;
  try {
    const { data, missing } = await completeData();
    const depth = history.undoDepth;
    const project = editor.project;
    const others = project ? await packOtherScenes(project) : { data: {}, missing: [] };
    const files = project
      ? projectFiles({ ...project, data: others.data }, { slug: slugify(project.list.name), openScene: data, serialize: (scene) => core.serializeScene(scene) })
      : [{ file: `${slugify(data.name)}.scene.json`, text: core.serializeScene(data) }];
    // Downloads land in one flat folder, so a scene listed in a subfolder is saved by its file name.
    for (const { file, text } of files) downloadText(file.split('/').pop(), text, 'application/json');
    if (editor.scene === scene && history.undoDepth === depth) { unsaved = false; autosave.touch(); }
    const names = files.map((f) => f.file.split('/').pop()).join(', ');
    const allMissing = [...missing, ...others.missing];
    if (allMissing.length) complain(`Saved ${names}.${missingText(allMissing)}`);
    else setStatus(`Saved ${names} to your downloads.`);
    return true;
  } catch (error) {
    complain('The scene could not be saved.', error);
    return false;
  }
}

async function readBuilt(file) {
  const response = await fetch(new URL(file, import.meta.url)).catch(() => null);
  return response?.ok ? response.text() : '';
}

/** Typing mistakes in the scripts of the exported objects: [{ id, object, script, line, message }]. */
async function scriptMistakes(data) {
  const { checkScript } = await import('../runtime/scripting/compile.js');
  const checked = new Map(); // script id -> result
  const found = [];
  for (const entity of data.entities) {
    for (const { src } of core.scriptRefs(entity)) {
      const script = data.scripts[src];
      if (!script) continue;
      if (!checked.has(src)) checked.set(src, await checkScript(script.source));
      const result = checked.get(src);
      if (!result.ok) found.push({ id: entity.id, object: entity.name, script: script.name ?? src, line: result.line, message: plainError(result.message) });
    }
  }
  return found;
}

/** The page is written either way; a script with a mistake does nothing in it. */
async function tellScriptMistakes(data, file) {
  const { scene } = editor;
  const mistakes = await scriptMistakes(data).catch(() => []);
  if (!mistakes.length || editor.scene !== scene) return;
  const where = ({ object, line }) => `“${object}”${line ? `, line ${line}` : ''}`;
  setStatus(`Exported ${file}, but the script on ${where(mistakes[0])} has a mistake.`, { warning: true });
  const answer = await ask({
    title: 'Exported, but a script has a mistake',
    body: el('div', {},
      el('p', {}, `${file} was saved. A script with a mistake does nothing in it. Fix it, then export again.`),
      el('ul', { class: 'mistakes' }, ...mistakes.slice(0, 8).map((m) => el('li', {}, `${where(m)} (script “${m.script}”): ${m.message}`))),
      mistakes.length > 8 && el('p', {}, `And ${mistakes.length - 8} more.`)),
    buttons: [['ok', 'OK', 'quiet'], ['show', 'Show it', 'primary']],
  });
  if (answer !== 'show' || editor.scene !== scene || !scene.has(mistakes[0].id)) return;
  select(mistakes[0].id);
  layout.show('script');
}

/**
 * The scenes of an open project for a page that holds them all, with the open scene as it is now, or null
 * when the project has fewer than two scenes. Only what a game needs stays (no saved views, no reference pictures).
 */
function exportSceneSet(project, openData) {
  if (!project || project.list.scenes.length < 2) return null;
  const forGame = (scene) => { const copy = structuredClone(scene); delete copy.bookmarks; if (copy.assets) delete copy.assets.references; return copy; };
  const scenes = Object.fromEntries(Object.entries(projectScenes(project, openData)).map(([id, scene]) => [id, forGame(scene)]));
  return { start: project.list.start, scenes };
}

async function exportGame() {
  try {
    const { data: openData, missing: openMissing } = await completeData({ forGame: true });
    const project = editor.project;
    const others = project ? await packOtherScenes(project, { forGame: true }) : { data: {}, missing: [] };
    const missing = [...openMissing, ...others.missing];
    // A project exports as one page: the start scene is the page's first scene, and every scene's parts are included.
    const sceneSet = exportSceneSet(project && { ...project, data: others.data }, openData);
    const data = sceneSet ? sceneSet.scenes[sceneSet.start] : openData;
    const every = sceneSet ? Object.values(sceneSet.scenes) : [openData];
    const partsOf = (part) => [...new Set(every.flatMap((scene) => part(scene)))];
    const runtimeSource = await readBuilt(RUNTIME_FILE);
    if (!runtimeSource) { complain('Export is not ready in this copy: the player file is missing.'); return; }
    const needsPhysics = every.some((scene) => core.needsPhysics(scene));
    const needsUi = every.some((scene) => core.needsUi(scene));
    const physicsSource = needsPhysics ? await readBuilt(PHYSICS_FILE) : undefined;
    const uiSource = needsUi ? await readBuilt(UI_FILE) : undefined;
    if (needsUi && !uiSource) { complain('Export is not ready in this copy: the side panel file is missing, and this scene needs it.'); return; }
    // First-person walking loads its own file only when a scene turns it on (settings.walk.enabled).
    const needsWalk = every.some((scene) => walkNeeded(scene));
    const walkSource = needsWalk ? await readBuilt(WALK_FILE) : undefined;
    if (needsWalk && !walkSource) { complain('Export is not ready in this copy: the walking part is missing, and this scene needs it.'); return; }
    const needsParticles = every.some((scene) => core.needsParticles(scene));
    const particleSource = needsParticles ? await readBuilt(PARTICLE_FILE) : undefined;
    if (needsParticles && !particleSource) { complain('Export is not ready in this copy: the visual effects part is missing, and this scene needs it.'); return; }
    // Hidden-object culling loads only for scenes with box walls (core/occlusion-parts.js).
    const needsOcclusion = every.some((scene) => core.needsOcclusion(scene));
    const occlusionSource = needsOcclusion ? await readBuilt(OCCLUSION_FILE) : undefined;
    const lookSources = {};
    for (const part of partsOf(core.lookParts)) {
      lookSources[part] = await readBuilt(lookFile(part));
      if (!lookSources[part]) { complain(`Export is not ready in this copy: the “${part}” part of the look is missing, and this scene needs it.`); return; }
    }
    const audioSources = {};
    for (const part of partsOf(core.audioParts)) {
      audioSources[part] = await readBuilt(audioFile(part));
      if (!audioSources[part]) { complain(`Export is not ready in this copy: the sound ${part} part is missing, and this scene needs it.`); return; }
    }
    const modelSources = {};
    for (const part of partsOf(core.modelParts)) {
      modelSources[part] = await readBuilt(modelFile(part));
      if (!modelSources[part]) { complain(`Export is not ready in this copy: the “${part}” model part is missing, and this scene needs it.`); return; }
    }
    const file = `${slugify(data.name)}.html`;
    downloadText(file, core.buildStandaloneHtml(data, { runtimeSource, physicsSource, uiSource, walkSource, particleSource, occlusionSource, lookSources, audioSources, modelSources, ...(sceneSet ? { sceneSet } : {}) }), 'text/html');
    const bytes = packedBytes(data, 'audio');
    const videos = packedBytes(data, 'videos');
    // A video is large, so one that nothing shows is worth a word. It stays in: a script may ask for it.
    const spare = Object.entries(data.assets.videos ?? {}).filter(([id]) => core.assetUsers(editor.scene, 'videos', id).length === 0).map(([, asset]) => asset.name || 'a video');
    const unused = spare.length ? ` It also holds ${spare.length === 1 ? `the video ${spare[0]}, which` : `${spare.length} videos that`} no object shows. You can remove ${spare.length === 1 ? 'it' : 'them'} in Files.` : '';
    if (missing.length) complain(`Exported ${file}.${missingText(missing)}${unused}`);
    else {
      const note = exportNote({ file, bytes, videos, unused });
      setStatus(note.text, { warning: note.warning });
    }
    await tellScriptMistakes(data, file);
  } catch (error) {
    complain('The export did not work.', error);
  }
}

// ---------------------------------------------------------------------------
// Trying a sound without pressing Play
// ---------------------------------------------------------------------------

let soundModule = null;
let tester = null;
let testRun = 0;
const loadSound = () => {
  soundModule ??= import(AUDIO_URL).then((module) => (soundModule = module), () => { soundModule = null; return null; });
  return soundModule;
};
function stopSound() {
  testRun += 1;
  tester?.dispose();
  tester = null;
}
/** Plays the selected object's sound once, with its settings, heard from where the editor looks. */
function testSound() {
  stopSound();
  const run = testRun;
  const module = loadSound();
  // Starting inside the click lets phones play sound, so no waiting when the part is here.
  if (typeof module?.then === 'function') module.then((ready) => { if (run === testRun) startSound(ready); });
  else startSound(module);
}
function startSound(module) {
  const { scene, selectedId } = editor;
  const audio = scene.get(selectedId)?.components.audio;
  if (!module) { complain('Sound is missing in this copy of the engine.'); return; }
  if (!audio?.sound) { setStatus('Choose a sound first.'); return; }
  const object = editor.sceneView?.objectForEntity(selectedId);
  object?.updateWorldMatrix(true, false);
  const position = object ? object.matrixWorld.elements.slice(12, 15) : scene.get(selectedId).transform.position;
  tester = module.createAudioSystem({ loader: editor.loader, onWarning: (message) => setStatus(message, { warning: true }) });
  tester.unlock();
  tester.start({
    assets: { audio: scene.assets.audio },
    settings: { audio: scene.settings.audio, camera: view.current() },
    entities: [{ id: selectedId, transform: { position }, components: { audio: { ...audio, loop: false, playOnStart: false } } }],
  });
  tester.play(selectedId);
}
for (const event of ['select', 'scene', 'play']) editor.on(event, stopSound);

// ---------------------------------------------------------------------------
// Play
// ---------------------------------------------------------------------------

let playerModule = null;
let player = null;
let paused = false;
let watching = null; // the module graph/watch.js, loaded with the player
let watch = null;
// Breakpoints the user set, kept here so they exist before the first Play; handed to the watcher when it loads.
const breakpointStore = createBreakpointStore();
let breakHit = null; // the stop the game is on now, or null
let lookClass = null; // the collision wireframe class for Look inside, loaded with the player
let lookTimer = null; // refreshes the object list while Look inside is on
let lookKey = ''; // what the object list shows now, so it is redrawn only when it changes
let profiler = null; // the Profiler's recorder (runtime/profiler.js) while it is on during Play; null otherwise
let profileTimer = null; // refreshes the Profiler bar about twice a second
const loadPlayer = () => {
  playerModule ??= Promise.all([import(PLAYER_URL), import(WATCH_URL).catch(() => null), import(LOOK_URL).catch(() => null)]).then(([module, watcher, look]) => {
    watching = watcher;
    watch = watcher?.createWatch() ?? null;
    if (watch) {
      watch.onBreak = onBreakHit;
      applyBreakpoints();
    }
    lookClass = look?.CollisionWireframe ?? null;
    return (playerModule = module);
  }, () => { playerModule = null; return null; });
  return playerModule;
};

/** Gives the watcher every breakpoint kept here. One the game now refuses is dropped, so the box shows only what works. */
function applyBreakpoints() {
  const scene = editor.scene;
  if (!watch || !scene) return;
  const { blocks, lines } = breakpointStore.entries();
  for (const [scriptId, blockId] of blocks) {
    if (watch.setBreakpoint(scriptId, blockId, true, scene.scripts[scriptId]?.graph ?? null)) breakpointStore.set(scriptId, 'block', blockId, false);
  }
  for (const [scriptId, line] of lines) {
    if (watch.setLineBreakpoint(scriptId, line, true, scene.scripts[scriptId]?.source ?? null)) breakpointStore.set(scriptId, 'line', line, false);
  }
}

/** The watcher says a breakpoint was hit: the game stops before its next frame, and the screen shows the values. */
function onBreakHit(hit) {
  breakHit = hit;
  if (player && !paused) setPaused(true);
  emit('breakpoint', hit);
}

/** Takes away every stop the editor and the watcher hold, such as when another scene opens. */
function clearBreakpoints() {
  clearAllStops({ watch, store: breakpointStore });
  breakHit = null;
  emit('breakpoint', null);
  emit('breakpoint-set', { scriptId: null });
}

/** Sets or removes one breakpoint (from actions.js). Returns a plain message when it is refused, else null. */
async function setBreakpoint({ kind, scriptId, key, on = true } = {}) {
  const scene = editor.scene;
  if (!scene) return 'Open a scene first.';
  const { canBreakOn } = await import(WATCH_URL);
  // The import waits, so the scene may have changed meanwhile, and Play may have started.
  if (editor.scene !== scene) return 'The scene changed. Set the breakpoint again.';
  const value = kind === 'line' ? Number(key) : key;
  const problem = breakpointProblem({ scene, kind, scriptId, key: value, on, playing: editor.isPlaying, canBreakOn });
  if (problem) return problem;
  breakpointStore.set(scriptId, kind, value, on);
  if (watch) {
    const script = scene.scripts[scriptId];
    const message = kind === 'block'
      ? watch.setBreakpoint(scriptId, value, on, script.graph)
      : watch.setLineBreakpoint(scriptId, value, on, script.source ?? null);
    if (message) { breakpointStore.set(scriptId, kind, value, false); return message; }
  }
  emit('breakpoint-set', { scriptId });
  return null;
}

/** Continue after a stop: the game goes on from the next frame, and the stop is cleared. */
function continueAfterHit() {
  if (!breakHit) return;
  breakHit = null;
  watch?.clearHit();
  emit('breakpoint', null);
  if (player && paused) setPaused(false);
}

function play() {
  if (editor.isPlaying) return;
  if (!has3D) { complain('Play needs the 3D view, which this browser cannot show.'); return; }
  setStatus(''); // what was said about editing is over
  flushPanels();
  const module = loadPlayer();
  // Loaded ahead soon after the page opens. Starting inside the click lets phones play sound.
  if (typeof module?.then === 'function') {
    module.then((ready) => { if (ready) startPlay(ready); else complain('Play mode is missing in this copy of the engine.'); });
  } else startPlay(module);
}

async function startPlay(module) {
  if (editor.isPlaying) return;
  const { scene } = editor;
  stage.letGo();
  if (stage.navigation.mode === 'fly') setFly(false);
  // Before the panels hear of it: the canvas lights the blocks of the selected object.
  watch?.follow(editor.selectedId);
  emit('play');
  preview.stop(); // the game makes its own screens and look
  editor.isPlaying = true;
  editor.mood.setPlaying(true); // the stage draws the plain scene before the game takes it
  paused = false;
  editsBeforeSwitch = null; // a fresh Play begins in the open scene
  $('message-list').replaceChildren();
  $('messages').hidden = true;
  consoleLog.clear(); // a fresh run: last run's messages are still in the list above, not here
  stage.setLocked(true);
  showPlayState();
  try {
    player = module.createPlayer({
      canvas, viewport: editor.viewport, sceneView: editor.sceneView, loader: editor.loader,
      debug: true, // code-line hooks only in the editor's Play, and only where a breakpoint is set
      rememberQuality: false,
      scenes: playSceneSet(editor.project, scene),
      parts: { ...(watch ? { createRunner: watch.createRunner } : {}), ...(lookClass ? { collisionWireframe: lookClass } : {}) },
    });
    const mine = player;
    player.on('log', (entry) => {
      const warning = entry?.level === 'warn';
      addMessage(entry, warning ? 'warning' : null);
      consoleLog.add({ kind: warning ? 'warning' : 'log', text: firstLine(entry), entityId: entry?.entityId ?? null });
      // Seen on every tab, but an error that is still shown matters more.
      if (!warning) showLog(firstLine(entry));
      else if (!$('toast').classList.contains('problem')) setStatus(firstLine(entry), { warning });
    });
    player.on('script-error', (error) => {
      const name = scene.get(error.entityId)?.name;
      // Ask at once: after Stop the watch has forgotten which block made which line.
      const block = scene.scripts[error.scriptId]?.graph ? watch?.blockAt(error.scriptId, error.line) : null;
      if (block) {
        const message = watching.blockError(firstLine(error));
        addMessage({ entityId: error.entityId, scriptId: error.scriptId, line: error.line, message }, 'problem');
        consoleLog.add({ kind: 'problem', text: message, entityId: error.entityId, scriptId: error.scriptId, line: error.line });
        emit('script-error', error);
        layout.show('blocks', { restore: false }); // the toast says it even if the panel is closed
        emit('block-error', { scriptId: error.scriptId, entityId: error.entityId, block, message });
        complain(`A block stopped${name ? ` on ${name}` : ''}: ${message}`);
        return;
      }
      addMessage(error, 'problem');
      emit('script-error', error);
      consoleLog.add({ kind: 'problem', text: plainError(firstLine(error)), entityId: error.entityId, scriptId: error.scriptId, line: error.line });
      complain(`A script stopped${name ? ` on ${name}` : ''}${error.line ? `, line ${error.line}` : ''}: ${plainError(firstLine(error))}`);
    });
    player.on('stop', () => { if (player === mine) stopPlay(); });
    // The old edit log is still readable at this moment, so the edits made before the switch are kept.
    // The old edit log is still readable at this moment, so the edits made before the switch are kept.
    player.on('scene', () => { if (player === mine) editsBeforeSwitch ??= player.userEdits(); });
    player.on('pause', ({ paused: next } = {}) => {
      if (player !== mine || paused === Boolean(next)) return;
      paused = Boolean(next);
      emit('pause', paused);
      showPlayState();
    });
    canvas.focus({ preventScroll: true });
    await player.start(scene);
    if (player === mine) watch?.follow(editor.selectedId); // the new game's objects
    if (player === mine && !scene.entities.some((e) => e.components.light) && scene.settings.ambient.intensity < 0.8) setStatus('This scene has no lights, so it looks dark. Stop and add a sun or a lamp.', { warning: true });
  } catch (error) {
    stopPlay();
    complain('Play could not start.', error);
  }
}

// The Keep / Drop prompt for changes made during Play. Only one prompt at a time: leaving the scene waits for it.
let keepPrompt = null;

// Once the game moves to another scene (a menu button or game.loadScene), the open scene no longer
// matches what runs. The edits made before the switch are set aside here; no more can be made
// until Stop, and Keep offers the ones the open scene can really take.
let editsBeforeSwitch = null;

/**
 * A change made while Play runs: move, turn, size and colour go to the running game at once and are logged.
 * Stop then asks whether to keep them. Returns null, so no undo step is made here.
 */
function playEdit(commands) {
  if (editsBeforeSwitch) throw new Error('The game has moved to another scene. Press Stop before changing things.');
  const ops = liveOps(commands);
  if (!player) throw new Error('Changes during Play need the game to be running.');
  for (const op of ops) {
    player.userEdit(op);
    // Remember what the game now has, so the Details fields and the next change build on it.
    const path = op.type === 'entity.move' ? 'transform.position' : op.type === 'entity.rotate' ? 'transform.rotation' : op.path;
    const value = op.type === 'entity.set' ? op.value : op.to;
    playValues.set(`${op.id}\n${path}`, Array.isArray(value) ? [...value] : value);
  }
  refresh();
  return null;
}

/** The values sent to the running game this Play, keyed `${id}\n${path}`. Cleared on Stop. */
const playValues = new Map();
function playValue(id, path) {
  return id == null ? undefined : playValues.get(`${id}\n${path}`);
}

/** Details fields that may change during Play. Everything else in the panel is greyed out while Play runs. */
const PLAY_FIELDS = new Set(['Place (metres)', 'Turn (degrees)', 'Size (times)', 'Colour']);
function lockPlayFields() {
  for (const control of $('object-fields').querySelectorAll('input, select, textarea, button')) {
    const field = control.closest('.field');
    const name = field?.getAttribute('aria-label') ?? field?.querySelector('label, .label')?.textContent?.trim() ?? '';
    const locked = editor.isPlaying && !PLAY_FIELDS.has(name);
    if (locked && !control.disabled) { control.disabled = true; control.dataset.playLocked = ''; }
    else if (!locked && 'playLocked' in control.dataset) { control.disabled = false; delete control.dataset.playLocked; }
  }
}
new MutationObserver(lockPlayFields).observe($('object-fields'), { childList: true, subtree: true });

function stopPlay() {
  if (!editor.isPlaying) return;
  const old = player;
  stopProfiling(); // the Profiler is off on Stop; the next Play starts it again
  const scene = editor.scene;
  let edits = [];
  player = null;
  playValues.clear();
  forgetLog();
  editor.isPlaying = false;
  try {
    old?.stop();
    // After a scene switch only the edits from before it belong to the open scene; the log stays after Stop.
    edits = editsBeforeSwitch ?? old?.userEdits?.() ?? [];
    editsBeforeSwitch = null;
    old?.dispose();
  } catch (error) {
    console.error(error);
  }
  editor.viewport.setContinuous(false);
  editor.viewport.setCamera(null);
  editor.mood.setPlaying(false);
  stage.setLocked(false);
  showPlayState();
  breakHit = null; // the watcher forgets its stop with the game
  emit('breakpoint', null);
  emit('stop');
  refresh();
  preview.start();
  if (edits.length) keepPrompt = offerKeep(edits, scene);
}

/** Asks whether to keep the changes made during Play. Keep is one undo step; Drop, Esc or a closed box keeps nothing. */
async function offerKeep(records, scene) {
  const { commands, count, skipped } = keepCommands(scene, records);
  if (!count) return;
  const answer = await ask({
    title: 'Keep the changes from Play?',
    text: `You changed ${count} ${count === 1 ? 'thing' : 'things'} while the game ran.${skipped ? ` ${skipped} could not be kept because the object is no longer in the scene.` : ''} Keep makes them one undo step.`,
    buttons: [['drop', 'Drop them', 'quiet'], ['keep', 'Keep them', 'primary']],
  });
  if (answer === 'keep' && editor.scene === scene) run(commands, 'Changes from Play are kept. Undo takes them back.');
}

function showPlayState() {
  const on = editor.isPlaying;
  document.body.classList.toggle('is-playing', on);
  $('btn-add').disabled = $('btn-quality').disabled = on;
  $('btn-window').parentElement.hidden = on; // nothing to arrange during play, and the name needs the room
  if (on) { closeAdd(false); closeQuality(false); windowMenu.close(false); }
  $('btn-play').replaceChildren(icon(on ? 'stop' : 'play'), on ? 'Stop' : 'Play');
  $('btn-pause').hidden = $('btn-step').hidden = !on;
  $('btn-pause').setAttribute('aria-pressed', String(paused));
  $('btn-pause').setAttribute('aria-label', paused ? 'Continue' : 'Pause');
  $('btn-pause').replaceChildren(icon(paused ? 'play' : 'pause'));
  $('btn-step').disabled = !paused;
  layout.setPlaying(on);
  const flag = $('playing');
  flag.hidden = !on;
  flag.textContent = paused ? 'Paused' : 'Playing. Changes you make show in the game; Stop asks whether to keep them.';
  if (on && !paused) setTimeout(() => { if (!paused) flag.hidden = true; }, 3500);
  $('btn-undo').disabled = $('btn-redo').disabled = on;
  if (editor.scene) inspector.update(); // the empty details changes its words during Play
  lockPlayFields();
  refreshHistoryButtons();
  showLook();
  showProfile();
}

/** Profiler: times each frame of Play. The timing code loads only when it is turned on, and it is off on Stop. */
async function setProfiling(value) {
  if (!value) { stopProfiling(); return; }
  if (!player || !editor.isPlaying) return;
  const { createProfiler, browserPick } = await import('../runtime/profiler.js');
  if (!$('profile-bar').querySelector('select')) $('profile-save').before(browserPick());
  if (!player || !editor.isPlaying) return; // Stop may have come while the module loaded
  profiler = createProfiler();
  player.setProfiler(profiler);
  showProfile();
}
function stopProfiling() {
  if (profiler) player?.setProfiler(null);
  profiler = null;
  if (profileTimer) clearInterval(profileTimer);
  profileTimer = null;
  showProfile();
}
/** The Profiler tick and its bar. The bar shows only while the Profiler is on during Play. */
function showProfile() {
  const on = Boolean(editor.isPlaying && profiler);
  $('btn-profile').hidden = !editor.isPlaying;
  $('btn-profile').setAttribute('aria-pressed', String(on));
  $('profile-bar').hidden = !on;
  if (on && !profileTimer) profileTimer = setInterval(drawProfile, 500);
  if (!on && profileTimer) { clearInterval(profileTimer); profileTimer = null; }
  if (on) drawProfile();
}
/** Redraws the Profiler bar from the recorder: the frame, the five parts, the rest and the slowest objects. */
function drawProfile() {
  if (!profiler) return;
  const report = profiler.report();
  $('profile-frame').textContent = frameLine(report);
  $('profile-parts').replaceChildren(...partRows(report).map((row) => el('li', null,
    el('span', null, row.label), el('span', { class: row.measured ? '' : 'profile-unmeasured' }, row.text))));
  $('profile-rest').textContent = restLine(report);
  drawSlow(slowRows(report));
  $('profile-note').textContent = (report.notes ?? []).slice(0, 2).join(' ');
}
/**
 * The slowest objects. A row is kept by its group and id (one object can be slow in two groups): only
 * the rows that came or went are added or removed, so a focused or tapped row keeps its element. The
 * numbers update in place and CSS `order` puts the rows in their current order.
 */
let slowButtons = new Map(); // slowKey(row) -> { li, name, text }
let slowEmpty = null;
function drawSlow(slow) {
  const changes = slowChanges([...slowButtons.keys()], slow);
  for (const key of changes.remove) {
    slowButtons.get(key).li.remove();
    slowButtons.delete(key);
  }
  for (const { key, row } of changes.add) {
    const name = el('span', null, row.name);
    const text = el('span', null, row.text);
    const li = el('li', null, el('button', { type: 'button', class: 'profile-pick', onclick: () => selectProfiled(row.id) }, name, text));
    slowButtons.set(key, { li, name, text });
    $('profile-slow').append(li);
  }
  // Numbers, names and order change in place; CSS order puts each row where it belongs.
  for (const { key, index, row } of [...changes.keep, ...changes.add]) {
    const entry = slowButtons.get(key);
    entry.name.textContent = row.name;
    entry.text.textContent = row.text;
    entry.li.style.order = String(index);
  }
  if (slow.length && slowEmpty) { slowEmpty.remove(); slowEmpty = null; }
  if (!slow.length && !slowEmpty) {
    slowEmpty = el('li', null, el('span', null, 'Nothing timed yet.'));
    $('profile-slow').append(slowEmpty);
  }
}
function selectProfiled(id) {
  if (id && editor.scene?.get(id)) editor.select(id);
  else setStatus('This object is not in the scene any more.', { warning: true });
}
/** Saves the report as a JSON file. It reads the timings; it changes nothing in the scene. */
function saveProfile() {
  if (!profiler) { setStatus('Turn the Profiler on while the game runs, then save.', { warning: true }); return; }
  const url = URL.createObjectURL(new Blob([reportFileText(profiler.report())], { type: 'application/json' }));
  const link = el('a', { href: url, download: 'mini-engine-profile.json' });
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  setStatus('Saved the profiler report.');
}

/** Look inside: the button, the slider and the object list. They show only while the game runs with Look inside on. */
function showLook() {
  const on = Boolean(editor.isPlaying && player?.lookInside);
  $('btn-look').hidden = !editor.isPlaying;
  $('btn-look').setAttribute('aria-pressed', String(on));
  $('look-bar').hidden = !on;
  if (on && !lookTimer) { lookKey = ''; lookTimer = setInterval(drawLook, 250); drawLook(); }
  if (!on && lookTimer) { clearInterval(lookTimer); lookTimer = null; }
  // Off means normal speed in the game as well as on the slider; on shows the game's own speed.
  if (player) player.setSlowMotion(slowMotionAfterLook(on, player.slowMotion));
  syncSlowMotion(slowMotionAfterLook(on, player?.slowMotion));
}
/** The slider and its words show the value the game is using. */
function syncSlowMotion(value) {
  const view = slowMotionView(value);
  $('slow-motion').value = view.value;
  $('slow-motion-out').textContent = view.label;
}
/** Redraws the object list from the game. A scene switch turns Look inside off in the game, and the bar follows. */
function drawLook() {
  if (!editor.isPlaying || !player?.lookInside) { showLook(); return; }
  const rows = inspectRows(player.inspectEntities());
  const key = JSON.stringify(rows);
  if (key === lookKey) return;
  lookKey = key;
  const items = rows.length ? rows.map((row) => el('li', null, el('span', null, row.name), el('span', null, row.position))) : [el('li', null, el('span', null, 'Nothing is in the game yet.'))];
  $('look-list').replaceChildren(...items);
}
function refreshHistoryButtons() {
  if (!editor.history || editor.isPlaying) return;
  $('btn-undo').disabled = !editor.history.canUndo;
  $('btn-redo').disabled = !editor.history.canRedo;
}

function setPaused(value) {
  if (!editor.isPlaying) return;
  if (!value && breakHit) { // going on by hand also ends the stop, so later breakpoints fire again
    breakHit = null;
    watch?.clearHit();
    emit('breakpoint', null);
  }
  paused = value;
  player?.pause(value);
  emit('pause', value);
  showPlayState();
}

function addMessage(entry, kind = null) {
  const list = $('message-list');
  const text = typeof entry === 'string' ? entry : entry?.message ?? entry?.text ?? JSON.stringify(entry);
  const name = editor.scene.get(entry?.entityId)?.name;
  const from = [name && !(kind === 'warning' && String(text).includes(name)) && name, entry?.line && `line ${entry.line}`].filter(Boolean).join(', ');
  list.append(el('li', { class: kind }, `${from ? `${from}: ` : ''}${String(text).slice(0, 2000)}`));
  while (list.children.length > 100) list.firstElementChild.remove();
  $('messages').hidden = false;
  if (kind) $('messages').open = true;
}

// ---------------------------------------------------------------------------
// Toolbar, menus and help
// ---------------------------------------------------------------------------

const iconButton = (name, label, onclick, extra = {}) => el('button', { type: 'button', class: 'icon-btn', 'aria-label': label, title: label, onclick, ...extra }, icon(name));

function setTool(name) {
  if (stage.navigation.mode === 'fly') setFly(false);
  stage.setTool(name);
  for (const tool of TOOL_NAMES) $(`tool-${tool}`)?.setAttribute('aria-pressed', String(tool === name));
}
function setSnap(on) {
  snapOn = on;
  stage.setSnap(on ? snapStep : 0);
  $('tool-snap')?.setAttribute('aria-pressed', String(on));
  const step = $('snap-step');
  if (step) step.value = String(view.snapStep());
  setStatus(on ? `Snapping to ${snapStep * 100} cm and 15 degrees.` : 'Snapping is off: free movement.');
  refresh();
}
function setFly(on, { held = false } = {}) {
  stage.setFly(on);
  $('tool-fly')?.setAttribute('aria-pressed', String(on));
  $('flypad').hidden = !on || !matchMedia('(pointer: coarse)').matches;
  $('picked').classList.toggle('sr-only', on && phone.matches);
  if (on && held) setStatus('Flying while you hold the right button.');
  else if (on) {
    canvas.focus({ preventScroll: true });
    setStatus(matchMedia('(pointer: coarse)').matches ? 'Flying: drag to look around, hold the buttons to move.' : 'Flying: drag to look, W A S D to move, Q and E for down and up, Shift is faster. Esc ends it.');
  }
}

// The toolbar, the Add tray and the File menu are drawn from the action table. MENUS says
// which buttons stand where; this file only adds what a button needs from the page.
const titleOf = ({ label, keys }) => (keys ? `${label} (${keys[0]})` : label);
const BUTTONS = {
  ...Object.fromEntries(TOOL_NAMES.map((name) => [`tool-${name}`, { extra: { id: `tool-${name}`, 'aria-pressed': String(name === 'move') } }])),
  'snap-toggle': { extra: { id: 'tool-snap', 'aria-pressed': 'false' } },
  focus: { extra: { id: 'tool-focus' } },
  'reset-view': { extra: { id: 'tool-home' } },
  fly: { extra: { id: 'tool-fly', 'aria-pressed': 'false' }, args: () => ({ on: stage.navigation.mode !== 'fly' }) },
  pause: { args: () => ({ value: !paused }) },
  hide: {
    run: () => {
      editor.do('hide', { id: editor.selectedId, value: true });
      editor.do('select-clear');
      setStatus('Hidden while you edit. The eye in the object list brings it back.');
    },
  },
};
// What a button or menu entry does: the same wherever MENUS puts the action.
function press(id) {
  const { args, run } = BUTTONS[id] ?? {};
  if (run) run();
  else editor.do(id, args?.());
}
function actionButton(id) {
  const action = actionTable.get(id);
  return iconButton(action.icon, titleOf(action), () => press(id), BUTTONS[id]?.extra);
}

function buildToolbar() {
  $('btn-file').append(icon('menu'), el('span', null, 'File'));
  $('btn-undo').append(icon('undo'));
  $('btn-redo').append(icon('redo'));
  $('btn-step').append(icon('step'));
  $('btn-look').append(icon('eye'), el('span', { class: 'look-word' }, 'Look inside')); // the word hides on a phone, so the bar fits
  $('btn-profile').append(icon('gauge'), el('span', { class: 'look-word' }, 'Profiler'));
  $('btn-help').append(icon('help'));
  const stepSelect = el('select', { id: 'snap-step', 'aria-label': 'Snap step', onchange: (event) => view.setSnapStep(Number(event.target.value)) },
    ...[['0', 'Off'], ['0.05', '5 cm'], ['0.1', '10 cm'], ['0.25', '25 cm'], ['0.5', '50 cm'], ['1', '1 m']].map(([value, label]) => el('option', { value, selected: value === '0' }, label)));
  const toolbar = MENUS.toolbar.map((id) => (id === '|' ? el('hr') : actionButton(id)));
  // The list of step sizes stands behind the Snap button, and goes with it.
  const snap = toolbar.findIndex((node) => node.id === 'tool-snap');
  if (snap >= 0) toolbar.splice(snap + 1, 0, stepSelect);
  // Panels put their own buttons in the slot at the end: Views, then Mood.
  $('tools').append(...toolbar, viewTools);
  // Messages and menus sit below the toolbar, however many rows it needs.
  new ResizeObserver(() => {
    const tools = $('tools');
    if (tools.offsetHeight) canvas.parentElement.style.setProperty('--tools-bottom', `${tools.offsetTop + tools.offsetHeight}px`);
  }).observe($('tools'));
  // Icons without words: a touch screen has no pointer that shows the name.
  $('tools').addEventListener('click', (event) => {
    const button = event.target.closest('button');
    if (!button || button.id === 'tool-snap' || button.id === 'tool-fly' || button.id === 'btn-views' || button.id === 'btn-mood' || !matchMedia('(pointer: coarse)').matches) return; // those say more
    setStatus(button.id === 'tool-focus' && !editor.selectedId ? 'Reset the view' : button.title.replace(/ \([^)]*\)$/, ''));
  });
  $('picked').append(el('strong'), ...MENUS.picked.map(actionButton));

  const pad = [['Up', { up: 1 }], ['Ahead', { forward: 1 }], ['Down', { up: -1 }], ['Left', { strafe: -1 }], ['Back', { forward: -1 }], ['Right', { strafe: 1 }]];
  const held = new Map();
  const steer = () => stage.navigation.setTouchAxes([...held.values()].reduce((sum, axes) => {
    for (const [axis, value] of Object.entries(axes)) sum[axis] = (sum[axis] ?? 0) + value;
    return sum;
  }, {}));
  $('flypad').append(...pad.map(([label, axes]) => {
    const release = (event) => { held.delete(event.pointerId); steer(); };
    return el('button', {
      type: 'button',
      onpointerdown: (event) => { event.preventDefault(); event.target.setPointerCapture(event.pointerId); held.set(event.pointerId, axes); steer(); },
      onpointerup: release, onpointercancel: release, onlostpointercapture: release, oncontextmenu: (event) => event.preventDefault(),
    }, label);
  }));

  $('tray').append(...MENUS.tray.map((id) => {
    const { icon: name, label, short = label, unreal = '' } = actionTable.get(id);
    const title = unreal ? `${short}. Unreal: ${unreal}` : short;
    return el('button', { type: 'button', dataset: { add: actionTable.get(id).add ?? name ?? id, find: `${short} ${unreal}`.trim().toLowerCase() }, title, onclick: () => press(id) }, icon(name), short);
  }));
  buildAdd();
  $('btn-quality').addEventListener('click', () => ($('quality-menu').hidden ? openQuality() : closeQuality()));
  menuKeys($('quality-menu'), closeQuality);
  menuKeys($('window-menu'), windowMenu.close);

  $('welcome').append(
    el('p', null, 'An empty scene. Add a shape, or begin with one of these.'),
    el('div', null,
      el('button', { type: 'button', class: 'btn primary', onclick: () => editor.do('add-starter') }, actionTable.get('add-starter').label),
      el('button', { type: 'button', class: 'btn', onclick: () => openMenu(true) }, 'Open an example')),
  );
}

// ---- the Add button ----

function filterAdd() {
  const words = $('add-search').value.trim().toLowerCase().split(/\s+/);
  let found = 0;
  for (const button of $('tray').children) {
    button.hidden = !words.every((word) => button.dataset.find.includes(word));
    if (!button.hidden) found++;
  }
  $('add-none').hidden = found > 0;
}

function closeAdd(focus = true) {
  const panel = $('add-menu');
  if (panel.hidden) return;
  panel.hidden = true;
  $('btn-add').setAttribute('aria-expanded', 'false');
  if (focus) $('btn-add').focus();
}
function openAdd() {
  if ($('add-box').parentElement === $('add-menu')) {
    $('add-menu').hidden = false;
    $('btn-add').setAttribute('aria-expanded', 'true');
  }
  // On a touch screen the keyboard would cover the pictures, so the search waits for a tap.
  (matchMedia('(pointer: coarse)').matches ? $('tray').querySelector('button:not([hidden])') : $('add-search'))?.focus();
}

/** Puts the box where this screen and this scene want it. */
function placeAdd() {
  const box = $('add-box');
  const empty = has3D && editor.scene.size === 0 && !editor.isPlaying;
  const home = phone.matches ? layout.pane('add') : empty ? $('welcome') : $('add-menu');
  $('welcome').classList.toggle('with-add', home === $('welcome'));
  if (box.parentElement === home) return;
  closeAdd(false);
  $('add-search').value = '';
  filterAdd();
  if (home === $('welcome')) home.insertBefore(box, home.lastElementChild);
  else home.append(box);
}

function buildAdd() {
  $('btn-add').append(icon('plus'), el('span', null, 'Add'));
  $('btn-add').addEventListener('click', () => ($('add-menu').hidden ? openAdd() : closeAdd()));
  $('add-search').addEventListener('input', filterAdd);
  $('add-box').addEventListener('keydown', (event) => {
    const typing = event.target === $('add-search');
    if (typing && event.key === 'Enter') {
      event.preventDefault();
      $('tray').querySelector('button:not([hidden])')?.click();
    } else if (event.key === 'Escape') {
      if (typing && $('add-search').value) { $('add-search').value = ''; filterAdd(); }
      else if (!$('add-menu').hidden) closeAdd();
      else return;
      event.preventDefault();
      event.stopPropagation();
    }
  });
  $('tray').addEventListener('click', (event) => {
    if (!event.target.closest('button') || phone.matches) return;
    closeAdd(false);
    $('add-search').value = '';
    filterAdd();
    canvas.focus({ preventScroll: true });
  });
  const wrap = $('btn-add').parentElement;
  wrap.addEventListener('focusout', (event) => { if (event.relatedTarget && !wrap.contains(event.relatedTarget)) closeAdd(false); });
  document.addEventListener('pointerdown', (event) => { if (!wrap.contains(event.target)) closeAdd(false); });
  phone.addEventListener('change', placeAdd);
}

// ---- the Quality menu ----

function closeQuality(focus = true) {
  const list = $('quality-menu');
  if (list.hidden) return;
  list.hidden = true;
  $('btn-quality').setAttribute('aria-expanded', 'false');
  if (focus) $('btn-quality').focus();
}
function openQuality() {
  const now = editor.scene.settings.quality ?? 'auto';
  $('quality-menu').replaceChildren(...QUALITY_CHOICES.map(([value, label]) => el('button', {
    type: 'button', role: 'menuitemradio', tabindex: '-1', 'aria-checked': String(value === now),
    onclick: () => {
      closeQuality();
      editor.do('set-quality', { value });
    },
  }, label, value === now && el('small', null, 'now'))));
  $('quality-menu').hidden = false;
  $('btn-quality').setAttribute('aria-expanded', 'true');
  $('quality-menu').querySelector('[aria-checked="true"]')?.focus();
}
document.addEventListener('pointerdown', (event) => {
  if (!event.target.closest('.quality-wrap')) closeQuality(false);
  if (!event.target.closest('.window-wrap')) windowMenu.close(false);
});

/** Arrow keys, Home, End, Escape and Tab in a drop-down menu. */
function menuKeys(list, close) {
  list.addEventListener('keydown', (event) => {
    const items = [...list.querySelectorAll('button')];
    const index = items.indexOf(document.activeElement);
    const to = { ArrowDown: index + 1, ArrowUp: index - 1 + items.length, Home: 0, End: items.length - 1 }[event.key];
    if (event.key === 'Escape') close();
    else if (event.key === 'Tab') { close(false); return; } else if (to === undefined) return;
    else items[to % items.length].focus();
    event.preventDefault();
    event.stopPropagation();
  });
}

let examples = null;
const menu = $('file-menu');
function closeMenu(focus = true) {
  if (menu.hidden) return;
  menu.hidden = true;
  $('btn-file').setAttribute('aria-expanded', 'false');
  if (focus) $('btn-file').focus();
}
async function openMenu(toExamples = false) {
  const item = (label, action, note) => el('button', { type: 'button', role: 'menuitem', tabindex: '-1', onclick: () => { closeMenu(); action(); } }, label, note && el('small', null, note));
  const slot = el('div', { role: 'group', 'aria-label': 'Examples' });
  menu.replaceChildren(
    ...MENUS.file.map((id) => {
      const { label, note } = actionTable.get(id);
      return item(label, () => press(id), note);
    }),
    el('hr'), slot,
  );
  menu.hidden = false;
  $('btn-file').setAttribute('aria-expanded', 'true');
  menu.firstElementChild.focus();
  examples ??= await fetch(new URL(EXAMPLES_FILE, import.meta.url)).then((r) => (r.ok ? r.json() : [])).catch(() => []);
  if (!Array.isArray(examples)) examples = [];
  slot.replaceChildren(...examples.map((example) => item(`Example: ${example.name}`, () => editor.do('open-example', { example }))));
  if (toExamples) slot.querySelector('button')?.focus();
}
menuKeys(menu, closeMenu);
document.addEventListener('pointerdown', (event) => { if (!event.target.closest('#file-menu, #btn-file')) closeMenu(false); });

function showHelp() {
  const rows = [
    ['Look around', 'Drag. On a phone: one finger turns, two fingers slide and zoom.'],
    ['Slide, zoom', 'Drag with the right button; roll the wheel.'],
    ['Pick', 'Click an object. Click again to pick one part of a group.'],
    ['W, E, R', 'Move, turn and size handles. Q hides them.'],
    ['Esc', 'While you drag a handle: put the object back.'],
    ['Arrow keys', 'Nudge the object. Page Up and Page Down lift and lower it. Click the object in the 3D view first: in the Objects list the arrow keys go through the list.'],
    ['Magnet button', 'Move, turn and size in even steps. It starts off.'],
    ['F, Home', 'Go to the object; reset the view, to see everything again.'],
    ['Mood', 'Another sky, light and colours for the same scene. The Mood menu shows one; change it on the Scene tab.'],
    ['Find a setting', 'The box above the settings looks at our names and at the Unreal names.'],
    ['Views', 'Save where you look from, jump back to it, and lay a photo over it to compare.'],
    ['End', 'Put the object on whatever is below it.'],
    ['H', 'Hide the object while you edit, to see behind it.'],
    ['G', 'Hide all helper lines and marks, to see the view as the game shows it. G again brings them back.'],
    ['Right button + W A S D', 'Hold the right mouse button on the 3D view and fly. Q and E go down and up.'],
    ['Ctrl C, V, D', 'Copy, paste, duplicate.'],
    ['Del', 'Delete.'],
    ['Ctrl Z, Shift Ctrl Z', 'Undo, redo.'],
    ['Ctrl S', 'Save a file.'],
    ['Alt P, Ctrl Enter', 'Play and Stop.'],
    ...(phone.matches ? [] : [
      ['Move a panel', 'Drag its tab to another side of the 3D view, or right-click the tab. With the keyboard: Tab to it, then Alt, Shift and an arrow. The Objects list on its own has no tab: use Window, then ⋯. Drag the edge of a side or of the bottom panel to change its size.'],
      ['Window', 'Close a panel, bring it back, or move it with the ⋯ button. Closing deletes nothing. Reset layout puts every panel back.'],
    ]),
  ];
  const answered = ask({ title: 'How to use the editor', body: el('dl', null, ...rows.flatMap(([key, text]) => [el('dt', null, key), el('dd', null, text)])), buttons: [...(phone.matches ? [] : [['reset', 'Reset layout', 'quiet']]), ['ok', 'Close', 'primary']] });
  $('dialog').querySelector('.btn.primary').focus(); // Enter closes Help; it never resets
  answered.then((answer) => { if (answer === 'reset') editor.do('reset-layout'); });
}

// ---------------------------------------------------------------------------
// Keyboard
// ---------------------------------------------------------------------------

// What a key does besides naming its action (lib/keys.js reads the names from the table).
const KEY_RUN = {
  copy: () => { if (!String(getSelection())) editor.do('copy'); },
  'select-clear': (event) => { if (!event.repeat) editor.do('select-clear'); },
  hide: () => { if (editor.selectedId) editor.do('hide', { id: editor.selectedId, value: !stage.isHidden(editor.selectedId) }); },
  'game-view': () => { if (has3D) editor.do('game-view'); },
};
const NUDGE = { ArrowLeft: [-1, 0, 0], ArrowRight: [1, 0, 0], ArrowUp: [0, 0, -1], ArrowDown: [0, 0, 1], PageUp: [0, 1, 0], PageDown: [0, -1, 0] };

addEventListener('keydown', (event) => {
  if ($('dialog').open || event.defaultPrevented) return;
  const ctrl = event.ctrlKey || event.metaKey;
  const done = () => event.preventDefault();
  const id = actionFor(keys, event);
  // Escape closes the performance budget (and the Optimize result shown in it) first; press again to leave play or fly.
  if (event.key === 'Escape' && budgetOpen) { done(); closeBudget(); return; }
  // These work anywhere, also from a text box and while the game plays.
  if (id === 'save') { done(); editor.do('save'); return; }
  if (id === 'play' || id === 'stop') { done(); editor.do(editor.isPlaying ? 'stop' : 'play'); return; }
  // Escape leaves play and fly, whatever the table says.
  if (editor.isPlaying) { if (event.key === 'Escape') { done(); editor.do('stop'); } return; }
  // Ctrl+Space shows or hides Files even from its search box; the other keys leave text boxes alone.
  if (id === 'files.toggle') { done(); editor.do('files.toggle'); return; }
  if (isTyping(event.target)) return;
  if (!ctrl && stage.navigation.mode === 'fly') { if (event.key === 'Escape') { done(); editor.do('fly', { on: false }); } return; }
  // The keys for moving belong to lists and panels elsewhere. After a click on a tool or an Add button they still mean the 3D view.
  const move = !ctrl && !event.altKey && NUDGE[event.key];
  if (move || id === 'reset-view' || id === 'put-on-floor') {
    if (event.target !== canvas && event.target !== document.body && !event.target.closest?.('#tray button, #tools button, #picked button, #btn-undo, #btn-redo')) return;
    done();
    if (move) editor.do('nudge', { dx: move[0], dy: move[1], dz: move[2] });
    else editor.do(id);
    return;
  }
  if (!id || id === 'nudge') return;
  // Copy and paste keep the browser's own meaning too.
  if (id !== 'copy' && id !== 'paste' && (ctrl || id === 'show-help' || id === 'remove' || id === 'game-view')) done();
  if (KEY_RUN[id]) KEY_RUN[id](event);
  else press(id);
});

// ---------------------------------------------------------------------------
// Drag files onto the window
// ---------------------------------------------------------------------------

// A Files tile dragged onto the 3D view or onto Details: asset.place does the work (actions.js).
mountDrops({ canvas, inspector: $('object-fields'), stage, editor, place: (args) => editor.do('asset.place', args), setStatus });

const dragsFile = (event) => [...(event.dataTransfer?.types ?? [])].includes('Files');
addEventListener('dragover', (event) => { if (dragsFile(event)) { event.preventDefault(); $('drop-hint').hidden = false; } });
addEventListener('dragleave', (event) => { if (!event.relatedTarget) $('drop-hint').hidden = true; });
addEventListener('drop', async (event) => {
  $('drop-hint').hidden = true;
  if (!dragsFile(event)) return;
  event.preventDefault();
  const targetId = editor.selectedId;
  for (const file of [...event.dataTransfer.files]) {
    if (kindOfFile(file) === 'scene') { editor.do('open-file', { file }); return; }
    importFile(file, { targetId });
  }
});

// ---------------------------------------------------------------------------
// The action table (actions.js): buttons, menus and keys start their work through editor.do.
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// The performance budget and Optimize (lib/budget.js; release 1.4 "Fast and small").
// The chip and bar show the phone limit live; Optimize is one undo step.
// ---------------------------------------------------------------------------
const pictureSizes = new Map(); // picture id -> { uri, width, height }, read from the picture itself
let budgetTimer = null;
let budgetOpen = false;
let budgetResult = null; // { before, after, fixed, skipped } after an Optimize run; null until then

/** The address a picture can be read from, beside the scene file (null when the editor may not read it). */
function pictureSrc(uri) {
  const address = pictureAddress(uri, baseUrl() ?? location.href);
  return address?.src ?? address?.internet ?? null;
}

/** Reads the size of each picture the scene uses; a picture is read again only when its address changes. */
async function readPictureSizes() {
  for (const id of usedPictureIds(editor.scene)) {
    const asset = editor.scene.assets.textures[id];
    if (!asset || pictureSizes.get(id)?.uri === asset.uri) continue;
    const src = pictureSrc(asset.uri);
    try {
      if (!src) throw new Error('no address');
      const { width, height } = await pictureSize(src);
      pictureSizes.set(id, { uri: asset.uri, width, height });
    } catch {
      pictureSizes.set(id, { uri: asset.uri, width: 0, height: 0 });
    }
  }
}

function measureBudget() {
  return measureScene(editor.scene, { triangles: measureTriangles(editor.scene, editor.sceneView), pictures: pictureSizes });
}

/** Measures again a moment after edits or model loads, so typing and dragging stay quick. */
function refreshBudget() {
  clearTimeout(budgetTimer);
  budgetTimer = setTimeout(async () => {
    budgetTimer = null;
    if (!editor.scene || editor.isPlaying) return;
    const scene = editor.scene;
    await readPictureSizes();
    if (scene === editor.scene) drawBudget();
  }, 250);
}

const formatCount = (n) => n.toLocaleString('en');

/** Draws the chip, the table of numbers against both limits, the list of what is over, and the last Optimize result. */
function drawBudget() {
  const now = measureBudget();
  const over = findings(now, BUDGETS.phone);
  const chip = $('btn-budget');
  chip.hidden = over.length === 0;
  chip.textContent = `Over the phone limit: ${over.length}`;
  chip.setAttribute('aria-expanded', String(budgetOpen));
  $('budget-bar').hidden = !budgetOpen;
  if (!budgetOpen) return;

  const after = budgetResult ? budgetRows(budgetResult.after) : null;
  const head = $('budget-head');
  head.replaceChildren(
    el('th', null, 'Measure'), el('th', null, 'Now'),
    ...(after ? [el('th', null, 'After Optimize')] : []),
    el('th', null, 'Phone limit'), el('th', null, 'Laptop limit'),
  );
  const rows = budgetRows(now);
  $('budget-rows').replaceChildren(...rows.map((row, i) => el('tr', null,
    el('th', { scope: 'row' }, row.label),
    el('td', null, formatCount(row.now)),
    ...(after ? [el('td', null, formatCount(after[i].now))] : []),
    el('td', null, formatCount(row.phone)),
    el('td', null, formatCount(row.laptop)),
  )));
  $('budget-list').replaceChildren(...over.map((f) => el('li', null, f.fixable ? f.text : `${f.text} (Optimize does not change this)`)));
  const notes = [];
  if (budgetResult?.fixed.length) notes.push(`Changed: ${budgetResult.fixed.join('; ')}.`);
  if (budgetResult?.skipped.length) notes.push(`Left alone: ${budgetResult.skipped.join('; ')}.`);
  if (over.length === 0) notes.push('Inside the phone limit.');
  notes.push('Undo (Ctrl+Z) brings back what Optimize changed.');
  $('budget-note').textContent = notes.join(' ');
  $('budget-optimize').disabled = editor.isPlaying;
}

/** One click: the fixes that are safe to make, as one undo step, aimed at the phone limit (laptop passes too). */
/** Closes the bar (X, Escape). Focus moves to a visible control so it is not lost on a hidden element. */
function closeBudget() {
  const hadFocus = $('budget-bar').contains(document.activeElement);
  editor.do('budget-bar', { value: false });
  if (hadFocus) ($('btn-budget').hidden ? $('btn-optimize') : $('btn-budget')).focus();
}

async function optimizeScene() {
  if (editor.isPlaying) { setStatus('Stop the game before you optimize.', { warning: true }); return; }
  await readPictureSizes();
  const before = measureBudget();
  const smaller = new Map();
  for (const picture of before.pictures) {
    if (picture.side <= BUDGETS.phone.pictureSide) continue;
    try {
      const asset = editor.scene.assets.textures[picture.id];
      const blob = await (await fetch(pictureSrc(asset.uri))).blob();
      const file = new File([blob], 'picture', { type: blob.type });
      const small = await shrinkPicture(file, BUDGETS.phone.pictureSide);
      if (small === file) continue;
      const uri = await blobToDataUri(small, small.type);
      const { width, height } = await pictureSize(uri);
      smaller.set(picture.id, { uri, width, height });
    } catch {
      // No smaller copy: optimizePlan says so in its list of what was left alone.
    }
  }
  const plan = optimizePlan(editor.scene, before, BUDGETS.phone, smaller);
  budgetOpen = true;
  if (plan.commands.length === 0) {
    budgetResult = { before, after: before, fixed: [], skipped: plan.skipped };
    drawBudget();
    setStatus(plan.skipped.length ? 'Nothing could be fixed in one step. See the list.' : 'Nothing to fix for the phone limit.', { warning: plan.skipped.length > 0 });
    return;
  }
  if (!run(plan.commands, `Optimized: ${plan.fixed.join('; ')}. Undo brings it back.`)) return;
  await readPictureSizes();
  budgetResult = { before, after: measureBudget(), fixed: plan.fixed, skipped: plan.skipped };
  drawBudget();
}

/** What the bodies in actions.js need from this file. */
const actionApi = {
  editor, run, select, stage, layout, phone, has3D, refresh, flushPanels, setStatus, complain,
  sceneBase: () => sceneBase,
  hasRelativeAssets, inlineAssets, mayLeaveScene, core, replaceScene,
  examplesFile: EXAMPLES_FILE,
  autosave: { previous: () => autosave.previous() },
  snapOn: () => snapOn, snapStep: () => snapStep,
  setTool, setFly,
  snapToggle: () => setSnap(!snapOn),
  gameView: () => {
    stage.setGameView(!stage.gameView);
    setStatus(stage.gameView ? 'Helpers hidden: the view as the game shows it. G brings them back.' : 'Helpers are back.');
  },
  selectClear: () => { clearPicks(); select(null); },
  pickFile, importFile, save, export: exportGame, pickProject,
  play, stop: stopPlay, setPaused, step: () => player?.step(),
  breakpoints: {
    set: setBreakpoint,
    continueHit: continueAfterHit,
    list: (scriptId) => breakpointStore.list(scriptId),
    hit: () => breakHit,
  },
  showHelp,
  /** Look inside on or off. The game starts it off on each Play, and it needs the overlay to be loaded. */
  setLookInside(value) {
    if (!player) return false;
    const on = player.setLookInside(Boolean(value));
    if (value && !on) setStatus('Look inside is not ready yet. Try again once the game is running.', { warning: true });
    showLook();
    return on;
  },
  /** The Profiler on or off during Play. */
  setProfiler(value) { return setProfiling(Boolean(value)); },
  optimize: () => optimizeScene(),
  setBudgetBar(value) { budgetOpen = value ?? !budgetOpen; drawBudget(); if (budgetOpen) refreshBudget(); },
  saveProfile,
  setSlowMotion(value) {
    if (!player) return 1;
    const applied = player.setSlowMotion(slowMotionValue(value));
    syncSlowMotion(applied);
    return applied;
  },
};
const actionTable = createActions({ api: actionApi });
const keys = keyMap(actionTable.ids.map((id) => actionTable.get(id)));
/** Runs one action from the table by id: editor.do('add-cube'). False when the id is unknown. */
editor.do = (id, args) => actionTable.do(id, args);
/** Every action id, for Help and tests. */
editor.actionIds = actionTable.ids;
const windowMenu = createWindowMenu({ button: $('btn-window'), list: $('window-menu'), panels: layout.panels, run: editor.do, move: (id) => layout.openMenu(id, $('btn-window')) });

// Start
// ---------------------------------------------------------------------------

buildToolbar();
showPlayState();
refreshBudget();
if (phone.matches) layout.show('add');
$('btn-file').addEventListener('click', () => (menu.hidden ? openMenu() : closeMenu()));
$('btn-undo').addEventListener('click', () => editor.do('undo'));
$('btn-redo').addEventListener('click', () => editor.do('redo'));
$('btn-help').addEventListener('click', () => editor.do('show-help'));
$('btn-play').addEventListener('click', () => editor.do(editor.isPlaying ? 'stop' : 'play'));
$('btn-pause').addEventListener('click', () => editor.do('pause', { value: !paused }));
$('btn-step').addEventListener('click', () => editor.do('step'));
$('btn-look').addEventListener('click', () => editor.do('look-inside', { value: !player?.lookInside }));
$('btn-profile').addEventListener('click', () => editor.do('profiler', { value: !profiler }));
$('profile-save').addEventListener('click', () => editor.do('profiler-save'));
$('btn-optimize').addEventListener('click', () => editor.do('optimize'));
$('budget-optimize').addEventListener('click', () => editor.do('optimize'));
$('btn-budget').addEventListener('click', () => editor.do('budget-bar', { value: !budgetOpen }));
$('budget-close').addEventListener('click', closeBudget);
// Any change makes the last Optimize result out of date: the bar goes back to the live numbers.
editor.on('change', () => { budgetResult = null; refreshBudget(); });
$('slow-motion').addEventListener('input', (event) => {
  editor.do('slow-motion', { value: event.target.value });
});
$('scene-name').addEventListener('click', () => { layout.show('scene'); layout.pane('scene').querySelector('input')?.focus(); });

if (!has3D) {
  canvas.hidden = true;
  $('tools').hidden = true;
  document.querySelector('.stage').append(el('div', { class: 'welcome' }, el('p', null, 'This browser cannot show 3D right now. You can still open, change and save scenes with the lists.')));
}

setScene(core.createEmptyScene());

async function start() {
  const wanted = new URLSearchParams(location.search).get('example');
  let record = null;
  try {
    record = await autosave.current();
  } catch { /* reported as soon as something needs saving */ }
  if (record) {
    try {
      setScene(record.data, { base: record.baseUrl, dirty: record.unsaved });
      editor.project = projectFromRecord(record.project, record.data);
      projectPanel.render();
      if (!wanted && editor.scene.size > 0) setStatus(`Welcome back. ${editor.scene.name} is as you left it.`);
      if (editor.scene.size > 0 && phone.matches) layout.closeSheet();
    } catch (error) {
      // Never overwrite a copy that this version cannot read.
      await autosave.setAside().catch(() => {});
      complain('The copy kept in this browser could not be opened. It was put aside.', error);
    }
  }
  if (wanted) {
    // A link such as editor/?example=room. Drop it from the address, or a reload would lose edits.
    history.replaceState(null, '', location.pathname);
    examples = await fetch(new URL(EXAMPLES_FILE, import.meta.url)).then((r) => r.json()).catch(() => []);
    const example = examples.find((e) => e.id === wanted);
    if (example) await editor.do('open-example', { example });
    else complain(`There is no example called “${wanted.slice(0, 60)}”.`);
  }
  autosave.start();
  (globalThis.requestIdleCallback ?? setTimeout)(loadPlayer); // ready before the first Play, so the click itself can start sound
  editor.ready = true;
  emit('ready');
}

addEventListener('beforeunload', (event) => {
  flushPanels();
  if (autosave.pending() && editor.scene.size > 0 && unsaved) event.preventDefault();
});
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') { stopSound(); flushPanels(); autosave.flush(); } });

start();
