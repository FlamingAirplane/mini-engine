// Mini Engine core: shared schema, validation, and normalization for assets.stories,
// top-level `story`, and `components.story`. Zero dependencies, no DOM, no circular imports.

export const STORY_DEFAULTS = Object.freeze({
  startKnot: null,
  autoStart: true,
  hud: 'bottom',
  characters: Object.freeze({}),
});

export const STORY_COMPONENT_DEFAULTS = Object.freeze({
  onClick: true,
  onArrive: true,
  once: false,
  pause: false,
});

export const STORY_HUDS = Object.freeze(['bottom', 'side', 'none']);
export const STORY_FORMATS = Object.freeze(['ink-json', 'ink']);

export const STORY_LIMITS = Object.freeze({
  knotMax: 128,
  characterIdMax: 64,
  characterNameMax: 120,
  charactersMax: 128,
  assetNameMax: 120,
  folderMax: 120,
  folderDepthMax: 8,
  uriMax: 16 * 1024 * 1024,
});

export const STORY_ASSET_KEYS = Object.freeze(['uri', 'format', 'sourceUri', 'name', 'folder']);
export const STORY_CONFIG_KEYS = Object.freeze(['asset', 'startKnot', 'autoStart', 'hud', 'characters']);
export const STORY_CHARACTER_KEYS = Object.freeze(['name', 'color', 'portrait', 'entityId']);
export const STORY_COMPONENT_KEYS = Object.freeze(['knot', 'onClick', 'onArrive', 'once', 'pause']);

const KNOT_RE = /^[A-Za-z_][A-Za-z0-9_.]{0,127}$/;
const CHARACTER_ID_RE = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/;
const SLUG_RE = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/;
const COLOR_RE = /^#[0-9a-fA-F]{6}$/;

function isPlain(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function hasOwn(obj, key) {
  return Object.prototype.hasOwnProperty.call(obj, key);
}

function showVal(value) {
  if (typeof value === 'string') return JSON.stringify(value.length > 48 ? `${value.slice(0, 45)}...` : value);
  if (Array.isArray(value)) return `array(${value.length})`;
  if (value === null) return 'null';
  return typeof value === 'object' ? 'object' : String(value);
}

function checkAllowedKeys(obj, allowed, path, what, errors) {
  for (const key of Object.keys(obj)) {
    if (!allowed.includes(key)) {
      errors.push({ path: path ? `${path}.${key}` : key, message: `unknown ${what} property "${key}" (allowed: ${allowed.join(', ')})` });
    }
  }
}

/**
 * True when `uri` is a safe story URI: non-empty string, no control characters,
 * and either a relative path, a `data:` URI, or an `http:` / `https:` URL.
 * @param {unknown} uri
 * @returns {boolean}
 */
export function isSafeStoryUri(uri) {
  if (typeof uri !== 'string' || uri.length === 0 || uri.length > STORY_LIMITS.uriMax) return false;
  if (/[\u0000-\u001f\u007f]/.test(uri)) return false;
  if (/^data:/i.test(uri)) return !/\s/.test(uri);
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(uri)) {
    try {
      const parsed = new URL(uri);
      return parsed.protocol === 'http:' || parsed.protocol === 'https:';
    } catch {
      return false;
    }
  }
  return true;
}

function checkFolderField(value, path, errors) {
  if (typeof value !== 'string' || value.length < 1 || value.length > STORY_LIMITS.folderMax) {
    errors.push({ path, message: `must be a folder path of 1 to ${STORY_LIMITS.folderMax} characters, got ${showVal(value)}` });
    return;
  }
  const names = value.split('/');
  if (names.length > STORY_LIMITS.folderDepthMax || names.some((name) => name.length === 0 || name.trim() !== name)) {
    errors.push({
      path,
      message: `must be folder names separated by "/", none empty or with spaces at the ends, at most ${STORY_LIMITS.folderDepthMax} deep, got ${JSON.stringify(value)}`,
    });
  }
}

/**
 * Validate one entry of `assets.stories.<id>`.
 */
export function validateStoryAsset(entry, path, errors) {
  if (!isPlain(entry)) {
    errors.push({ path, message: `must be an object {uri, format?, sourceUri?, name?, folder?}, got ${showVal(entry)}` });
    return;
  }
  checkAllowedKeys(entry, STORY_ASSET_KEYS, path, 'story asset', errors);
  if (!hasOwn(entry, 'uri')) {
    errors.push({ path: `${path}.uri`, message: 'is required (a relative path, data: URI, or http(s) URL)' });
  } else if (!isSafeStoryUri(entry.uri)) {
    errors.push({ path: `${path}.uri`, message: `must be a safe relative path, data: URI, or http(s) URL, got ${showVal(entry.uri)}` });
  }
  if (hasOwn(entry, 'format') && !STORY_FORMATS.includes(entry.format)) {
    errors.push({ path: `${path}.format`, message: `must be one of ${STORY_FORMATS.join(', ')}, got ${showVal(entry.format)}` });
  }
  if (hasOwn(entry, 'sourceUri') && !isSafeStoryUri(entry.sourceUri)) {
    errors.push({ path: `${path}.sourceUri`, message: `must be a safe relative path, data: URI, or http(s) URL, got ${showVal(entry.sourceUri)}` });
  }
  if (hasOwn(entry, 'name')) {
    if (typeof entry.name !== 'string' || entry.name.length < 1 || entry.name.length > STORY_LIMITS.assetNameMax) {
      errors.push({ path: `${path}.name`, message: `must be a string of 1 to ${STORY_LIMITS.assetNameMax} characters, got ${showVal(entry.name)}` });
    }
  }
  if (hasOwn(entry, 'folder')) checkFolderField(entry.folder, `${path}.folder`, errors);
}

function validateStoryCharacter(char, path, errors, ctx) {
  if (!isPlain(char)) {
    errors.push({ path, message: `must be an object, got ${showVal(char)}` });
    return;
  }
  checkAllowedKeys(char, STORY_CHARACTER_KEYS, path, 'story character', errors);
  if (!hasOwn(char, 'name') || typeof char.name !== 'string' || char.name.length < 1 || char.name.length > STORY_LIMITS.characterNameMax) {
    errors.push({ path: `${path}.name`, message: `is required and must be 1 to ${STORY_LIMITS.characterNameMax} characters, got ${showVal(char.name)}` });
  }
  if (hasOwn(char, 'color') && (typeof char.color !== 'string' || !COLOR_RE.test(char.color))) {
    errors.push({ path: `${path}.color`, message: `must be a #rrggbb hex color, got ${showVal(char.color)}` });
  }
  if (hasOwn(char, 'portrait')) {
    if (typeof char.portrait !== 'string' || !SLUG_RE.test(char.portrait)) {
      errors.push({ path: `${path}.portrait`, message: `must be a texture asset id, got ${showVal(char.portrait)}` });
    } else if (ctx?.textures && !ctx.textures.has(char.portrait)) {
      errors.push({ path: `${path}.portrait`, message: `unknown texture asset ${showVal(char.portrait)} (add it to assets.textures first)` });
    }
  }
  if (hasOwn(char, 'entityId')) {
    if (typeof char.entityId !== 'string' || char.entityId.length === 0) {
      errors.push({ path: `${path}.entityId`, message: `must be a non-empty entity id, got ${showVal(char.entityId)}` });
    } else if (ctx?.entityIds && !ctx.entityIds.has(char.entityId)) {
      errors.push({ path: `${path}.entityId`, message: `entity ${showVal(char.entityId)} does not exist in scene` });
    }
  }
}

/**
 * Validate the top-level `story` object of a scene.
 * @param {unknown} story
 * @param {string} path
 * @param {Array<{path: string, message: string}>} errors
 * @param {{stories?: Set<string>, textures?: Set<string>, entityIds?: Set<string>}} [ctx]
 */
export function validateStoryConfig(story, path, errors, ctx = null) {
  if (!isPlain(story)) {
    errors.push({ path, message: `must be an object, got ${showVal(story)}` });
    return;
  }
  checkAllowedKeys(story, STORY_CONFIG_KEYS, path, 'story', errors);
  if (!hasOwn(story, 'asset')) {
    errors.push({ path: `${path}.asset`, message: 'is required (an id in assets.stories)' });
  } else if (typeof story.asset !== 'string' || !SLUG_RE.test(story.asset)) {
    errors.push({ path: `${path}.asset`, message: `must be a story asset id, got ${showVal(story.asset)}` });
  } else if (ctx?.stories && !ctx.stories.has(story.asset)) {
    errors.push({ path: `${path}.asset`, message: `unknown story asset ${showVal(story.asset)} (add it to assets.stories first)` });
  }

  if (hasOwn(story, 'startKnot') && story.startKnot !== null) {
    if (typeof story.startKnot !== 'string' || !KNOT_RE.test(story.startKnot)) {
      errors.push({ path: `${path}.startKnot`, message: `must be null or an Ink knot/stitch name (${KNOT_RE}), got ${showVal(story.startKnot)}` });
    }
  }
  if (hasOwn(story, 'autoStart') && typeof story.autoStart !== 'boolean') {
    errors.push({ path: `${path}.autoStart`, message: `must be a boolean, got ${showVal(story.autoStart)}` });
  }
  if (hasOwn(story, 'hud') && !STORY_HUDS.includes(story.hud)) {
    errors.push({ path: `${path}.hud`, message: `must be one of ${STORY_HUDS.join(', ')}, got ${showVal(story.hud)}` });
  }
  if (hasOwn(story, 'characters')) {
    if (!isPlain(story.characters)) {
      errors.push({ path: `${path}.characters`, message: `must be an object mapping character ids to {name, color?, portrait?, entityId?}, got ${showVal(story.characters)}` });
    } else {
      const entries = Object.entries(story.characters);
      if (entries.length > STORY_LIMITS.charactersMax) {
        errors.push({ path: `${path}.characters`, message: `at most ${STORY_LIMITS.charactersMax} characters allowed, got ${entries.length}` });
      }
      for (const [id, char] of entries) {
        const cp = `${path}.characters.${id}`;
        if (!CHARACTER_ID_RE.test(id)) {
          errors.push({ path: cp, message: `character id "${id}" must match ${CHARACTER_ID_RE}` });
        }
        validateStoryCharacter(char, cp, errors, ctx);
      }
    }
  }
}

/**
 * Canonical stored form of top-level `story`.
 */
export function normalizeStoryConfig(story) {
  const s = isPlain(story) ? story : {};
  const out = {
    asset: s.asset,
    startKnot: s.startKnot ?? STORY_DEFAULTS.startKnot,
    autoStart: s.autoStart ?? STORY_DEFAULTS.autoStart,
    hud: s.hud ?? STORY_DEFAULTS.hud,
  };
  if (isPlain(s.characters) && Object.keys(s.characters).length > 0) {
    const chars = {};
    for (const [id, c] of Object.entries(s.characters)) {
      if (!isPlain(c)) continue;
      const entry = { name: c.name };
      if (typeof c.color === 'string') entry.color = c.color.toLowerCase();
      if (typeof c.portrait === 'string') entry.portrait = c.portrait;
      if (typeof c.entityId === 'string') entry.entityId = c.entityId;
      chars[id] = entry;
    }
    if (Object.keys(chars).length > 0) out.characters = chars;
  }
  return out;
}

/**
 * Validate an entity's `components.story`.
 */
export function validateStoryComponent(comp, path, errors, ctx = null) {
  if (ctx && ctx.hasStory === false) {
    errors.push({ path, message: 'needs a top-level "story" configuration on the scene' });
  }
  if (!isPlain(comp)) {
    errors.push({ path, message: `must be an object, got ${showVal(comp)}` });
    return;
  }
  checkAllowedKeys(comp, STORY_COMPONENT_KEYS, path, 'story component', errors);
  if (!hasOwn(comp, 'knot')) {
    errors.push({ path: `${path}.knot`, message: 'is required (an Ink knot/stitch name)' });
  } else if (typeof comp.knot !== 'string' || !KNOT_RE.test(comp.knot)) {
    errors.push({ path: `${path}.knot`, message: `must be an Ink knot/stitch name (${KNOT_RE}), got ${showVal(comp.knot)}` });
  }
  for (const flag of ['onClick', 'onArrive', 'once', 'pause']) {
    if (hasOwn(comp, flag) && typeof comp[flag] !== 'boolean') {
      errors.push({ path: `${path}.${flag}`, message: `must be a boolean, got ${showVal(comp[flag])}` });
    }
  }
}

/**
 * Canonical stored form of `components.story`.
 */
export function normalizeStoryComponent(comp) {
  const c = isPlain(comp) ? comp : {};
  return {
    knot: c.knot,
    onClick: c.onClick ?? STORY_COMPONENT_DEFAULTS.onClick,
    onArrive: c.onArrive ?? STORY_COMPONENT_DEFAULTS.onArrive,
    once: c.once ?? STORY_COMPONENT_DEFAULTS.once,
    pause: c.pause ?? STORY_COMPONENT_DEFAULTS.pause,
  };
}
