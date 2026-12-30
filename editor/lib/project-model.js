// The editor's open project: the project file's list of scenes (core/project.js) plus the scene data loaded by id.
// Pure data, no DOM and no file access. The editor reads and writes the files; this only keeps them in step.

import {
  createEmptyProject, addProjectScene, removeProjectScene, setProjectStart, parseProject, serializeProject,
} from '../../core/project.js';
import { EngineError } from '../../core/errors.js';

/**
 * A new project with no scenes yet. `base` is the address the project's files are read from (the scene file the
 * project was made from), so every scene's sounds, pictures and models can be found and packed. Null when none.
 */
export function newProjectModel({ name, base = null } = {}) {
  return { list: createEmptyProject(name ? { name } : {}), data: {}, current: null, base };
}

/** A name no listed scene has yet: "Scene 2", "Scene 3", ... Shown on the row and written into the new scene. */
export function freeSceneName(model) {
  const used = new Set(model.list.scenes.map((s) => s.name ?? s.id));
  let n = 2;
  while (used.has(`Scene ${n}`)) n += 1;
  return `Scene ${n}`;
}

/** The model with the open scene's list name set to `name`, so its row follows a rename. Same model if equal. */
export function withOpenName(model, name) {
  const entry = model.list.scenes.find((s) => s.id === model.current);
  if (!entry || entry.name === name) return model;
  const scenes = model.list.scenes.map((s) => (s.id === model.current ? { ...s, name } : s));
  return { ...model, list: { ...model.list, scenes } };
}

/**
 * Opens a project file's text. `loadScene(file)` returns the scene data for a listed file (throws when missing).
 * Returns a model with every listed scene loaded; the first scene is the start scene.
 */
export function openProjectModel(text, loadScene) {
  const list = parseProject(text);
  const data = {};
  for (const entry of list.scenes) data[entry.id] = loadScene(entry.file);
  return { list, data, current: list.start, base: null };
}

/** The project file text for the model (validated by core/project.js). */
export function projectFileText(model) {
  return serializeProject(model.list);
}

/** Adds a scene with its loaded data. The first scene becomes the start scene. Returns a new model. */
export function addSceneToModel(model, { id, name, file, scene }) {
  const list = addProjectScene(model.list, { id, file, ...(name !== undefined ? { name } : {}) });
  return { ...model, list, data: { ...model.data, [id]: scene }, current: model.current ?? list.start };
}

/** Removes a scene from the list and forgets its data. The start scene cannot be removed (core rule). */
export function removeSceneFromModel(model, id) {
  const list = removeProjectScene(model.list, id);
  const data = { ...model.data };
  delete data[id];
  const current = model.current === id ? list.start : model.current;
  return { ...model, list, data, current };
}

/** Chooses the start scene. */
export function setStartInModel(model, id) {
  return { ...model, list: setProjectStart(model.list, id) };
}

/** Scene data for a listed scene, for the editor to show when the user switches to it. */
export function sceneInModel(model, id) {
  if (!model.list.scenes.some((s) => s.id === id)) throw new EngineError('NOT_FOUND', `Scene "${id}" is not in this project.`);
  if (!Object.hasOwn(model.data, id)) throw new EngineError('NOT_FOUND', `Scene "${id}" is listed but not loaded.`);
  return model.data[id];
}

/** Rows for a scene list: id, name, file, and whether each is the start or the open scene. */
export function listScenesInModel(model, { current = null } = {}) {
  return model.list.scenes.map((s) => ({
    id: s.id,
    name: s.name,
    file: s.file,
    start: model.list.start === s.id,
    current: current === s.id,
  }));
}

/** Plain, id-safe name for a new scene: the first free "scene", "scene-2", ... */
export function freeSceneId(model, base = 'scene') {
  const used = new Set(model.list.scenes.map((s) => s.id));
  if (!used.has(base)) return base;
  let n = 2;
  while (used.has(`${base}-${n}`)) n += 1;
  return `${base}-${n}`;
}

/**
 * What the scene panel shows and allows: rows plus which buttons are on, each with a plain reason when off.
 * Pure: the panel calls it after each change and draws the result.
 */
export function sceneControls(model, { current = model.current ?? null } = {}) {
  const rows = listScenesInModel(model, { current });
  const count = rows.length;
  const reasonRemove = (row) => {
    if (count <= 1) return 'A project needs at least one scene.';
    if (row.start) return 'This is the start scene. Choose another start scene first.';
    if (row.current) return 'This scene is open now. Open another scene first.';
    return null;
  };
  return {
    rows: rows.map((row) => ({
      ...row,
      canSwitch: !row.current,
      canSetStart: !row.start,
      canRemove: reasonRemove(row) === null,
      removeReason: reasonRemove(row),
    })),
    canAdd: count < 32,
    addReason: count < 32 ? null : 'A project can have at most 32 scenes.',
  };
}

/**
 * What the browser copy keeps of a project: the list and every scene but the open one (the open scene is
 * kept with the rest of the copy). Null when no project is open.
 */
export function projectForRecord(model) {
  if (!model) return null;
  const data = { ...model.data };
  delete data[model.current];
  return { list: model.list, data, current: model.current, base: model.base ?? null };
}

/** The project from a browser copy, with the open scene's data put back. Null when the copy has no valid project. */
export function projectFromRecord(saved, openSceneData) {
  if (!saved || typeof saved !== 'object') return null;
  try {
    const list = parseProject(saved.list);
    if (!saved.current || !list.scenes.some((s) => s.id === saved.current)) return null;
    return { list, data: { ...(saved.data ?? {}), [saved.current]: openSceneData }, current: saved.current, base: saved.base ?? null };
  } catch {
    return null;
  }
}

/**
 * The files a project saves as: the project file, then one file per scene (named as the list names it).
 * `openScene` is the open scene's data, which replaces the stored copy so unsaved edits are saved too.
 * `serialize(data)` gives the text of a scene file.
 */
export function projectFiles(model, { slug, openScene, serialize }) {
  const data = { ...model.data, [model.current]: openScene };
  const files = [{ file: `${slug}.project.json`, text: projectFileText(model) }];
  for (const entry of model.list.scenes) {
    if (!Object.hasOwn(data, entry.id)) throw new EngineError('NOT_FOUND', `Scene "${entry.id}" is listed but not loaded.`);
    files.push({ file: entry.file, text: serialize(data[entry.id]) });
  }
  return files;
}

/**
 * Picks the project file out of a set of picked files (`[{ name, text }]`): the first one that is a project
 * list. Returns its text. Throws a plain message when none is.
 */
export function findProjectText(files) {
  for (const { text } of files) {
    try {
      parseProject(text);
      return text;
    } catch { /* a scene file, or something else */ }
  }
  throw new EngineError('VALIDATION', 'Choose the project file (.project.json) together with its scene files.');
}

/** The scene data of every scene in a project, with the open one replaced by `openScene`. */
export function projectScenes(model, openScene) {
  return { ...model.data, [model.current]: openScene };
}
