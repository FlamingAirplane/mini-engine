// Mini Engine core: the Scene model. Plain ES module, no dependencies, no DOM.

import { EngineError, ValidationError } from './errors.js';
import { SCHEMA_VERSION, DEFAULTS, ENTITY_ID_RE, ASSET_KINDS, validateScene, normalizeScene, upgradeFilterQ } from './schema.js';

const ID_ALPHABET = 'abcdefghijklmnopqrstuvwxyz0123456789';

function defaultGenerateId(prefix) {
  let out = '';
  const cryptoObj = globalThis.crypto;
  if (cryptoObj && typeof cryptoObj.getRandomValues === 'function') {
    const bytes = new Uint8Array(8);
    cryptoObj.getRandomValues(bytes);
    for (let i = 0; i < 8; i++) out += ID_ALPHABET[bytes[i] % ID_ALPHABET.length];
  } else {
    for (let i = 0; i < 8; i++) out += ID_ALPHABET[Math.floor(Math.random() * ID_ALPHABET.length)];
  }
  return `${prefix}_${out}`;
}

/** Plain, complete scene data for a new empty scene. */
export function createEmptyScene({ name = DEFAULTS.sceneName } = {}) {
  return normalizeScene({ version: SCHEMA_VERSION, name, entities: [] });
}

export class Scene {
  /**
   * @param {object} [data] raw scene data (validated and normalized into a deep copy)
   * @param {{generateId?: (prefix: string) => string}} [options]
   */
  constructor(data, options = {}) {
    const raw = data === undefined || data === null ? createEmptyScene() : data;
    const result = validateScene(raw);
    if (!result.ok) throw new ValidationError(result.errors);
    const normalized = normalizeScene(upgradeFilterQ(raw));
    this.version = normalized.version;
    this.name = normalized.name;
    this.settings = normalized.settings;
    this.assets = normalized.assets;
    // The live scene has every list, also an empty one; toJSON() leaves the newer empty ones out.
    for (const kind of ASSET_KINDS) this.assets[kind] ??= {};
    this.bookmarks = normalized.bookmarks ?? [];
    this.scripts = normalized.scripts;
    this.moods = normalized.moods ?? {};
    this.prefabs = normalized.prefabs ?? {};
    if (normalized.story !== undefined) this.story = normalized.story;
    this.entities = normalized.entities;
    /** @type {Map<string, object>} */
    this._index = new Map();
    for (const entity of this.entities) this._index.set(entity.id, entity);
    this._generateId = typeof options.generateId === 'function' ? options.generateId : defaultGenerateId;
  }

  get size() {
    return this.entities.length;
  }

  /** O(1) id lookup. */
  has(id) {
    return this._index.has(id);
  }

  /** O(1) id lookup. Returns the live entity or undefined. */
  get(id) {
    return this._index.get(id);
  }

  /** O(1) id lookup. Throws NOT_FOUND when missing. */
  require(id) {
    const entity = this._index.get(id);
    if (!entity) throw new EngineError('NOT_FOUND', `Entity "${id}" not found.`);
    return entity;
  }

  /**
   * Entities in scene order.
   * @param {{tag?: string, component?: string, parent?: string|null, root?: boolean}} [filter]
   */
  list(filter = {}) {
    const { tag, component, parent, root } = filter || {};
    const out = [];
    for (const entity of this.entities) {
      if (tag !== undefined && !entity.tags.includes(tag)) continue;
      if (component !== undefined && !Object.prototype.hasOwnProperty.call(entity.components, component)) continue;
      if (parent !== undefined && entity.parent !== parent) continue;
      if (root === true && entity.parent !== null) continue;
      out.push(entity);
    }
    return out;
  }

  childrenOf(id) {
    const out = [];
    for (const entity of this.entities) if (entity.parent === id) out.push(entity);
    return out;
  }

  /** All descendants in scene order, not including id. */
  descendants(id) {
    const children = new Map();
    for (const entity of this.entities) {
      if (entity.parent === null) continue;
      const list = children.get(entity.parent);
      if (list) list.push(entity.id);
      else children.set(entity.parent, [entity.id]);
    }
    const inside = new Set();
    const stack = [...(children.get(id) ?? [])];
    while (stack.length) {
      const current = stack.pop();
      if (current === id || inside.has(current)) continue;
      inside.add(current);
      for (const child of children.get(current) ?? []) stack.push(child);
    }
    if (inside.size === 0) return [];
    return this.entities.filter((entity) => inside.has(entity.id));
  }

  roots() {
    return this.entities.filter((entity) => entity.parent === null);
  }

  /**
   * Deep copy of the complete scene data. No history. Fields come out in one fixed
   * order, so a saved file does not change just because an edit was undone.
   */
  toJSON() {
    return normalizeScene(this);
  }

  clone() {
    return new Scene(this.toJSON(), { generateId: this._generateId });
  }

  /** Fresh unique entity id. */
  nextId(prefix = 'ent') {
    for (let attempt = 0; attempt < 10000; attempt++) {
      const id = this._generateId(prefix);
      if (typeof id === 'string' && ENTITY_ID_RE.test(id) && !this._index.has(id)) return id;
    }
    let n = 1;
    while (this._index.has(`${prefix}_${n}`)) n++;
    return `${prefix}_${n}`;
  }

  // Low-level helpers used by command handlers and History. Not for UI code.

  _insert(entity, index = this.entities.length) {
    if (this._index.has(entity.id)) throw new EngineError('CONFLICT', `Entity "${entity.id}" already exists.`);
    const at = Math.max(0, Math.min(index, this.entities.length));
    this.entities.splice(at, 0, entity);
    this._index.set(entity.id, entity);
    return entity;
  }

  /** entries: [{ index, entity }] with indices from before removal. */
  _insertMany(entries) {
    const sorted = [...entries].sort((a, b) => a.index - b.index);
    for (const entry of sorted) this._insert(entry.entity, entry.index);
  }

  /** Remove entities by id in one pass. Returns [{index, entity}] in original order. */
  _removeMany(ids) {
    const remove = ids instanceof Set ? ids : new Set(ids);
    const entries = [];
    const kept = [];
    for (let i = 0; i < this.entities.length; i++) {
      const entity = this.entities[i];
      if (remove.has(entity.id)) entries.push({ index: i, entity });
      else kept.push(entity);
    }
    if (entries.length === 0) return entries;
    for (const entry of entries) this._index.delete(entry.entity.id);
    this.entities.length = 0;
    for (const entity of kept) this.entities.push(entity);
    return entries;
  }
}
