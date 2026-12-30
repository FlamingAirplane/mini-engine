// The table of editor actions (docs/design/workspace-layout.md section 2).
//
// Adding, editing and opening are implemented here. Playing, saving, exporting and picking a
// file still live in editor.js, because they draw on the page; they are reached as
// `api.<name>`. Buttons, menus and keys start everything through this one table, so a key or
// a button can move without touching the rest.
//
// An action is { id, label, keys, run(api) }, with the caller's arguments in api.args.
// `icon`, `note`, `short` and `unreal` are what its button shows. MENUS says which buttons
// stand where.
//   id      stable, what editor.do(id, args) and tests use
//   label   plain words, for menus and Help
//   keys    data only (which key starts it), so Help can list them from here
//   run     what it does

import { copySubtree, copyBelongings, pasteCommands, freePasteOffset, uniqueName, transformCommands } from './lib/edits.js';
import { behaviourCommands, SHAPES, LIGHTS } from './lib/inspector.js';
import { behaviourPlace } from './lib/script-settings.js';
import { tidy, downloadText, slugify, pickFiles } from './lib/dom.js';
import { planStoryImport, storyUseCommand, STORY_ACCEPT } from './lib/story.js';
import { actionListCsv, actionListJson } from '../core/action-list.js';
import { actionListFor } from './lib/action-list.js';
import { assetUsers } from '../core/index.js';
import { QUALITY_CHOICES } from './lib/scene-panel.js';
import { SCREEN_FIT_CHOICES, screenChange, sameScreenValue } from './lib/screen-fit.js';
import { screenOf } from '../runtime/screen-fit.js';
import { walkChange, sameWalkValue } from './lib/walk.js';
import { prefabCreatePlan, prefabInstantiatePlan, prefabChangePlan, prefabRemovePlan } from './lib/prefab.js';
import { alignPlan, distributePlan, measureWords } from './lib/arrange.js';
import { WALL_DEFAULTS, blockoutChange } from './lib/blockout.js';
import { STARTERS, starterFile } from './lib/starters.js';
import { openProjectModel, findProjectText, projectFromRecord } from './lib/project-model.js';
import { placeCommands } from './lib/asset-place.js';
import { loadSoundLibrary, soundDataUri } from './lib/sound-library.js';
import { SCRIPT_TEMPLATES } from './templates/index.js';

/** Unreal's names for what the Add tray adds, shown in its tooltips and found by its search. */
const UNREAL = {
  cube: 'Cube shape', sphere: 'Sphere shape', plane: 'Plane shape', cylinder: 'Cylinder shape', cone: 'Cone shape', torus: 'Torus shape',
  point: 'Point Light', spot: 'Spot Light', directional: 'Directional Light', ambient: 'Sky Light',
};
export const TOOL_NAMES = ['select', 'move', 'turn', 'size'];
const TOOL_LABELS = { select: 'Select only', move: 'Move', turn: 'Turn', size: 'Size' };
const TOOL_KEYS = { select: 'Q', move: 'W', turn: 'E', size: 'R' };

const NAMES = Object.fromEntries([...SHAPES, ...LIGHTS]);
const LIGHT_DEFAULTS = {
  point: { light: { type: 'point', intensity: 12, color: '#ffe2b8', distance: 0 }, height: 2.2 },
  spot: { light: { type: 'spot', intensity: 40, color: '#fff0d6', angle: 35, penumbra: 0.4 }, height: 3 },
  directional: { light: { type: 'directional', intensity: 2.4, color: '#fff6e8', castShadow: true }, height: 6 },
  ambient: { light: { type: 'ambient', intensity: 0.8 }, height: 2 },
};

// ---------------------------------------------------------------------------
// Group 1: adding (moved into actions.js in step 3, commit 1)
// ---------------------------------------------------------------------------

/** The middle of the view on the floor, or the nearest free place around it. */
export function freeSpot(api) {
  const { editor, stage } = api;
  const [x, y, z] = api.has3D ? stage.spawnPoint() : [0, 0, 0];
  const scene = editor.scene;
  const used = scene.entities.filter((e) => !e.parent && !e.components.light).map((e) => e.transform.position);
  const free = (px, pz) => !used.some((p) => Math.hypot(p[0] - px, p[2] - pz) < 1.2);
  for (let ring = 0; ring <= 6; ring++) {
    const steps = ring * 6 || 1;
    for (let i = 0; i < steps; i++) {
      const angle = (i / steps) * Math.PI * 2;
      const px = Math.round((x + Math.cos(angle) * ring * 1.5) * 4) / 4;
      const pz = Math.round((z + Math.sin(angle) * ring * 1.5) * 4) / 4;
      if (free(px, pz)) return [px, y, pz];
    }
  }
  return [x, y, z];
}

/** A first shape brings a sun, so Play and export are not dark. */
export function sunIfDark(api, commands) {
  const scene = api.editor.scene;
  if (scene.entities.some((e) => e.components.light)) return commands;
  const sunId = scene.nextId();
  return [
    ...commands,
    { type: 'entity.add', kind: 'empty', id: sunId, name: 'Sun', pos: [4, 8, 5] },
    { type: 'entity.set', id: sunId, path: 'components.light', value: LIGHT_DEFAULTS.directional.light },
  ];
}

export function addAndSelect(api, id, commands, message) {
  if (api.run(commands, message) === null) return;
  api.select(id);
  if (api.phone.matches) {
    api.layout.show('object');
    api.stage.reveal(id);
  }
}

function addShape(api, kind) {
  const scene = api.editor.scene;
  const id = scene.nextId();
  const [x, , z] = freeSpot(api);
  const y = { plane: 0, torus: 0.18 }[kind] ?? 0.5;
  const commands = sunIfDark(api, [{
    type: 'entity.add', kind, id, name: uniqueName(scene, NAMES[kind]), color: '#c9a27a',
    pos: [x, kind === 'torus' ? 0.68 : y, z], ...(kind === 'plane' ? { scale: [2, 1, 2] } : {}),
  }]);
  addAndSelect(api, id, commands, commands.length > 1 ? `Added ${NAMES[kind]}, and a sun to light it.` : `Added ${NAMES[kind]}.`);
}

function addLight(api, type) {
  const scene = api.editor.scene;
  const id = scene.nextId();
  const [x, , z] = freeSpot(api);
  const { light, height } = LIGHT_DEFAULTS[type];
  addAndSelect(api, id, [
    { type: 'entity.add', kind: 'empty', id, name: uniqueName(scene, NAMES[type]), pos: type === 'directional' ? [4, height, 5] : [x, height, z] },
    { type: 'entity.set', id, path: 'components.light', value: light },
  ], `Added ${NAMES[type]}.`);
}

const EFFECT_NAMES = [['fire', 'Fire'], ['smoke', 'Smoke'], ['sparks', 'Sparks'], ['rain', 'Rain'], ['dust', 'Dust'], ['steam', 'Steam'], ['burst', 'Burst']];

function addEffect(api, effect) {
  const { scene, core } = api.editor;
  const id = scene.nextId();
  const [x, , z] = freeSpot(api);
  const { name, pos } = core.NEW_EFFECTS[effect];
  addAndSelect(api, id, [
    { type: 'entity.add', kind: 'empty', id, name: uniqueName(scene, name), pos: [x, pos[1], z] },
    { type: 'entity.set', id, path: 'components.particles', value: { effect } },
  ], `Added ${name.toLowerCase()} effect.`);
}

function addReflection(api) {
  const { scene, core } = api.editor;
  const id = scene.nextId();
  const [x, , z] = freeSpot(api);
  const count = scene.entities.filter((entity) => entity.components.reflection).length;
  if (count >= core.LIMITS.reflectionMax) {
    api.editor.setStatus(`A scene can hold ${core.LIMITS.reflectionMax} reflection points. Remove one first.`, { problem: true });
    return;
  }
  addAndSelect(api, id, [
    { type: 'entity.add', kind: 'empty', id, name: uniqueName(scene, 'Reflection point'), pos: [x, 1, z] },
    { type: 'entity.set', id, path: 'components.reflection', value: {} },
  ], 'Added a reflection point.');
}

/** The Add tray's block-out wall: an empty object with a wall on it, standing on the floor. */
function addBlockout(api) {
  const scene = api.editor.scene;
  const id = scene.nextId();
  const [x, , z] = freeSpot(api);
  const commands = sunIfDark(api, [
    { type: 'entity.add', kind: 'empty', id, name: uniqueName(scene, 'Block-out wall'), pos: [x, 0, z] },
    { type: 'entity.set', id, path: 'components.blockout', value: { ...WALL_DEFAULTS } },
  ]);
  addAndSelect(api, id, commands, 'Added a block-out wall. Cut doors and windows in its Block-out section.');
}

/** Every block-out button and hole field in Details runs through this one. */
function blockoutSet(api, args) {
  const plan = blockoutChange(api.editor.scene.get(api.editor.selectedId), args);
  if (plan.problem) { api.complain(plan.problem); return false; }
  return api.run(plan.command, plan.message) !== null;
}

function addGroup(api) {
  const scene = api.editor.scene;
  const inside = scene.get(api.editor.selectedId);
  const id = scene.nextId();
  const name = uniqueName(scene, 'Group');
  if (!inside) {
    addAndSelect(api, id, { type: 'entity.add', kind: 'empty', id, name, pos: freeSpot(api) }, 'Added an empty group. Drag objects onto it in the list.');
    return;
  }
  addAndSelect(api, id, [
    { type: 'entity.add', kind: 'empty', id, name, pos: [...inside.transform.position], parent: inside.parent },
    { type: 'entity.parent', id: inside.id, parent: id },
    { type: 'entity.move', id: inside.id, to: [0, 0, 0] },
  ], `Put ${inside.name} in a new group.`);
}

function addStarter(api) {
  const scene = api.editor.scene;
  const floor = scene.nextId();
  api.run(sunIfDark(api, [
    { type: 'entity.add', kind: 'cube', id: floor, name: 'Floor', color: '#7a8a72', pos: [0, -0.05, 0], scale: [12, 0.1, 12] },
    ...behaviourCommands({ id: floor, components: { mesh: { primitive: 'cube' } } }, 'static'), // so that things can fall on it
  ]), 'Added a solid floor and a sun.');
}

// ---------------------------------------------------------------------------
// Group 2: editing and view (moved into actions.js in step 3, commit 2)
// ---------------------------------------------------------------------------

function remove(api) {
  const entity = api.editor.scene.get(api.editor.selectedId);
  if (!entity) return;
  const inside = api.editor.scene.descendants(entity.id).length;
  api.run({ type: 'entity.remove', id: entity.id }, `Deleted ${entity.name}${inside ? ` and the ${inside} inside it` : ''}. Undo brings it back.`);
}

/** Removes a file the scene does not use. A used one is refused, so no object loses its picture or sound. */
function removeFile(api, kind, id) {
  const scene = api.editor.scene;
  const asset = scene.assets[kind]?.[id];
  if (!asset) return;
  const name = asset.name || id;
  if (api.editor.isPlaying) { api.setStatus('Removing a file waits until you press Stop.'); return; }
  if (assetUsers(scene, kind, id).length > 0) { api.setStatus(`${name} is used. Show what uses it first.`, { problem: true }); return; }
  api.run({ type: 'asset.remove', kind, id }, `Removed ${name}. Undo brings it back.`);
}

/**
 * Asks for story files, then adds them. The picker opens straight from the click (no await before
 * it), because browsers refuse a picker that is not started by a click.
 */
async function storyPick(api) {
  if (api.editor.isPlaying) { api.setStatus('Adding a story waits until you press Stop.'); return; }
  const picked = await pickFiles({ accept: STORY_ACCEPT, multiple: true });
  if (!picked.length) return;
  const { scene } = api.editor;
  let files;
  try {
    files = await Promise.all(picked.map(async (file) => ({ name: file.name, text: await file.text() })));
  } catch {
    api.setStatus('A story file could not be read.', { problem: true });
    return;
  }
  if (api.editor.scene !== scene) return; // another scene was opened while the files were read
  const plan = planStoryImport(scene, files);
  const notes = [...plan.problems, ...plan.notes];
  if (plan.commands.length) {
    const names = plan.added.map((a) => a.name).join(', ');
    api.run(plan.commands, `Added ${names}. Undo takes it back.${notes.length ? ` ${notes.join(' ')}` : ''}`);
    if (plan.problems.length) api.setStatus(`${plan.problems.join(' ')} ${plan.notes.join(' ')}`.trim(), { problem: true });
  } else {
    api.setStatus(notes.join(' ') || 'No story was found in those files.', { problem: true });
  }
}

/** Makes the story the scene's story, or changes which story the scene uses. */
function storyUse(api, id) {
  const scene = api.editor.scene;
  if (!id || !scene.assets.stories?.[id]) { api.setStatus('That story is gone.', { problem: true }); return; }
  if (api.editor.isPlaying) { api.setStatus('Changing the story waits until you press Stop.'); return; }
  api.run(storyUseCommand(scene, id), `${scene.assets.stories[id].name || id} is the story of this scene. Undo puts the old one back.`);
}

/** Clicking an error in the Console: picks its object and opens the tab the script lives in. */
function consoleGoto(api, { entityId, scriptId = null } = {}) {
  const scene = api.editor.scene;
  if (!entityId || !scene?.has(entityId)) { api.setStatus('That object is gone.'); return; }
  api.select(entityId);
  api.layout.show(scene.scripts?.[scriptId]?.graph ? 'blocks' : 'script');
}

/** Selects the first object that uses the file, so the person sees where it is. */
function showUsers(api, kind, id) {
  const scene = api.editor.scene;
  const uses = assetUsers(scene, kind, id);
  const user = uses.find((use) => use.id);
  if (user) { api.select(user.id); api.layout.show('object'); return; }
  // A picture shown by a saved view, or a scene setting, has no object: its place is the Scene tab.
  if (uses.length > 0) { api.layout.show('scene'); api.setStatus(`${scene.assets[kind]?.[id]?.name || id} is used in the Scene tab.`); return; }
  api.setStatus('No object in the scene uses it.');
}

/** The library entries a placement needs, read now: a library sound is fetched as a data: URI. */
async function libraryFor(source, kind, id) {
  if (source !== 'library') return {};
  if (kind === 'audio') {
    const entry = (await loadSoundLibrary()).find((item) => item.id === id);
    return entry ? { audio: [{ ...entry, uri: await soundDataUri(entry) }] } : {};
  }
  if (kind === 'scripts') return { scripts: SCRIPT_TEMPLATES.map((template) => ({ id: template.id, name: template.name, source: template.source })) };
  return {};
}

/**
 * Adds a Files item to the scene, or puts it on the object given (`targetId`), as one undo step.
 * `point` is where a new object goes (the middle of the view when none is given). A library sound
 * is read first; afterwards the scene and the object must still be there, or nothing changes.
 */
async function placeFile(api, args = {}) {
  const { editor } = api;
  const { source = 'scene', kind, id, targetId = null, point = null } = args;
  if (editor.isPlaying) { api.setStatus('Adding a file waits until you press Stop.'); return; }
  if (source === 'library' && kind !== 'audio' && kind !== 'scripts') { api.setStatus('Materials and surroundings from the library are added with their own pickers for now.'); return; }
  const scene = editor.scene;
  let library;
  try {
    library = await libraryFor(source, kind, id);
  } catch {
    api.setStatus('That sound could not be read. Try again.', { problem: true });
    return;
  }
  if (editor.scene !== scene) { api.setStatus('The scene changed while the file loaded. Try again.', { problem: true }); return; }
  // Play may have started while the file loaded: then the change must not go into the edit log.
  if (editor.isPlaying) { api.setStatus('Adding a file waits until you press Stop.'); return; }
  if (targetId && !scene.has(targetId)) { api.setStatus('That object is gone.', { problem: true }); return; }
  const { commands, message } = placeCommands(scene, { source, kind, id }, { targetId, point: point ?? freeSpot(api), library });
  if (commands.length === 0) { api.setStatus(message, { problem: true }); return; }
  api.run(commands, message);
}

/**
 * Sets or removes a breakpoint on a block or a code line. The checks and the watcher are in editor.js
 * (api.breakpoints.set); this only says what happened.
 */
async function breakpointSet(api, args = {}) {
  const message = await api.breakpoints.set(args);
  if (message) api.setStatus(message, { problem: true });
  else api.setStatus(args.on === false ? 'Breakpoint removed.' : 'Breakpoint set. Press Play, and the game stops there.');
}

/** One field a script exposes: this object's own value for it (script.setting.set). */
function scriptSettingSet(api, { id, src, name, value } = {}) {
  if (api.editor.isPlaying) { api.setStatus('Script settings wait until you press Stop.'); return; }
  if (!id || !src || !name) { api.setStatus('That field is not on the picked object.', { problem: true }); return; }
  api.run({ type: 'script.setting.set', id, src, name, value }, `${name} is now this object’s own.`);
}

/** Takes one field's override away, so the object uses the script's value again. */
function scriptSettingReset(api, { id, src, name } = {}) {
  if (api.editor.isPlaying) { api.setStatus('Script settings wait until you press Stop.'); return; }
  if (!id || !src || !name) { api.setStatus('That field is not on the picked object.', { problem: true }); return; }
  api.run({ type: 'script.setting.reset', id, src, name }, `${name} is back to the script’s own value.`);
}

/** A ready-made behaviour on the picked object: its script goes to the library, then onto it. */
function behaviourAdd(api, { behaviour, id = null } = {}) {
  const scene = api.editor.scene;
  const entity = scene?.get(id ?? api.editor.selectedId);
  const placed = behaviourPlace({ scene, entity, behaviour, playing: api.editor.isPlaying });
  if (placed.problem) { api.setStatus(placed.problem, { problem: true }); return; }
  api.run(placed.commands, placed.message);
}

function nudge(api, dx, dy, dz) {
  if (!api.editor.selectedId) return;
  const step = api.snapOn() ? api.snapStep() : 0.1;
  const from = api.editor.mood.positionOf(api.editor.selectedId);
  const to = [dx, dy, dz].map((by, i) => Math.round((from[i] + by * step) * 1e6) / 1e6);
  api.run(api.editor.mood.moveCommands(api.editor.selectedId, { position: to }, transformCommands));
}

function putOnFloor(api) {
  const to = api.editor.selectedId && api.has3D ? api.stage.restingPosition(api.editor.selectedId) : null;
  const entity = api.editor.scene.get(api.editor.selectedId);
  if (!to || !entity) return;
  const commands = api.editor.mood.moveCommands(entity.id, { position: to }, transformCommands);
  if (commands.length === 0) api.setStatus(`${entity.name} already rests on something.`);
  else api.run(commands, `Put ${entity.name} down.`);
}

function hide(api, id, value) {
  if (!api.has3D) return;
  // The eye hides while editing only. Touching a running game's objects is not what it is for,
  // and a hidden object comes back at the next Play anyway.
  if (api.editor.isPlaying) { api.setStatus('Hiding an object waits until you press Stop.'); return; }
  api.stage.setHidden(id, value);
  api.refresh();
}

function focus(api) {
  if (api.editor.selectedId) api.stage.focus(api.editor.selectedId);
  else resetView(api);
}

function resetView(api) {
  api.stage.navigation.mode === 'fly' && api.setFly(false);
  api.stage.resetView();
}

/** Undo and Redo wait while the game plays: the scene must not change under it. */
function undoRedo(api, which) {
  if (api.editor.isPlaying) return;
  api.flushPanels();
  const { history } = api.editor;
  if (which === 'undo' ? history.canUndo : history.canRedo) history[which]();
}

// ---------------------------------------------------------------------------
// Group 3: copy / paste / files (moved into actions.js in step 3, commit 3)
// ---------------------------------------------------------------------------

let clipboard = null; // stays when another scene is opened, so objects can go from one scene to another

// No default for `parent`: left out, the copy stays in its group; null is the top level.
function paste(api, subtree, { message, offset = [0, 0, 0], parent, belongings = null, sameScene = true } = {}) {
  const { rootId, commands } = pasteCommands(api.editor.scene, subtree, { offset, parent, name: uniqueName(api.editor.scene, subtree[0].name), belongings, sameScene });
  if (api.run(commands, message) === null) return;
  api.select(rootId);
  if (api.phone.matches) api.stage.reveal(rootId);
}

function duplicate(api) {
  const entity = api.editor.scene.get(api.editor.selectedId);
  if (!entity) return;
  const width = api.stage.sizeOf(entity.id)?.size?.[0] ?? 0.5;
  const step = tidy(Math.min(3, Math.max(0.25, width * Math.abs(entity.transform.scale[0]) + 0.1)), 2);
  const offset = freePasteOffset(api.editor.scene, entity.transform.position, entity.parent, [step, 0, 0]);
  paste(api, copySubtree(api.editor.scene, entity.id), { offset, message: `Copied ${entity.name}.` });
}

function copy(api) {
  if (!api.editor.selectedId) return;
  api.flushPanels();
  const { scene } = api.editor;
  const subtree = copySubtree(scene, api.editor.selectedId);
  clipboard = { scene, base: api.sceneBase(), subtree, belongings: copyBelongings(scene, subtree) };
  api.setStatus(`Copied ${subtree[0].name}.`);
}
async function pasteClipboard(api) {
  if (!clipboard || api.editor.isPlaying) return;
  const { scene } = api.editor;
  const { subtree, base } = clipboard;
  const sameScene = clipboard.scene === scene;
  let { belongings } = clipboard;
  if (!sameScene && base !== api.sceneBase() && api.hasRelativeAssets(belongings)) {
    // The files sit beside the other scene; put them inside this one.
    const { data, missing } = await api.inlineAssets(belongings, base);
    if (api.editor.scene !== scene || api.editor.isPlaying) return;
    if (missing.length) { api.complain(`${subtree[0].name} could not be pasted. These files could not be read: ${missing.join(', ')}.`); return; }
    belongings = data;
  }
  const from = subtree[0].parent;
  const parent = sameScene && scene.has(from) ? from : null;
  const offset = freePasteOffset(scene, subtree[0].transform.position, parent, [0.5, 0, 0]);
  paste(api, subtree, { offset, parent, belongings, sameScene, message: `Pasted ${subtree[0].name}.` });
}
async function newScene(api) {
  if (await api.mayLeaveScene()) await api.replaceScene(api.core.createEmptyScene(), {}, 'New empty scene.');
}
async function openFile(api, file) {
  try {
    const scene = api.core.parseScene(await file.text());
    if (!(await api.mayLeaveScene())) return;
    await api.replaceScene(scene, {}, `Opened ${scene.name}.`);
    if (api.hasRelativeAssets(scene)) api.complain('This file points to models, pictures or sounds that are not inside it, so they may be missing.');
  } catch (error) {
    api.complain(`“${file.name}” could not be opened.`, error);
  }
}
export async function openExample(api, example) {
  try {
    const url = new URL(example.scene, new URL(api.examplesFile, import.meta.url));
    const response = await fetch(url);
    if (!response.ok) throw new Error('The example is missing.');
    const scene = api.core.parseScene(await response.text());
    if (!(await api.mayLeaveScene())) return;
    await api.replaceScene(scene, { base: url.href }, `Opened the example ${scene.name}.`);
  } catch (error) {
    api.complain('The example could not be opened.', error);
  }
}
/** A starter project: the blank scene, or the file Content ships for it. Nothing is replaced
 * before the file has been read and parsed. "empty" is the blank scene, so it is the New scene action. */
export async function newStarter(api, id) {
  const file = starterFile(id);
  if (file === null) return newScene(api);
  const name = STARTERS.find((item) => item.id === id).name;
  try {
    const url = new URL(file, new URL(api.examplesFile, import.meta.url));
    const response = await fetch(url);
    if (!response.ok) throw new Error('The starter is missing.');
    const scene = api.core.parseScene(await response.text());
    if (!(await api.mayLeaveScene())) return;
    await api.replaceScene(scene, { base: url.href }, `New project: ${name}.`);
  } catch (error) {
    api.complain(`The ${name} starter could not be opened. It is not in this build yet.`, error);
  }
}

/** Opens a project from its project file and its scene files, picked together. */
export async function openProject(api, files) {
  try {
    const texts = await Promise.all(files.map(async (file) => ({ name: file.name, path: file.webkitRelativePath || file.name, text: await file.text() })));
    const model = openProjectModel(findProjectText(texts), (file) => {
      // The list may name a subfolder ("scenes/room.json"); the picked file matches by its path, else by its name.
      const hit = texts.find((t) => t.path === file) ?? texts.find((t) => t.name === file.split('/').pop());
      if (!hit) throw new Error(`The scene file “${file}” is missing. Pick it together with the project file.`);
      return api.core.parseScene(hit.text).toJSON();
    });
    if (!model.current) throw new Error('The project has no scenes.');
    if (!(await api.mayLeaveScene())) return;
    await api.replaceScene(model.data[model.current], { project: model }, `Opened the project ${model.list.name}.`);
  } catch (error) {
    api.complain('The project could not be opened.', error);
  }
}

async function openPrevious(api) {
  try {
    const record = await api.autosave.previous();
    if (!record) { api.setStatus('There is no earlier scene to go back to.'); return; }
    if (!(await api.mayLeaveScene())) return;
    // The earlier copy may belong to a project; going back keeps it.
    await api.replaceScene(record.data, { base: record.baseUrl, dirty: true, project: projectFromRecord(record.project, record.data) }, 'Back to the scene from before.');
  } catch (error) {
    api.complain('The earlier scene could not be opened.', error);
  }
}

function setQuality(api, value) {
  const now = api.editor.scene.settings.quality ?? 'auto';
  const label = QUALITY_CHOICES.find(([choice]) => choice === value)?.[1] ?? String(value);
  if (value !== now) api.run({ type: 'scene.set', path: 'settings.quality', value }, `Quality of the game: ${label}. It is saved with the scene.`);
}

/** One screen setting of the exported game (fit, shape, full-screen button, turn notice). */
function setScreen(api, key, value) {
  const change = screenChange(key, value);
  if (!change) {
    if (key === 'aspect') api.complain('The shape is a number like 16:9 or 1.5, from 0.2 to 5 (width to height). Leave it empty for none.');
    return false;
  }
  const current = screenOf(api.editor.scene.settings)[key];
  if (sameScreenValue(key, current, change.value)) return true;
  const words = { fit: 'Fit in the window', aspect: 'Shape of the game', fullscreen: 'Full-screen button', turnNotice: 'Turn-phone notice' };
  const shown = key === 'fit' ? SCREEN_FIT_CHOICES.find(([choice]) => choice === change.value)[1] : key === 'aspect' ? (change.value === null ? 'not set' : String(change.value)) : change.value ? 'on' : 'off';
  api.run({ type: 'scene.set', path: change.path, value: change.value }, `${words[key]}: ${shown}. It is saved with the scene.`);
  return true;
}

function setWalk(api, key, value) {
  const change = walkChange(key, value);
  if (!change) {
    if (key === 'speed') api.complain('The walking speed is in metres per second, from 0.5 to 10.');
    else if (key === 'eye') api.complain('The eye height is in metres, from 0.5 to 2.5.');
    else api.complain('Walk in first person is either on or off.');
    return false;
  }
  const current = api.editor.scene.settings.walk?.[key];
  if (sameWalkValue(key, current, change.value)) return true;
  const words = { enabled: 'Walk in first person', speed: 'Walking speed', eye: 'Eye height' };
  const shown = key === 'enabled' ? (change.value ? 'on' : 'off') : change.value === null ? 'default' : `${change.value}`;
  api.run({ type: 'scene.set', path: change.path, value: change.value }, `${words[key]}: ${shown}. It is saved with the scene.`);
  return true;
}

// ---- prefabs (release 1.2.1): reusable objects, wired to core's prefab.* commands ----
function prefabCreate(api, { name } = {}) {
  const scene = api.editor.scene;
  const plan = prefabCreatePlan(scene, scene.get(api.editor.selectedId), name);
  if (plan.problem) { api.complain(plan.problem); return false; }
  return api.run(plan.command, plan.message) !== null;
}

// ---- arranging (release 1.2.1): several objects picked in the list, lined up or spaced evenly ----
function arrangeIds(api) {
  return [...(api.editor.picked ?? new Set())];
}

function align(api, { axis, edge, reference } = {}) {
  const plan = alignPlan(api.editor.scene, arrangeIds(api), { axis: axis ?? 'x', edge: edge ?? 'centre', reference: reference ?? 'selection' });
  if (plan.problem) { api.complain(plan.problem); return false; }
  return api.run(plan.command, plan.message) !== null;
}

function prefabInstantiate(api, { id } = {}) {
  const plan = prefabInstantiatePlan(api.editor.scene, id, freeSpot(api));
  if (plan.problem) { api.complain(plan.problem); return false; }
  if (api.run(plan.command, plan.message) === null) return false;
  api.select(plan.id);
  if (api.phone.matches) { api.layout.show('object'); api.stage.reveal(plan.id); }
  return true;
}

function prefabChange(api, what) {
  const scene = api.editor.scene;
  const plan = prefabChangePlan(scene, scene.get(api.editor.selectedId), what);
  if (plan.problem) { api.complain(plan.problem); return false; }
  return api.run(plan.command, plan.message) !== null;
}

function prefabRemove(api, { id } = {}) {
  const plan = prefabRemovePlan(api.editor.scene, id);
  if (plan.problem) { api.complain(plan.problem); return false; }
  return api.run(plan.command, plan.message) !== null;
}

function distribute(api, { axis, spacing } = {}) {
  const plan = distributePlan(api.editor.scene, arrangeIds(api), { axis: axis ?? 'x', spacing: spacing ?? 'centres' });
  if (plan.problem) { api.complain(plan.problem); return false; }
  return api.run(plan.command, plan.message) !== null;
}

/** Measure only reads: the words go to the status line, nothing is undone. */
function measure(api) {
  let ids = arrangeIds(api);
  if (ids.length === 0 && api.editor.selectedId) ids = [api.editor.selectedId];
  const words = measureWords(api.editor.scene, ids);
  if (!words) { api.complain('Measuring works with one object, or two to measure between.'); return false; }
  api.setStatus(words);
  return true;
}

// ---------------------------------------------------------------------------
// The action table
// ---------------------------------------------------------------------------

const table = [
  // ---- adding ----
  ...SHAPES.map(([kind, short]) => ({ id: `add-${kind}`, label: `Add ${short}`, icon: kind, short, unreal: UNREAL[kind], run: (api) => addShape(api, kind) })),
  ...LIGHTS.map(([type, short]) => ({ id: `add-light-${type}`, label: `Add ${short}`, icon: type, short, unreal: UNREAL[type], run: (api) => addLight(api, type) })),
  ...EFFECT_NAMES.map(([effect, name]) => ({ id: `add-effect-${effect}`, add: `effect-${effect}`, label: `Add ${name.toLowerCase()} effect`, icon: 'effect', short: `${name} effect`, unreal: 'Niagara System', run: (api) => addEffect(api, effect) })),
  { id: 'add-group', label: 'Add group', icon: 'empty', short: 'Group', unreal: 'Empty Actor', run: (api) => addGroup(api) },
  { id: 'add-blockout', label: 'Add block-out wall', icon: 'blockout', short: 'Block-out wall', unreal: 'Box Brush', run: (api) => addBlockout(api) },
  { id: 'add-starter', label: 'Floor and sun', run: (api) => addStarter(api) },
  // ---- editing and view ----
  { id: 'duplicate', label: 'Duplicate', icon: 'copy', keys: ['Ctrl+D'], run: (api) => duplicate(api) },
  { id: 'copy', label: 'Copy', keys: ['Ctrl+C'], run: (api) => copy(api) },
  { id: 'paste', label: 'Paste', keys: ['Ctrl+V'], run: (api) => pasteClipboard(api) },
  { id: 'remove', label: 'Delete', icon: 'trash', keys: ['Del', 'Backspace'], run: (api) => remove(api) },
  { id: 'put-on-floor', label: 'Put on the floor', icon: 'floor', keys: ['End'], run: (api) => putOnFloor(api) },
  { id: 'nudge', label: 'Nudge', keys: ['Arrow keys', 'PageUp', 'PageDown'], run: (api) => nudge(api, api.args?.dx ?? 0, api.args?.dy ?? 0, api.args?.dz ?? 0) },
  { id: 'hide', label: 'Hide while editing', icon: 'eyeOff', keys: ['H'], run: (api) => hide(api, api.args?.id, api.args?.value) },
  { id: 'select-clear', label: 'Deselect', keys: ['Esc'], run: (api) => api.selectClear() },
  { id: 'focus', label: 'Go to the selected object', icon: 'focus', keys: ['F'], run: (api) => focus(api) },
  { id: 'reset-view', label: 'Reset the view', icon: 'home', keys: ['Home'], run: (api) => resetView(api) },
  ...TOOL_NAMES.map((name) => ({ id: `tool-${name}`, label: TOOL_LABELS[name], icon: name, keys: [TOOL_KEYS[name]], run: (api) => api.setTool(name) })),
  { id: 'snap-toggle', label: 'Snap to steps', icon: 'snap', run: (api) => api.snapToggle() },
  { id: 'fly', label: 'Fly around', icon: 'fly', run: (api) => api.setFly(api.args?.on) },
  { id: 'game-view', label: 'View as the game shows it', keys: ['G'], run: (api) => api.gameView() },
  { id: 'undo', label: 'Undo', keys: ['Ctrl+Z'], run: (api) => undoRedo(api, 'undo') },
  { id: 'redo', label: 'Redo', keys: ['Ctrl+Shift+Z', 'Ctrl+Y'], run: (api) => undoRedo(api, 'redo') },
  // ---- files ----
  { id: 'new-scene', label: 'New scene', run: (api) => newScene(api) },
  ...STARTERS.filter((starter) => starter.id !== 'empty').map((starter) => ({
    id: `starter-${starter.id}`, label: `Starter: ${starter.name}`, note: starter.note,
    run: (api) => newStarter(api, starter.id),
  })),
  { id: 'open-file-picker', label: 'Open a file…', run: (api) => api.pickFile('scene') },
  { id: 'open-project-picker', label: 'Open a project…', run: (api) => api.pickProject() },
  { id: 'open-project', label: 'Open a project', run: (api) => openProject(api, api.args?.files) },
  { id: 'open-file', label: 'Open a scene file', run: (api) => openFile(api, api.args?.file) },
  { id: 'open-example', label: 'Open an example', run: (api) => openExample(api, api.args?.example) },
  { id: 'open-previous', label: 'Back to the scene before', run: (api) => openPrevious(api) },
  { id: 'save', label: 'Save a file', keys: ['Ctrl+S'], note: 'Ctrl S', run: (api) => api.save() },
  { id: 'export', label: 'Export as a web page', note: 'plays offline', run: (api) => api.export() },
  { id: 'set-quality', label: 'Quality of the game', run: (api) => setQuality(api, api.args?.value) },
  { id: 'set-screen', label: 'Screen of the game', run: (api) => setScreen(api, api.args?.key, api.args?.value) },
  { id: 'set-walk', label: 'Walking of the game', run: (api) => setWalk(api, api.args?.key, api.args?.value) },
  // ---- arranging (release 1.2.1) ----
  { id: 'align', label: 'Line up the picked objects', run: (api) => align(api, api.args) },
  { id: 'distribute', label: 'Space the picked objects evenly', run: (api) => distribute(api, api.args) },
  { id: 'measure', label: 'Measure the picked objects', run: (api) => measure(api) },
  // ---- block-out walls (release 1.2.1) ----
  { id: 'blockout.set', label: 'Change a block-out wall', run: (api) => blockoutSet(api, api.args) },
  // ---- files that editor.js reads ----
  { id: 'add-model', label: 'Add 3D model', icon: 'model', short: '3D model', unreal: 'Static Mesh', run: (api) => api.pickFile('models') },
  { id: 'add-picture', label: 'Add picture', icon: 'picture', short: 'Picture', unreal: 'Texture', run: (api) => api.pickFile('textures', true) },
  { id: 'add-sound', label: 'Add sound', icon: 'sound', short: 'Sound', unreal: 'Sound Wave audio', run: (api) => api.pickFile('audio', true) },
  { id: 'add-video', label: 'Add video', icon: 'video', short: 'Video', unreal: 'Media', run: (api) => api.pickFile('videos', true) },
  { id: 'add-reflection', label: 'Add reflection point', icon: 'reflection', short: 'Reflection point', unreal: 'Reflection probe', run: (api) => addReflection(api) },
  { id: 'import-file', label: 'Import a file', run: (api) => api.importFile(api.args?.file, { targetId: api.args?.targetId ?? null }) },
  // ---- play ----
  { id: 'play', label: 'Play', keys: ['Alt+P', 'Ctrl+Enter'], run: (api) => api.play() },
  { id: 'stop', label: 'Stop', keys: ['Alt+P', 'Ctrl+Enter'], run: (api) => api.stop() },
  { id: 'pause', label: 'Pause', run: (api) => api.setPaused(api.args?.value) },
  { id: 'step', label: 'One frame', run: (api) => api.step() },
  { id: 'breakpoint.set', label: 'Stop here', run: (api) => breakpointSet(api, api.args) },
  { id: 'breakpoint.continue', label: 'Continue', run: (api) => api.breakpoints.continueHit() },
  { id: 'look-inside', label: 'Look inside', run: (api) => api.setLookInside(api.args?.value) },
  { id: 'profiler', label: 'Profiler', run: (api) => api.setProfiler(api.args?.value) },
  { id: 'profiler-save', label: 'Save the profiler report', run: (api) => api.saveProfile() },
  { id: 'optimize', label: 'Optimize the scene', run: (api) => api.optimize() },
  { id: 'budget-bar', label: 'Show the performance budget', run: (api) => api.setBudgetBar(api.args?.value) },
  { id: 'slow-motion', label: 'Slow motion', run: (api) => api.setSlowMotion(api.args?.value) },
  // ---- script settings and ready-made behaviours (release 1.2) ----
  { id: 'script-setting.set', label: 'Set a script field', run: (api) => scriptSettingSet(api, api.args) },
  { id: 'script-setting.reset', label: 'Reset a script field', run: (api) => scriptSettingReset(api, api.args) },
  { id: 'behaviour.add', label: 'Add a ready-made behaviour', run: (api) => behaviourAdd(api, api.args) },
  // ---- prefabs (release 1.2.1) ----
  { id: 'prefab.create', label: 'Make a prefab from this object', run: (api) => prefabCreate(api, api.args) },
  { id: 'prefab.instantiate', label: 'Put another copy of a prefab in the scene', run: (api) => prefabInstantiate(api, api.args) },
  { id: 'prefab.apply', label: 'Give the changes to the prefab', run: (api) => prefabChange(api, 'apply') },
  { id: 'prefab.revert', label: 'Take the prefab again', run: (api) => prefabChange(api, 'revert') },
  { id: 'prefab.remove', label: 'Remove a prefab', run: (api) => prefabRemove(api, api.args) },
  { id: 'show-help', label: 'Help', keys: ['?'], note: '?', run: (api) => api.showHelp() },
  // ---- the workspace: which panels are on the screen; the scene is not touched ----
  { id: 'toggle-panel', label: 'Close or show a panel', run: (api) => api.layout.toggle(api.args?.id) },
  { id: 'move-panel', label: 'Move a panel', run: (api) => api.layout.move(api.args?.id, api.args?.area) },
  { id: 'reset-layout', label: 'Reset layout', run: (api) => api.layout.reset() },
  { id: 'files.toggle', label: 'Show or hide Files', keys: ['Ctrl+Space'], run: (api) => api.layout.toggleOpen('files') },
  { id: 'files.show', label: 'Show in Files', run: (api) => api.layout.show('files') },
  { id: 'asset.remove', label: 'Remove file', run: (api) => removeFile(api, api.args?.kind, api.args?.id) },
  { id: 'asset.show-users', label: 'Show what uses it', run: (api) => showUsers(api, api.args?.kind, api.args?.id) },
  { id: 'asset.place', label: 'Add a file to the scene', run: (api) => placeFile(api, api.args) },
  // ---- stories (Pen to Ink, Ink): one step per import, so undo takes the whole import back ----
  { id: 'story.pick', label: 'Import a story', run: (api) => storyPick(api) },
  { id: 'story.use', label: 'Use this story in the scene', run: (api) => storyUse(api, api.args?.id) },
  // ---- the Console: messages from the game and the scene's numbers ----
  { id: 'console.show', label: 'Show the Console', run: (api) => api.layout.show('console') },
  { id: 'console.clear', label: 'Clear the Console', run: (api) => api.editor.console?.clear() },
  { id: 'console.goto', label: 'Show where it happened', run: (api) => consoleGoto(api, api.args) },
  // ---- the Action List: every action in the scene, saved as CSV or JSON ----
  { id: 'action-list.show', label: 'Show the Actions panel', run: (api) => api.layout.show('actions') },
  { id: 'action-list.export', label: 'Export the Action List', run: (api) => actionListExport(api, api.args) },
];
const byId = new Map(table.map((action) => [action.id, action]));

/** Saves the Action List of the open scene as a file: { format: 'csv' | 'json' }. Reads only. */
async function actionListExport(api, args) {
  const format = args?.format === 'csv' ? 'csv' : 'json';
  const data = api.editor.scene.toJSON();
  const list = await actionListFor(data);
  const text = format === 'csv' ? actionListCsv(list) : actionListJson(list);
  const file = `${slugify(data.name || 'scene')}-actions.${format}`;
  downloadText(file, text, format === 'csv' ? 'text/csv' : 'application/json');
  api.editor.setStatus(`Saved ${file}: ${list.summary.rows} actions.`);
}

/** Which buttons stand where. To move or remove one, change its list; '|' is a divider. */
export const MENUS = {
  toolbar: [...TOOL_NAMES.map((name) => `tool-${name}`), '|', 'snap-toggle', '|', 'focus', 'reset-view', 'fly', '|'],
  picked: ['duplicate', 'put-on-floor', 'hide', 'remove'],
  tray: [...SHAPES.map(([kind]) => `add-${kind}`), ...LIGHTS.map(([type]) => `add-light-${type}`), 'add-group', 'add-blockout', 'add-model', 'add-picture', 'add-sound', 'add-video', 'add-reflection', ...EFFECT_NAMES.map(([effect]) => `add-effect-${effect}`)],
  file: ['new-scene', ...STARTERS.filter((starter) => starter.id !== 'empty').map((starter) => `starter-${starter.id}`), 'open-file-picker', 'open-project-picker', 'save', 'export', 'open-previous', 'show-help'],
};

/** `api` is what the bodies above need from editor.js. */
export function createActions({ api }) {
  return {
    table,
    ids: table.map((action) => action.id),
    /** The action with this id, or undefined. */
    get: (id) => byId.get(id),
    /**
     * Runs the action with this id. False when the id is unknown. For an action that takes a
     * while (opening, pasting) a promise that resolves to true when it is done.
     */
    do(id, actionArgs) {
      const action = byId.get(id);
      if (!action) return false;
      const result = action.run({ ...api, args: actionArgs });
      return result?.then ? result.then(() => true) : true;
    },
  };
}
