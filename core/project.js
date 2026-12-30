// Mini Engine core: the project file that lists several scenes and the start scene.
// Pure data work, no fs. Scene files themselves stay version 1 and are not changed here.

import { EngineError } from './errors.js';
import { SLUG_RE, cloneJson, isPlainObject } from './schema.js';

export const PROJECT_VERSION = 1;
export const PROJECT_LIMITS = Object.freeze({ scenesMax: 32, nameMax: 200, pathMax: 260 });

const TOP_KEYS = ['version', 'name', 'start', 'scenes'];
const SCENE_KEYS = ['id', 'name', 'file'];

/** A scene file path inside the project folder: relative, forward slashes, ends in .json, no "..". */
export function isProjectFilePath(file) {
  if (typeof file !== 'string' || file.length === 0 || file.length > PROJECT_LIMITS.pathMax) return false;
  if (file.startsWith('/') || /^[A-Za-z]:/.test(file) || file.includes('\\')) return false;
  if (file.split('/').some((part) => part === '' || part === '.' || part === '..')) return false;
  return file.toLowerCase().endsWith('.json');
}

/**
 * Problems of a raw project file, as { path, message } rows. Empty when valid.
 * Does not look at the scene files; the CLI checks those.
 */
export function validateProject(data) {
  const errors = [];
  const add = (path, message) => errors.push({ path, message });
  if (!isPlainObject(data)) {
    add('', 'must be an object');
    return errors;
  }
  for (const key of Object.keys(data)) {
    if (!TOP_KEYS.includes(key)) add(key, `unknown project property "${key}" (allowed: ${TOP_KEYS.join(', ')})`);
  }
  if (data.version !== PROJECT_VERSION) add('version', `must be ${PROJECT_VERSION}, got ${JSON.stringify(data.version)}`);
  if (data.name !== undefined && (typeof data.name !== 'string' || data.name.length < 1 || data.name.length > PROJECT_LIMITS.nameMax)) {
    add('name', `must be text of 1 to ${PROJECT_LIMITS.nameMax} characters`);
  }
  if (!Array.isArray(data.scenes)) {
    add('scenes', 'must be a list');
    return errors;
  }
  if (data.scenes.length > PROJECT_LIMITS.scenesMax) add('scenes', `at most ${PROJECT_LIMITS.scenesMax} scenes`);
  const ids = new Set();
  const files = new Set();
  data.scenes.forEach((scene, i) => {
    const at = `scenes[${i}]`;
    if (!isPlainObject(scene)) {
      add(at, 'must be an object');
      return;
    }
    for (const key of Object.keys(scene)) {
      if (!SCENE_KEYS.includes(key)) add(`${at}.${key}`, `unknown property "${key}" (allowed: ${SCENE_KEYS.join(', ')})`);
    }
    if (typeof scene.id !== 'string' || !SLUG_RE.test(scene.id)) {
      add(`${at}.id`, `must match ${SLUG_RE} (letters, digits, _, . and -)`);
    } else if (ids.has(scene.id)) {
      add(`${at}.id`, `duplicate scene id "${scene.id}"`);
    } else {
      ids.add(scene.id);
    }
    if (scene.name !== undefined && (typeof scene.name !== 'string' || scene.name.length < 1 || scene.name.length > PROJECT_LIMITS.nameMax)) {
      add(`${at}.name`, `must be text of 1 to ${PROJECT_LIMITS.nameMax} characters`);
    }
    if (!isProjectFilePath(scene.file)) {
      add(`${at}.file`, 'must be a relative path to a .json file inside the project folder (no "..", no absolute path)');
    } else if (files.has(scene.file)) {
      add(`${at}.file`, `scene file "${scene.file}" is listed twice`);
    } else {
      files.add(scene.file);
    }
  });
  if (data.scenes.length > 0) {
    if (typeof data.start !== 'string' || !ids.has(data.start)) {
      add('start', 'must name one of the scenes by its id');
    }
  } else if (data.start !== undefined && data.start !== null) {
    add('start', 'must be left out while the project has no scenes');
  }
  return errors;
}

/** Fills in the defaults: a scene's name is its id; the project name has a default. */
export function normalizeProject(data) {
  const out = { version: PROJECT_VERSION, name: typeof data.name === 'string' ? data.name : 'Untitled Project' };
  out.start = data.scenes.length > 0 ? data.start : null;
  out.scenes = data.scenes.map((s) => ({ id: s.id, name: typeof s.name === 'string' ? s.name : s.id, file: s.file }));
  return out;
}

/**
 * Reads a project from JSON text or data. Throws INVALID_JSON or a VALIDATION error
 * (a ValidationError-shaped EngineError carrying the rows) when the file is not a project.
 */
export function parseProject(input) {
  let data = input;
  if (typeof input === 'string') {
    try {
      data = JSON.parse(input);
    } catch (err) {
      throw new EngineError('INVALID_JSON', `Project file is not valid JSON: ${err.message}`);
    }
  }
  const errors = validateProject(data);
  if (errors.length > 0) {
    const shown = errors.slice(0, 8).map((e) => `  - ${e.path || '(project)'}: ${e.message}`).join('\n');
    const more = errors.length > 8 ? `\n  ... and ${errors.length - 8} more` : '';
    const err = new EngineError('VALIDATION', `Project file is not valid:\n${shown}${more}`, { errors });
    err.errors = errors;
    throw err;
  }
  return normalizeProject(data);
}

/** Project as JSON text ending in a newline. Validates first, so a broken project is never written. */
export function serializeProject(project) {
  const errors = validateProject(project);
  if (errors.length > 0) throw new EngineError('VALIDATION', 'Project is not valid.', { errors });
  const out = { version: PROJECT_VERSION, name: project.name };
  if (project.scenes.length > 0) out.start = project.start;
  out.scenes = project.scenes.map((s) => ({ id: s.id, name: s.name, file: s.file }));
  return `${JSON.stringify(out, null, 2)}\n`;
}

/** A new empty project. */
export function createEmptyProject({ name = 'Untitled Project' } = {}) {
  return { version: PROJECT_VERSION, name, start: null, scenes: [] };
}

function withChecks(next) {
  const errors = validateProject(next);
  if (errors.length > 0) throw new EngineError('CONFLICT', errors[0].message, { errors });
  return next;
}

/**
 * Adds a scene. The first scene becomes the start scene. Returns a new project.
 * A used id or file is a CONFLICT.
 */
export function addProjectScene(project, { id, name, file }) {
  const scenes = cloneJson(project.scenes);
  scenes.push({ id, file, ...(name !== undefined ? { name } : {}) });
  const next = { ...cloneJson(project), scenes };
  if (!next.start) next.start = id;
  return withChecks(next);
}

/** Removes a scene from the list. The start scene cannot be removed; point the start elsewhere first. */
export function removeProjectScene(project, id) {
  if (!project.scenes.some((s) => s.id === id)) throw new EngineError('NOT_FOUND', `Scene "${id}" is not in this project.`);
  if (project.start === id && project.scenes.length > 1) {
    throw new EngineError('CONFLICT', `Scene "${id}" is the start scene. Use "project start" to choose another start scene first.`);
  }
  const next = cloneJson(project);
  next.scenes = next.scenes.filter((s) => s.id !== id);
  if (next.scenes.length === 0) next.start = null;
  return withChecks(next);
}

/** Chooses the start scene. */
export function setProjectStart(project, id) {
  if (!project.scenes.some((s) => s.id === id)) throw new EngineError('NOT_FOUND', `Scene "${id}" is not in this project.`);
  return withChecks({ ...cloneJson(project), start: id });
}
