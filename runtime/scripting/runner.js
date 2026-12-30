// Runs the scripts of one game: makes an instance of the script's class for every object, calls
// its functions, delivers messages, keeps timers, and turns errors into events.

import {
  HANDLERS, ScriptFormError, compileScript, errorMessage, errorTag, findProblem, meantHandler, runtimeErrorLine,
} from './compile.js';
import { effectiveSettings } from '../../core/index.js';

const USED_NAME = /[.'"`]([\p{ID_Start}$_][\p{ID_Continue}$]*)/gu; // this.open, 'open'
const UNKNOWN_NAME = /^(?:(\S+) is not defined|Can't find variable: (\S+))$/;

/** The most messages that are delivered in one frame, so that answering each other cannot freeze the page. */
export const MOST_MESSAGES = 10_000;

/** The scripts on an object that are switched on, in running order: the first, then `more`. */
function scriptsOn(record) {
  const spec = record.data.components.script;
  if (!spec) return [];
  return [spec, ...(spec.more ?? [])].filter((script) => script.enabled !== false);
}

/** Does one of the object's running scripts have this function? */
function listens(record, handler) {
  const { scripts } = record;
  for (let i = 0; i < scripts.length; i++) if (!scripts[i].dead && scripts[i].handlers[handler]) return true;
  return false;
}

export class ScriptRunner {
  /**
   * @param {object} options
   * @param {import('./world.js').World} options.world
   * @param {(error: {entityId: string, scriptId: string, line: number|null, message: string}) => void} options.onError
   * @param {boolean} [options.debug] offers code-line hooks to a watcher; false unless the editor asks
   */
  constructor({ world, onError, debug = false }) {
    this.world = world;
    this.onError = onError;
    this.debug = debug === true; // a watcher adds code-line hooks only when this is true
    this.game = null; // set by the player
    this.time = 0;
    this.current = null; // the instance whose code is running, for game.log
    this.stopped = false;

    this.compiled = new Map(); // script id -> compiled script, or null when it cannot be used
    this.refused = new Set(); // script ids whose problem has been reported
    this.entity = null; // whose instance is being made now
    this.owners = new WeakMap(); // script object -> instance, for scripts with timers
    this.Script = this.makeBaseClass();
    this.starting = [];
    this.updating = [];
    this.updatesStale = false;

    // Two message queues that swap: a message sent while one is emptied waits for the next step.
    this.inbox = { records: [], names: [], data: [], size: 0 };
    this.outbox = { records: [], names: [], data: [], size: 0 };
    this.delivered = 0; // messages handed over in this frame
    this.flooded = false; // the error about too many has been given
    this.toldMood = world.mood; // onMood has been called for this one

    this.timers = [];
    this.timerCount = 0;
    this.clickHandlers = 0;

    world.onCreated = (record) => this.attach(record);
    world.onDestroying = (record) => this.detach(record);
    world.send = (record, name, data) => this.send(record, name, data);
    world.getScript = (record, className) => this.getScript(record, className);
    world.getTime = () => this.time;
  }

  /** The class every script extends. Its part runs first, so fields can already use this.entity. */
  makeBaseClass() {
    const runner = this;
    return class Script {
      constructor() {
        const { entity } = runner;
        if (!entity) throw new Error('The engine makes the scripts. To add an object, use game.spawn');
        runner.entity = null;
        this.entity = entity;
      }

      get game() { return runner.game; }
      /** A short way to this.entity.screen, as the design writes it. */
      get screen() { return this.entity.screen; }
    };
  }

  /** Compiles every script that is in use. Reports each broken one once, with its line. */
  async compileAll() {
    for (const record of this.world.live) {
      for (const { src } of scriptsOn(record)) {
        if (this.compiled.has(src)) continue;
        await this.compile(src, record.id);
        if (this.stopped) return;
      }
    }
  }

  /** The script is ready when this returns; the promise ends when its mistakes are known. */
  async compile(scriptId, entityId) {
    try {
      const compiled = compileScript(this.sourceOf(scriptId));
      this.compiled.set(scriptId, compiled);
      if (compiled.doubtful) await this.report(scriptId, entityId, null);
    } catch (error) {
      await this.report(scriptId, entityId, error);
    }
  }

  sourceOf(scriptId) {
    return this.world.scene.scripts[scriptId]?.source ?? '';
  }

  /** Looks for the mistake in a script. If there is one, nobody gets this script. */
  async report(scriptId, entityId, error) {
    if (error) this.compiled.set(scriptId, null);
    const problem = await findProblem(this.sourceOf(scriptId), error);
    if (problem) this.refuse(scriptId, entityId, problem.line, problem.message);
  }

  refuse(scriptId, entityId, line, message) {
    this.compiled.set(scriptId, null);
    if (this.stopped || this.refused.has(scriptId)) return;
    this.refused.add(scriptId);
    this.onError({ entityId, scriptId, line, message });
  }

  attachAll() {
    for (const record of this.world.live) this.attach(record);
  }

  /** Gives an object its own instance of each of its scripts. Their onStart runs in startNew(). */
  attach(record) {
    for (const { src, values } of scriptsOn(record)) {
      if (this.stopped) return;
      this.attachOne(record, src, values);
    }
  }

  /** `values`: this object's overrides of the script's exposed fields (script settings), if any. */
  attachOne(record, src, values) {
    // First use of this script is a spawned object: compile now, look for the line later.
    if (!this.compiled.has(src)) this.compile(src, record.id);
    const compiled = this.compiled.get(src);
    if (!compiled) return;
    const previous = this.current;
    this.current = { record, scriptId: src, compiled: null }; // while the text above the class runs
    try {
      if (!compiled.Class) this.load(src, compiled);
    } catch (error) {
      if (error instanceof ScriptFormError) this.report(src, record.id, error);
      else this.refuse(src, record.id, runtimeErrorLine(error, compiled), this.describe(error, compiled));
      return;
    } finally {
      this.current = previous;
    }

    const instance = {
      record,
      scriptId: src,
      compiled,
      script: null, // the object made from the script's class
      handlers: {},
      dead: false,
      started: false,
    };
    record.scripts.push(instance);
    this.current = instance;
    this.entity = record.api;
    try {
      instance.script = new compiled.Class();
      // The exposed fields this object uses: the defaults with its own overrides. Read-only, like the scene data.
      instance.script.settings = Object.freeze(effectiveSettings(this.world.scene.scripts, src, values));
      if (compiled.usesTimers) this.owners.set(instance.script, instance);
      for (const handler of HANDLERS) {
        const fn = instance.script[handler];
        instance.handlers[handler] = typeof fn === 'function' ? fn : null;
      }
    } catch (error) {
      this.fail(instance, error);
    } finally {
      this.current = previous;
      this.entity = null;
    }
    if (instance.dead) return;
    if (!compiled.namesChecked) this.checkNames(instance);
    if (instance.handlers.onClick) this.clickHandlers += 1;
    this.starting.push(instance);
  }

  /**
   * Warns about functions that look like a misspelled event function. Runs once per script, with
   * its first object, because `onclick = () => {}` is not in the class. A function that some script
   * uses by name is not a mistake.
   */
  checkNames({ script, scriptId, compiled }) {
    compiled.namesChecked = true;
    const meant = new Map();
    for (let part = script; part && part !== this.Script.prototype; part = Object.getPrototypeOf(part)) {
      for (const [name, { value }] of Object.entries(Object.getOwnPropertyDescriptors(part))) {
        const handler = typeof value === 'function' ? meantHandler(name) : null;
        if (handler) meant.set(name, handler);
      }
    }
    if (meant.size === 0) return;
    const { scripts } = this.world.scene;
    for (const { source } of Object.values(scripts)) {
      for (const [, name] of String(source ?? '').matchAll(USED_NAME)) meant.delete(name);
    }
    for (const [name, handler] of meant) {
      this.world.warn(`Script "${scripts[scriptId].name ?? scriptId}": the engine never calls "${name}". Did you mean "${handler}"?`);
    }
  }

  /** Runs the script's text and gives its class. */
  load(scriptId, compiled) {
    const timers = this.timerFunctions(scriptId, compiled);
    compiled.Class = compiled.load(this.Script, this.game, timers.setTimeout, timers.clear, timers.setInterval, timers.clear);
    compiled.className = compiled.Class.name;
    compiled.usesTimers = /\bset(Timeout|Interval)\b/.test(this.sourceOf(scriptId));
    if (compiled.usesTimers) this.trackMethods(compiled.Class.prototype);
  }

  /**
   * A timer belongs to the object whose method started it, also when another script called that
   * method. Only scripts that use timers pay for this.
   */
  trackMethods(prototype) {
    const runner = this;
    for (const [name, property] of Object.entries(Object.getOwnPropertyDescriptors(prototype))) {
      const method = property.value;
      if (name === 'constructor' || typeof method !== 'function') continue;
      property.value = function tracked(...args) {
        const previous = runner.current;
        runner.current = runner.owners.get(this) ?? previous;
        try {
          return method.apply(this, args);
        } finally {
          runner.current = previous;
        }
      };
      Object.defineProperty(prototype, name, property);
    }
  }

  /** The object made from the class with this name, for entity.getScript(). */
  getScript(record, className) {
    for (const { dead, script, compiled } of record.scripts) {
      if (!dead && script && compiled.className === className) return script;
    }
    return null;
  }

  detach(record) {
    for (const instance of record.scripts) if (instance.started) this.call(instance, 'onDestroy');
    for (const instance of record.scripts) this.kill(instance);
  }

  kill(instance) {
    if (instance.dead) return;
    instance.dead = true;
    this.updatesStale = true;
    if (instance.handlers.onClick) this.clickHandlers -= 1;
    for (const timer of this.timers) if (timer.instance === instance) timer.dead = true;
  }

  fail(instance, error) {
    if (instance.dead) return;
    this.kill(instance);
    this.onError({
      entityId: instance.record.id,
      scriptId: instance.scriptId,
      line: runtimeErrorLine(error, instance.compiled),
      message: this.describe(error, instance.compiled, instance.script),
    });
  }

  /** The error's own words, plus a hint for the two mistakes that are hard to see. */
  describe(error, compiled, script = null) {
    let message = errorMessage(error);
    const unknown = UNKNOWN_NAME.exec(message);
    const name = unknown?.[1] ?? unknown?.[2];
    if (name && (name === 'entity' || (script && name in script))) message += `. Did you mean this.${name}?`;
    const tag = errorTag(error);
    if (tag && tag !== compiled.tag) {
      for (const [id, other] of this.compiled) {
        if (other?.tag === tag) message += ` (in "${this.world.scene.scripts[id].name ?? id}", line ${runtimeErrorLine(error, other)})`;
      }
    }
    return message;
  }

  run(instance, fn, a, b) {
    const previous = this.current;
    this.current = instance;
    try {
      const result = fn.call(instance.script, a, b);
      // An async function fails later; its errors count too.
      if (result !== null && typeof result === 'object' && typeof result.then === 'function') {
        result.then(undefined, (error) => {
          if (!this.stopped) this.fail(instance, error);
        });
      }
    } catch (error) {
      this.fail(instance, error);
    } finally {
      this.current = previous;
    }
  }

  call(instance, handler, a, b) {
    if (instance.dead || this.stopped) return;
    const fn = instance.handlers[handler];
    if (fn) this.run(instance, fn, a, b);
  }

  /** Calls a handler in every running script of an object that is not on its way out. */
  callRecord(record, handler, a, b) {
    if (!record) return;
    const { scripts } = record;
    for (let i = 0; i < scripts.length && record.alive && !record.doomed; i++) this.call(scripts[i], handler, a, b);
  }

  // --- the frame -----------------------------------------------------------

  /** onStart for new objects. Objects they spawn start in the next frame. */
  startNew() {
    const count = this.starting.length;
    if (count === 0) return;
    for (let i = 0; i < count; i++) {
      if (this.stopped) return;
      const instance = this.starting[i];
      if (instance.dead || instance.record.doomed) continue;
      instance.started = true;
      this.call(instance, 'onStart');
      if (!instance.dead && instance.handlers.onUpdate) this.updating.push(instance);
    }
    this.starting.splice(0, count);
  }

  update(dt) {
    this.time += dt;
    this.delivered = 0;
    this.runTimers();
    const list = this.updating;
    for (let i = 0; i < list.length; i++) {
      const instance = list[i];
      if (instance.dead || instance.record.doomed) continue;
      this.run(instance, instance.handlers.onUpdate, dt);
      if (this.stopped) return;
    }
    if (this.updatesStale) {
      this.updatesStale = false;
      let kept = 0;
      for (let i = 0; i < list.length; i++) if (!list[i].dead) list[kept++] = list[i];
      list.length = kept;
    }
  }

  /** The object that was hit, or the nearest parent that listens for clicks. */
  click(record, hit) {
    for (let r = record; r; r = r.parent) {
      if (listens(r, 'onClick')) {
        this.callRecord(r, 'onClick', hit);
        return;
      }
    }
  }

  // --- messages ------------------------------------------------------------

  send(record, name, data) {
    if (this.stopped) return;
    const box = this.inbox;
    // What waits is limited too, or one frame of answers would fill the memory.
    if (box.size >= MOST_MESSAGES) {
      this.flood(record, name);
      return;
    }
    box.records[box.size] = record;
    box.names[box.size] = name;
    box.data[box.size] = data;
    box.size += 1;
  }

  broadcast(name, data) {
    const { live } = this.world;
    for (let i = 0; i < live.length; i++) {
      if (!listens(live[i], 'onMessage')) continue;
      this.send(live[i], name, data);
      if (this.inbox.size >= MOST_MESSAGES) return; // no room for the rest either
    }
  }

  deliver() {
    if (this.world.mood !== this.toldMood) this.tellMood();
    const box = this.inbox;
    if (box.size === 0) return;
    this.inbox = this.outbox;
    this.outbox = box;
    for (let i = 0; i < box.size; i++) {
      if (this.delivered < MOST_MESSAGES) {
        this.delivered += 1;
        this.callRecord(box.records[i], 'onMessage', box.names[i], box.data[i]);
      } else this.flood(box.records[i], box.names[i]); // dropped
      box.records[i] = undefined;
      box.data[i] = undefined;
    }
    box.size = 0;
  }

  /** onMood everywhere, once for each step: two scripts that answer with another mood cannot freeze the page. */
  tellMood() {
    const { live, mood } = this.world;
    this.toldMood = mood;
    for (let i = 0; i < live.length && !this.stopped; i++) this.callRecord(live[i], 'onMood', mood);
  }

  /** A message over the limit. One error for the whole game says so: the list must not fill up. */
  flood(record, name) {
    if (this.flooded || this.stopped) return;
    this.flooded = true;
    // The script that sends it, or the one that would have heard it.
    const from = this.current ?? { record, scriptId: record.scripts[0]?.scriptId ?? null };
    this.onError({
      entityId: from.record.id,
      scriptId: from.scriptId,
      line: null,
      message: `More than ${MOST_MESSAGES} messages in one frame, so the rest were dropped. Two objects may be answering each other (the message "${String(name).slice(0, 60)}" to "${record.data.name}").`,
    });
  }

  // --- timers, in game time ------------------------------------------------

  timerFunctions(scriptId, compiled) {
    const add = (fn, ms, repeat, args) => {
      if (typeof fn !== 'function') throw new TypeError('A timer needs a function');
      // Nobody's: started above the class, or after an await. It lives until Stop.
      const instance = this.current?.compiled === compiled ? this.current : null;
      if (this.stopped || instance?.dead) return 0;
      const wait = Math.max(0, Number(ms) || 0) / 1000;
      this.timerCount += 1;
      this.timers.push({
        id: this.timerCount, instance, scriptId, compiled, call: () => fn(...args), at: this.time + wait, every: repeat ? wait : null, dead: false,
      });
      return this.timerCount;
    };
    return {
      setTimeout: (fn, ms, ...args) => add(fn, ms, false, args),
      setInterval: (fn, ms, ...args) => add(fn, ms, true, args),
      clear: (id) => {
        for (const timer of this.timers) if (timer.id === id) timer.dead = true;
      },
    };
  }

  runTimers() {
    const { timers } = this;
    const count = timers.length;
    if (count === 0) return;
    for (let i = 0; i < count; i++) {
      const timer = timers[i];
      if (timer.dead || timer.at > this.time) continue;
      if (timer.every === null) timer.dead = true;
      else timer.at = Math.max(timer.at + timer.every, this.time); // at most once per frame
      if (timer.instance) this.run(timer.instance, timer.call);
      else this.runFree(timer);
      if (this.stopped) return;
    }
    let kept = 0;
    for (let i = 0; i < timers.length; i++) if (!timers[i].dead) timers[kept++] = timers[i];
    timers.length = kept;
  }

  runFree(timer) {
    try {
      timer.call();
    } catch (error) {
      timer.dead = true;
      const { scriptId, compiled } = timer;
      this.onError({ entityId: null, scriptId, line: runtimeErrorLine(error, compiled), message: this.describe(error, compiled) });
    }
  }

  stop() {
    this.stopped = true;
    this.timers.length = 0;
    this.updating.length = 0;
    this.starting.length = 0;
    this.inbox.size = 0;
    this.outbox.size = 0;
  }
}

