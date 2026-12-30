// Mini Engine core: undo/redo history over a Scene. Plain ES module, no DOM.

import { EngineError, ValidationError } from './errors.js';
import { getCommand, COMMAND_TYPES } from './commands.js';
import { Scene } from './scene.js';
import { validateScene, isPlainObject } from './schema.js';

// The stacks hold text, not objects: that is several times smaller, most of all for batches and
// visual scripts. An entry is two texts, the command and the rest ({undoData} or {redoData}), so
// that undo and redo can hand the command text on without writing it again.
//
// The values of the LARGE keys are the large ones, and the same text comes back in the next step,
// so they are kept apart and shared. That needs a replacer, which makes writing several times
// slower, so it runs only for a step whose text shows one of these keys.
const LARGE = new Set(['graph', 'source']);
const NO_PARTS = Object.freeze([]);

// Searched without the opening quote, which every key has: with it, a long step takes 50 times as
// long to search. A key that only ends like these two costs the slower path and changes nothing.
const holdsLarge = (text) => text.includes('graph":') || text.includes('source":');

/**
 * A packed entry {command, data, parts, outside}. Equal parts are one string, within the step and
 * with `neighbour`. `text` is JSON.stringify(command) where the caller has it already, else null.
 */
function pack(command, text, rest, neighbour, outside = false) {
  text ??= JSON.stringify(command);
  const data = JSON.stringify(rest);
  if (!holdsLarge(text) && !holdsLarge(data)) return { command: text, data, parts: NO_PARTS, outside };
  const known = new Map(neighbour?.parts.map((part) => [part, part]));
  const places = new Map();
  const parts = [];
  // Every value of a LARGE key becomes its place in `parts`, so nothing else can be mistaken for one.
  const share = (key, value) => {
    if (value === null || value === undefined || !LARGE.has(key)) return value;
    const part = JSON.stringify(value);
    let place = places.get(part);
    if (place === undefined) {
      place = parts.push(known.get(part) ?? part) - 1;
      places.set(part, place);
    }
    return place;
  };
  return { command: JSON.stringify(command, share), data: JSON.stringify(rest, share), parts, outside };
}

/** A new copy of one text of a packed entry. */
function read(text, parts) {
  if (parts.length === 0) return JSON.parse(text);
  return JSON.parse(text, (key, value) => (value !== null && LARGE.has(key) ? JSON.parse(parts[value]) : value));
}

/** A new copy of a packed entry, as {command, undoData} or {command, redoData}. */
function unpack({ command, data, parts }) {
  return { command: read(command, parts), ...read(data, parts) };
}

/**
 * The place of a number that JSON cannot hold (NaN, Infinity) as a list of keys, last one first, or
 * null. JSON would make it null, which takes a field out. The blocks of a visual script are left to
 * their own check, which refuses null. It runs on every command, so no text is built until it finds one.
 */
function badNumber(value) {
  if (typeof value === 'number') return Number.isFinite(value) ? null : [];
  if (value === null || typeof value !== 'object') return null;
  const list = Array.isArray(value);
  for (const key of Object.keys(value)) {
    if (key === 'graph') continue;
    const found = badNumber(value[key]);
    if (found !== null) {
      found.push(list ? Number(key) : key);
      return found;
    }
  }
  return null;
}

/** ['value', 0] (given last one first) as "value[0]". */
const placeText = (keys) => keys.reduceRight((path, key) => (typeof key === 'number' ? `${path}[${key}]` : path === '' ? key : `${path}.${key}`), '');

export class History {
  /**
   * @param {import('./scene.js').Scene} scene
   * @param {{limit?: number}} [options] limit caps the undo stack; default Infinity
   */
  constructor(scene, { limit = Infinity } = {}) {
    if (!scene || !Array.isArray(scene.entities) || typeof scene.get !== 'function') {
      throw new EngineError('INVALID_ARGUMENT', 'History needs a Scene.');
    }
    if (!(limit === Infinity || (Number.isInteger(limit) && limit > 0))) {
      throw new EngineError('INVALID_ARGUMENT', `History limit must be a positive integer or Infinity, got ${String(limit)}.`);
    }
    this.scene = scene;
    this.limit = limit;
    /** Packed {command, undoData}. @type {Array<{command: string, data: string, parts: readonly string[], outside: boolean}>} */
    this._undo = [];
    /** Packed {command, redoData}. @type {Array<{command: string, data: string, parts: readonly string[], outside: boolean}>} */
    this._redo = [];
    this._listeners = new Set();
  }

  get canUndo() {
    return this._undo.length > 0;
  }

  get canRedo() {
    return this._redo.length > 0;
  }

  get undoDepth() {
    return this._undo.length;
  }

  get redoDepth() {
    return this._redo.length;
  }

  /**
   * Listen for changes. fn({ event, command, result, history }) is called with
   * event 'execute' | 'undo' | 'redo' | 'clear'. Returns an unsubscribe function.
   */
  subscribe(fn) {
    if (typeof fn !== 'function') throw new EngineError('INVALID_ARGUMENT', 'subscribe needs a function.');
    this._listeners.add(fn);
    return () => this._listeners.delete(fn);
  }

  _emit(event) {
    for (const fn of [...this._listeners]) {
      try {
        fn(event);
      } catch (err) {
        if (typeof console !== 'undefined') console.error('Mini Engine history listener failed:', err);
      }
    }
  }

  _trim() {
    if (this.limit !== Infinity && this._undo.length > this.limit) {
      this._undo.splice(0, this._undo.length - this.limit);
    }
  }

  /**
   * A step that restore() read from outside can hold damaged data that only running it shows. It
   * runs on a copy first, so that a step that does not fit leaves the scene as it is.
   */
  _tryStep(way, packed) {
    const { command, undoData, redoData } = unpack(packed);
    const copy = new Scene(this.scene.toJSON());
    try {
      getCommand(command.type)[way](copy, command, way === 'undo' ? undoData : redoData);
      // The copy as it is, not its toJSON(): that would leave a broken entry out without a word.
      const { version, name, settings, assets, bookmarks, scripts, moods, prefabs, entities } = copy;
      const checked = validateScene({ version, name, settings, assets, bookmarks, scripts, moods, prefabs, entities });
      if (!checked.ok) throw new ValidationError(checked.errors);
    } catch (err) {
      throw new EngineError('HISTORY_DAMAGED', `The saved data of this ${way} step is damaged, so it was not run and the scene is unchanged.`, {
        command: command.type,
        reason: String(err?.message ?? err).slice(0, 300),
      });
    }
  }

  /**
   * Run one command, or an array of commands as one atomic batch.
   * Returns the command result (an array for a batch). Records one undo step.
   */
  execute(commandOrCommands) {
    let command;
    if (Array.isArray(commandOrCommands)) {
      if (commandOrCommands.length === 0) return [];
      command = { type: 'batch', commands: commandOrCommands };
    } else if (isPlainObject(commandOrCommands) && typeof commandOrCommands.type === 'string') {
      command = commandOrCommands;
      if (command.type === 'batch' && Array.isArray(command.commands) && command.commands.length === 0) return [];
    } else {
      throw new EngineError('INVALID_ARGUMENT', 'execute needs a command object with a string "type", or an array of commands.');
    }
    const handler = getCommand(command.type);
    if (!handler) {
      throw new EngineError('UNKNOWN_COMMAND', `Unknown command "${command.type}". Known commands: ${[...COMMAND_TYPES].join(', ')}.`);
    }
    const wrong = badNumber(command);
    if (wrong !== null) throw new EngineError('INVALID_ARGUMENT', `"${placeText(wrong)}" must be a finite number, not NaN or Infinity.`);
    // History owns its copy so callers cannot mutate recorded arguments later. Handlers read it only.
    const text = JSON.stringify(command);
    const stored = JSON.parse(text);
    const out = handler.do(this.scene, stored);
    this._undo.push(pack(stored, text, { undoData: out.undoData }, this._undo.at(-1)));
    this._trim();
    this._redo.length = 0;
    if (this._listeners.size > 0) this._emit({ event: 'execute', command: JSON.parse(text), result: out.result, history: this });
    return out.result;
  }

  /** Undo the last step. Returns the command object that was undone. */
  undo() {
    if (this._undo.length === 0) throw new EngineError('NOTHING_TO_UNDO', 'Nothing to undo.');
    const packed = this._undo.pop();
    const command = read(packed.command, packed.parts);
    const handler = getCommand(command.type);
    if (!handler) {
      this._undo.push(packed);
      throw new EngineError('UNKNOWN_COMMAND', `Unknown command "${command.type}" in history.`);
    }
    try {
      if (packed.outside) this._tryStep('undo', packed);
      const out = handler.undo(this.scene, command, read(packed.data, packed.parts).undoData);
      // Without parts the command text holds no places into them, so it serves for the next stack too.
      const text = packed.parts.length === 0 ? packed.command : null;
      this._redo.push(pack(command, text, { redoData: out.redoData }, this._redo.at(-1), packed.outside));
      if (this._listeners.size > 0) this._emit({ event: 'undo', command: read(packed.command, packed.parts), result: out.result, history: this });
      return command;
    } catch (err) {
      this._undo.push(packed);
      throw err;
    }
  }

  /** Redo the last undone step. Returns the command object that was redone. */
  redo() {
    if (this._redo.length === 0) throw new EngineError('NOTHING_TO_REDO', 'Nothing to redo.');
    const packed = this._redo.pop();
    const command = read(packed.command, packed.parts);
    const handler = getCommand(command.type);
    if (!handler) {
      this._redo.push(packed);
      throw new EngineError('UNKNOWN_COMMAND', `Unknown command "${command.type}" in history.`);
    }
    try {
      if (packed.outside) this._tryStep('redo', packed);
      const out = handler.redo(this.scene, command, read(packed.data, packed.parts).redoData);
      const text = packed.parts.length === 0 ? packed.command : null;
      this._undo.push(pack(command, text, { undoData: out.undoData }, this._undo.at(-1), packed.outside));
      this._trim();
      if (this._listeners.size > 0) this._emit({ event: 'redo', command: read(packed.command, packed.parts), result: out.result, history: this });
      return command;
    } catch (err) {
      this._redo.push(packed);
      throw err;
    }
  }

  clear() {
    this._undo.length = 0;
    this._redo.length = 0;
    this._emit({ event: 'clear', command: null, result: undefined, history: this });
  }

  /** Plain JSON state for the CLI session file. */
  toJSON() {
    return {
      undo: this._undo.map(unpack),
      redo: this._redo.map(unpack),
    };
  }

  /** Replace both stacks from toJSON() output (or an empty or missing state). No commands are replayed. */
  restore(state) {
    if (state === undefined || state === null) {
      this._undo = [];
      this._redo = [];
      return this;
    }
    if (!isPlainObject(state)) throw new EngineError('INVALID_ARGUMENT', 'History state must be an object { undo, redo }.');
    const check = (list, label) => {
      if (list === undefined) return [];
      if (!Array.isArray(list)) throw new EngineError('INVALID_ARGUMENT', `History state "${label}" must be an array.`);
      let previous;
      return list.map((entry, i) => {
        if (!isPlainObject(entry) || !isPlainObject(entry.command) || typeof entry.command.type !== 'string') {
          throw new EngineError('INVALID_ARGUMENT', `History state "${label}[${i}]" is not a valid history entry.`);
        }
        if (!getCommand(entry.command.type)) {
          throw new EngineError('INVALID_ARGUMENT', `History state "${label}[${i}]" uses unknown command "${entry.command.type}".`);
        }
        const { command, ...rest } = entry;
        previous = pack(command, null, rest, previous, true);
        return previous;
      });
    };
    this._undo = check(state.undo, 'undo');
    this._redo = check(state.redo, 'redo');
    this._trim();
    return this;
  }
}
