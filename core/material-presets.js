// Mini Engine core: the material library and the commands that apply one preset.
// Plain ES module, no DOM. Design: docs/design/1.1b-format.md, section 4.
//
// Not exported from core/index.js: the runtime never needs it, and the library must not
// enter an export. The editor and the CLI import this file directly.

import { EngineError } from './errors.js';
import { validateScene, normalizeComponent, isPlainObject, SLUG_RE } from './schema.js';

export const MATERIAL_PRESET_GROUPS = Object.freeze(['wood', 'fabric', 'metal', 'stone', 'plaster', 'plastic', 'glass']);

const PRESET_KEYS = ['id', 'name', 'group', 'hint', 'material', 'textures'];
const MAP_SLOTS = ['texture', 'normalMap', 'roughnessMap', 'metalnessMap', 'aoMap', 'emissiveMap', 'heightMap'];
/** What a preset's pictures are called in asset lists. */
const PICTURE_NAMES = { texture: 'colour', normalMap: 'bumps', roughnessMap: 'shine', metalnessMap: 'metal', aoMap: 'dark corners', emissiveMap: 'glow', heightMap: 'height' };

function describe(value) {
  try { return JSON.stringify(value) ?? String(value); } catch { return String(value); }
}

/**
 * Problems with a material library file, as { path, message }; empty means valid.
 * The paths are inside the file: presets[3].material.glass.
 */
export function validateMaterialLibrary(data) {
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
    for (const key of Object.keys(preset)) if (!PRESET_KEYS.includes(key)) errors.push({ path: `${p}.${key}`, message: `unknown preset property "${key}" (allowed: ${PRESET_KEYS.join(', ')})` });

    if (typeof preset.id !== 'string' || !SLUG_RE.test(preset.id)) errors.push({ path: `${p}.id`, message: `must be an id of letters, digits, _, . and - (at most 64), got ${describe(preset.id)}` });
    else if (ids.has(preset.id)) errors.push({ path: `${p}.id`, message: `duplicate preset id "${preset.id}"` });
    else ids.add(preset.id);

    if (typeof preset.name !== 'string' || preset.name.length < 1 || preset.name.length > 120) errors.push({ path: `${p}.name`, message: `must be a string of 1 to 120 characters, got ${describe(preset.name)}` });
    if (!MATERIAL_PRESET_GROUPS.includes(preset.group)) errors.push({ path: `${p}.group`, message: `must be one of ${MATERIAL_PRESET_GROUPS.join(', ')}, got ${describe(preset.group)}` });
    if (preset.hint !== undefined && (typeof preset.hint !== 'string' || preset.hint.length < 1 || preset.hint.length > 200)) errors.push({ path: `${p}.hint`, message: `must be a string of 1 to 200 characters, got ${describe(preset.hint)}` });

    if (!isPlainObject(preset.material)) {
      errors.push({ path: `${p}.material`, message: `must be an object, got ${describe(preset.material)}` });
    } else {
      for (const slot of MAP_SLOTS) {
        if (preset.material[slot] !== undefined) errors.push({ path: `${p}.material.${slot}`, message: `a picture goes in "textures.${slot}", not in material` });
      }
      const material = { ...preset.material };
      for (const slot of MAP_SLOTS) delete material[slot];
      const checked = validateScene({ version: 1, assets: { textures: {} }, entities: [{ id: 'e', components: { mesh: { primitive: 'cube' }, material } }] });
      for (const error of checked.errors) {
        errors.push({ path: error.path.replace(/^entities\[0\]\.components\.material/, `${p}.material`), message: error.message });
      }
    }

    if (preset.textures === undefined) return;
    if (!isPlainObject(preset.textures)) {
      errors.push({ path: `${p}.textures`, message: `must be an object mapping a slot to a picture, got ${describe(preset.textures)}` });
      return;
    }
    for (const [slot, uri] of Object.entries(preset.textures)) {
      if (!MAP_SLOTS.includes(slot)) errors.push({ path: `${p}.textures.${slot}`, message: `must be one of ${MAP_SLOTS.join(', ')}` });
      else if (typeof uri !== 'string' || uri.length === 0) errors.push({ path: `${p}.textures.${slot}`, message: `must be a non-empty path or URI, got ${describe(uri)}` });
    }
  });
  return errors;
}

/** One preset by id, or a NOT_FOUND error. */
export function materialPreset(library, id) {
  const preset = (library?.presets ?? []).find((entry) => entry.id === id);
  if (!preset) throw new EngineError('NOT_FOUND', `There is no material preset "${id}". There are: ${(library?.presets ?? []).map((entry) => entry.id).join(', ')}.`);
  return preset;
}

/** The presets, in file order, of one group or all. */
export function listMaterialPresets(library, group) {
  const presets = library?.presets ?? [];
  return group === undefined ? presets : presets.filter((preset) => preset.group === group);
}

/** A new asset id that is free in the scene and not used by this preset yet. */
function freeAssetId(base, textures, taken) {
  const stem = base.length > 56 ? base.slice(0, 56) : base;
  let id = stem;
  let n = 2;
  while (textures[id] !== undefined || taken.has(id)) id = `${stem}_${n++}`;
  return id;
}

/** "Oak wood: bumps". A picture that serves several slots is named after the first one. */
function pictureName(preset, slot) {
  const suffix = `: ${PICTURE_NAMES[slot] ?? slot}`;
  return `${String(preset.name ?? preset.id).slice(0, 120 - suffix.length)}${suffix}`;
}

/**
 * The commands that put a preset on one object: asset.add for each new picture, then one
 * entity.set of the whole material. Wrap them in a batch (or pass the array to History.execute).
 *
 * `textureUris` maps a slot of the preset to the URI to store; null leaves every picture out
 * (the numbers only). A slot of the preset with no URI is refused.
 */
export function presetCommands(sceneData, entityId, preset, textureUris = null, { keepColor = false } = {}) {
  const entities = Array.isArray(sceneData?.entities) ? sceneData.entities : [];
  const entity = entities.find((entry) => entry.id === entityId);
  if (!entity) throw new EngineError('NOT_FOUND', `Entity "${entityId}" not found.`);
  if (!entity.components?.mesh) throw new EngineError('INVALID_ARGUMENT', `Entity "${entityId}" has no mesh, so it cannot have a material.`);

  const commands = [];
  const textures = sceneData?.assets?.textures ?? {};
  const byUri = new Map(Object.entries(textures).map(([id, entry]) => [entry.uri, id]));
  const taken = new Set();
  const ids = {};
  if (textureUris !== null) {
    for (const [slot, path] of Object.entries(preset.textures ?? {})) {
      const uri = textureUris[slot];
      if (typeof uri !== 'string' || uri.length === 0) throw new EngineError('INVALID_ARGUMENT', `The preset "${preset.id}" needs a picture for ${slot}, but none was given.`);
      let id = byUri.get(uri);
      if (!id) {
        id = freeAssetId(`${preset.id}_${slot}`, textures, taken);
        taken.add(id);
        byUri.set(uri, id);
        commands.push({ type: 'asset.add', kind: 'textures', id, uri, name: pictureName(preset, slot) });
      }
      ids[slot] = id;
    }
  }

  const material = { ...preset.material, ...ids };
  if (keepColor && typeof entity.components.material?.color === 'string') material.color = entity.components.material.color;
  commands.push({ type: 'entity.set', id: entityId, path: 'components.material', value: normalizeComponent('material', material) });
  return commands;
}
