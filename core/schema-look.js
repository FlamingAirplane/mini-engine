// Mini Engine core: the scene fields of release 1.1b (materials, surroundings, look, reflection).
// Plain ES module, no DOM, no dependencies. Design: docs/design/1.1b-format.md.
//
// This module holds the names and rules, so an exported runtime can leave them out
// (the stand-in in tools/build-runtime.mjs) while the editor and the CLI keep them.

// ---------------------------------------------------------------------------
// Names and defaults

/** Every material slot that holds a picture asset id. "texture" is the colour picture. */
export const MATERIAL_MAP_KEYS = Object.freeze(['texture', 'normalMap', 'roughnessMap', 'metalnessMap', 'aoMap', 'emissiveMap', 'heightMap']);

export const MATERIAL_LOOK_DEFAULTS = Object.freeze({
  normalMap: null,
  normalStrength: 1,
  roughnessMap: null,
  metalnessMap: null,
  aoMap: null,
  aoStrength: 1,
  emissiveMap: null,
  emissiveStrength: 1,
  tiling: Object.freeze([1, 1]),
  offset: Object.freeze([0, 0]),
  tileSize: null,
  glass: 0,
  ior: 1.5,
  lacquer: 0,
  doubleSided: false,
  // One Height picture. "parallax" fakes depth by shifting the picture as the view turns (shape unchanged);
  // "displacement" really moves the surface of a closed built-in shape, with extra triangles.
  // Strength 0 switches the picture off.
  heightMap: null,
  heightStrength: 1,
  heightMode: 'parallax',
});
export const HEIGHT_MODES = Object.freeze(['parallax', 'displacement']);
export const MATERIAL_LOOK_KEYS = Object.freeze(Object.keys(MATERIAL_LOOK_DEFAULTS));
const MATERIAL_LOOK_SET = new Set(MATERIAL_LOOK_KEYS);

function hasMaterialLookKey(comp) {
  for (const key in comp) {
    if (MATERIAL_LOOK_SET.has(key) && hasOwn(comp, key)) return true;
  }
  return false;
}

export const ENVIRONMENT_DEFAULTS = Object.freeze({ show: false, light: 0, turn: 0, blur: 0, tint: '#ffffff' });
export const ENVIRONMENT_KEYS = Object.freeze(['asset', ...Object.keys(ENVIRONMENT_DEFAULTS)]);

export const LOOK_TONES = Object.freeze(['none', 'film', 'neutral']);
export const LOOK_EDGES = Object.freeze(['auto', 'smooth', 'fast', 'off']);
export const LOOK_DEFAULTS = Object.freeze({
  exposure: 1,
  tone: 'none',
  brightness: 0,
  contrast: 0,
  saturation: 1,
  warmth: 0,
  bloom: 0,
  bloomFrom: 1,
  contact: 0,
  contactSize: 0.3,
  vignette: 0,
  edges: 'auto',
});
export const LOOK_KEYS = Object.freeze(Object.keys(LOOK_DEFAULTS));

export const PLERIA_EMPTY_SPACES = Object.freeze(['flat', 'dark', 'sharp']);
export const PLERIA_STYLES = Object.freeze(['calm', 'lively']);
export const PLERIA_DEFAULTS = Object.freeze({
  emptySpace: 'flat',
  size: 6,
  minShape: 0,
  shapeContrast: 0.5,
  followShapes: true,
  style: 'calm',
  minPieceSize: 3,
  maxPieceSize: 14,
  raised: true,
  lineDarkness: 0.35,
  shadeVariety: 0.35,
  unevenness: 0.25,
});
export const PLERIA_KEYS = Object.freeze(Object.keys(PLERIA_DEFAULTS));

export const QUALITY_LEVELS = Object.freeze(['auto', 'high', 'medium', 'low']);

export const REFLECTION_DEFAULTS = Object.freeze({ size: Object.freeze([4, 3, 4]), detail: 128, strength: 1 });
export const REFLECTION_KEYS = Object.freeze(Object.keys(REFLECTION_DEFAULTS));
export const REFLECTION_DETAILS = Object.freeze([64, 128, 256]);
export const REFLECTION_MAX = 8;

const SLUG_RE = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/;

// ---------------------------------------------------------------------------
// Small checks (kept here, because schema.js imports this module, not the other way round)

function hasOwn(obj, key) {
  return Object.prototype.hasOwnProperty.call(obj, key);
}

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isFiniteNumber(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

function isColor(value) {
  return typeof value === 'string' && /^#[0-9a-fA-F]{6}$/.test(value);
}

function describe(value) {
  if (value === undefined) return 'undefined';
  let text;
  try { text = JSON.stringify(value); } catch { text = String(value); }
  if (text === undefined) text = String(value);
  return text.length > 60 ? `${text.slice(0, 57)}...` : text;
}

function checkObject(value, allowed, path, what, errors) {
  if (!isPlainObject(value)) {
    errors.push({ path, message: `must be an object, got ${describe(value)}` });
    return false;
  }
  for (const key of Object.keys(value)) {
    if (!allowed.includes(key)) errors.push({ path: `${path}.${key}`, message: `unknown ${what} property "${key}" (allowed: ${allowed.join(', ')})` });
  }
  return true;
}

function checkNumber(obj, key, min, max, path, errors) {
  if (!hasOwn(obj, key)) return;
  const n = obj[key];
  if (!isFiniteNumber(n) || n < min || n > max) errors.push({ path: `${path}.${key}`, message: `must be a number from ${min} to ${max}, got ${describe(n)}` });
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

function checkPair(obj, key, min, max, path, errors) {
  if (!hasOwn(obj, key)) return;
  const value = obj[key];
  if (!Array.isArray(value) || value.length !== 2) {
    errors.push({ path: `${path}.${key}`, message: `must be a pair of numbers [x, y], got ${describe(value)}` });
    return;
  }
  value.forEach((n, i) => {
    if (!isFiniteNumber(n) || n < min || n > max) errors.push({ path: `${path}.${key}[${i}]`, message: `must be a number from ${min} to ${max}, got ${describe(n)}` });
  });
}

// ---------------------------------------------------------------------------
// Materials

/**
 * The keys of the 1.1b material fields. The base validator asks for them so its
 * "unknown field" list stays complete; an export's stand-in may return only the
 * keys that the object already has.
 */
export function materialLookKeys() {
  return MATERIAL_LOOK_KEYS;
}

/** Checks the 1.1b material fields; `textures` is the set of ids in assets.textures. */
export function validateMaterialLook(comp, path, textures, errors) {
  if (!hasMaterialLookKey(comp)) return;
  for (const key of ['normalMap', 'roughnessMap', 'metalnessMap', 'aoMap', 'emissiveMap', 'heightMap']) {
    if (!hasOwn(comp, key) || comp[key] === null) continue;
    if (typeof comp[key] !== 'string' || !SLUG_RE.test(comp[key])) {
      errors.push({ path: `${path}.${key}`, message: `must be a texture asset id or null, got ${describe(comp[key])}` });
    } else if (!textures.has(comp[key])) {
      errors.push({ path: `${path}.${key}`, message: `unknown texture asset ${describe(comp[key])} (add it to assets.textures first)` });
    }
  }
  checkNumber(comp, 'normalStrength', 0, 4, path, errors);
  checkNumber(comp, 'aoStrength', 0, 1, path, errors);
  checkNumber(comp, 'emissiveStrength', 0, 50, path, errors);
  checkNumber(comp, 'heightStrength', 0, 4, path, errors);
  checkChoice(comp, 'heightMode', HEIGHT_MODES, path, errors);
  checkNumber(comp, 'glass', 0, 1, path, errors);
  checkNumber(comp, 'ior', 1, 2.333, path, errors);
  checkNumber(comp, 'lacquer', 0, 1, path, errors);
  checkFlag(comp, 'doubleSided', path, errors);
  checkPair(comp, 'tiling', 0.01, 1000, path, errors);
  checkPair(comp, 'offset', -1000, 1000, path, errors);
  // Metres per picture repeat on each face; null means off (the default).
  if (hasOwn(comp, 'tileSize') && comp.tileSize !== null) checkNumber(comp, 'tileSize', 0.01, 1000, path, errors);
}

/** Adds the 1.1b material fields that differ from their defaults, in one order, to `out`. */
export function normalizeMaterialLook(out, comp) {
  if (!hasMaterialLookKey(comp)) return out;
  for (const key of MATERIAL_LOOK_KEYS) {
    const value = comp[key];
    if (value === undefined || value === null) continue;
    const def = MATERIAL_LOOK_DEFAULTS[key];
    if (Array.isArray(def)) {
      if (value[0] === def[0] && value[1] === def[1]) continue;
      out[key] = [value[0], value[1]];
    } else if (value !== def) {
      out[key] = value;
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Surroundings (settings.environment)

/** `hasAsset` says whether an id is in assets.environments; `partial` is for a mood (null is allowed). */
export function validateEnvironment(env, path, errors, hasAsset, partial = false) {
  if (partial && env === null) return;
  if (!checkObject(env, ENVIRONMENT_KEYS, path, 'environment', errors)) return;
  if (hasOwn(env, 'asset')) {
    if (typeof env.asset !== 'string' || !hasAsset(env.asset)) errors.push({ path: `${path}.asset`, message: `unknown asset ${describe(env.asset)}: not in assets.environments` });
  } else {
    errors.push({ path: `${path}.asset`, message: 'is required (an id in assets.environments)' });
  }
  checkFlag(env, 'show', path, errors);
  checkNumber(env, 'light', 0, 10, path, errors);
  checkNumber(env, 'turn', -360, 360, path, errors);
  checkNumber(env, 'blur', 0, 1, path, errors);
  checkColour(env, 'tint', path, errors);
}

/**
 * The stored surroundings. With `partial` (a mood) every named field is kept, because there even a
 * default value changes something; otherwise only what differs from the default is kept.
 */
export function normalizeEnvironment(env, { partial = false } = {}) {
  if (!isPlainObject(env)) return null;
  const out = { asset: env.asset };
  for (const [key, def] of Object.entries(ENVIRONMENT_DEFAULTS)) {
    const value = env[key];
    if (value === undefined) continue;
    if (!partial && value === def) continue;
    out[key] = key === 'tint' && typeof value === 'string' ? value.toLowerCase() : value;
  }
  return out;
}

// ---------------------------------------------------------------------------
// Look settings (settings.look, beside retro)

/** The keys of the 1.1b look fields (retro is not one of them). */
export function lookEffectKeys() {
  return LOOK_KEYS;
}

export function validateLookEffects(look, path, errors) {
  checkNumber(look, 'exposure', 0, 8, path, errors);
  checkChoice(look, 'tone', LOOK_TONES, path, errors);
  checkNumber(look, 'brightness', -1, 1, path, errors);
  checkNumber(look, 'contrast', -1, 1, path, errors);
  checkNumber(look, 'saturation', 0, 2, path, errors);
  checkNumber(look, 'warmth', -1, 1, path, errors);
  checkNumber(look, 'bloom', 0, 3, path, errors);
  checkNumber(look, 'bloomFrom', 0, 10, path, errors);
  checkNumber(look, 'contact', 0, 1, path, errors);
  checkNumber(look, 'contactSize', 0.02, 2, path, errors);
  checkNumber(look, 'vignette', 0, 1, path, errors);
  checkChoice(look, 'edges', LOOK_EDGES, path, errors);
}

export function normalizeLookEffects(look, { partial = false } = {}) {
  if (!isPlainObject(look)) return {};
  const out = {};
  for (const [key, def] of Object.entries(LOOK_DEFAULTS)) {
    const value = look[key];
    if (value === undefined) continue;
    if (!partial && value === def) continue;
    out[key] = value;
  }
  return out;
}

export function validatePleria(value, path = 'settings.look.pleria', errors = [], { partial = false } = {}) {
  if (value === null || value === undefined) return errors;
  if (!checkObject(value, PLERIA_KEYS, path, 'pleria', errors)) return errors;
  checkChoice(value, 'emptySpace', PLERIA_EMPTY_SPACES, path, errors);
  checkNumber(value, 'size', 2, 32, path, errors);
  checkNumber(value, 'minShape', 0, 1, path, errors);
  checkNumber(value, 'shapeContrast', 0, 2, path, errors);
  checkFlag(value, 'followShapes', path, errors);
  checkChoice(value, 'style', PLERIA_STYLES, path, errors);
  const beforeCount = errors.length;
  checkNumber(value, 'minPieceSize', 2, 24, path, errors);
  checkNumber(value, 'maxPieceSize', 4, 48, path, errors);
  if (errors.length === beforeCount && (!partial || (hasOwn(value, 'minPieceSize') && hasOwn(value, 'maxPieceSize')))) {
    const min = hasOwn(value, 'minPieceSize') ? value.minPieceSize : PLERIA_DEFAULTS.minPieceSize;
    const max = hasOwn(value, 'maxPieceSize') ? value.maxPieceSize : PLERIA_DEFAULTS.maxPieceSize;
    if (min > max) {
      errors.push({ path: `${path}.minPieceSize`, message: `must be <= maxPieceSize (${max}), got ${min}` });
    }
  }
  checkFlag(value, 'raised', path, errors);
  checkNumber(value, 'lineDarkness', 0, 1, path, errors);
  checkNumber(value, 'shadeVariety', 0, 1, path, errors);
  checkNumber(value, 'unevenness', 0, 1, path, errors);
  return errors;
}

export function normalizePleria(value, { partial = false } = {}) {
  if (!isPlainObject(value)) return null;
  const out = {};
  for (const [key, def] of Object.entries(PLERIA_DEFAULTS)) {
    const field = value[key];
    if (field !== undefined) out[key] = field;
    else if (!partial) out[key] = def;
  }
  return out;
}

export function validateQuality(value, path, errors) {
  if (!QUALITY_LEVELS.includes(value)) errors.push({ path, message: `must be one of ${QUALITY_LEVELS.join(', ')}, got ${describe(value)}` });
}

/** The stored quality: undefined for "auto", which is the default. */
export function normalizeQuality(value) {
  return QUALITY_LEVELS.includes(value) && value !== 'auto' ? value : undefined;
}

// ---------------------------------------------------------------------------
// Reflection probes (component "reflection")

export function validateReflection(comp, path, errors) {
  if (!checkObject(comp, REFLECTION_KEYS, path, 'reflection', errors)) return;
  if (hasOwn(comp, 'size')) {
    const size = comp.size;
    if (!Array.isArray(size) || size.length !== 3) {
      errors.push({ path: `${path}.size`, message: `must be an array of 3 numbers [x, y, z], got ${describe(size)}` });
    } else {
      size.forEach((n, i) => {
        if (!isFiniteNumber(n) || n < 0.1 || n > 200) errors.push({ path: `${path}.size[${i}]`, message: `must be a number from 0.1 to 200, got ${describe(n)}` });
      });
    }
  }
  checkChoice(comp, 'detail', REFLECTION_DETAILS, path, errors);
  checkNumber(comp, 'strength', 0, 10, path, errors);
}

/** The stored probe: only the fields that differ from the defaults. */
export function normalizeReflection(comp) {
  const out = {};
  for (const key of REFLECTION_KEYS) {
    const value = comp[key];
    if (value === undefined) continue;
    const def = REFLECTION_DEFAULTS[key];
    if (Array.isArray(def)) {
      if (value[0] === def[0] && value[1] === def[1] && value[2] === def[2]) continue;
      out[key] = [value[0], value[1], value[2]];
    } else if (value !== def) {
      out[key] = value;
    }
  }
  return out;
}

/** At most REFLECTION_MAX probes in one scene; the error is at the one that goes over. */
export function checkReflectionCount(entities, errors) {
  if (!Array.isArray(entities)) return;
  let count = 0;
  entities.forEach((entity, i) => {
    if (!isPlainObject(entity?.components?.reflection)) return;
    count++;
    if (count > REFLECTION_MAX) errors.push({ path: `entities[${i}].components.reflection`, message: `at most ${REFLECTION_MAX} reflection points in one scene, found ${count}` });
  });
}
