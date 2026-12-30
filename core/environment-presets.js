// Mini Engine core: the library of ready surroundings and the command that adds one.
// Plain ES module, no DOM. Design: docs/design/1.1b-format.md, section 5.2.
//
// Not exported from core/index.js: the runtime never needs it, and the library must not
// enter an export. The editor and the CLI import this file directly.

import { EngineError } from './errors.js';
import { validateScene, isPlainObject, SLUG_RE } from './schema.js';

const ENTRY_KEYS = ['uri', 'light', 'sky', 'ground', 'strength', 'name', 'credit'];

function describe(value) {
  try { return JSON.stringify(value) ?? String(value); } catch { return String(value); }
}

/**
 * Problems with a surroundings library file {version, presets}, as { path, message }; empty means
 * valid. A preset is an id and the fields of an entry in assets.environments, with a name. Its `uri`
 * and `light` are relative to the library file, data: URIs or URLs.
 */
export function validateEnvironmentLibrary(data) {
  const errors = [];
  if (!isPlainObject(data)) {
    errors.push({ path: '', message: `must be an object {version, presets}, got ${describe(data)}` });
    return errors;
  }
  for (const key of Object.keys(data)) if (!['version', 'presets'].includes(key)) errors.push({ path: key, message: `unknown library property "${key}" (allowed: version, presets)` });
  if (data.version !== 1) errors.push({ path: 'version', message: `must be 1, got ${describe(data.version)}` });
  if (!Array.isArray(data.presets) || data.presets.length === 0) {
    errors.push({ path: 'presets', message: `must be a non-empty array, got ${describe(data.presets)}` });
    return errors;
  }
  const ids = new Set();
  data.presets.forEach((preset, i) => {
    const p = `presets[${i}]`;
    if (!isPlainObject(preset)) {
      errors.push({ path: p, message: `must be an object, got ${describe(preset)}` });
      return;
    }
    const { id, ...entry } = preset;
    if (typeof id !== 'string' || !SLUG_RE.test(id)) errors.push({ path: `${p}.id`, message: `must be an id of letters, digits, _, . and - (at most 64), got ${describe(id)}` });
    else if (ids.has(id)) errors.push({ path: `${p}.id`, message: `duplicate preset id "${id}"` });
    else ids.add(id);
    if (entry.name === undefined || entry.name === '') errors.push({ path: `${p}.name`, message: 'is required' });
    const checked = validateScene({ version: 1, assets: { environments: { e: entry } }, entities: [] });
    for (const error of checked.errors) errors.push({ path: error.path.replace(/^assets\.environments\.e/, p), message: error.message });
  });
  return errors;
}

/** One preset by id, or a NOT_FOUND error. */
export function environmentPreset(library, id) {
  const preset = (library?.presets ?? []).find((entry) => entry.id === id);
  if (!preset) throw new EngineError('NOT_FOUND', `There are no ready surroundings "${id}". There are: ${(library?.presets ?? []).map((entry) => entry.id).join(', ') || 'none'}.`);
  return preset;
}

/** The presets, in file order. */
export function listEnvironmentPresets(library) {
  return library?.presets ?? [];
}

/**
 * The asset.add that puts a preset into a scene, under the preset's id. `files` holds the URIs to
 * store: `uri`, and `light` when the preset has a light file.
 */
export function environmentPresetCommand(preset, files) {
  const command = { type: 'asset.add', kind: 'environments', id: preset.id };
  for (const key of ENTRY_KEYS) {
    if (preset[key] === undefined) continue;
    if (key !== 'uri' && key !== 'light') command[key] = preset[key];
    else if (typeof files?.[key] === 'string' && files[key].length > 0) command[key] = files[key];
    else throw new EngineError('INVALID_ARGUMENT', `The surroundings "${preset.id}" need a file for ${key}, but none was given.`);
  }
  return command;
}
