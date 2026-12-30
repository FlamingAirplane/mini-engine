// Mini Engine core: scene schema version 1, validation and normalization.
// Plain ES module, no dependencies, no DOM.

import { ValidationError } from './errors.js';
import { validateGraph } from './graph-format.js';
import { validateBlockout, normalizeBlockout } from './blockout-format.js';
import {
  PANEL_DEFAULTS,
  validatePanel,
  normalizePanel,
} from './panel-schema.js';
import {
  validateStoryAsset,
  validateStoryConfig,
  normalizeStoryConfig,
  validateStoryComponent,
  normalizeStoryComponent,
} from './story-schema.js';
import {
  MATERIAL_LOOK_DEFAULTS,
  ENVIRONMENT_DEFAULTS,
  LOOK_DEFAULTS,
  REFLECTION_DEFAULTS,
  REFLECTION_MAX,
  materialLookKeys,
  validateMaterialLook,
  normalizeMaterialLook,
  validateEnvironment,
  normalizeEnvironment,
  lookEffectKeys,
  validateLookEffects,
  normalizeLookEffects,
  validatePleria,
  normalizePleria,
  validateQuality,
  normalizeQuality,
  validateReflection,
  normalizeReflection,
  checkReflectionCount,
} from './schema-look.js';

export const SCHEMA_VERSION = 1;
export const PRIMITIVES = Object.freeze(['cube', 'sphere', 'plane', 'cylinder', 'cone', 'torus']);
export const COMPONENT_NAMES = Object.freeze(['mesh', 'material', 'light', 'script', 'collider', 'rigidbody', 'audio', 'animator', 'screen', 'reflection', 'blockout', 'panel', 'particles', 'story']);
export const ASSET_KINDS = Object.freeze(['models', 'textures', 'audio', 'references', 'videos', 'environments', 'stories']);
// The kinds of version 1.0, always written. Later kinds are written only when the scene has one,
// so that an older file saves as before.
const ALWAYS_WRITTEN_KINDS = Object.freeze(['models', 'textures', 'audio']);
function deepFreeze(value) {
  if (value && typeof value === 'object') {
    for (const key of Object.keys(value)) deepFreeze(value[key]);
    Object.freeze(value);
  }
  return value;
}

/** The basic visual effects of a `particles` component (docs/design/particles.md). */
export const PARTICLE_EFFECTS = Object.freeze(['fire', 'smoke', 'sparks', 'rain', 'dust', 'steam', 'burst']);
/** The ranges of the three strength knobs, as [lowest, highest]. */
export const PARTICLE_RANGES = deepFreeze({ amount: [0.1, 2], size: [0.25, 4], speed: [0.25, 3] });
export const LIGHT_TYPES = Object.freeze(['directional', 'point', 'ambient', 'spot', 'hemisphere']);
export const SCREEN_SHOWS = Object.freeze(['picture', 'video', 'drawing', 'panorama', 'off']);
export const SCREEN_FACES = Object.freeze(['front', 'all']);
// The kind of file a screen shows. A drawing and a screen that is off may keep any of them for later.
export const SCREEN_ASSET_KINDS = Object.freeze({ picture: 'textures', video: 'videos', panorama: 'environments' });
export const COLLIDER_SHAPES = Object.freeze(['box', 'sphere', 'capsule', 'cylinder', 'hull', 'trimesh']);
export const RIGIDBODY_TYPES = Object.freeze(['static', 'dynamic', 'kinematic']);
export const LOOP_MODES = Object.freeze(['repeat', 'once', 'pingpong']);
// Sound: the choices of the audio component (release 1.3, docs/design/audio-dsp.md).
export const AUDIO_PANNING_MODELS = Object.freeze(['equalpower', 'HRTF']);
export const AUDIO_DISTANCE_MODELS = Object.freeze(['inverse', 'linear', 'exponential']);
export const ACOUSTIC_SURFACES = Object.freeze(['stone', 'brick', 'wood', 'drywall', 'glass', 'cloth']);
export const AUDIO_RAY_QUALITIES = Object.freeze(['low', 'high']);
// settings.audio.filterQ: 'ratio' is written by the one-time filter q upgrade (upgradeFilterQ) and by every new scene.
export const FILTER_Q_UNITS = Object.freeze(['ratio']);
export const AUDIO_FILTER_TYPES = Object.freeze(['lowpass', 'highpass', 'bandpass', 'lowshelf', 'highshelf', 'peaking', 'notch', 'allpass']);

export const ENTITY_ID_RE = /^[A-Za-z_][A-Za-z0-9_-]{0,63}$/;
export const SLUG_RE = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/;
export const COLOR_RE = /^#[0-9a-fA-F]{6}$/;
// Visual scripts (the optional "graph" of a script): block and comment ids, and input and output names.
export const GRAPH_VERSION = 1;
export const GRAPH_ID_RE = /^[A-Za-z][A-Za-z0-9_-]{0,31}$/;
export const GRAPH_PORT_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,31}$/;

export const LIMITS = Object.freeze({
  nameMax: 200,
  tagsMax: 32,
  tagMax: 48,
  scriptNameMax: 120,
  moreScriptsMax: 16,
  assetNameMax: 120,
  folderMax: 120,
  folderDepthMax: 8,
  clipNameMax: 120,
  graphBlocksMax: 500,
  graphWiresMax: 1500,
  graphVariablesMax: 100,
  graphCommentsMax: 100,
  graphTextMax: 2000,
  graphTypeMax: 64,
  graphSourceMax: 256 * 1024,
  bookmarksMax: 50,
  bookmarkNameMax: 120,
  moodsMax: 32,
  moodNameMax: 120,
  prefabsMax: 32,
  prefabChildrenMax: 16,
  prefabNameMax: 120,
  paletteMax: 64,
  swapsMax: 64,
  deadPanelsMax: 20,
  creditMax: 500,
  reflectionMax: REFLECTION_MAX,
});


export const DEFAULTS = deepFreeze({
  sceneName: 'Untitled Scene',
  entityName: 'Entity',
  settings: {
    sky: { color: '#8fb6e8' },
    fog: { enabled: false, color: '#c9d6e8', near: 20, far: 120 },
    gravity: [0, -9.81, 0],
    ambient: { color: '#ffffff', intensity: 0.4 },
    camera: { position: [6, 4, 8], target: [0, 1, 0], fov: 50 },
    audio: { limiter: false, rays: false },
  },
  transform: {
    position: [0, 0, 0],
    rotation: [0, 0, 0],
    scale: [1, 1, 1],
  },
  mesh: { castShadow: true, receiveShadow: true },
  material: { color: '#cccccc', roughness: 0.7, metalness: 0, texture: null, opacity: 1, emissive: '#000000' },
  light: { color: '#ffffff', intensity: 1, distance: 0, angle: 45, penumbra: 0.2, castShadow: false, ground: '#444444', decay: 2 },
  script: { enabled: true },
  collider: {
    offset: [0, 0, 0],
    isTrigger: false,
    box: { size: [1, 1, 1] },
    sphere: { radius: 0.5 },
    capsule: { radius: 0.5, height: 1 },
    cylinder: { radius: 0.5, height: 1 },
  },
  rigidbody: {
    mass: 1,
    friction: 0.5,
    restitution: 0,
    linearDamping: 0,
    angularDamping: 0,
    gravityScale: 1,
    layer: 0,
    mask: 65535,
  },
  audio: { sound: null, volume: 1, loop: false, playOnStart: false, spatial: true, pan: 0, panningModel: 'equalpower', distanceModel: 'inverse', refDistance: 10, maxDistance: 10000, rolloff: 1, playbackRate: 1, detune: 0, rays: true },
  animator: { clips: [], defaultClip: null, loop: 'repeat', speed: 1, autoplay: true },
  // Release 1.1a. These are written to a file only when they differ, so read them as { ...DEFAULTS.x, ...stored }.
  fogDensity: 0,
  retro: { lines: 200, palette: 'room', dither: 2, swaps: {} },
  screen: { size: [320, 180], rate: 8, pixelated: false, glow: 1, face: 'front', loop: true, muted: true, sharp: false },
  effects: { panel: 0.5, seams: 0.8, pixels: 0.55, perPanel: 16, dropout: 0.0012, band: 0.06, glitch: true, changeSeconds: 0.9, see: 0, glass: 0.5, rough: 0.35, fade: false, dead: [] },
  moodSeconds: 0.9,
  // Release 1.1b. Read as { ...DEFAULTS.x, ...stored }; never filled into an old file.
  materialLook: MATERIAL_LOOK_DEFAULTS,
  environment: ENVIRONMENT_DEFAULTS,
  look: LOOK_DEFAULTS,
  reflection: REFLECTION_DEFAULTS,
  panel: PANEL_DEFAULTS,
  // The colour is left out on purpose: without one the effect has its own. "Burst" does not start with Play.
  particles: { amount: 1, size: 1, speed: 1 },
});

/**
 * The largest filter q: 30 dB as a ratio (10^(30/20)). q is a plain ratio for every filter type; Web Audio
 * reads it as dB for lowpass and highpass, so the engine converts those (runtime/audio/effects.js).
 */
export const FILTER_Q_MAX = 31.6228;

/** The fields of each sound effect and what they are when left out. An effect is stored with all of them. */
export const AUDIO_EFFECT_DEFAULTS = deepFreeze({
  filter: { type: 'lowpass', frequency: 1000, q: 1, gain: 0 },
  echo: { delay: 0.25, feedback: 0.3, mix: 0.25 },
  reverb: { mix: 0.3, seconds: 1.5, decay: 2 },
});

/** The "Screen look" choices: what `effects` becomes. null removes it, {} is the LED wall with its own numbers. */
export const SCREEN_STYLES = deepFreeze({
  clean: null,
  led: {},
  broken: { seams: 1, dropout: 0.02, band: 0.3, dead: [[31, 3], [4, 1], [17, 5]] },
});

// ---------------------------------------------------------------------------
// Small shared helpers

export function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

export function isFiniteNumber(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

export function isVec3(value) {
  return Array.isArray(value) && value.length === 3 && isFiniteNumber(value[0]) && isFiniteNumber(value[1]) && isFiniteNumber(value[2]);
}

export function isColor(value) {
  return typeof value === 'string' && COLOR_RE.test(value);
}

export function cloneJson(value) {
  if (value === null || typeof value !== 'object') return value;
  return JSON.parse(JSON.stringify(value));
}

export function describe(value) {
  if (value === undefined) return 'undefined';
  let text;
  try {
    text = JSON.stringify(value);
  } catch {
    text = String(value);
  }
  if (text === undefined) text = String(value);
  return text.length > 60 ? `${text.slice(0, 57)}...` : text;
}

function showKeys(allowed) {
  return allowed.join(', ');
}

// ---------------------------------------------------------------------------
// Validation

/**
 * Validate raw scene data. Optional fields may be omitted; defaults are used
 * for cross-field checks. Never throws for invalid scene content.
 * @returns {{ok: boolean, errors: Array<{path: string, message: string}>}}
 */
export function validateScene(data) {
  const errors = [];
  validateSceneInto(data, errors);
  return { ok: errors.length === 0, errors };
}

export function assertValidScene(data) {
  const result = validateScene(data);
  if (!result.ok) throw new ValidationError(result.errors);
  return data;
}

function validateSceneInto(data, errors) {
  if (!isPlainObject(data)) {
    errors.push({ path: '', message: `scene must be a JSON object, got ${describe(data)}` });
    return;
  }

  checkKeys(data, ['version', 'name', 'settings', 'assets', 'scripts', 'moods', 'bookmarks', 'prefabs', 'story', 'entities'], '', 'scene', errors);

  if (!hasOwn(data, 'version')) {
    errors.push({ path: 'version', message: 'is required (expected 1)' });
  } else if (data.version !== SCHEMA_VERSION) {
    errors.push({ path: 'version', message: `Unsupported scene version ${describe(data.version)}. This build reads version 1 only.` });
  }

  if (hasOwn(data, 'name')) {
    if (typeof data.name !== 'string' || data.name.length < 1 || data.name.length > LIMITS.nameMax) {
      errors.push({ path: 'name', message: `must be a string of 1 to ${LIMITS.nameMax} characters, got ${describe(data.name)}` });
    }
  }

  if (hasOwn(data, 'settings')) validateSettings(data.settings, 'settings', errors, false, environmentsOf(data));
  if (hasOwn(data, 'assets')) validateAssets(data.assets, errors);
  if (hasOwn(data, 'scripts')) validateScripts(data.scripts, errors);

  const ctx = makeRefContext(data);
  if (hasOwn(data, 'bookmarks')) validateBookmarks(data.bookmarks, ctx.references, errors);
  if (hasOwn(data, 'moods') || hasOwn(data.settings ?? {}, 'mood')) validateMoodsOfScene(data, errors);
  if (hasOwn(data, 'prefabs')) errors.push(...prefabTableErrors(data.prefabs, ctx));

  if (!hasOwn(data, 'entities')) {
    errors.push({ path: 'entities', message: 'is required (use [] for an empty scene)' });
    return;
  }
  if (!Array.isArray(data.entities)) {
    errors.push({ path: 'entities', message: `must be an array, got ${describe(data.entities)}` });
    return;
  }

  const firstIndex = new Map();
  for (let i = 0; i < data.entities.length; i++) {
    const entity = data.entities[i];
    const path = `entities[${i}]`;
    validateEntityCore(entity, path, ctx, errors);
    const id = isPlainObject(entity) ? entity.id : undefined;
    if (typeof id === 'string' && ENTITY_ID_RE.test(id)) {
      if (firstIndex.has(id)) {
        errors.push({ path: `${path}.id`, message: `duplicate entity id ${describe(id)} (first used at entities[${firstIndex.get(id)}])` });
      } else {
        firstIndex.set(id, i);
      }
    }
  }

  // Parent references and cycles (need all ids first).
  if (hasOwn(data, 'story')) {
    ctx.entityIds = firstIndex;
    validateStoryConfig(data.story, 'story', errors, ctx);
  }
  checkReflectionCount(data.entities, errors);
  for (let i = 0; i < data.entities.length; i++) {
    const entity = data.entities[i];
    if (!isPlainObject(entity)) continue;
    const parent = entity.parent;
    if (parent === null || parent === undefined) continue;
    const path = `entities[${i}].parent`;
    if (typeof parent !== 'string' || !ENTITY_ID_RE.test(parent)) continue; // shape error already reported
    if (typeof entity.id === 'string' && parent === entity.id) {
      errors.push({ path, message: 'an entity cannot be its own parent' });
    } else if (!firstIndex.has(parent)) {
      errors.push({ path, message: `entity ${describe(parent)} does not exist` });
    } else if (typeof entity.id === 'string') {
      const seen = new Set([entity.id]);
      let p = parent;
      while (typeof p === 'string' && firstIndex.has(p)) {
        if (seen.has(p)) {
          errors.push({ path, message: `parent links form a cycle through entity ${describe(p)}` });
          break;
        }
        seen.add(p);
        const pe = data.entities[firstIndex.get(p)];
        p = isPlainObject(pe) ? pe.parent : null;
      }
    }
  }
}

function hasOwn(obj, key) {
  return Object.prototype.hasOwnProperty.call(obj, key);
}

export function checkKeys(obj, allowed, path, what, errors) {
  for (const key of Object.keys(obj)) {
    if (!allowed.includes(key)) {
      errors.push({ path: joinPath(path, key), message: `unknown ${what} property "${key}" (allowed: ${showKeys(allowed)})` });
    }
  }
}

function joinPath(base, key) {
  return base ? `${base}.${key}` : key;
}

/** `partial` is for the settings of a mood: only what changes, and fewer of them. */
function validateSettings(settings, path, errors, partial, hasEnvironment) {
  if (!isPlainObject(settings)) {
    errors.push({ path, message: `must be an object, got ${describe(settings)}` });
    return;
  }
  checkKeys(settings, partial ? ['sky', 'fog', 'ambient', 'look', 'environment'] : ['sky', 'fog', 'gravity', 'ambient', 'camera', 'look', 'environment', 'quality', 'mood', 'audio', 'screen', 'walk'], path, partial ? 'mood settings' : 'settings', errors);

  if (hasOwn(settings, 'look')) {
    const lp = `${path}.look`;
    if (checkObject(settings.look, ['retro', 'pleria', ...lookEffectKeys()], lp, 'look', errors)) {
      // In a mood, null turns the retro look off.
      if (hasOwn(settings.look, 'retro') && !(partial && settings.look.retro === null)) validateRetro(settings.look.retro, `${lp}.retro`, errors);
      if (hasOwn(settings.look, 'pleria')) validatePleria(settings.look.pleria, `${lp}.pleria`, errors, { partial });
      validateLookEffects(settings.look, lp, errors);
    }
  }

  // In a mood, null takes the surroundings away.
  if (hasOwn(settings, 'environment')) validateEnvironment(settings.environment, `${path}.environment`, errors, hasEnvironment, partial);

  if (hasOwn(settings, 'quality')) validateQuality(settings.quality, `${path}.quality`, errors);

  if (hasOwn(settings, 'screen')) validateSettingsScreen(settings.screen, `${path}.screen`, errors);
  if (hasOwn(settings, 'walk')) validateSettingsWalk(settings.walk, `${path}.walk`, errors);

  if (hasOwn(settings, 'sky')) {
    const p = `${path}.sky`;
    if (checkObject(settings.sky, ['color'], p, 'sky', errors)) checkColour(settings.sky, 'color', p, errors);
  }

  if (hasOwn(settings, 'fog')) {
    const p = `${path}.fog`;
    const fog = settings.fog;
    if (checkObject(fog, ['enabled', 'color', 'near', 'far', 'density'], p, 'fog', errors)) {
      checkNumber(fog, 'density', 0, 1, p, errors);
      checkFlag(fog, 'enabled', p, errors);
      checkColour(fog, 'color', p, errors);
      let nearOk = true;
      let farOk = true;
      if (hasOwn(fog, 'near')) {
        if (!isFiniteNumber(fog.near) || fog.near < 0) { nearOk = false; errors.push({ path: `${p}.near`, message: `must be a number 0 or greater, got ${describe(fog.near)}` }); }
      }
      if (hasOwn(fog, 'far')) {
        if (!isFiniteNumber(fog.far) || fog.far <= 0) { farOk = false; errors.push({ path: `${p}.far`, message: `must be a number greater than 0, got ${describe(fog.far)}` }); }
      }
      if (nearOk && farOk && (!partial || (hasOwn(fog, 'near') && hasOwn(fog, 'far')))) {
        const near = hasOwn(fog, 'near') ? fog.near : DEFAULTS.settings.fog.near;
        const far = hasOwn(fog, 'far') ? fog.far : DEFAULTS.settings.fog.far;
        if (far <= near) errors.push({ path: `${p}.far`, message: `must be greater than fog.near (${near}), got ${far}` });
      }
    }
  }

  if (hasOwn(settings, 'gravity')) checkVec3(settings, 'gravity', path, errors);

  if (hasOwn(settings, 'ambient')) {
    const p = `${path}.ambient`;
    const ambient = settings.ambient;
    if (checkObject(ambient, ['color', 'intensity'], p, 'ambient', errors)) {
      checkColour(ambient, 'color', p, errors);
      checkNonNeg(ambient, 'intensity', p, errors);
    }
  }

  if (hasOwn(settings, 'camera')) {
    const p = `${path}.camera`;
    const camera = settings.camera;
    if (checkObject(camera, ['position', 'target', 'fov'], p, 'camera', errors)) {
      checkVec3(camera, 'position', p, errors);
      checkVec3(camera, 'target', p, errors);
      if (hasOwn(camera, 'fov') && (!isFiniteNumber(camera.fov) || camera.fov <= 0 || camera.fov >= 180)) errors.push({ path: `${p}.fov`, message: `must be a number greater than 0 and less than 180, got ${describe(camera.fov)}` });
    }
  }

  // Sound of the whole scene: the limiter on the master output (release 1.3).
  if (hasOwn(settings, 'audio')) {
    const p = `${path}.audio`;
    if (checkObject(settings.audio, ['limiter', 'rays', 'raysQuality', 'bassMono', 'filterQ'], p, 'audio', errors)) {
      checkFlag(settings.audio, 'limiter', p, errors);
      checkFlag(settings.audio, 'rays', p, errors);
      checkChoice(settings.audio, 'filterQ', FILTER_Q_UNITS, p, errors);
      checkChoice(settings.audio, 'raysQuality', AUDIO_RAY_QUALITIES, p, errors);
      // Low notes to both ears: the player turns it on for stereo when nothing is set.
      const bass = settings.audio.bassMono;
      if (hasOwn(settings.audio, 'bassMono') && checkObject(bass, ['enabled', 'crossover'], `${p}.bassMono`, 'bass mono', errors)) {
        checkFlag(bass, 'enabled', `${p}.bassMono`, errors);
        checkNumber(bass, 'crossover', 90, 120, `${p}.bassMono`, errors);
      }
    }
  }
}

function validateAssets(assets, errors) {
  if (!isPlainObject(assets)) {
    errors.push({ path: 'assets', message: `must be an object, got ${describe(assets)}` });
    return;
  }
  checkKeys(assets, ASSET_KINDS, 'assets', 'assets', errors);
  for (const kind of ASSET_KINDS) {
    if (!hasOwn(assets, kind)) continue;
    const map = assets[kind];
    const base = `assets.${kind}`;
    if (!isPlainObject(map)) {
      errors.push({ path: base, message: `must be an object mapping asset ids to {uri, name?}, got ${describe(map)}` });
      continue;
    }
    for (const id of Object.keys(map)) {
      const p = `${base}.${id}`;
      if (!SLUG_RE.test(id)) {
        errors.push({ path: p, message: `asset id "${id}" must match ${SLUG_RE} (letters, digits, _, . and -)` });
      }
      validateAssetEntry(kind, map[id], p, errors);
    }
  }
}

/** One entry of assets.<kind>. A surroundings or story entry holds more than a file. */
export function validateAssetEntry(kind, entry, p, errors) {
  if (kind === 'stories') return validateStoryAsset(entry, p, errors);
  if (!isPlainObject(entry)) {
    errors.push({ path: p, message: `must be an object {uri, name?}, got ${describe(entry)}` });
    return;
  }
  const surroundings = kind === 'environments';
  checkKeys(entry, surroundings ? ['uri', 'light', 'sky', 'ground', 'strength', 'name', 'credit', 'folder'] : ['uri', 'name', 'folder'], p, 'asset', errors);
  if (!hasOwn(entry, 'uri')) errors.push({ path: `${p}.uri`, message: 'is required (a relative path, data: URI or URL)' });
  else if (typeof entry.uri !== 'string' || entry.uri.length === 0) errors.push({ path: `${p}.uri`, message: `must be a non-empty string, got ${describe(entry.uri)}` });
  checkText(entry, 'name', LIMITS.assetNameMax, p, errors);
  if (hasOwn(entry, 'folder')) checkFolder(entry.folder, `${p}.folder`, errors);
  if (!surroundings) return;
  if (hasOwn(entry, 'light') && (typeof entry.light !== 'string' || entry.light.length === 0)) errors.push({ path: `${p}.light`, message: `must be a non-empty string (a path, data: URI or URL), got ${describe(entry.light)}` });
  checkColour(entry, 'sky', p, errors);
  checkColour(entry, 'ground', p, errors);
  checkNumber(entry, 'strength', 0, 100, p, errors);
  checkText(entry, 'credit', LIMITS.creditMax, p, errors);
}

/**
 * An own folder ("Kitchen" or "Kitchen/Wood"): names separated by "/", none empty, no spaces
 * at their ends. Folders only group the lists in the editor; they never change an id or a file.
 */
export function checkFolder(value, path, errors) {
  if (typeof value !== 'string' || value.length < 1 || value.length > LIMITS.folderMax) {
    errors.push({ path, message: `must be a folder path of 1 to ${LIMITS.folderMax} characters, got ${describe(value)}` });
    return;
  }
  const names = value.split('/');
  if (names.length > LIMITS.folderDepthMax || names.some((name) => name.length === 0 || name.trim() !== name)) {
    errors.push({ path, message: `must be folder names separated by "/", none empty or with spaces at the ends, at most ${LIMITS.folderDepthMax} deep, got ${JSON.stringify(value)}` });
  }
}

// ---------------------------------------------------------------------------
// Small checks for one optional property each

function checkObject(value, allowed, path, what, errors) {
  if (!isPlainObject(value)) {
    errors.push({ path, message: `must be an object, got ${describe(value)}` });
    return false;
  }
  checkKeys(value, allowed, path, what, errors);
  return true;
}

const SCREEN_KEYS = ['fit', 'aspect', 'fullscreen', 'turnNotice'];
const SCREEN_FITS = ['fill', 'keep'];

/** The screen of an exported game: how its picture meets the window. All keys are optional. */
function validateSettingsScreen(value, path, errors) {
  if (!checkObject(value, SCREEN_KEYS, path, 'screen', errors)) return;
  if (hasOwn(value, 'fit') && !SCREEN_FITS.includes(value.fit)) {
    errors.push({ path: `${path}.fit`, message: `must be 'fill' or 'keep', got ${describe(value.fit)}` });
  }
  if (hasOwn(value, 'aspect') && !(Number.isFinite(value.aspect) && value.aspect >= 0.2 && value.aspect <= 5)) {
    errors.push({ path: `${path}.aspect`, message: `must be a number from 0.2 to 5 (width divided by height), got ${describe(value.aspect)}` });
  }
  for (const key of ['fullscreen', 'turnNotice']) {
    if (hasOwn(value, key) && typeof value[key] !== 'boolean') errors.push({ path: `${path}.${key}`, message: `must be true or false, got ${describe(value[key])}` });
  }
}

const WALK_KEYS = ['enabled', 'speed', 'eye'];

/** First-person walking: WASD or arrows, click the floor or a hotspot to walk there. All keys are optional. */
function validateSettingsWalk(value, path, errors) {
  if (!checkObject(value, WALK_KEYS, path, 'walk', errors)) return;
  if (hasOwn(value, 'enabled') && typeof value.enabled !== 'boolean') errors.push({ path: `${path}.enabled`, message: `must be true or false, got ${describe(value.enabled)}` });
  checkNumber(value, 'speed', 0.5, 10, path, errors);
  checkNumber(value, 'eye', 0.5, 2.5, path, errors);
}

function checkNumber(obj, key, min, max, path, errors, whole = false) {
  if (!hasOwn(obj, key)) return;
  const n = obj[key];
  if (!isFiniteNumber(n) || n < min || n > max || (whole && !Number.isInteger(n))) {
    errors.push({ path: `${path}.${key}`, message: `must be a ${whole ? 'whole ' : ''}number from ${min} to ${max}, got ${describe(n)}` });
  }
}

function checkColour(obj, key, path, errors) {
  if (hasOwn(obj, key) && !isColor(obj[key])) errors.push({ path: `${path}.${key}`, message: `must be a #rrggbb colour, got ${describe(obj[key])}` });
}

function checkFlag(obj, key, path, errors) {
  if (hasOwn(obj, key) && typeof obj[key] !== 'boolean') errors.push({ path: `${path}.${key}`, message: `must be a boolean, got ${describe(obj[key])}` });
}

function checkChoice(obj, key, list, path, errors) {
  if (hasOwn(obj, key) && !list.includes(obj[key])) errors.push({ path: `${path}.${key}`, message: `must be one of ${list.join(', ')}, got ${describe(obj[key])}` });
}

function checkText(obj, key, max, path, errors) {
  if (hasOwn(obj, key) && (typeof obj[key] !== 'string' || obj[key].length < 1 || obj[key].length > max)) {
    errors.push({ path: `${path}.${key}`, message: `must be a string of 1 to ${max} characters, got ${describe(obj[key])}` });
  }
}

function checkNonNeg(obj, key, path, errors) {
  if (hasOwn(obj, key) && (!isFiniteNumber(obj[key]) || obj[key] < 0)) {
    errors.push({ path: `${path}.${key}`, message: `must be a number 0 or greater, got ${describe(obj[key])}` });
  }
}

function checkVec3(obj, key, path, errors, req = false) {
  if ((req || hasOwn(obj, key)) && !isVec3(obj[key])) {
    errors.push({ path: `${path}.${key}`, message: `must be an array of 3 finite numbers [x, y, z], got ${describe(obj[key])}` });
  }
}

// ---------------------------------------------------------------------------
// Release 1.1a: retro look, screens, moods

function validateRetro(retro, path, errors) {
  if (!checkObject(retro, ['lines', 'palette', 'dither', 'swaps'], path, 'retro', errors)) return;
  checkNumber(retro, 'lines', 64, 720, path, errors, true);
  checkNumber(retro, 'dither', 0, 32, path, errors);
  if (hasOwn(retro, 'palette') && retro.palette !== 'room') {
    const list = retro.palette;
    if (!Array.isArray(list) || list.length < 2 || list.length > LIMITS.paletteMax) {
      errors.push({ path: `${path}.palette`, message: `must be "room" or 2 to ${LIMITS.paletteMax} #rrggbb colours, got ${describe(list)}` });
    } else {
      list.forEach((colour, i) => { if (!isColor(colour)) errors.push({ path: `${path}.palette[${i}]`, message: `must be a #rrggbb colour, got ${describe(colour)}` }); });
    }
  }
  if (!hasOwn(retro, 'swaps')) return;
  const swaps = retro.swaps;
  const p = `${path}.swaps`;
  if (!isPlainObject(swaps)) {
    errors.push({ path: p, message: `must be an object {"#from": "#to"}, got ${describe(swaps)}` });
    return;
  }
  const froms = Object.keys(swaps);
  if (froms.length > LIMITS.swapsMax) errors.push({ path: p, message: `at most ${LIMITS.swapsMax} colour swaps are allowed, got ${froms.length}` });
  const seen = new Set();
  for (const from of froms) {
    if (!isColor(from)) errors.push({ path: `${p}.${from}`, message: 'the colour to replace must be written #rrggbb' });
    else if (seen.has(from.toLowerCase())) errors.push({ path: `${p}.${from}`, message: 'this colour is replaced twice' });
    else seen.add(from.toLowerCase());
    checkColour(swaps, from, p, errors);
  }
}

function validateScreen(comp, path, ctx, errors) {
  checkKeys(comp, ['show', 'asset', 'size', 'rate', 'pixelated', 'glow', 'face', 'loop', 'muted', 'sharp', 'effects', 'sheet'], path, 'screen', errors);
  if (!hasOwn(comp, 'show')) errors.push({ path: `${path}.show`, message: `is required (one of ${SCREEN_SHOWS.join(', ')})` });
  checkChoice(comp, 'show', SCREEN_SHOWS, path, errors);
  checkChoice(comp, 'face', SCREEN_FACES, path, errors);
  checkNumber(comp, 'rate', 1, 30, path, errors);
  checkNumber(comp, 'glow', 0, 10, path, errors);
  for (const key of ['pixelated', 'loop', 'muted', 'sharp']) checkFlag(comp, key, path, errors);
  if (hasOwn(comp, 'size')) {
    const size = comp.size;
    if (!Array.isArray(size) || size.length !== 2 || !size.every((n) => Number.isInteger(n) && n >= 1 && n <= 2048)) {
      errors.push({ path: `${path}.size`, message: `must be [width, height], whole numbers from 1 to 2048, got ${describe(size)}` });
    }
  }

  const kind = SCREEN_ASSET_KINDS[comp.show];
  if (hasOwn(comp, 'asset')) {
    const kinds = kind ? [kind] : Object.values(SCREEN_ASSET_KINDS);
    if (typeof comp.asset !== 'string' || !SLUG_RE.test(comp.asset)) {
      errors.push({ path: `${path}.asset`, message: `must be an asset id, got ${describe(comp.asset)}` });
    } else if (SCREEN_SHOWS.includes(comp.show) && !kinds.some((k) => ctx[k].has(comp.asset))) {
      errors.push({ path: `${path}.asset`, message: `unknown asset ${describe(comp.asset)}: a screen showing "${comp.show}" takes one from ${kinds.map((k) => `assets.${k}`).join(' or ')}` });
    }
  } else if (comp.show === 'picture' || comp.show === 'video') {
    errors.push({ path: `${path}.asset`, message: `is required to show a ${comp.show} (an id in assets.${kind})` });
  }

  if (hasOwn(comp, 'sheet')) {
    const s = comp.sheet;
    const sp = `${path}.sheet`;
    if (checkObject(s, ['cols', 'rows', 'frames', 'rate'], sp, 'sheet', errors)) {
      for (const k of ['cols', 'rows']) {
        if (!hasOwn(s, k)) errors.push({ path: `${sp}.${k}`, message: 'is required' });
        checkNumber(s, k, 1, 256, sp, errors, true);
      }
      const maxFrames = s.cols >= 1 && s.cols <= 256 && s.rows >= 1 && s.rows <= 256 ? Math.floor(s.cols * s.rows) : 65536;
      checkNumber(s, 'frames', 1, maxFrames, sp, errors, true);
      checkNumber(s, 'rate', 1, 60, sp, errors);
    }
  }

  if (!hasOwn(comp, 'effects')) return;
  const e = comp.effects;
  const p = `${path}.effects`;
  if (!checkObject(e, ['panel', 'seams', 'pixels', 'perPanel', 'dropout', 'band', 'glitch', 'changeSeconds', 'see', 'glass', 'rough', 'fade', 'dead'], p, 'effects', errors)) return;
  checkNumber(e, 'panel', 0.05, 10, p, errors);
  for (const key of ['seams', 'pixels', 'dropout', 'band']) checkNumber(e, key, 0, 1, p, errors);
  checkNumber(e, 'perPanel', 1, 64, p, errors, true);
  checkNumber(e, 'changeSeconds', 0, 10, p, errors);
  // A see-through wall: see 0 is opaque, glass is the reflection, rough the blur of it, fade the glitch in and out.
  for (const key of ['see', 'glass', 'rough']) checkNumber(e, key, 0, 1, p, errors);
  checkFlag(e, 'glitch', p, errors);
  checkFlag(e, 'fade', p, errors);
  if (hasOwn(e, 'dead')) {
    const dead = e.dead;
    if (!Array.isArray(dead) || dead.length > LIMITS.deadPanelsMax || !dead.every((d) => Array.isArray(d) && d.length === 2 && d.every(Number.isInteger))) {
      errors.push({ path: `${p}.dead`, message: `must be a list of at most ${LIMITS.deadPanelsMax} panels [column, row], got ${describe(dead)}` });
    }
  }
}

/** Whether the scene data has surroundings with this id. */
function environmentsOf(data) {
  return (id) => isPlainObject(data.assets) && isPlainObject(data.assets.environments) && hasOwn(data.assets.environments, id);
}

/** The moods and the start mood of a whole scene. */
function validateMoodsOfScene(data, errors) {
  const moods = hasOwn(data, 'moods') ? data.moods : {};
  const byId = new Map();
  if (Array.isArray(data.entities)) for (const entity of data.entities) if (isPlainObject(entity)) byId.set(entity.id, entity);
  validateMoods(moods, (id) => byId.get(id), errors, environmentsOf(data));
  const start = data.settings?.mood;
  if (start !== undefined && !(typeof start === 'string' && isPlainObject(moods) && hasOwn(moods, start))) {
    errors.push({ path: 'settings.mood', message: `unknown mood ${describe(start)}` });
  }
}

/** `entityOf` returns the object with an id, or undefined; `hasEnvironment` whether there are such surroundings. */
export function validateMoods(moods, entityOf, errors, hasEnvironment) {
  if (!isPlainObject(moods)) {
    errors.push({ path: 'moods', message: `must be an object mapping mood ids to {name, ...}, got ${describe(moods)}` });
    return;
  }
  const ids = Object.keys(moods);
  if (ids.length > LIMITS.moodsMax) errors.push({ path: 'moods', message: `at most ${LIMITS.moodsMax} moods are allowed, got ${ids.length}` });
  for (const id of ids) {
    const mood = moods[id];
    const p = `moods.${id}`;
    if (!SLUG_RE.test(id)) errors.push({ path: p, message: `mood id "${id}" must match ${SLUG_RE} (letters, digits, _, . and -)` });
    if (!checkObject(mood, ['name', 'like', 'seconds', 'settings', 'entities'], p, 'mood', errors)) continue;
    if (!hasOwn(mood, 'name')) errors.push({ path: `${p}.name`, message: 'is required' });
    checkText(mood, 'name', LIMITS.moodNameMax, p, errors);
    checkNumber(mood, 'seconds', 0, 10, p, errors);
    if (hasOwn(mood, 'like')) {
      const base = typeof mood.like === 'string' && hasOwn(moods, mood.like) ? moods[mood.like] : null;
      if (!base) errors.push({ path: `${p}.like`, message: `unknown mood ${describe(mood.like)}` });
      else if (mood.like === id) errors.push({ path: `${p}.like`, message: 'a mood cannot be like itself' });
      else if (hasOwn(base, 'like')) errors.push({ path: `${p}.like`, message: `"${mood.like}" is itself like another mood; "like" goes one step only` });
    }
    if (hasOwn(mood, 'settings')) validateSettings(mood.settings, `${p}.settings`, errors, true, hasEnvironment);
    if (!hasOwn(mood, 'entities')) continue;
    if (!isPlainObject(mood.entities)) {
      errors.push({ path: `${p}.entities`, message: `must be an object mapping object ids to what changes, got ${describe(mood.entities)}` });
      continue;
    }
    for (const entityId of Object.keys(mood.entities)) {
      const change = mood.entities[entityId];
      const at = `${p}.entities.${entityId}`;
      const entity = entityOf(entityId);
      if (!entity) errors.push({ path: at, message: `entity ${describe(entityId)} does not exist` });
      if (!checkObject(change, ['visible', 'color', 'emissive', 'light', 'position', 'screen'], at, 'mood object', errors)) continue;
      checkFlag(change, 'visible', at, errors);
      checkColour(change, 'color', at, errors);
      checkColour(change, 'emissive', at, errors);
      checkVec3(change, 'position', at, errors);
      // A screen override: how glassy a see-through screen is in this mood (its effects.glass).
      if (hasOwn(change, 'screen') && checkObject(change.screen, ['glass'], `${at}.screen`, 'mood screen', errors)) {
        checkNumber(change.screen, 'glass', 0, 1, `${at}.screen`, errors);
      }
      if (hasOwn(change, 'light') && checkObject(change.light, ['color', 'intensity', 'ground'], `${at}.light`, 'mood light', errors)) {
        checkColour(change.light, 'color', `${at}.light`, errors);
        checkColour(change.light, 'ground', `${at}.light`, errors);
        checkNonNeg(change.light, 'intensity', `${at}.light`, errors);
      }
      if (entity) checkMoodFits(change, entity, at, errors);
    }
  }
}

/** A mood may change only what the object has. */
function checkMoodFits(change, entity, at, errors) {
  const components = isPlainObject(entity.components) ? entity.components : {};
  for (const [key, needs] of [['color', 'mesh'], ['emissive', 'mesh'], ['light', 'light'], ['screen', 'screen']]) {
    if (hasOwn(change, key) && !hasOwn(components, needs)) errors.push({ path: `${at}.${key}`, message: `the object has no "${needs}" component` });
  }
  // The glass of a screen lives in its effects; a screen with no effects has none to change.
  if (hasOwn(change, 'screen') && isPlainObject(components.screen) && !hasOwn(components.screen, 'effects')) {
    errors.push({ path: `${at}.screen`, message: 'needs effects on the screen (the screen has none to change)' });
  }
  if (hasOwn(change, 'light') && hasOwn(change.light, 'ground') && isPlainObject(components.light) && components.light.type !== 'hemisphere') {
    errors.push({ path: `${at}.light.ground`, message: 'is only valid for hemisphere lights' });
  }
}

export function validateScripts(scripts, errors) {
  if (!isPlainObject(scripts)) {
    errors.push({ path: 'scripts', message: `must be an object mapping script ids to {name?, source, graph?}, got ${describe(scripts)}` });
    return;
  }
  for (const id of Object.keys(scripts)) {
    const p = `scripts.${id}`;
    if (!SLUG_RE.test(id)) errors.push({ path: p, message: `script id "${id}" must match ${SLUG_RE} (letters, digits, _, . and -)` });
    const def = scripts[id];
    if (!isPlainObject(def)) {
      errors.push({ path: p, message: `must be an object {name?, source, graph?}, got ${describe(def)}` });
      continue;
    }
    checkKeys(def, ['name', 'source', 'graph', 'folder', 'settings'], p, 'script', errors);
    if (hasOwn(def, 'folder')) checkFolder(def.folder, `${p}.folder`, errors);
    if (!hasOwn(def, 'source')) errors.push({ path: `${p}.source`, message: 'is required (JavaScript source text)' });
    else if (typeof def.source !== 'string') errors.push({ path: `${p}.source`, message: `must be a string, got ${describe(def.source)}` });
    checkText(def, 'name', LIMITS.scriptNameMax, p, errors);
    if (hasOwn(def, 'graph')) validateBlocks(def.source, def.graph, p, errors);
    if (hasOwn(def, 'settings')) validateSettingDefs(def.settings, `${p}.settings`, errors);
  }
}

// ---------------------------------------------------------------------------
// Release 1.2: script settings (exposed fields). A script in the library may
// define named fields in "settings". An attached script may override them in
// "values"; only overrides are stored, the rest come from the defaults.

export const SETTING_TYPES = Object.freeze(['number', 'boolean', 'text', 'color']);
export const SETTINGS_MAX = 24;
export const SETTING_NAME_RE = /^[A-Za-z_][A-Za-z0-9_]{0,39}$/;
// Names that JavaScript objects already use; a field with one of them would reach the prototype.
export const RESERVED_SETTING_NAMES = Object.freeze(['__proto__', 'constructor', 'prototype']);
export const SETTING_TEXT_MAX = 200;
const SETTING_KEYS = ['type', 'default', 'label', 'min', 'max'];
const SETTING_LABEL_MAX = 60;

/** Why a value does not fit a field definition, or null when it fits. */
export function settingProblem(def, value) {
  if (def.type === 'number') {
    if (!isFiniteNumber(value)) return `must be a number, got ${describe(value)}`;
    if (hasOwn(def, 'min') && value < def.min) return `must be at least ${def.min}, got ${value}`;
    if (hasOwn(def, 'max') && value > def.max) return `must be at most ${def.max}, got ${value}`;
    return null;
  }
  if (def.type === 'boolean') return typeof value === 'boolean' ? null : `must be true or false, got ${describe(value)}`;
  if (def.type === 'text') {
    return typeof value === 'string' && value.length <= SETTING_TEXT_MAX ? null : `must be text of at most ${SETTING_TEXT_MAX} characters, got ${describe(value)}`;
  }
  if (def.type === 'color') return isColor(value) ? null : `must be a #rrggbb colour, got ${describe(value)}`;
  return `has an unknown type ${describe(def.type)}`;
}

/** The checks for one field definition: its type, its range, its label and its default. */
export function validateSettingDef(name, def, path, errors) {
  if (!SETTING_NAME_RE.test(name)) {
    errors.push({ path, message: `field name must be letters, digits or _ (not starting with a digit, up to 40 characters), got ${describe(name)}` });
  } else if (RESERVED_SETTING_NAMES.includes(name)) {
    errors.push({ path, message: `field name "${name}" is reserved, choose another name` });
  }
  if (!isPlainObject(def)) {
    errors.push({ path, message: `must be an object {type, default, label?, min?, max?}, got ${describe(def)}` });
    return;
  }
  checkKeys(def, SETTING_KEYS, path, 'setting', errors);
  if (!SETTING_TYPES.includes(def.type)) {
    errors.push({ path: `${path}.type`, message: `must be one of ${SETTING_TYPES.join(', ')}, got ${describe(def.type)}` });
    return;
  }
  if (hasOwn(def, 'label') && (typeof def.label !== 'string' || def.label.length < 1 || def.label.length > SETTING_LABEL_MAX)) {
    errors.push({ path: `${path}.label`, message: `must be a string of 1 to ${SETTING_LABEL_MAX} characters, got ${describe(def.label)}` });
  }
  const before = errors.length;
  for (const key of ['min', 'max']) {
    if (!hasOwn(def, key)) continue;
    if (def.type !== 'number') errors.push({ path: `${path}.${key}`, message: `is only for number fields, not ${def.type} fields` });
    else if (!isFiniteNumber(def[key])) errors.push({ path: `${path}.${key}`, message: `must be a finite number, got ${describe(def[key])}` });
  }
  if (def.type === 'number' && hasOwn(def, 'min') && hasOwn(def, 'max') && isFiniteNumber(def.min) && isFiniteNumber(def.max) && def.min > def.max) {
    errors.push({ path: `${path}.max`, message: `must be at least min (${def.min}), got ${def.max}` });
  }
  if (!hasOwn(def, 'default')) errors.push({ path: `${path}.default`, message: `is required (the value the field starts with, a ${def.type})` });
  else if (errors.length === before) {
    const problem = settingProblem(def, def.default);
    if (problem) errors.push({ path: `${path}.default`, message: problem });
  }
}

/** The settings of one library script: a map of field name to definition. */
export function validateSettingDefs(settings, path, errors) {
  if (!isPlainObject(settings)) {
    errors.push({ path, message: `must be an object mapping field names to {type, default, ...}, got ${describe(settings)}` });
    return;
  }
  const names = Object.keys(settings);
  if (names.length > SETTINGS_MAX) errors.push({ path, message: `holds at most ${SETTINGS_MAX} fields, got ${names.length}` });
  for (const name of names) validateSettingDef(name, settings[name], `${path}.${name}`, errors);
}

/** The overrides on one attached script. `defs` is that script's settings. */
function validateSettingValues(values, defs, path, errors) {
  if (!isPlainObject(values)) {
    errors.push({ path, message: `must be an object of field values, got ${describe(values)}` });
    return;
  }
  for (const name of Object.keys(values)) {
    const def = hasOwn(defs, name) ? defs[name] : null;
    if (!isPlainObject(def)) {
      errors.push({ path: `${path}.${name}`, message: `the script has no field "${name}" (define it in the script's "settings" first)` });
      continue;
    }
    const problem = settingProblem(def, values[name]);
    if (problem) errors.push({ path: `${path}.${name}`, message: problem });
  }
}

/** What a script uses on one object: each field's override, or its default. Reads only. */
export function effectiveSettings(scripts, src, values) {
  const defs = isPlainObject(scripts?.[src]?.settings) ? scripts[src].settings : {};
  const out = {};
  for (const name of Object.keys(defs)) out[name] = values && hasOwn(values, name) ? values[name] : defs[name].default;
  return out;
}

/** The checks for a script that has blocks: their shape, and how long the text built from them is. */
export function validateBlocks(source, graph, path, errors) {
  if (typeof source === 'string' && source.length > LIMITS.graphSourceMax) {
    errors.push({ path: `${path}.source`, message: `a script made of blocks holds at most ${LIMITS.graphSourceMax} characters of text, got ${source.length}` });
  }
  for (const error of validateGraph(graph, `${path}.graph`)) errors.push(error);
}

/** Saved camera views. `references` is the set of ids in assets.references. */
export function validateBookmarks(list, references, errors) {
  if (!Array.isArray(list)) {
    errors.push({ path: 'bookmarks', message: `must be an array of views {name, position, target, fov, reference?}, got ${describe(list)}` });
    return;
  }
  if (list.length > LIMITS.bookmarksMax) errors.push({ path: 'bookmarks', message: `at most ${LIMITS.bookmarksMax} views are allowed, got ${list.length}` });
  const names = new Set();
  for (let i = 0; i < list.length; i++) {
    const view = list[i];
    const path = `bookmarks[${i}]`;
    if (!isPlainObject(view)) {
      errors.push({ path, message: `must be an object {name, position, target, fov, reference?}, got ${describe(view)}` });
      continue;
    }
    checkKeys(view, ['name', 'position', 'target', 'fov', 'reference'], path, 'view', errors);
    if (typeof view.name !== 'string' || view.name.length < 1 || view.name.length > LIMITS.bookmarkNameMax) {
      errors.push({ path: `${path}.name`, message: `must be a string of 1 to ${LIMITS.bookmarkNameMax} characters, got ${describe(view.name)}` });
    } else if (names.has(view.name)) {
      errors.push({ path: `${path}.name`, message: `another view is already called ${describe(view.name)}` });
    } else {
      names.add(view.name);
    }
    for (const key of ['position', 'target']) checkVec3(view, key, path, errors, true);
    if (isVec3(view.position) && isVec3(view.target) && view.position.every((n, axis) => n === view.target[axis])) {
      errors.push({ path: `${path}.target`, message: 'must differ from position, or the view has no direction' });
    }
    if (!isFiniteNumber(view.fov) || view.fov < 1 || view.fov > 179) errors.push({ path: `${path}.fov`, message: `must be a number from 1 to 179, got ${describe(view.fov)}` });
    if (hasOwn(view, 'reference')) {
      if (typeof view.reference !== 'string' || !SLUG_RE.test(view.reference)) {
        errors.push({ path: `${path}.reference`, message: `must be a reference picture id, got ${describe(view.reference)}` });
      } else if (!references.has(view.reference)) {
        errors.push({ path: `${path}.reference`, message: `unknown reference picture ${describe(view.reference)} (add it to assets.references first)` });
      }
    }
  }
}

const EMPTY_SET = new Set();

function refSet(map) {
  if (!isPlainObject(map)) return EMPTY_SET;
  let set = null;
  for (const id in map) {
    if (!hasOwn(map, id)) continue;
    if (set === null) set = new Set();
    set.add(id);
  }
  return set ?? EMPTY_SET;
}

function makeRefContext(data) {
  const assets = isPlainObject(data.assets) ? data.assets : null;
  return {
    // Script id to its settings (fields), for checking the overrides on objects.
    scriptSettings: isPlainObject(data.scripts) ? data.scripts : {},
    models: assets ? refSet(assets.models) : EMPTY_SET,
    textures: assets ? refSet(assets.textures) : EMPTY_SET,
    audio: assets ? refSet(assets.audio) : EMPTY_SET,
    references: assets ? refSet(assets.references) : EMPTY_SET,
    videos: assets ? refSet(assets.videos) : EMPTY_SET,
    environments: assets ? refSet(assets.environments) : EMPTY_SET,
    stories: assets ? refSet(assets.stories) : EMPTY_SET,
    hasStory: isPlainObject(data.story),
    scripts: refSet(data.scripts),
    prefabs: isPlainObject(data.prefabs) ? data.prefabs : {},
  };
}

function validateEntityCore(entity, path, ctx, errors) {
  if (!isPlainObject(entity)) {
    errors.push({ path, message: `must be an object, got ${describe(entity)}` });
    return;
  }
  checkKeys(entity, ['id', 'name', 'tags', 'parent', 'transform', 'components', 'prefab'], path, 'entity', errors);
  const at = (key) => joinPath(path, key);

  if (!hasOwn(entity, 'id')) errors.push({ path: at('id'), message: 'is required' });
  else if (typeof entity.id !== 'string' || !ENTITY_ID_RE.test(entity.id)) {
    errors.push({ path: at('id'), message: `must match ${ENTITY_ID_RE} (letters, digits, _ and -, starting with a letter or _), got ${describe(entity.id)}` });
  }

  checkText(entity, 'name', LIMITS.nameMax, path, errors);

  if (hasOwn(entity, 'tags')) {
    const tags = entity.tags;
    if (!Array.isArray(tags)) errors.push({ path: at('tags'), message: `must be an array of strings, got ${describe(tags)}` });
    else {
      if (tags.length > LIMITS.tagsMax) errors.push({ path: at('tags'), message: `at most ${LIMITS.tagsMax} tags are allowed, got ${tags.length}` });
      const seen = new Set();
      for (let i = 0; i < tags.length; i++) {
        const tag = tags[i];
        if (typeof tag !== 'string' || tag.length < 1 || tag.length > LIMITS.tagMax) {
          errors.push({ path: at(`tags[${i}]`), message: `must be a string of 1 to ${LIMITS.tagMax} characters, got ${describe(tag)}` });
        } else if (seen.has(tag)) {
          errors.push({ path: at(`tags[${i}]`), message: `duplicate tag ${describe(tag)}` });
        } else {
          seen.add(tag);
        }
      }
    }
  }

  if (hasOwn(entity, 'parent') && entity.parent !== null) {
    if (typeof entity.parent !== 'string' || !ENTITY_ID_RE.test(entity.parent)) {
      errors.push({ path: at('parent'), message: `must be an entity id or null, got ${describe(entity.parent)}` });
    }
  }

  if (hasOwn(entity, 'prefab')) validatePrefabMeta(entity.prefab, path, ctx, errors);

  if (hasOwn(entity, 'transform')) {
    const t = entity.transform;
    const p = at('transform');
    if (!isPlainObject(t)) errors.push({ path: p, message: `must be an object with position, rotation and scale, got ${describe(t)}` });
    else {
      checkKeys(t, ['position', 'rotation', 'scale'], p, 'transform', errors);
      for (const key of ['position', 'rotation', 'scale']) checkVec3(t, key, p, errors);
    }
  }

  if (!hasOwn(entity, 'components')) return;
  const comps = entity.components;
  const cp = at('components');
  if (!isPlainObject(comps)) {
    errors.push({ path: cp, message: `must be an object, got ${describe(comps)}` });
    return;
  }
  checkKeys(comps, COMPONENT_NAMES, cp, 'component', errors);
  for (const name of COMPONENT_NAMES) {
    if (hasOwn(comps, name)) validateComponent(name, comps[name], `${cp}.${name}`, ctx, errors);
  }

  // Semantic rules across components on the same entity.
  if (hasOwn(comps, 'screen') && !hasOwn(comps, 'mesh')) {
    errors.push({ path: `${cp}.screen`, message: 'needs a "mesh" component on the same entity' });
  }
  if (hasOwn(comps, 'material') && !hasOwn(comps, 'mesh')) {
    errors.push({ path: `${cp}.material`, message: 'needs a "mesh" component on the same entity' });
  }
  if (hasOwn(comps, 'collider') && isPlainObject(comps.collider)) {
    const shape = comps.collider.shape;
    if ((shape === 'hull' || shape === 'trimesh') && !hasOwn(comps, 'mesh')) {
      errors.push({ path: `${cp}.collider`, message: `a "${shape}" collider needs a "mesh" component on the same entity (the shape is built from its geometry)` });
    }
    if (shape === 'trimesh' && hasOwn(comps, 'rigidbody') && isPlainObject(comps.rigidbody) && typeof comps.rigidbody.type === 'string' && comps.rigidbody.type !== 'static') {
      errors.push({ path: `${cp}.collider.shape`, message: `"trimesh" colliders are static only; use "hull" for a ${comps.rigidbody.type} body or set the rigidbody type to "static"` });
    }
  }
}

function validateComponent(name, comp, path, ctx, errors) {
  if (!isPlainObject(comp)) {
    errors.push({ path, message: `must be an object, got ${describe(comp)}` });
    return;
  }
  switch (name) {
    case 'mesh': return validateMesh(comp, path, ctx, errors);
    case 'material': return validateMaterial(comp, path, ctx, errors);
    case 'light': return validateLight(comp, path, errors);
    case 'script': return validateScript(comp, path, ctx, errors);
    case 'collider': return validateCollider(comp, path, errors);
    case 'rigidbody': return validateRigidbody(comp, path, errors);
    case 'audio': return validateAudio(comp, path, ctx, errors);
    case 'animator': return validateAnimator(comp, path, errors);
    case 'screen': return validateScreen(comp, path, ctx, errors);
    case 'reflection': return validateReflection(comp, path, errors);
    case 'blockout': return validateBlockoutComponent(comp, path, errors);
    case 'panel': return validatePanel(comp, path, errors);
    case 'particles': return validateParticles(comp, path, errors);
    case 'story': return validateStoryComponent(comp, path, errors, ctx);
    default: return undefined;
  }
}

function validateMesh(comp, path, ctx, errors) {
  checkKeys(comp, ['primitive', 'model', 'castShadow', 'receiveShadow'], path, 'mesh', errors);
  const hasPrimitive = hasOwn(comp, 'primitive');
  const hasModel = hasOwn(comp, 'model');
  if (hasPrimitive && hasModel) {
    errors.push({ path, message: 'specify either "primitive" or "model", not both' });
  } else if (!hasPrimitive && !hasModel) {
    errors.push({ path, message: `needs "primitive" (one of ${PRIMITIVES.join(', ')}) or "model" (an asset id from assets.models)` });
  }
  if (hasPrimitive && !PRIMITIVES.includes(comp.primitive)) {
    errors.push({ path: `${path}.primitive`, message: `must be one of ${PRIMITIVES.join(', ')}, got ${describe(comp.primitive)}` });
  }
  if (hasModel) {
    if (typeof comp.model !== 'string' || !SLUG_RE.test(comp.model)) {
      errors.push({ path: `${path}.model`, message: `must be a model asset id (letters, digits, _, . and -), got ${describe(comp.model)}` });
    } else if (!ctx.models.has(comp.model)) {
      errors.push({ path: `${path}.model`, message: `unknown model asset ${describe(comp.model)} (add it to assets.models first)` });
    }
  }
  for (const key of ['castShadow', 'receiveShadow']) checkFlag(comp, key, path, errors);
}

const BASE_MATERIAL_KEYS = Object.freeze(['color', 'roughness', 'metalness', 'texture', 'opacity', 'emissive', 'absorb', 'transmit', 'scatter', 'acoustic']);
let cachedMaterialLookKeys = null;
let cachedMaterialKeys = null;
let cachedMaterialKeysSet = null;

function materialAllowedKeys() {
  const lookKeys = materialLookKeys();
  if (lookKeys !== cachedMaterialLookKeys) {
    cachedMaterialLookKeys = lookKeys;
    cachedMaterialKeys = [...BASE_MATERIAL_KEYS, ...lookKeys];
    cachedMaterialKeysSet = new Set(cachedMaterialKeys);
  }
  return cachedMaterialKeys;
}

function validateMaterial(comp, path, ctx, errors) {
  const allowed = materialAllowedKeys();
  for (const key in comp) {
    if (hasOwn(comp, key) && !cachedMaterialKeysSet.has(key)) {
      errors.push({ path: joinPath(path, key), message: `unknown material property "${key}" (allowed: ${showKeys(allowed)})` });
    }
  }
  for (const key of ['color', 'emissive']) checkColour(comp, key, path, errors);
  for (const key of ['roughness', 'metalness', 'opacity', 'absorb', 'transmit', 'scatter']) checkNumber(comp, key, 0, 1, path, errors);
  checkChoice(comp, 'acoustic', ACOUSTIC_SURFACES, path, errors);
  if (hasOwn(comp, 'texture') && comp.texture !== null) {
    if (typeof comp.texture !== 'string' || !SLUG_RE.test(comp.texture)) {
      errors.push({ path: `${path}.texture`, message: `must be a texture asset id or null, got ${describe(comp.texture)}` });
    } else if (!ctx.textures.has(comp.texture)) {
      errors.push({ path: `${path}.texture`, message: `unknown texture asset ${describe(comp.texture)} (add it to assets.textures first)` });
    }
  }
  validateMaterialLook(comp, path, ctx.textures, errors);
}

function validateParticles(comp, path, errors) {
  checkKeys(comp, ['effect', 'amount', 'size', 'speed', 'color', 'playOnStart'], path, 'particles', errors);
  if (!hasOwn(comp, 'effect')) errors.push({ path: `${path}.effect`, message: `is required (one of ${PARTICLE_EFFECTS.join(', ')})` });
  else checkChoice(comp, 'effect', PARTICLE_EFFECTS, path, errors);
  for (const [key, [min, max]] of Object.entries(PARTICLE_RANGES)) checkNumber(comp, key, min, max, path, errors);
  checkColour(comp, 'color', path, errors);
  checkFlag(comp, 'playOnStart', path, errors);
}

function validateLight(comp, path, errors) {
  checkKeys(comp, ['type', 'color', 'intensity', 'distance', 'angle', 'penumbra', 'castShadow', 'ground', 'decay'], path, 'light', errors);
  if (!hasOwn(comp, 'type')) errors.push({ path: `${path}.type`, message: `is required (one of ${LIGHT_TYPES.join(', ')})` });
  else checkChoice(comp, 'type', LIGHT_TYPES, path, errors);
  checkColour(comp, 'color', path, errors);
  checkNonNeg(comp, 'intensity', path, errors);
  checkFlag(comp, 'castShadow', path, errors);
  const hasRange = comp.type === 'point' || comp.type === 'spot';
  if (hasOwn(comp, 'distance')) {
    if (!hasRange) errors.push({ path: `${path}.distance`, message: 'is only valid for point and spot lights' });
    else checkNonNeg(comp, 'distance', path, errors);
  }
  if (hasOwn(comp, 'angle')) {
    if (comp.type !== 'spot') errors.push({ path: `${path}.angle`, message: 'is only valid for spot lights' });
    else if (!isFiniteNumber(comp.angle) || comp.angle <= 0 || comp.angle >= 90) errors.push({ path: `${path}.angle`, message: `must be a number greater than 0 and less than 90, got ${describe(comp.angle)}` });
  }
  if (hasOwn(comp, 'penumbra')) {
    if (comp.type !== 'spot') errors.push({ path: `${path}.penumbra`, message: 'is only valid for spot lights' });
    else if (!isFiniteNumber(comp.penumbra) || comp.penumbra < 0 || comp.penumbra > 1) errors.push({ path: `${path}.penumbra`, message: `must be a number from 0 to 1, got ${describe(comp.penumbra)}` });
  }
  if ((comp.type === 'ambient' || comp.type === 'hemisphere') && comp.castShadow === true) errors.push({ path: `${path}.castShadow`, message: `${comp.type} lights cannot cast shadows` });
  if (hasOwn(comp, 'ground')) {
    if (comp.type !== 'hemisphere') errors.push({ path: `${path}.ground`, message: 'is only valid for hemisphere lights' });
    else checkColour(comp, 'ground', path, errors);
  }
  if (hasOwn(comp, 'decay')) {
    if (!hasRange) errors.push({ path: `${path}.decay`, message: 'is only valid for point and spot lights' });
    else checkNumber(comp, 'decay', 0, 4, path, errors);
  }
}

// One object holds a first script and, in "more", any further ones. They run in that order.
function validateScript(comp, path, ctx, errors) {
  checkKeys(comp, ['src', 'enabled', 'more', 'values'], path, 'script', errors);
  validateScriptRef(comp, path, ctx, errors);
  if (!hasOwn(comp, 'more')) return;
  if (!Array.isArray(comp.more)) {
    errors.push({ path: `${path}.more`, message: `must be an array of {src, enabled}, got ${describe(comp.more)}` });
    return;
  }
  if (comp.more.length > LIMITS.moreScriptsMax) errors.push({ path: `${path}.more`, message: `holds at most ${LIMITS.moreScriptsMax} scripts, got ${comp.more.length}` });
  const seen = new Set([comp.src]);
  comp.more.forEach((ref, i) => {
    const p = `${path}.more[${i}]`;
    if (!isPlainObject(ref)) {
      errors.push({ path: p, message: `must be an object {src, enabled}, got ${describe(ref)}` });
      return;
    }
    checkKeys(ref, ['src', 'enabled', 'values'], p, 'script', errors);
    validateScriptRef(ref, p, ctx, errors);
    if (typeof ref.src === 'string' && seen.has(ref.src)) errors.push({ path: `${p}.src`, message: `script ${describe(ref.src)} is already on this object` });
    seen.add(ref.src);
  });
}

function validateScriptRef(comp, path, ctx, errors) {
  if (!hasOwn(comp, 'src')) errors.push({ path: `${path}.src`, message: 'is required (a script id from the scripts library)' });
  else if (typeof comp.src !== 'string' || !SLUG_RE.test(comp.src)) errors.push({ path: `${path}.src`, message: `must be a script id (letters, digits, _, . and -), got ${describe(comp.src)}` });
  else if (!ctx.scripts.has(comp.src)) errors.push({ path: `${path}.src`, message: `unknown script ${describe(comp.src)} (add it to the scene's "scripts" library first)` });
  checkFlag(comp, 'enabled', path, errors);
  if (hasOwn(comp, 'values') && ctx.scripts.has(comp.src)) {
    const def = ctx.scriptSettings[comp.src];
    validateSettingValues(comp.values, isPlainObject(def?.settings) ? def.settings : {}, `${path}.values`, errors);
  }
}

function validateBlockoutComponent(comp, path, errors) {
  checkKeys(comp, ['width', 'height', 'depth', 'holes', 'repeat'], path, 'blockout', errors);
  for (const e of validateBlockout(comp)) {
    errors.push({ path: e.path ? `${path}.${e.path}` : path, message: e.message });
  }
}

function validateCollider(comp, path, errors) {
  checkKeys(comp, ['shape', 'size', 'radius', 'height', 'offset', 'isTrigger'], path, 'collider', errors);
  const shape = comp.shape;
  if (!hasOwn(comp, 'shape')) errors.push({ path: `${path}.shape`, message: `is required (one of ${COLLIDER_SHAPES.join(', ')})` });
  else checkChoice(comp, 'shape', COLLIDER_SHAPES, path, errors);
  checkVec3(comp, 'offset', path, errors);
  checkFlag(comp, 'isTrigger', path, errors);

  const hasSize = hasOwn(comp, 'size');
  const hasRadius = hasOwn(comp, 'radius');
  const hasHeight = hasOwn(comp, 'height');
  if (hasSize) {
    if (shape !== 'box') errors.push({ path: `${path}.size`, message: 'is only valid for box colliders' });
    else if (!isVec3(comp.size) || comp.size[0] <= 0 || comp.size[1] <= 0 || comp.size[2] <= 0) {
      errors.push({ path: `${path}.size`, message: `must be an array of 3 numbers greater than 0 [x, y, z], got ${describe(comp.size)}` });
    }
  }
  if (hasRadius) {
    if (!['sphere', 'capsule', 'cylinder'].includes(shape)) errors.push({ path: `${path}.radius`, message: 'is only valid for sphere, capsule and cylinder colliders' });
    else if (!isFiniteNumber(comp.radius) || comp.radius <= 0) errors.push({ path: `${path}.radius`, message: `must be a number greater than 0, got ${describe(comp.radius)}` });
  }
  if (hasHeight) {
    if (!['capsule', 'cylinder'].includes(shape)) errors.push({ path: `${path}.height`, message: 'is only valid for capsule and cylinder colliders' });
    else if (!isFiniteNumber(comp.height) || comp.height <= 0) errors.push({ path: `${path}.height`, message: `must be a number greater than 0, got ${describe(comp.height)}` });
  }
}

function validateRigidbody(comp, path, errors) {
  checkKeys(comp, ['type', 'mass', 'friction', 'restitution', 'linearDamping', 'angularDamping', 'gravityScale', 'layer', 'mask', 'character'], path, 'rigidbody', errors);
  if (!hasOwn(comp, 'type')) errors.push({ path: `${path}.type`, message: `is required (one of ${RIGIDBODY_TYPES.join(', ')})` });
  else checkChoice(comp, 'type', RIGIDBODY_TYPES, path, errors);
  if (hasOwn(comp, 'mass') && (!isFiniteNumber(comp.mass) || comp.mass <= 0)) errors.push({ path: `${path}.mass`, message: `must be a number greater than 0, got ${describe(comp.mass)}` });
  checkNonNeg(comp, 'friction', path, errors);
  checkNumber(comp, 'restitution', 0, 1, path, errors);
  for (const key of ['linearDamping', 'angularDamping']) checkNonNeg(comp, key, path, errors);
  if (hasOwn(comp, 'gravityScale') && !isFiniteNumber(comp.gravityScale)) errors.push({ path: `${path}.gravityScale`, message: `must be a finite number, got ${describe(comp.gravityScale)}` });
  if (hasOwn(comp, 'layer') && (!Number.isInteger(comp.layer) || comp.layer < 0 || comp.layer > 15)) errors.push({ path: `${path}.layer`, message: `must be an integer from 0 to 15, got ${describe(comp.layer)}` });
  if (hasOwn(comp, 'mask') && (!Number.isInteger(comp.mask) || comp.mask < 0 || comp.mask > 65535)) errors.push({ path: `${path}.mask`, message: `must be an integer from 0 to 65535, got ${describe(comp.mask)}` });
  checkFlag(comp, 'character', path, errors);
  if (comp.character === true && (!hasOwn(comp, 'type') || comp.type !== 'kinematic')) errors.push({ path: `${path}.character`, message: 'character is only allowed when type is "kinematic"' });
}

function validateAudio(comp, path, ctx, errors) {
  checkKeys(comp, ['sound', 'volume', 'loop', 'playOnStart', 'spatial', 'pan', 'panningModel', 'distanceModel', 'refDistance', 'maxDistance', 'rolloff', 'playbackRate', 'detune', 'effects', 'rays'], path, 'audio', errors);
  if (hasOwn(comp, 'sound') && comp.sound !== null) {
    if (typeof comp.sound !== 'string' || !SLUG_RE.test(comp.sound)) errors.push({ path: `${path}.sound`, message: `must be an audio asset id or null, got ${describe(comp.sound)}` });
    else if (!ctx.audio.has(comp.sound)) errors.push({ path: `${path}.sound`, message: `unknown audio asset ${describe(comp.sound)} (add it to assets.audio first)` });
  }
  checkNumber(comp, 'volume', 0, 1, path, errors);
  for (const key of ['loop', 'playOnStart', 'spatial', 'rays']) checkFlag(comp, key, path, errors);
  checkNumber(comp, 'pan', -1, 1, path, errors);
  checkChoice(comp, 'panningModel', AUDIO_PANNING_MODELS, path, errors);
  checkChoice(comp, 'distanceModel', AUDIO_DISTANCE_MODELS, path, errors);
  checkNumber(comp, 'refDistance', 0.01, 1000, path, errors);
  checkNumber(comp, 'maxDistance', 1, 100000, path, errors);
  checkNumber(comp, 'rolloff', 0, 100, path, errors);
  checkNumber(comp, 'playbackRate', 0.25, 4, path, errors);
  checkNumber(comp, 'detune', -2400, 2400, path, errors);
  if (hasOwn(comp, 'effects')) validateAudioEffects(comp.effects, `${path}.effects`, errors);
}

/** The optional effects of a sound: filter, echo, reverb (docs/design/audio-dsp.md, section 3). */
function validateAudioEffects(effects, path, errors) {
  if (!checkObject(effects, ['filter', 'echo', 'reverb'], path, 'audio effects', errors)) return;
  const p = (name) => `${path}.${name}`;
  if (hasOwn(effects, 'filter') && checkObject(effects.filter, ['type', 'frequency', 'q', 'gain'], p('filter'), 'filter', errors)) {
    checkChoice(effects.filter, 'type', AUDIO_FILTER_TYPES, p('filter'), errors);
    checkNumber(effects.filter, 'frequency', 20, 20000, p('filter'), errors);
    checkNumber(effects.filter, 'q', 0.0001, FILTER_Q_MAX, p('filter'), errors);
    checkNumber(effects.filter, 'gain', -40, 40, p('filter'), errors);
  }
  if (hasOwn(effects, 'echo') && checkObject(effects.echo, ['delay', 'feedback', 'mix'], p('echo'), 'echo', errors)) {
    checkNumber(effects.echo, 'delay', 0.001, 5, p('echo'), errors);
    checkNumber(effects.echo, 'feedback', 0, 0.95, p('echo'), errors);
    checkNumber(effects.echo, 'mix', 0, 1, p('echo'), errors);
  }
  if (hasOwn(effects, 'reverb') && checkObject(effects.reverb, ['mix', 'seconds', 'decay'], p('reverb'), 'reverb', errors)) {
    checkNumber(effects.reverb, 'mix', 0, 1, p('reverb'), errors);
    checkNumber(effects.reverb, 'seconds', 0.1, 10, p('reverb'), errors);
    checkNumber(effects.reverb, 'decay', 0.1, 10, p('reverb'), errors);
  }
}

function validateAnimator(comp, path, errors) {
  checkKeys(comp, ['clips', 'defaultClip', 'loop', 'speed', 'autoplay'], path, 'animator', errors);
  const names = new Set();
  if (hasOwn(comp, 'clips')) {
    if (!Array.isArray(comp.clips)) errors.push({ path: `${path}.clips`, message: `must be an array of clips {name, duration, tracks}, got ${describe(comp.clips)}` });
    else {
      for (let i = 0; i < comp.clips.length; i++) {
        const clip = comp.clips[i];
        const p = `${path}.clips[${i}]`;
        if (!isPlainObject(clip)) { errors.push({ path: p, message: `must be an object {name, duration?, tracks?}, got ${describe(clip)}` }); continue; }
        checkKeys(clip, ['name', 'duration', 'tracks'], p, 'clip', errors);
        if (!hasOwn(clip, 'name')) errors.push({ path: `${p}.name`, message: 'is required' });
        else if (typeof clip.name !== 'string' || clip.name.length < 1 || clip.name.length > LIMITS.clipNameMax) errors.push({ path: `${p}.name`, message: `must be a string of 1 to ${LIMITS.clipNameMax} characters, got ${describe(clip.name)}` });
        else if (names.has(clip.name)) errors.push({ path: `${p}.name`, message: `duplicate clip name ${describe(clip.name)}` });
        else names.add(clip.name);
        checkNonNeg(clip, 'duration', p, errors);
        if (hasOwn(clip, 'tracks') && (!Number.isInteger(clip.tracks) || clip.tracks < 0)) errors.push({ path: `${p}.tracks`, message: `must be an integer 0 or greater, got ${describe(clip.tracks)}` });
      }
    }
  }
  if (hasOwn(comp, 'defaultClip') && comp.defaultClip !== null) {
    if (typeof comp.defaultClip !== 'string' || comp.defaultClip.length === 0) errors.push({ path: `${path}.defaultClip`, message: `must be a clip name or null, got ${describe(comp.defaultClip)}` });
    else if (!names.has(comp.defaultClip)) {
      errors.push({ path: `${path}.defaultClip`, message: names.size ? `clip ${describe(comp.defaultClip)} is not in clips (available: ${[...names].join(', ')})` : `clip ${describe(comp.defaultClip)} is not in clips (clips is empty)` });
    }
  }
  checkChoice(comp, 'loop', LOOP_MODES, path, errors);
  checkNonNeg(comp, 'speed', path, errors);
  checkFlag(comp, 'autoplay', path, errors);
}

// ---------------------------------------------------------------------------
// Entity validation against a live Scene (used by commands after entity.set)

/**
 * Validate one entity, including references to the live scene (parent cycles,
 * scripts, assets). Returns an array of {path, message}; empty means valid.
 */
export function validateEntityInScene(scene, entity, path = '') {
  const errors = [];
  const ctx = makeRefContext(scene);
  validateEntityCore(entity, path, ctx, errors);
  if (isPlainObject(entity) && typeof entity.parent === 'string' && typeof entity.id === 'string') {
    if (entity.parent === entity.id) {
      errors.push({ path: joinPath(path, 'parent'), message: 'an entity cannot be its own parent' });
    } else if (!scene.has(entity.parent)) {
      errors.push({ path: joinPath(path, 'parent'), message: `entity ${describe(entity.parent)} does not exist` });
    } else {
      const seen = new Set([entity.id]);
      let p = entity.parent;
      while (typeof p === 'string' && scene.has(p)) {
        if (seen.has(p)) {
          errors.push({ path: joinPath(path, 'parent'), message: `parent links form a cycle through entity ${describe(p)}` });
          break;
        }
        seen.add(p);
        p = scene.get(p).parent;
      }
    }
  }
  // The moods that change this object must still be able to.
  if (errors.length === 0 && isPlainObject(scene.moods)) {
    for (const moodId in scene.moods) {
      if (!hasOwn(scene.moods, moodId)) continue;
      const mood = scene.moods[moodId];
      if (mood.entities && hasOwn(mood.entities, entity.id)) checkMoodFits(mood.entities[entity.id], entity, `moods.${moodId}.entities.${entity.id}`, errors);
    }
  }
  return errors;
}

export function assertEntityValid(scene, entity) {
  const errors = validateEntityInScene(scene, entity);
  if (errors.length) throw new ValidationError(errors, `Invalid entity "${entity && entity.id}"`);
  return entity;
}

// ---------------------------------------------------------------------------
// Normalization (fill defaults, clone, canonical field order). Assumes input
// already passed validation unless noted; tolerant of missing optional fields.

export function normalizeScene(data) {
  if (!isPlainObject(data)) throw new ValidationError([{ path: '', message: 'scene must be a JSON object' }]);
  const out = {
    version: SCHEMA_VERSION,
    name: data.name ?? DEFAULTS.sceneName,
    settings: normalizeSettings(data.settings),
    assets: normalizeAssets(data.assets),
    scripts: normalizeScripts(data.scripts),
  };
  if (isPlainObject(data.moods) && Object.keys(data.moods).length > 0) out.moods = normalizeMoods(data.moods);
  if (Array.isArray(data.bookmarks) && data.bookmarks.length > 0) out.bookmarks = data.bookmarks.map(normalizeBookmark);
  if (isPlainObject(data.prefabs) && Object.keys(data.prefabs).length > 0) out.prefabs = normalizePrefabs(data.prefabs);
  if (isPlainObject(data.story) && typeof data.story.asset === 'string') out.story = normalizeStoryConfig(data.story);
  out.entities = Array.isArray(data.entities) ? data.entities.map(normalizeEntity) : [];
  // A scene with a sound filter always says its filter q is a ratio, so it is never upgraded twice (upgradeFilterQ).
  // A scene without one is written as before.
  if (hasSoundFilter(out)) out.settings.audio = { filterQ: 'ratio', ...out.settings.audio };
  return out;
}

function hasSoundFilter(scene) {
  const has = (components) => components?.audio?.effects?.filter !== undefined;
  if ((scene.entities ?? []).some((entity) => has(entity.components))) return true;
  return Object.values(scene.prefabs ?? {}).some((prefab) => has(prefab.root?.components)
    || (prefab.children ?? []).some((child) => has(child.components)));
}

/**
 * The one-time upgrade of filter q (release 1.3, docs/design/audio-dsp.md, section 3). Until then Web Audio
 * got a lowpass or highpass q in dB; now q is a plain ratio for every type and the engine converts it.
 * Raw scene data without `settings.audio.filterQ` is from before: its lowpass and highpass q (in dB; 1 dB when
 * none is stored) becomes 10^(dB / 20). A scene with a sound filter is then saved with the marker "ratio"
 * (normalizeScene), so it is never converted again. Call this on raw data read from a file or built by hand,
 * never on a scene that came from toJSON(). The input is not changed; the same object comes back when there is
 * nothing to convert.
 * @returns {object} the scene data to normalize
 */
export function upgradeFilterQ(input) {
  if (!isPlainObject(input)) return input;
  if (isPlainObject(input.settings) && isPlainObject(input.settings.audio) && input.settings.audio.filterQ !== undefined) return input;
  const data = cloneJson(input);
  const entities = Array.isArray(data.entities) ? data.entities : [];
  for (const entity of entities) convertComponentFilterQ(entity?.components);
  for (const prefab of Object.values(isPlainObject(data.prefabs) ? data.prefabs : {})) {
    if (!isPlainObject(prefab)) continue;
    convertComponentFilterQ(prefab.root?.components);
    for (const child of Array.isArray(prefab.children) ? prefab.children : []) convertComponentFilterQ(child?.components);
  }
  return data;
}

function convertComponentFilterQ(components) {
  const filter = components?.audio?.effects?.filter;
  if (!isPlainObject(filter)) return;
  const type = filter.type ?? AUDIO_EFFECT_DEFAULTS.filter.type;
  if (type !== 'lowpass' && type !== 'highpass') return;
  if (filter.q === undefined) filter.q = dbToRatio(1); // the old default was 1 dB
  else if (typeof filter.q === 'number' && Number.isFinite(filter.q)) filter.q = dbToRatio(filter.q);
}

/** A dB value as a ratio, rounded to six digits (the rounding moves the node by under 0.0001 dB). */
function dbToRatio(db) {
  return Number((10 ** (db / 20)).toPrecision(6));
}

export function normalizeBookmark(view) {
  const camera = DEFAULTS.settings.camera;
  const out = { name: view.name, position: vec3(view.position, camera.position), target: vec3(view.target, camera.target), fov: view.fov ?? camera.fov };
  if (typeof view.reference === 'string') out.reference = view.reference;
  return out;
}

function vec3(value, fallback) {
  return Array.isArray(value) && value.length === 3 ? [value[0], value[1], value[2]] : [fallback[0], fallback[1], fallback[2]];
}

function lower(value, fallback) {
  return typeof value === 'string' ? value.toLowerCase() : fallback;
}

function normalizeSettings(raw) {
  const d = DEFAULTS.settings;
  const s = isPlainObject(raw) ? raw : {};
  const sky = isPlainObject(s.sky) ? s.sky : {};
  const fog = isPlainObject(s.fog) ? s.fog : {};
  const ambient = isPlainObject(s.ambient) ? s.ambient : {};
  const camera = isPlainObject(s.camera) ? s.camera : {};
  const out = {
    sky: { color: lower(sky.color, d.sky.color) },
    fog: {
      enabled: fog.enabled ?? d.fog.enabled,
      color: lower(fog.color, d.fog.color),
      near: fog.near ?? d.fog.near,
      far: fog.far ?? d.fog.far,
    },
    gravity: vec3(s.gravity, d.gravity),
    ambient: {
      color: lower(ambient.color, d.ambient.color),
      intensity: ambient.intensity ?? d.ambient.intensity,
    },
    camera: {
      position: vec3(camera.position, d.camera.position),
      target: vec3(camera.target, d.camera.target),
      fov: camera.fov ?? d.camera.fov,
    },
  };
  if (fog.density !== undefined && fog.density !== DEFAULTS.fogDensity) out.fog.density = fog.density;
  const retro = isPlainObject(s.look?.retro) ? { retro: normalizeRetro(s.look.retro) } : {};
  const pleria = isPlainObject(s.look?.pleria) ? { pleria: normalizePleria(s.look.pleria) } : {};
  const lookEffects = normalizeLookEffects(s.look);
  if (Object.keys(retro).length > 0 || Object.keys(pleria).length > 0 || Object.keys(lookEffects).length > 0) {
    out.look = { ...retro, ...pleria, ...lookEffects };
  }
  if (isPlainObject(s.environment)) out.environment = normalizeEnvironment(s.environment);
  const quality = normalizeQuality(s.quality);
  if (quality !== undefined) out.quality = quality;
  if (isPlainObject(s.audio)) {
    const audio = {};
    for (const key of ['limiter', 'rays']) if (s.audio[key] !== undefined && s.audio[key] !== d.audio[key]) audio[key] = s.audio[key];
    if (s.audio.raysQuality !== undefined) audio.raysQuality = s.audio.raysQuality;
    if (s.audio.filterQ !== undefined) audio.filterQ = s.audio.filterQ;
    if (isPlainObject(s.audio.bassMono) && Object.keys(s.audio.bassMono).length > 0) audio.bassMono = { ...s.audio.bassMono };
    if (Object.keys(audio).length > 0) out.audio = audio;
  }
  if (typeof s.mood === 'string') out.mood = s.mood;
  if (isPlainObject(s.screen)) {
    const screen = Object.fromEntries(SCREEN_KEYS.filter((key) => s.screen[key] !== undefined).map((key) => [key, s.screen[key]]));
    if (Object.keys(screen).length > 0) out.screen = screen;
  }
  if (isPlainObject(s.walk)) {
    const walk = Object.fromEntries(WALK_KEYS.filter((key) => s.walk[key] !== undefined).map((key) => [key, s.walk[key]]));
    if (Object.keys(walk).length > 0) out.walk = walk;
  }
  return out;
}

/**
 * The stored form of settings.look.retro: colours in small letters, one order, and only what differs
 * from DEFAULTS.retro. A mood keeps what it names, because there a default value also changes something.
 */
export function normalizeRetro(retro, keepDefaults = false) {
  const d = DEFAULTS.retro;
  const out = {};
  const keep = (key) => retro[key] !== undefined && (keepDefaults || retro[key] !== d[key]);
  if (keep('lines')) out.lines = retro.lines;
  if (keep('palette')) out.palette = Array.isArray(retro.palette) ? retro.palette.map((c) => lower(c, c)) : retro.palette;
  if (keep('dither')) out.dither = retro.dither;
  if (isPlainObject(retro.swaps) && (keepDefaults || Object.keys(retro.swaps).length > 0)) {
    out.swaps = {};
    for (const [from, to] of Object.entries(retro.swaps)) out.swaps[from.toLowerCase()] = lower(to, to);
  }
  return out;
}

/** The stored form of the moods: what each one names, in one order. */
export function normalizeMoods(moods) {
  const out = {};
  for (const [id, mood] of Object.entries(moods)) {
    if (!isPlainObject(mood)) continue;
    const copy = { name: mood.name ?? id };
    if (typeof mood.like === 'string') copy.like = mood.like;
    if (mood.seconds !== undefined && mood.seconds !== DEFAULTS.moodSeconds) copy.seconds = mood.seconds;
    const settings = normalizeMoodSettings(mood.settings);
    if (settings) copy.settings = settings;
    const entities = {};
    for (const [entityId, change] of Object.entries(isPlainObject(mood.entities) ? mood.entities : {})) {
      const clean = pick(change, ['visible', 'color', 'emissive', 'light', 'position', 'screen']);
      if (clean?.light !== undefined) {
        const light = pick(clean.light, ['color', 'intensity', 'ground']);
        if (light) clean.light = light;
        else delete clean.light;
      }
      if (clean?.screen !== undefined) {
        const screen = pick(clean.screen, ['glass']);
        if (screen) clean.screen = screen;
        else delete clean.screen;
      }
      if (clean && Object.keys(clean).length > 0) entities[entityId] = clean;
    }
    if (Object.keys(entities).length > 0) copy.entities = entities;
    out[id] = copy;
  }
  return out;
}

/** A copy with these keys in this order, colours in small letters; null when none is there. */
function pick(value, keys) {
  if (!isPlainObject(value)) return null;
  const out = {};
  for (const key of keys) {
    if (value[key] === undefined) continue;
    out[key] = isColor(value[key]) ? value[key].toLowerCase() : cloneJson(value[key]);
  }
  return Object.keys(out).length > 0 ? out : null;
}

function normalizeMoodSettings(settings) {
  if (!isPlainObject(settings)) return null;
  const out = {};
  for (const [key, keys] of [['sky', ['color']], ['fog', ['enabled', 'color', 'near', 'far', 'density']], ['ambient', ['color', 'intensity']]]) {
    const part = pick(settings[key], keys);
    if (part) out[key] = part;
  }
  const look = settings.look;
  if (isPlainObject(look)) {
    const part = {};
    if (look.retro !== undefined) part.retro = look.retro === null ? null : normalizeRetro(look.retro, true);
    if (look.pleria !== undefined) part.pleria = look.pleria === null ? null : normalizePleria(look.pleria, { partial: true });
    Object.assign(part, normalizeLookEffects(look, { partial: true }));
    if (Object.keys(part).length > 0) out.look = part;
  }
  const { environment } = settings;
  if (environment !== undefined) out.environment = environment === null ? null : normalizeEnvironment(environment, { partial: true });
  return Object.keys(out).length > 0 ? out : null;
}

function normalizeAssets(raw) {
  const out = {};
  for (const kind of ALWAYS_WRITTEN_KINDS) out[kind] = {};
  if (!isPlainObject(raw)) return out;
  for (const kind of ASSET_KINDS) {
    const map = raw[kind];
    if (!isPlainObject(map)) continue;
    for (const id of Object.keys(map)) {
      const entry = map[id];
      if (!isPlainObject(entry)) continue;
      const copy = { uri: entry.uri };
      if (kind === 'environments') {
        if (entry.light !== undefined) copy.light = entry.light;
        for (const key of ['sky', 'ground']) if (entry[key] !== undefined) copy[key] = lower(entry[key], entry[key]);
        if (entry.strength !== undefined) copy.strength = entry.strength;
      }
      if (kind === 'stories') for (const key of ['format', 'sourceUri']) if (typeof entry[key] === 'string') copy[key] = entry[key];
      if (typeof entry.name === 'string' && entry.name.length > 0) copy.name = entry.name;
      if (kind === 'environments' && entry.credit !== undefined) copy.credit = entry.credit;
      if (typeof entry.folder === 'string' && entry.folder.length > 0) copy.folder = entry.folder;
      (out[kind] ??= {})[id] = copy;
    }
  }
  return out;
}

function normalizeScripts(raw) {
  const out = {};
  if (!isPlainObject(raw)) return out;
  for (const id of Object.keys(raw)) {
    const def = raw[id];
    if (!isPlainObject(def)) continue;
    out[id] = { name: def.name ?? id, source: typeof def.source === 'string' ? def.source : '' };
    if (typeof def.folder === 'string' && def.folder.length > 0) out[id].folder = def.folder;
    // Kept as written, with no defaults filled in, so that undo and saving give it back exactly.
    if (isPlainObject(def.graph)) out[id].graph = cloneJson(def.graph);
    if (isPlainObject(def.settings)) out[id].settings = cloneJson(def.settings);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Prefabs. A prefab is a stored template in "prefabs". An instance is an
// ordinary entity with a "prefab" link: { id, overrides }. Its components are
// stored in full (the runtime reads them as usual); "overrides" lists the keys
// it changed on purpose: "name", "tags" or "components.<name>". Nesting is one
// level deep: a child of a prefab may be a reference to another prefab, but
// that prefab may not contain references itself.

const PREFAB_KEYS = ['name', 'root', 'children'];
const PREFAB_ROOT_KEYS = ['tags', 'components'];
const PREFAB_CHILD_KEYS = ['name', 'tags', 'transform', 'components'];
const PREFAB_CHILD_REF_KEYS = ['prefab', 'transform'];
const PREFAB_LINK_KEYS = ['id', 'child', 'overrides'];

/** True for a key an instance may override: "name", "tags" or "components.<name>". */
export function isPrefabOverrideKey(key) {
  if (key === 'name' || key === 'tags') return true;
  if (typeof key === 'string' && key.startsWith('transform.')) return ['position', 'rotation', 'scale'].includes(key.slice('transform.'.length));
  return typeof key === 'string' && key.startsWith('components.') && COMPONENT_NAMES.includes(key.slice('components.'.length));
}

function isPrefabReference(child) {
  return isPlainObject(child) && hasOwn(child, 'prefab');
}

/** Errors for a whole "prefabs" table. `refs` is the scene (or scene data) that gives assets and scripts. */
export function validatePrefabTable(table, refs) {
  return prefabTableErrors(table, { ...makeRefContext(refs ?? {}), prefabs: isPlainObject(table) ? table : {} });
}

function prefabTableErrors(table, ctx) {
  const errors = [];
  if (!isPlainObject(table)) {
    errors.push({ path: 'prefabs', message: `must be an object mapping prefab ids to {name, root?, children?}, got ${describe(table)}` });
    return errors;
  }
  const ids = Object.keys(table);
  if (ids.length > LIMITS.prefabsMax) errors.push({ path: 'prefabs', message: `at most ${LIMITS.prefabsMax} prefabs are allowed, got ${ids.length}` });
  for (const id of ids) {
    const p = `prefabs.${id}`;
    if (!SLUG_RE.test(id)) errors.push({ path: p, message: `prefab id must match ${SLUG_RE} (letters, digits, _, . and -), got ${describe(id)}` });
    const prefab = table[id];
    if (!isPlainObject(prefab)) {
      errors.push({ path: p, message: `must be an object {name, root?, children?}, got ${describe(prefab)}` });
      continue;
    }
    checkKeys(prefab, PREFAB_KEYS, p, 'prefab', errors);
    if (typeof prefab.name !== 'string' || prefab.name.length < 1 || prefab.name.length > LIMITS.prefabNameMax) {
      errors.push({ path: `${p}.name`, message: `must be a string of 1 to ${LIMITS.prefabNameMax} characters, got ${describe(prefab.name)}` });
    }
    if (hasOwn(prefab, 'root')) validatePrefabRoot(prefab.root, `${p}.root`, ctx, errors);
    if (hasOwn(prefab, 'children')) validatePrefabChildren(prefab.children, table, `${p}.children`, ctx, errors);
  }
  return errors;
}

function validatePrefabRoot(root, p, ctx, errors) {
  if (!isPlainObject(root)) {
    errors.push({ path: p, message: `must be an object {tags?, components?}, got ${describe(root)}` });
    return;
  }
  checkKeys(root, PREFAB_ROOT_KEYS, p, 'prefab root', errors);
  validateTemplatePart(root, p, ctx, errors);
}

/** Same rules as a scene entity, checked on a stand-in entity with a fixed id. */
function validateTemplatePart(part, p, ctx, errors) {
  const stand = { id: 'template' };
  for (const key of ['name', 'tags', 'transform', 'components']) if (hasOwn(part, key)) stand[key] = part[key];
  validateEntityCore(stand, p, ctx, errors);
}

function validatePrefabChildren(list, table, p, ctx, errors) {
  if (!Array.isArray(list)) {
    errors.push({ path: p, message: `must be an array of child parts, got ${describe(list)}` });
    return;
  }
  if (list.length > LIMITS.prefabChildrenMax) errors.push({ path: p, message: `at most ${LIMITS.prefabChildrenMax} children are allowed, got ${list.length}` });
  for (let i = 0; i < list.length; i++) {
    const child = list[i];
    const cp = `${p}[${i}]`;
    if (!isPlainObject(child)) {
      errors.push({ path: cp, message: `must be an object, got ${describe(child)}` });
      continue;
    }
    if (isPrefabReference(child)) {
      checkKeys(child, PREFAB_CHILD_REF_KEYS, cp, 'prefab child', errors);
      const target = child.prefab;
      if (typeof target !== 'string' || !hasOwn(table, target)) {
        errors.push({ path: `${cp}.prefab`, message: `must name a prefab in "prefabs", got ${describe(target)}` });
      } else if (Array.isArray(table[target]?.children) && table[target].children.some(isPrefabReference)) {
        errors.push({ path: `${cp}.prefab`, message: `nesting is one level deep: prefab "${target}" already contains a prefab, so it cannot be nested` });
      }
      if (hasOwn(child, 'transform')) validateTemplatePart({ transform: child.transform }, cp, ctx, errors);
    } else {
      checkKeys(child, PREFAB_CHILD_KEYS, cp, 'prefab child', errors);
      validateTemplatePart(child, cp, ctx, errors);
    }
  }
}

/** Errors for the "prefab" link on one entity. ctx.prefabs is the scene's prefab table. */
function validatePrefabMeta(meta, path, ctx, errors) {
  const p = joinPath(path, 'prefab');
  if (!isPlainObject(meta)) {
    errors.push({ path: p, message: `must be an object {id, overrides?}, got ${describe(meta)}` });
    return;
  }
  checkKeys(meta, PREFAB_LINK_KEYS, p, 'prefab link', errors);
  if (typeof meta.id !== 'string' || !hasOwn(ctx.prefabs, meta.id)) {
    errors.push({ path: joinPath(p, 'id'), message: `must name a prefab in "prefabs", got ${describe(meta.id)}` });
  }
  if (hasOwn(meta, 'child')) {
    // A plain child of the prefab: the link names its index in "children". Nested prefab children are not linked this way.
    const list = typeof meta.id === 'string' && hasOwn(ctx.prefabs, meta.id) ? ctx.prefabs[meta.id]?.children ?? [] : [];
    if (!Number.isInteger(meta.child) || meta.child < 0 || meta.child >= list.length) {
      errors.push({ path: joinPath(p, 'child'), message: `must be the index of a child of prefab "${meta.id}" (0 to ${list.length - 1}), got ${describe(meta.child)}` });
    } else if (isPrefabReference(list[meta.child])) {
      errors.push({ path: joinPath(p, 'child'), message: `child ${meta.child} of prefab "${meta.id}" is a nested prefab, not a plain child` });
    }
  }
  if (!hasOwn(meta, 'overrides')) return;
  if (!Array.isArray(meta.overrides)) {
    errors.push({ path: joinPath(p, 'overrides'), message: `must be an array of keys ("name", "tags", "components.<name>", "transform.<field>" on a child), got ${describe(meta.overrides)}` });
    return;
  }
  const seen = new Set();
  meta.overrides.forEach((key, i) => {
    const kp = `${joinPath(p, 'overrides')}[${i}]`;
    if (!isPrefabOverrideKey(key)) errors.push({ path: kp, message: `must be "name", "tags" or "components.<name>" (or "transform.<field>" on a plain child), got ${describe(key)}` });
    else if (typeof key === 'string' && key.startsWith('transform.') && (meta.child ?? null) === null) {
      errors.push({ path: kp, message: `${describe(key)} is only for a plain child; the root transform is placement and stays per instance` });
    } else if (seen.has(key)) errors.push({ path: kp, message: `duplicate override ${describe(key)}` });
    seen.add(key);
  });
}

/** Stored form of one prefab template part. Input has passed validation. */
function normalizeTemplatePart(part) {
  const out = {};
  if (hasOwn(part, 'name')) out.name = part.name;
  if (hasOwn(part, 'tags')) out.tags = [...part.tags];
  if (hasOwn(part, 'transform')) out.transform = cloneJson(part.transform);
  if (hasOwn(part, 'components')) {
    out.components = {};
    for (const name of COMPONENT_NAMES) {
      if (isPlainObject(part.components[name])) out.components[name] = normalizeComponent(name, part.components[name]);
    }
  }
  return out;
}

/** The stored form of the prefabs table. */
export function normalizePrefabs(table) {
  const out = {};
  for (const [id, prefab] of Object.entries(table)) {
    const copy = { name: prefab.name };
    if (hasOwn(prefab, 'root')) copy.root = normalizeTemplatePart(prefab.root);
    if (Array.isArray(prefab.children)) {
      copy.children = prefab.children.map((child) => (isPrefabReference(child) ? { prefab: child.prefab, ...(hasOwn(child, 'transform') ? { transform: cloneJson(child.transform) } : {}) } : normalizeTemplatePart(child)));
    }
    out[id] = copy;
  }
  return out;
}

export function normalizeEntity(entity) {
  const e = isPlainObject(entity) ? entity : {};
  const d = DEFAULTS.transform;
  const t = isPlainObject(e.transform) ? e.transform : {};
  const comps = isPlainObject(e.components) ? e.components : {};
  const out = {
    id: e.id,
    name: e.name ?? DEFAULTS.entityName,
    tags: Array.isArray(e.tags) ? [...e.tags] : [],
    parent: e.parent ?? null,
    transform: {
      position: vec3(t.position, d.position),
      rotation: vec3(t.rotation, d.rotation),
      scale: vec3(t.scale, d.scale),
    },
    components: {},
  };
  for (const name of COMPONENT_NAMES) {
    if (isPlainObject(comps[name])) out.components[name] = normalizeComponent(name, comps[name]);
  }
  if (isPlainObject(e.prefab)) {
    // "child" is the index of a plain child's slot in the template; it must survive a load.
    out.prefab = { id: e.prefab.id, ...(hasOwn(e.prefab, 'child') ? { child: e.prefab.child } : {}), overrides: Array.isArray(e.prefab.overrides) ? [...e.prefab.overrides] : [] };
  }
  return out;
}

export function normalizeComponent(name, c) {
  switch (name) {
    case 'mesh': {
      const out = hasOwn(c, 'model') && typeof c.model === 'string'
        ? { model: c.model }
        : { primitive: c.primitive };
      out.castShadow = c.castShadow ?? DEFAULTS.mesh.castShadow;
      out.receiveShadow = c.receiveShadow ?? DEFAULTS.mesh.receiveShadow;
      return out;
    }
    case 'material': {
      const d = DEFAULTS.material;
      const material = normalizeMaterialLook({
        color: lower(c.color, d.color),
        roughness: c.roughness ?? d.roughness,
        metalness: c.metalness ?? d.metalness,
        texture: c.texture ?? null,
        opacity: c.opacity ?? d.opacity,
        emissive: lower(c.emissive, d.emissive),
      }, c);
      // How the surface sounds: stored only when set (core/audio-rays.js works it out otherwise).
      for (const key of ['acoustic', 'absorb', 'transmit', 'scatter']) if (c[key] !== undefined) material[key] = c[key];
      return material;
    }
    case 'light': {
      const d = DEFAULTS.light;
      const out = {
        type: c.type,
        color: lower(c.color, d.color),
        intensity: c.intensity ?? d.intensity,
      };
      if (c.type === 'point') out.distance = c.distance ?? d.distance;
      if (c.type === 'spot') {
        out.distance = c.distance ?? d.distance;
        out.angle = c.angle ?? d.angle;
        out.penumbra = c.penumbra ?? d.penumbra;
      }
      out.castShadow = c.type === 'ambient' || c.type === 'hemisphere' ? false : (c.castShadow ?? d.castShadow);
      if (c.type === 'hemisphere' && c.ground !== undefined && lower(c.ground, d.ground) !== d.ground) out.ground = lower(c.ground, d.ground);
      if ((c.type === 'point' || c.type === 'spot') && c.decay !== undefined && c.decay !== d.decay) out.decay = c.decay;
      return out;
    }
    case 'particles': {
      const d = DEFAULTS.particles;
      const out = {
        effect: c.effect,
        amount: c.amount ?? d.amount,
        size: c.size ?? d.size,
        speed: c.speed ?? d.speed,
        playOnStart: c.playOnStart ?? c.effect !== 'burst',
      };
      if (c.color !== undefined) out.color = lower(c.color, c.color);
      return out;
    }
    case 'script': {
      const ref = (s) => {
        const out = { src: s.src, enabled: s.enabled ?? DEFAULTS.script.enabled };
        if (isPlainObject(s.values)) out.values = cloneJson(s.values);
        return out;
      };
      const out = ref(c);
      if (Array.isArray(c.more) && c.more.length > 0) out.more = c.more.map(ref);
      return out;
    }
    case 'collider': {
      const d = DEFAULTS.collider;
      const out = { shape: c.shape };
      if (c.shape === 'box') out.size = vec3(c.size, d.box.size);
      else if (c.shape === 'sphere') out.radius = c.radius ?? d.sphere.radius;
      else if (c.shape === 'capsule' || c.shape === 'cylinder') {
        const dd = c.shape === 'capsule' ? d.capsule : d.cylinder;
        out.radius = c.radius ?? dd.radius;
        out.height = c.height ?? dd.height;
      }
      out.offset = vec3(c.offset, d.offset);
      out.isTrigger = c.isTrigger ?? d.isTrigger;
      return out;
    }
    case 'rigidbody': {
      const d = DEFAULTS.rigidbody;
      return {
        type: c.type,
        mass: c.mass ?? d.mass,
        friction: c.friction ?? d.friction,
        restitution: c.restitution ?? d.restitution,
        linearDamping: c.linearDamping ?? d.linearDamping,
        angularDamping: c.angularDamping ?? d.angularDamping,
        gravityScale: c.gravityScale ?? d.gravityScale,
        layer: c.layer ?? d.layer,
        mask: c.mask ?? d.mask,
        character: c.character ?? false,
      };
    }
    case 'audio': {
      const d = DEFAULTS.audio;
      const out = {
        sound: c.sound ?? null,
        volume: c.volume ?? d.volume,
        loop: c.loop ?? d.loop,
        playOnStart: c.playOnStart ?? d.playOnStart,
      };
      // The fields of release 1.3 are written only when they differ, so an old scene saves as before.
      for (const key of ['spatial', 'pan', 'panningModel', 'distanceModel', 'refDistance', 'maxDistance', 'rolloff', 'playbackRate', 'detune', 'rays']) {
        if (c[key] !== undefined && c[key] !== d[key]) out[key] = c[key];
      }
      const effects = normalizeAudioEffects(c.effects);
      if (effects) out.effects = effects;
      return out;
    }
    case 'animator': {
      const d = DEFAULTS.animator;
      return {
        clips: Array.isArray(c.clips)
          ? c.clips.map((clip) => ({ name: clip.name, duration: clip.duration ?? 0, tracks: clip.tracks ?? 0 }))
          : [],
        defaultClip: c.defaultClip ?? null,
        loop: c.loop ?? d.loop,
        speed: c.speed ?? d.speed,
        autoplay: c.autoplay ?? d.autoplay,
      };
    }
    case 'screen': {
      const d = DEFAULTS.screen;
      const out = { show: c.show };
      if (typeof c.asset === 'string') out.asset = c.asset;
      if (Array.isArray(c.size) && (c.size[0] !== d.size[0] || c.size[1] !== d.size[1])) out.size = [c.size[0], c.size[1]];
      for (const key of ['rate', 'pixelated', 'glow', 'face', 'loop', 'muted', 'sharp']) if (c[key] !== undefined && c[key] !== d[key]) out[key] = c[key];
      if (isPlainObject(c.effects)) out.effects = normalizeEffects(c.effects);
      if (isPlainObject(c.sheet)) {
        const s = c.sheet;
        out.sheet = { cols: s.cols, rows: s.rows, ...(s.frames !== undefined && s.frames !== s.cols * s.rows ? { frames: s.frames } : {}), ...(s.rate !== undefined ? { rate: s.rate } : {}) };
      }
      return out;
    }
    case 'reflection':
      return normalizeReflection(c);
    case 'blockout':
      return normalizeBlockout(c);
    case 'panel':
      return normalizePanel(c);
    case 'story':
      return normalizeStoryComponent(c);
    default:
      return cloneJson(c);
  }
}

/** Only the numbers that differ from DEFAULTS.effects. {} is still an effect: the LED wall as it is. */
function normalizeEffects(effects) {
  const d = DEFAULTS.effects;
  const out = {};
  for (const key of Object.keys(d)) {
    const value = effects[key];
    if (value === undefined || (key === 'dead' ? value.length === 0 : value === d[key])) continue;
    out[key] = cloneJson(value);
  }
  return out;
}

/**
 * The stored sound effects: each one with all its fields, and echo or reverb left out when its mix is 0
 * (off). null when nothing is left.
 */
function normalizeAudioEffects(effects) {
  if (!isPlainObject(effects)) return null;
  const out = {};
  if (isPlainObject(effects.filter)) out.filter = audioEffect('filter', effects.filter);
  for (const name of ['echo', 'reverb']) {
    if (!isPlainObject(effects[name])) continue;
    const effect = audioEffect(name, effects[name]);
    if (effect.mix > 0) out[name] = effect;
  }
  return Object.keys(out).length > 0 ? out : null;
}

function audioEffect(name, value) {
  const d = AUDIO_EFFECT_DEFAULTS[name];
  const out = {};
  for (const key of Object.keys(d)) out[key] = value[key] ?? d[key];
  return out;
}

/** Every script on an object, in run order: [{ src, enabled }]. Empty when it has none. */
export function scriptRefs(entity) {
  const script = entity?.components?.script;
  if (!script) return [];
  return [script, ...(script.more ?? [])].map(({ src, enabled, values }) => (
    values === undefined ? { src, enabled: enabled ?? DEFAULTS.script.enabled } : { src, enabled: enabled ?? DEFAULTS.script.enabled, values }
  ));
}
