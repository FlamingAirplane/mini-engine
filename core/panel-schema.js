// Mini Engine core: shared schema, validation, and normalization for components.panel
// and runtime openPanel(override). Zero dependencies, no DOM, no circular imports.

import { ValidationError } from './errors.js';

export const PANEL_DEFAULTS = Object.freeze({
  openOnClick: true,
  pause: false,
});

export const PANEL_LIMITS = Object.freeze({
  labelMax: 120,
  titleMax: 120,
  textMax: 4000,
  itemsMax: 50,
  itemTitleMax: 120,
  itemNoteMax: 500,
  itemLinkLabelMax: 80,
  urlMax: 500,
});

export const PANEL_KEYS = Object.freeze(['label', 'title', 'text', 'items', 'openOnClick', 'pause']);
export const PANEL_ITEM_KEYS = Object.freeze(['title', 'note', 'linkLabel', 'url']);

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
 * True when `url` is a safe panel link: a non-empty string up to 500 chars that is either
 * a literal `#` anchor (no whitespace or control chars) or an `http:` / `https:` URL
 * accepted by `new URL(url)` without whitespace or control chars.
 * @param {unknown} url
 * @returns {boolean}
 */
export function isSafePanelUrl(url) {
  if (typeof url !== 'string' || url.length < 1 || url.length > PANEL_LIMITS.urlMax) return false;
  if (/[\s\u0000-\u001f\u007f]/.test(url)) return false;
  if (url.startsWith('#')) return true;
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

function validateStringField(obj, key, minLen, maxLen, path, errors, required = false) {
  if (!hasOwn(obj, key)) {
    if (required) errors.push({ path: `${path}.${key}`, message: 'is required' });
    return;
  }
  const v = obj[key];
  if (typeof v !== 'string' || v.length < minLen || v.length > maxLen) {
    errors.push({
      path: `${path}.${key}`,
      message: `must be a string of ${minLen} to ${maxLen} characters, got ${showVal(v)}`,
    });
  }
}

function validatePanelItem(item, path, errors) {
  if (!isPlain(item)) {
    errors.push({ path, message: `must be an object, got ${showVal(item)}` });
    return;
  }
  checkAllowedKeys(item, PANEL_ITEM_KEYS, path, 'panel item', errors);
  validateStringField(item, 'title', 1, PANEL_LIMITS.itemTitleMax, path, errors, true);
  validateStringField(item, 'note', 0, PANEL_LIMITS.itemNoteMax, path, errors, false);
  validateStringField(item, 'linkLabel', 1, PANEL_LIMITS.itemLinkLabelMax, path, errors, false);
  if (hasOwn(item, 'url')) {
    if (!isSafePanelUrl(item.url)) {
      errors.push({
        path: `${path}.url`,
        message: `must be a safe http:, https:, or #... URL (1 to ${PANEL_LIMITS.urlMax} characters, no whitespace), got ${showVal(item.url)}`,
      });
    }
  }
}

/**
 * Validate a panel component or override object, pushing `{ path, message }` errors.
 */
export function validatePanel(panel, path, errors) {
  if (!isPlain(panel)) {
    errors.push({ path, message: `must be an object, got ${showVal(panel)}` });
    return;
  }
  checkAllowedKeys(panel, PANEL_KEYS, path, 'panel', errors);
  validateStringField(panel, 'label', 1, PANEL_LIMITS.labelMax, path, errors, false);
  validateStringField(panel, 'title', 1, PANEL_LIMITS.titleMax, path, errors, false);
  validateStringField(panel, 'text', 0, PANEL_LIMITS.textMax, path, errors, false);
  if (hasOwn(panel, 'items')) {
    if (!Array.isArray(panel.items)) {
      errors.push({ path: `${path}.items`, message: `must be an array, got ${showVal(panel.items)}` });
    } else if (panel.items.length > PANEL_LIMITS.itemsMax) {
      errors.push({ path: `${path}.items`, message: `at most ${PANEL_LIMITS.itemsMax} items allowed, got ${panel.items.length}` });
    } else {
      for (let i = 0; i < panel.items.length; i++) {
        validatePanelItem(panel.items[i], `${path}.items[${i}]`, errors);
      }
    }
  }
  for (const flag of ['openOnClick', 'pause']) {
    if (hasOwn(panel, flag) && typeof panel[flag] !== 'boolean') {
      errors.push({ path: `${path}.${flag}`, message: `must be a boolean, got ${showVal(panel[flag])}` });
    }
  }
}

/**
 * Validate a runtime `openPanel(override)` argument using the exact same rules as `components.panel`.
 * @param {unknown} override
 * @param {string} [path]
 * @returns {{ok: boolean, errors: Array<{path: string, message: string}>}}
 */
export function validatePanelOverride(override, path = 'panel') {
  const errors = [];
  validatePanel(override, path, errors);
  return { ok: errors.length === 0, errors };
}

function normalizeItems(items, keepEmptyNote = false) {
  return items.map((item) => {
    const out = { title: item.title };
    if (typeof item.note === 'string' && (keepEmptyNote || item.note.length > 0)) out.note = item.note;
    if (typeof item.linkLabel === 'string') out.linkLabel = item.linkLabel;
    if (typeof item.url === 'string') out.url = item.url;
    return out;
  });
}

/** Canonical scene-storage form for `components.panel` (omits defaults). */
export function normalizePanel(comp) {
  const out = {};
  if (typeof comp.label === 'string') out.label = comp.label;
  if (typeof comp.title === 'string') out.title = comp.title;
  if (typeof comp.text === 'string' && comp.text.length > 0) out.text = comp.text;
  if (Array.isArray(comp.items) && comp.items.length > 0) out.items = normalizeItems(comp.items, false);
  if (comp.openOnClick === false) out.openOnClick = false;
  if (comp.pause === true) out.pause = true;
  return out;
}

/**
 * Validate and normalize an `openPanel(override)` object for runtime use.
 * Preserves explicit empty values (`text: ""`, `items: []`) and explicit booleans so they override
 * the entity's saved `components.panel` fields. Throws `ValidationError` when invalid.
 */
export function normalizePanelOverride(override) {
  const res = validatePanelOverride(override);
  if (!res.ok) throw new ValidationError(res.errors);
  const out = {};
  if (hasOwn(override, 'label')) out.label = override.label;
  if (hasOwn(override, 'title')) out.title = override.title;
  if (hasOwn(override, 'text')) out.text = override.text;
  if (hasOwn(override, 'items')) out.items = normalizeItems(override.items, true);
  if (hasOwn(override, 'openOnClick')) out.openOnClick = override.openOnClick;
  if (hasOwn(override, 'pause')) out.pause = override.pause;
  return out;
}
