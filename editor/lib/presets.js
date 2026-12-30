// Loading and applying the ready-made materials and surroundings from the local libraries.
// Files are converted to data: URIs when added to a scene, so saved scenes and exported games
// stay self-contained and work offline (docs/STATUS.md, D7).

import { presetCommands, MATERIAL_PRESET_GROUPS } from '../../core/material-presets.js';
import { environmentPresetCommand } from '../../core/environment-presets.js';
import { blobToDataUri } from './files.js';

const MATERIAL_LIBRARY_URL = new URL('../../core/material-library.json', import.meta.url);
const ENVIRONMENT_LIBRARY_URL = new URL('../../examples/assets/environments/library.json', import.meta.url);

const GROUP_LABELS = {
  all: 'All',
  wood: 'Wood',
  fabric: 'Fabric',
  metal: 'Metal',
  stone: 'Stone',
  plaster: 'Plaster',
  plastic: 'Plastic',
  glass: 'Glass',
};

export const MATERIAL_GROUP_OPTIONS = [
  ['all', GROUP_LABELS.all],
  ...MATERIAL_PRESET_GROUPS.map((group) => [group, GROUP_LABELS[group] ?? group]),
];

const MIME_BY_EXT = {
  webp: 'image/webp',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  hdr: 'image/vnd.radiance', // as the command line stores it, so both put the same file in a scene
};

const mimeOf = (path) => {
  const ext = /\.([a-z0-9]+)(?:[?#]|$)/i.exec(path)?.[1]?.toLowerCase() ?? '';
  return MIME_BY_EXT[ext];
};

let materialPromise = null;
let environmentPromise = null;
const uriCache = new Map(); // absolute URL -> Promise<data URI>

/** Fetch the material preset library once and cache it. */
export function loadMaterialLibrary() {
  materialPromise ??= fetch(MATERIAL_LIBRARY_URL)
    .then((response) => {
      if (!response.ok) throw new Error('The ready materials could not be loaded.');
      return response.json();
    })
    .catch((error) => {
      materialPromise = null;
      throw error;
    });
  return materialPromise;
}

/** Fetch the surroundings preset library once and cache it. */
export function loadEnvironmentLibrary() {
  environmentPromise ??= fetch(ENVIRONMENT_LIBRARY_URL)
    .then((response) => {
      if (!response.ok) throw new Error('The ready surroundings could not be loaded.');
      return response.json();
    })
    .catch((error) => {
      environmentPromise = null;
      throw error;
    });
  return environmentPromise;
}

/** Resolve a picture path from the material library to a browser URL. */
export const materialAssetUrl = (relPath) => new URL(relPath, MATERIAL_LIBRARY_URL).href;

/** Resolve a file path from the surroundings library to a browser URL. */
export const environmentAssetUrl = (relPath) => new URL(relPath, ENVIRONMENT_LIBRARY_URL).href;

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/** Fetch a local library file once and return it as a data: URI. */
function fetchAsDataUri(url, mime) {
  if (!uriCache.has(url)) {
    const work = fetch(url)
      .then((response) => {
        if (!response.ok) throw new Error(`Missing file: ${url.split('/').pop()}`);
        return response.blob();
      })
      .then((blob) => blobToDataUri(blob, mime || blob.type))
      .catch((error) => {
        uriCache.delete(url);
        throw error;
      });
    uriCache.set(url, work);
  }
  return uriCache.get(url);
}

/**
 * The commands that put a ready material on an object; run together they are one undo step.
 * `scene` is the live scene: it is read after the pictures are here, so changes made meanwhile
 * count. No commands when the object is gone by then, or is like that already.
 */
export async function applyMaterialPresetCommands(scene, entityId, preset) {
  const slots = Object.entries(preset.textures ?? {});
  const uris = Object.fromEntries(await Promise.all(slots.map(async ([slot, path]) => [slot, await fetchAsDataUri(materialAssetUrl(path), mimeOf(path))])));
  if (!scene.has(entityId)) return [];
  const commands = presetCommands(scene, entityId, preset, slots.length > 0 ? uris : null);
  if (commands.length === 1 && same(commands[0].value, scene.get(entityId).components.material)) return [];
  return commands;
}

/**
 * The commands that give the scene ready surroundings: their files, unless the scene has them
 * already, and the settings. They show as the sky and light the scene at once, as with the command
 * line's `environment use`. How strong, turned, blurred and tinted the ones before were stays.
 */
export async function applyEnvironmentPresetCommands(scene, preset) {
  const known = () => Object.hasOwn(scene.assets.environments, preset.id);
  const files = {};
  if (!known()) {
    await Promise.all(['uri', 'light'].filter((key) => preset[key]).map(async (key) => {
      files[key] = await fetchAsDataUri(environmentAssetUrl(preset[key]), mimeOf(preset[key]));
    }));
  }
  const current = scene.settings.environment ?? {};
  const value = { ...current, asset: preset.id, show: true, light: current.light || 1 };
  if (known() && same(value, current)) return [];
  return [
    ...(known() ? [] : [environmentPresetCommand(preset, files)]),
    { type: 'scene.set', path: 'settings.environment', value },
  ];
}

/** Simple CSS preview background for a material preset without a colour picture. */
export function materialSwatchStyle(preset) {
  const mat = preset.material ?? {};
  const color = mat.color ?? '#cccccc';
  if (mat.glass) {
    return `background: linear-gradient(135deg, rgba(255,255,255,0.45) 0%, ${color}55 48%, rgba(255,255,255,0.18) 52%, ${color}88 100%);`;
  }
  if ((mat.metalness ?? 0) >= 0.5) {
    return `background: linear-gradient(135deg, #ffffff 0%, ${color} 42%, #1d222b 72%, ${color} 100%);`;
  }
  if ((mat.lacquer ?? 0) > 0 || (mat.roughness ?? 1) <= 0.25) {
    return `background: radial-gradient(circle at 30% 28%, rgba(255,255,255,0.55) 0%, rgba(255,255,255,0) 45%), ${color};`;
  }
  return `background: ${color};`;
}
