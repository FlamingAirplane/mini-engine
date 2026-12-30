// Watches visual scripts while a game plays: which blocks ran, and what values they gave
// (docs/design/visual-scripting.md, section 4). For the canvas in the editor. Pure, works in Node.
// The player and exported games never load this file, and the text it plays is never stored in a scene.
//
//   import { createWatch, blockError, valueText } from '../runtime/scripting/graph/watch.js';
//
//   const watch = createWatch();                                        // one for each player
//   createPlayer({ ..., parts: { createRunner: watch.createRunner } }); // that is all: every Play is watched
//   watch.follow(editor.selectedId);   // the id of one object, or null. Before Play, or at any time while playing
//
//   // Once for each drawn picture. Reading makes no garbage, except for a position (a new list of three).
//   watch.frame                        // number of the frame now, from 1; 0 when no game runs
//   watch.ranIn(scriptId, blockId)     // number of the last frame in which this block ran; 0: not yet
//   watch.valueOf(scriptId, blockId)   // the last value on its output; undefined: none yet
//   valueText(value)                   // that value in a few words: '2.5', 'yes', '1, 0, 2', 'Door', 'nothing'
//
// Code lines (debug Play only, acorn):
//   watch.setLineBreakpoint(scriptId, line, on = true, source = null) // null, or a plain message
//   watch.lineBreakpoints()            // [[scriptId, line], ...]
//   watch.hit                          // { kind: 'block' | 'line', scriptId, entityId, entityName, frame, ... }
//                                     // a line hit also has line, values: { position, fields }, note
//   canBreakOnLine(source, line)       // pure: whether a code line can take a breakpoint
//   LINE_NOTE                          // 'Locals are not shown in this release.'
//
//   // In the player's 'script-error' event: { scriptId, line, message }.
//   watch.blockAt(scriptId, line)      // the id of the block that made this line, or null
//   blockError(message)                // the message in the words of blocks
//
// Stop needs no call. It empties everything here, also the chosen object: call follow() again for the
// next Play, and ask blockAt() when the error comes, not after Stop.
//
// Lights: keep the number that ranIn() gave last time. When it is higher now, light the block for 0.25 s.
// A wire lights when the blocks at both its ends ran in the same frame, so compare the two numbers.
// A block that waits runs twice: when it begins and when it goes on. Repeat runs in every round.
// A block that no When leads to never runs. In Pause no frame passes, so lights go out and values stay.
//
// Values: a number, a text (also for a colour), true or false, [x, y, z], an object of the game (with
// `name`), or null for "nothing". A When has a value only when some block uses its output.
//
// How it works: the runner gets a text with short calls on the same lines (buildGraph with `watch`), so
// the lines of errors stay the same. A call writes a number into a list with one place for each block.
// A script that was changed by hand, or whose blocks cannot be built, plays as it is and shows nothing.

import { ScriptRunner } from '../runner.js';
import { buildGraph } from './build.js';
import { GraphError } from './check.js';
import { LINE_NOTE, addLineHooks, lineProblem } from './code-lines.js';
export { LINE_NOTE, canBreakOnLine } from './code-lines.js';

const NONE = 0;
const NUMBER = 1;
const THREE_NUMBERS = 2;
const OTHER = 3;

// Who may write values now: see Places#calls.
const FOLLOW = 'follow'; // no breakpoint is set: the followed object only
const ANY = 'any'; // a breakpoint is set: whichever object runs, the last one's values are kept
const AFTER_HIT = 'hit'; // a breakpoint hit: only the object that hit

/** The last frame and the last value of every block of one script. */
class Places {
  constructor(ids) {
    this.index = new Map(ids.map((id, i) => [id, i]));
    this.frames = new Uint32Array(ids.length);
    this.kinds = new Uint8Array(ids.length);
    this.numbers = new Float64Array(ids.length * 3);
    this.others = new Array(ids.length).fill(undefined);
    this.breaks = new Uint8Array(ids.length); // 1: a breakpoint is set on this block
    this.canBreak = new Uint8Array(ids.length); // 1: this block calls ran(), so a breakpoint can fire
    this.owner = null; // the object whose values these are, while breakpoints are set
  }

  clear() {
    this.frames.fill(0);
    this.kinds.fill(NONE);
    this.others.fill(undefined);
  }

  /** The values of the last object that ran; the frames stay for the lights. */
  forget() {
    this.kinds.fill(NONE);
    this.others.fill(undefined);
  }

  valueOf(id) {
    const i = this.index.get(id);
    if (i === undefined || this.kinds[i] === NONE) return undefined;
    if (this.kinds[i] === OTHER) return this.others[i];
    if (this.kinds[i] === NUMBER) return this.numbers[i * 3];
    return [this.numbers[i * 3], this.numbers[i * 3 + 1], this.numbers[i * 3 + 2]];
  }

  /**
   * What the calls in the text use. `now` is { frame, entity, mode, hitEntity } (see Watch#sync):
   * - follow: only the followed object writes, as before breakpoints;
   * - all: any object writes, and the values are kept for the last one that ran;
   * - after a hit: only the object that hit writes, so valueOf() shows it while the game is paused.
   * `hit` is called for a breakpoint whatever object runs it; Watch keeps only the first hit.
   * After gaveNumber() and gaveThree() the text puts the numbers into `numbers` itself, without garbage.
   */
  calls(now, hit) {
    const { frames, kinds, numbers, others, breaks } = this;
    const places = this;
    // Says whether this object may write now. When another object's values would replace ours, the old ones go.
    const admit = (entity) => {
      if (now.mode === FOLLOW) return entity === now.entity;
      if (now.mode === AFTER_HIT && entity !== now.hitEntity) return false;
      if (places.owner !== entity) {
        places.forget();
        places.owner = entity;
      }
      return true;
    };
    return {
      numbers,
      ran(place) {
        if (admit(this.entity)) frames[place] = now.frame;
        if (breaks[place] === 1) hit(place, this.entity);
      },
      gave(place, value) {
        if (!admit(this.entity)) return;
        frames[place] = now.frame;
        kinds[place] = OTHER;
        others[place] = value;
      },
      gaveNumber(place) {
        if (!admit(this.entity)) return false;
        frames[place] = now.frame;
        kinds[place] = NUMBER;
        return true;
      },
      gaveThree(place) {
        if (!admit(this.entity)) return false;
        frames[place] = now.frame;
        kinds[place] = THREE_NUMBERS;
        return true;
      },
    };
  }
}

/** The watched text of a graph with its places, or null when its blocks cannot be built. */
function watchedGraph(graph) {
  try {
    const built = buildGraph(graph, { watch: true });
    const places = new Places(built.places);
    // Only a block that calls ran() can fire a breakpoint; a value block only gives its value.
    for (const [, id] of built.source.matchAll(/this\.ran\((\d+)\)/g)) places.canBreak[Number(id)] = 1;
    return { ...built, places };
  } catch (error) {
    if (error instanceof GraphError) return null;
    throw error;
  }
}

/** The watched text of a script, or null for a script that is not made of blocks. */
function watched(script) {
  if (!script?.graph) return null;
  const built = watchedGraph(script.graph);
  return built && built.plain === script.source ? built : null;
}

/**
 * Whether a breakpoint can stop the game on this block: true only for a block that does something.
 * Pure, so the Editor can ask before Play. A graph that cannot be built gives false.
 */
export function canBreakOn(graph, blockId) {
  const built = watchedGraph(graph);
  const i = built?.places.index.get(blockId);
  return i !== undefined && built.places.canBreak[i] === 1;
}

class Watch {
  #runner = null;
  #chosen = null; // the id of the followed object
  #now = { frame: 0, entity: null, mode: FOLLOW, hitEntity: null }; // read by every call in every watched script
  #debug = false; // this Play puts code-line hooks in typed scripts
  #lineBreaks = new Map(); // script id -> Set of line numbers with a breakpoint
  #begun = false; // this frame has its number
  #scripts = new Map(); // script id -> what watched() gave
  #breaks = new Set(); // 'scriptId\nblockId' of every breakpoint that is set
  #onBreak = null; // called as onBreak({ scriptId, blockId, entityId, entityName, frame }) when one is hit
  #firstHit = null; // the first hit since clearHit(); later hits do not replace it
  set onBreak(fn) { this.#onBreak = typeof fn === 'function' ? fn : null; }

  /** The first breakpoint hit that nobody has cleared yet, or null. */
  get hit() { return this.#firstHit; }

  /** Call this when the game goes on, so the next hit is kept. */
  clearHit() {
    this.#firstHit = null;
    this.#sync();
  }

  /** Give this to the player as `parts.createRunner`. */
  createRunner = (options) => this.wrap(new ScriptRunner(options));

  get frame() { return this.#now.frame; }

  /** Watches a runner that is new, and gives it back. */
  wrap(runner) {
    if (this.#runner) this.#clear();
    this.#runner = runner;
    this.#debug = runner.debug === true;
    const before = {}; // the runner's own functions
    const around = (name, part) => {
      before[name] = runner[name].bind(runner);
      runner[name] = part;
    };
    around('sourceOf', (scriptId) => this.#script(scriptId)?.source ?? before.sourceOf(scriptId));
    around('load', (scriptId, compiled) => {
      before.load(scriptId, compiled);
      const script = this.#script(scriptId);
      const calls = script?.places?.calls(this.#now, (place, entity) => this.#hit(scriptId, place, entity));
      for (const [name, value] of Object.entries(calls ?? {})) Object.defineProperty(compiled.Class.prototype, name, { value });
      if (script?.code) {
        const watch = this;
        Object.defineProperty(compiled.Class.prototype, '__line', {
          configurable: true,
          value: function lineHook(line) { watch.#lineHit(scriptId, line, this); },
        });
      }
    });
    around('attach', (record) => {
      if (record.id === this.#chosen) this.#now.entity = record.api;
      before.attach(record);
    });
    around('detach', (record) => {
      before.detach(record);
      if (this.#now.entity === record.api) this.#now.entity = null;
    });
    // A frame begins with a click, or else with the new objects.
    around('click', (record, hit) => {
      this.#begin();
      before.click(record, hit);
    });
    around('startNew', () => {
      this.#begin();
      before.startNew();
    });
    around('update', (dt) => {
      this.#begun = false;
      before.update(dt);
    });
    around('stop', () => {
      before.stop();
      if (this.#runner === runner) this.#clear();
    });
    return runner;
  }

  /** Keeps the first hit and asks onBreak; the current frame finishes before the game pauses. */
  #keepHit(hit, entity) {
    if (this.#firstHit) return;
    this.#firstHit = hit;
    this.#now.hitEntity = entity ?? null;
    this.#sync();
    this.#onBreak?.(hit);
  }

  /** A block with a breakpoint ran for some object. */
  #hit(scriptId, place, entity) {
    const script = this.#script(scriptId);
    const blockId = script?.places ? [...script.places.index].find(([, i]) => i === place)?.[0] : undefined;
    this.#keepHit({ kind: 'block', scriptId, blockId, entityId: entity?.id ?? null, entityName: entity?.name ?? null, frame: this.#now.frame }, entity);
  }

  /** A hooked code line ran for this script object; record its fields and place, as plain text. */
  #lineHit(scriptId, line, script) {
    if (!this.#runner || this.#firstHit || !this.#lineBreaks.get(scriptId)?.has(line)) return;
    const entity = script?.entity ?? null;
    this.#keepHit({
      kind: 'line', scriptId, line,
      entityId: entity?.id ?? null, entityName: entity?.name ?? null, frame: this.#now.frame,
      values: lineValues(script, entity),
      note: LINE_NOTE,
    }, entity);
  }

  /**
   * Chooses who may write values: the followed object while no breakpoint is set; any object while one is set;
   * after a hit, only the object that hit, until clearHit().
   */
  #sync() {
    this.#now.mode = this.#firstHit ? AFTER_HIT : this.#breaks.size > 0 ? ANY : FOLLOW;
  }

  #begin() {
    if (this.#begun) return;
    this.#begun = true;
    this.#now.frame += 1;
  }

  #clear() {
    this.#firstHit = null;
    for (const script of this.#scripts.values()) script?.places?.clear();
    this.#scripts.clear();
    this.#runner = null;
    this.#debug = false;
    this.#chosen = null;
    this.#now.entity = null; // scripts of the old game still have this one
    this.#now = { frame: 0, entity: null, mode: FOLLOW, hitEntity: null };
    this.#begun = false;
    this.#sync();
  }

  #script(scriptId) {
    if (!this.#runner) return null;
    if (!this.#scripts.has(scriptId)) {
      const stored = this.#runner.world.scene.scripts[scriptId];
      let script = null;
      if (stored?.graph) {
        const block = watched(stored);
        if (block) script = { ...block, code: false };
      } else if (this.#debug && stored && (this.#lineBreaks.get(scriptId)?.size ?? 0) > 0) {
        const hooked = addLineHooks(stored.source ?? '', this.#lineBreaks.get(scriptId));
        if (hooked.added > 0) {
          script = { source: hooked.source, plain: stored.source, code: true, hookedLines: hooked.hookedLines, places: null, lines: null };
        }
      }
      this.#scripts.set(scriptId, script);
      if (script) for (const key of this.#breaks) {
        const [owner, block] = key.split('\n');
        if (owner === scriptId && script.places?.index.has(block)) script.places.breaks[script.places.index.get(block)] = 1;
      }
    }
    return this.#scripts.get(scriptId);
  }

  /** Looks at this object from now on: its id, or null for none. What the last one did is forgotten. */
  follow(entityId) {
    if (entityId === this.#chosen) return;
    for (const script of this.#scripts.values()) script?.places?.clear();
    this.#chosen = entityId ?? null;
    this.#now.entity = this.#runner?.world.records.get(entityId)?.api ?? null;
  }

  /**
   * Sets or removes a breakpoint on one block of a script. It works for every object that runs the script,
   * and it is kept across Play: a breakpoint set before Play applies to the next one.
   * Returns null when it is set, or a plain message when the block cannot stop the game.
   * Before Play, pass the script's graph as `graph`, so a value block is refused at once. Without it, and
   * with no game running, the breakpoint cannot be checked and is refused.
   * While a breakpoint is set, values are kept for whichever object ran last; after a hit, for the object
   * that hit, until clearHit().
   */
  setBreakpoint(scriptId, blockId, on = true, graph = null) {
    const key = `${scriptId}\n${blockId}`;
    const script = this.#script(scriptId);
    if (on) {
      // During Play the running script decides; before Play the graph given here does.
      let breakable;
      if (script?.places) breakable = script.places.index.has(blockId) && script.places.canBreak[script.places.index.get(blockId)] === 1;
      else if (graph) breakable = canBreakOn(graph, blockId);
      else return 'Give the script with the breakpoint, so it can be checked before Play.';
      if (!breakable) {
        return 'A breakpoint works on a block that does something, not on a block that only gives a value. Put it on a block after the value.';
      }
    }
    if (on) this.#breaks.add(key);
    else this.#breaks.delete(key);
    if (script?.places?.index.has(blockId)) script.places.breaks[script.places.index.get(blockId)] = on ? 1 : 0;
    this.#sync();
    return null;
  }

  /** The breakpoints that are set, as [scriptId, blockId] pairs. */
  breakpoints() {
    return [...this.#breaks].map((key) => key.split('\n'));
  }

  /**
   * Sets or removes a code-line breakpoint in a typed script. It works for every object that runs
   * the script. Before Play pass the script's source as `source` so the line can be checked with
   * acorn; while a game runs the current scene's script is used. Returns null, or a plain message
   * when the line cannot take a hook. Hooks are put in only in debug Play (createPlayer({ debug: true })).
   */
  setLineBreakpoint(scriptId, line, on = true, source = null) {
    const number = typeof line === 'number' ? line : (typeof line === 'string' && /^\d+$/.test(line.trim()) ? Number(line.trim()) : NaN);
    if (!Number.isInteger(number) || number < 1) return `Line ${line} is not a line number in this script.`;
    if (!on) {
      const lines = this.#lineBreaks.get(scriptId);
      if (lines) {
        lines.delete(number);
        if (lines.size === 0) this.#lineBreaks.delete(scriptId);
      }
      return null;
    }
    const running = this.#runner !== null;
    const stored = running ? this.#runner.world.scene.scripts[scriptId] : null;
    if (stored?.graph) return 'This script is made of blocks. Put a breakpoint on a block instead.';
    if (running && this.#runner.compiled?.has(scriptId)) {
      const info = this.#scripts.get(scriptId);
      if (!(info?.code && info.hookedLines.has(number))) return 'Stop and start Play again to add a code-line breakpoint to this script.';
    }
    let text = source;
    if (text === null || text === undefined) {
      if (running) text = stored?.source ?? null;
      if (text === null) return "Give the script's source with the breakpoint, so it can be checked before Play.";
    }
    const problem = lineProblem(String(text), number);
    if (problem) return problem;
    let lines = this.#lineBreaks.get(scriptId);
    if (!lines) this.#lineBreaks.set(scriptId, lines = new Set());
    lines.add(number);
    return null;
  }

  /** The code-line breakpoints that are set, as [scriptId, line] pairs. */
  lineBreakpoints() {
    return [...this.#lineBreaks].flatMap(([scriptId, lines]) => [...lines].sort((a, b) => a - b).map((line) => [scriptId, line]));
  }

  ranIn(scriptId, blockId) {
    const places = this.#script(scriptId)?.places;
    return places?.frames[places.index.get(blockId)] ?? 0;
  }

  valueOf(scriptId, blockId) {
    return this.#script(scriptId)?.places?.valueOf(blockId);
  }

  blockAt(scriptId, line) {
    return this.#script(scriptId)?.lines?.[line - 1] ?? null;
  }
}

/** A field value as a short text, never a live object. */
function shortText(value) {
  if (value === undefined) return 'nothing';
  if (typeof value === 'function') return 'a function';
  if (value !== null && typeof value === 'object' && !Array.isArray(value) && typeof value.name !== 'string') {
    if ([value.x, value.y, value.z].every((part) => typeof part === 'number' && Number.isFinite(part))) return valueText([value.x, value.y, value.z]);
    try {
      const text = JSON.stringify(value);
      if (typeof text === 'string') return text.length > 80 ? `${text.slice(0, 77)}...` : text;
    } catch {
      // a field with a loop in it still needs a short text
    }
    return String(value);
  }
  return valueText(value);
}

/** The script's own fields and its entity's place, as plain text. No live object leaves the game. */
function lineValues(script, entity) {
  const fields = {};
  if (script && typeof script === 'object') {
    for (const key of Object.keys(script)) {
      if (key === 'entity') continue;
      if (key === 'settings' && script.settings && typeof script.settings === 'object' && Object.keys(script.settings).length === 0) continue;
      try {
        fields[key] = shortText(script[key]);
      } catch {
        fields[key] = 'cannot read';
      }
    }
  }
  const at = entity?.position;
  const position = at ? valueText([at.x, at.y, at.z]) : '';
  return { position, fields };
}

/**
 * `onBreak` is called as onBreak({ kind, scriptId, blockId | line, entityId, entityName, frame, ... })
 * when a breakpoint is hit. A line hit also has values: { position, fields } and note.
 */
export function createWatch({ onBreak = null } = {}) {
  const watch = new Watch();
  watch.onBreak = onBreak;
  return watch;
}

/** A value in a few words. A number has at most two decimals. */
export function valueText(value) {
  if (value === undefined) return '';
  if (value === null) return 'nothing';
  if (Array.isArray(value)) return value.map(valueText).join(', ');
  if (Number.isNaN(value)) return 'not a number';
  if (typeof value === 'number') return String(Math.abs(value) < 1e12 ? Math.round(value * 100) / 100 + 0 : value);
  if (typeof value === 'boolean') return value ? 'yes' : 'no';
  return typeof value === 'object' ? String(value.name) : String(value);
}

// The engine speaks to people who write code. These are the messages that a block can cause and that
// name code; all others are plain already.
const WORDS = [
  [/^Find object found nothing called "([^]*)"\.$/, (name) => `Find object found nothing called '${name}'.`],
  [/^"([^]*)" needs a dynamic rigidbody for applyImpulse$/, (name) => `Push works only on an object with a dynamic rigidbody, and '${name}' has none.`],
  [/^"([^]*)" needs a dynamic rigidbody for velocity$/, (name) => `Set speed works only on an object with a dynamic rigidbody, and '${name}' has none.`],
  [/^"([^]*)" has no sound of its own\. Name one: /, (name) => `'${name}' has no sound of its own. Type the name of a sound in the block.`],
  [/^setSoundEffect: \S+ (must be a number from \S+ to \S+), got /, (rule) => `A number that is wired to Set sound effect ${rule}.`],
  [/^"([^]*)" has no animations$/, (name) => `'${name}' has no animations. Play animation works on a model that has some.`],
  [/^There is no object called "([^]*)" to copy$/, (name) => `Spawn found nothing called '${name}' to copy.`],
  [/^Too many spawned objects \((\d+)\)/, (count) => `There are ${count} spawned objects, and that is the most. Take some away with Remove first.`],
  [/^\w+\.[xyz] must be a number, got |needs three numbers, like |^moveToward needs a number/, () => 'A number here is too large or is not a number. Look at the values that are wired to this block.'],
  [/^"([^]*)" is not a colour\. /, (text) => `'${text}' is not a colour.`],
];

/** The message of a script-error in the words of blocks. */
export function blockError(message) {
  for (const [pattern, say] of WORDS) {
    const found = pattern.exec(message);
    if (found) return say(found[1]);
  }
  return message;
}
