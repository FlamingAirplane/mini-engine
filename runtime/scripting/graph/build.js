// Turns the graph of a visual script into the text of one class (docs/design/visual-scripting.md, section 3).
// Pure: the same graph always gives the same text, and where its blocks lie on the canvas plays no part.

import { LIMITS } from '../../../core/schema.js';
import { PHYSICS_WORDS, LOOK_WORDS, AUDIO_WORDS } from '../../../core/script-words.js';
import { AGAIN, TYPES, blockOf, thenOf, waitsOf } from './blocks.js';
import { GraphError, outputType, readGraph } from './check.js';

/** The most runs of one When that may wait at the same time, with "start another". */
export const MOST_AT_ONCE = 100;

/** The name of every built class. Convert to code (convert.js) gives it another one. */
export const CLASS_NAME = 'VisualScript';

// The compiler and the export look for words in the text of a script. In typed text they mean nothing.
const LISTED = [...PHYSICS_WORDS, ...LOOK_WORDS, ...AUDIO_WORDS];
const WORDS = ['class', 'function', 'const', 'let', 'var', 'setTimeout', 'setInterval', ...LISTED];
const RISKY = new RegExp(String.raw`(?=${WORDS.join('|')})[\s\S]|[^\x20-\x7e]|[<>"\\]`, 'gi');

/** The only place where typed text enters the source: always as one string, in plain ASCII. */
export function quote(text) {
  return `"${text.replace(RISKY, (char) => (char === '"' || char === '\\' ? `\\${char}` : `\\u${char.charCodeAt(0).toString(16).padStart(4, '0')}`))}"`;
}

/** A checked value as code; three numbers for a position. An object can only be this one. */
function literal(type, value) {
  if (type === 'object') return 'this.entity';
  if (type === 'position') return value.map(String);
  return type === 'text' || type === 'colour' ? quote(type === 'colour' ? value.toLowerCase() : value) : String(value);
}

const NAME_LENGTH = 40;
const hasListedWord = (name) => LISTED.some((word) => name.toLowerCase().includes(word.toLowerCase()));

/** "door open?" -> myDoorOpen. A name that says nothing, comes twice or could be searched for gets a number. */
function nameVariables(variables) {
  const names = new Map();
  const taken = new Set();
  for (const { name, index } of variables.values()) {
    const words = name.match(/[A-Za-z0-9]+/g) ?? [];
    let own = `my${words.map((word) => word[0].toUpperCase() + word.slice(1)).join('')}`.slice(0, NAME_LENGTH);
    if (own === 'my' || taken.has(own) || /^myVariable\d+$/.test(own) || hasListedWord(own)) own = `myVariable${index + 1}`;
    taken.add(own);
    names.set(name, own);
  }
  return names;
}

/**
 * Writes the methods of one class. Lines are { text, block }, where `block` is an id or null.
 * With `watch` a line also has `before` and `after`: calls that tell watch.js what runs. They stay
 * out of `text`, so watching cannot change what a script says without it.
 */
class Writer {
  constructor({ variables, order }, watch) {
    this.variables = variables;
    this.names = nameVariables(variables);
    this.lines = [];
    this.depth = 0;
    this.running = 0; // how many When blocks have steps that wait
    this.values = 0; // how many names were given to values
    this.kept = []; // start values of the fields that blocks keep for themselves
    this.usesDt = false; // some step needs this.dt
    this.outputs = new Map(); // "block.output" -> { code, params }
    this.places = watch ? new Map() : null; // block id -> its number in the calls of watch.js
    this.marks = []; // calls that wait for the next line
    this.typed = []; // calls for values without a line of their own, which wait for the block that uses them

    const incoming = new Map();
    for (const { next } of order) for (const to of Object.values(next)) incoming.set(to, (incoming.get(to) ?? 0) + 1);
    this.shared = new Map(); // block that several wires lead to -> the name of its method
    for (const block of order) if (incoming.get(block) > 1) this.shared.set(block, `shared${this.shared.size + 1}`);

    // From the last block to the first: do the steps from here wait, and which outputs from before do they use?
    this.waits = new Set();
    this.uses = new Map();
    for (const block of [...order].reverse()) {
      const after = Object.values(block.next);
      if (waitsOf(block.def, block.set) || after.some((next) => this.waits.has(next))) this.waits.add(block);
      const uses = new Set(block.needs.sources.keys());
      for (const next of after) for (const key of this.uses.get(next)) uses.add(key);
      for (const output of Object.keys(block.def.outputs ?? {})) uses.delete(`${block.id}.${output}`);
      this.uses.set(block, uses);
    }
  }

  line(text, block = null) {
    if (text === '') {
      this.lines.push({ text, block: null });
      return;
    }
    // Steps deep inside others stay at one depth, or their spaces would fill the script.
    this.lines.push({ text: '  '.repeat(Math.min(this.depth, 12)) + text, block, before: this.marks.join(' '), after: '' });
    this.marks.length = 0;
  }

  // --- calls for watch.js ---------------------------------------------------

  place(id) {
    if (!this.places.has(id)) this.places.set(id, this.places.size);
    return this.places.get(id);
  }

  ranCall(id) {
    return `this.ran(${this.place(id)});`;
  }

  /** Numbers go straight into a list: as an argument, each one would leave a few bytes behind. */
  gaveCall(block, output, code) {
    const place = this.place(block.id);
    const put = (part, i) => `this.numbers[${place * 3 + i}] = ${Number.isFinite(Number(part)) ? part : `typeof ${part} === "number" ? ${part} : NaN`};`;
    if (Array.isArray(code)) return `if (this.gaveThree(${place})) { ${code.map(put).join(' ')} }`;
    return outputType(block, output) === 'number' ? `if (this.gaveNumber(${place})) ${put(code, 0)}` : `this.gave(${place}, ${code});`;
  }

  /** The block runs from the next line on. A line may start with "}": before it is also inside. */
  ran(id) {
    if (this.places) this.marks.push(this.ranCall(id));
  }

  /** What a step has given: on the way `on`, or to all that comes after it. */
  gaveOutputs(block, on) {
    if (!this.places) return;
    for (const [output, port] of Object.entries(block.def.outputs ?? {})) {
      if (port.on === on) this.marks.push(this.gaveCall(block, output, this.outputs.get(`${block.id}.${output}`).code));
    }
  }

  /** Reads the inputs of a block that writes lines: the calls for typed values go on the first of them. */
  readAll(block, done) {
    const outer = this.typed;
    this.typed = [];
    const args = this.read(block, done);
    this.marks.push(...this.typed);
    this.typed = outer;
    return args;
  }

  /** A When runs, and gives what its steps use. Its event may come without the usual values. */
  startMarks(when, first) {
    const calls = [this.ranCall(when.id)];
    for (const output of Object.keys(when.def.outputs ?? {})) {
      const key = `${when.id}.${output}`;
      if (!this.uses.get(first).has(key)) continue;
      const { code } = this.outputs.get(key);
      calls.push(this.gaveCall(when, output, Array.isArray(code) ? code.map((part) => part.replaceAll('.', '?.')) : code));
    }
    return calls.join(' ');
  }

  // --------------------------------------------------------------------------

  method(head, write) {
    this.line('');
    this.line(`${head} {`);
    this.depth += 1;
    write();
    this.depth -= 1;
    this.line('}');
  }

  variable({ name, shared }) {
    return shared ? `game.state[${quote(name)}]` : `this.${this.names.get(name)}`;
  }

  /** The code of a block's fields: a chosen word as it is, typed text quoted, a variable by its name. */
  settings(block) {
    const { def, set } = block;
    const settings = {};
    for (const [name, field] of Object.entries(def.fields ?? {})) {
      const typed = Object.hasOwn(set, name) ? set[name] : field.start;
      if (field.variable) settings[name] = this.variable(block.variable);
      else settings[name] = field.choices ? typed : literal(field.type, typed);
    }
    return settings;
  }

  /** The code of a block's fields and inputs. Values that need a line of their own get it here, once. */
  read(block, done) {
    const { def, set, wires, types } = block;
    const args = { types, wired: Object.fromEntries([...Object.keys(wires), ...Object.keys(block.next)].map((name) => [name, true])) };
    Object.assign(args, this.settings(block));
    for (const [name, port] of Object.entries(def.inputs ?? {})) {
      const wire = wires[name];
      if (wire) args[name] = wire.block.def.value ? this.value(wire.block, done) : this.outputs.get(`${wire.block.id}.${wire.output}`).code;
      else args[name] = literal(types[name], Object.hasOwn(set, name) ? set[name] : port.start ?? TYPES[types[name]].start);
      const isObject = types[name] === 'object' && (port.type === 'object' || port.type === 'place');
      if (!isObject || port.optional || args[name] === 'this.entity' || wire.block.def.outputs[wire.output].sure) continue;
      const message = wire.block.def === blockOf('value.find')
        ? `Find object found nothing called "${wire.block.set.name ?? ''}".`
        : `'${def.name}' got no object. Ask with 'Is there' first.`;
      this.line(`if (${args[name]} === null) throw new Error(${quote(message)});`, block.id);
    }
    return args;
  }

  /** The code of a value block; `done` has those that the same step has worked out already. */
  value(block, done) {
    if (done.has(block)) return done.get(block);
    const { def, id } = block;
    let code = def.value(def.inline ? this.read(block, done) : this.readAll(block, done));
    if (def.inline) {
      if (this.places) this.typed.push(this.gaveCall(block, 'value', code));
    } else {
      this.values += 1;
      const name = `v${this.values}`;
      if (block.def.outputs.value.type === 'position') {
        const parts = ['x', 'y', 'z'];
        this.line(`const { ${parts.map((part) => `${part}: ${name}${part}`).join(', ')} } = ${code};`, id);
        code = parts.map((part) => name + part);
      } else {
        this.line(`const ${name} = ${code};`, id);
        code = name;
      }
      if (this.places) this.lines.at(-1).after = this.gaveCall(block, 'value', code);
    }
    done.set(block, code);
    return code;
  }

  /** Names for what a step gives to the steps after it. */
  nameOutputs(block) {
    const out = {};
    for (const [output, { type }] of Object.entries(block.def.outputs ?? {})) {
      const name = `out${this.outputs.size + 1}`;
      out[output] = type === 'position' ? ['x', 'y', 'z'].map((part) => name + part) : name;
      this.outputs.set(`${block.id}.${output}`, { code: out[output], params: [out[output]].flat() });
    }
    return out;
  }

  params(block) {
    return [...new Set([...this.uses.get(block)].flatMap((key) => this.outputs.get(key).params))].join(', ');
  }

  /** Writes this block and all that come after it, up to steps that several wires share. */
  steps(first, inside = null) {
    for (let block = first; block; ) {
      const { def, id, next } = block;
      if (this.shared.has(block) && block !== inside) {
        this.line(`${this.waits.has(block) ? 'yield* ' : ''}this.${this.shared.get(block)}(${this.params(block)});`, id);
        return;
      }
      this.ran(id);
      const args = this.readAll(block, new Map());
      if (def.keeps) args.own = `this.kept${this.kept.push(def.keeps)}`;
      args.out = this.nameOutputs(block);
      let waited = false; // it goes on in a later frame than it began, so it runs once more
      for (const part of def.run(args)) {
        if (typeof part !== 'string') {
          const inner = next[part.output];
          if (waited && inner && def.ways !== 'one') this.ran(id);
          this.gaveOutputs(block, part.output);
          if (inner) this.steps(inner);
          waited ||= this.waits.has(inner);
          continue;
        }
        // Braces around go() set the depth: "}" and "} else {" step back, "... {" steps in.
        if (part.startsWith('}')) this.depth -= 1;
        this.line(part, id);
        if (part.endsWith('{')) this.depth += 1;
        waited ||= waitsOf(def, block.set);
      }
      this.gaveOutputs(block);
      const then = thenOf(def);
      if (waited && next[then]) this.ran(id);
      block = then ? next[then] : null;
    }
  }

  /** What the When blocks give to the steps: the words of their event function that hold it. */
  nameGiven(when, head, args) {
    const { def } = when;
    const param = /\((.*)\)/.exec(head)[1];
    const given = typeof def.gives === 'function' ? def.gives(args) : def.gives ?? {};
    for (const [output, code] of Object.entries(given)) {
      const isPosition = def.outputs[output].type === 'position';
      this.outputs.set(`${when.id}.${output}`, { code: isPosition ? ['x', 'y', 'z'].map((part) => `${code}.${part}`) : code, params: [param] });
    }
  }

  /** The steps of one When, inside its condition if it has one. Steps with a wait go to `waiting`. */
  start({ when, only }, waiting) {
    const first = when.next.next;
    const marks = this.places ? this.startMarks(when, first) : '';
    const watch = (text) => { if (marks) this.marks.push(text); };
    if (only) {
      this.line(`if (${only}) {`, when.id);
      this.depth += 1;
    }
    if (!this.waits.has(first)) {
      watch(marks);
      this.steps(first);
    } else {
      const run = { id: this.running, first };
      this.running += 1;
      waiting.push(run);
      const start = `this.go(${run.id}, this.steps${run.id + 1}(${this.params(first)}));`;
      if (when.set.again === AGAIN[1]) {
        const message = `'${when.def.name}' has ${MOST_AT_ONCE} runs that still wait, and cannot start another.`;
        this.line(`if (this.waiting[${run.id}] >= ${MOST_AT_ONCE}) throw new Error(${quote(message)});`, when.id);
        watch(marks);
        this.line(start, when.id);
      } else {
        watch(`if (this.waiting[${run.id}] < 1) { ${marks} }`);
        this.line(`if (this.waiting[${run.id}] < 1) ${start}`, when.id);
      }
    }
    if (only) {
      this.depth -= 1;
      this.line('}', when.id);
    }
  }

  /**
   * One function that the engine or a timer calls. Several When blocks for the same event run in it
   * one after the other. `before` are lines of the builder's own: { text, block }.
   */
  event(head, whens, before = []) {
    const waiting = [];
    this.method(head, () => {
      for (const { text, block } of before) this.line(text, block);
      for (const when of whens) this.start(when, waiting);
    });
    for (const { id, first } of waiting) this.method(`* steps${id + 1}(${this.params(first)})`, () => this.steps(first));
  }

  sharedSteps() {
    for (const [block, name] of this.shared) {
      this.method(`${this.waits.has(block) ? '* ' : ''}${name}(${this.params(block)})`, () => this.steps(block, block));
    }
  }

  /** Runs steps up to the next wait, and goes on when it is over. The engine's timers follow game time. */
  waitingMethods() {
    if (this.running === 0) return;
    this.method('go(id, steps)', () => {
      this.line('this.waiting[id] += 1;');
      this.line('this.resume(id, steps);');
    });
    this.method('resume(id, steps)', () => {
      this.line('const { done, value } = steps.next();');
      this.line('if (done) this.waiting[id] -= 1;');
      this.line('else setTimeout(() => this.resume(id, steps), value * 1000);');
    });
  }

  /** The lines at the top of the class, known only after all methods. */
  fields() {
    const lines = [];
    if (this.usesDt) lines.push('dt = 1 / 60;');
    for (const variable of this.variables.values()) {
      if (!variable.shared) lines.push(`${this.names.get(variable.name)} = ${this.startOf(variable)};`);
    }
    this.kept.forEach((start, i) => lines.push(`kept${i + 1} = ${start};`));
    if (this.running > 0) lines.push(`waiting = [${Array(this.running).fill(0).join(', ')}];`);
    return lines.map((text) => ({ text: `  ${text}`, block: null }));
  }

  startOf({ type, start }) {
    if (type === 'object') return 'null';
    const code = literal(type, start);
    return Array.isArray(code) ? `[${code.join(', ')}]` : code;
  }
}

/** A line with the calls for watch.js around it. It stays one line. */
function watchedLine({ text, before = '', after = '' }) {
  const start = text.length - text.trimStart().length;
  return text.slice(0, start) + [before, text.slice(start), after].filter(Boolean).join(' ');
}

/**
 * Builds a visual script.
 * @param {object} graph as in the scene file
 * @param {{ className?: string, watch?: boolean }} [options] `className`: a name that classNameFor()
 *   (convert.js) gave. `watch`: only for watch.js, see there; never store that text in a scene
 * @returns {{ source: string, lines: Array<string|null>, plain?: string, places?: string[] }} `lines[n]`
 *   is the id of the block that made line n + 1, or null for the lines around the blocks. With `watch`,
 *   `source` has the same lines with calls in them, `plain` is the text without them, and `places[n]` is
 *   the id of the block that says n in its calls
 * @throws {GraphError} when the graph cannot be built; `problems` says why
 */
export function buildGraph(graph, { className = CLASS_NAME, watch = false } = {}) {
  const { problems, plan } = readGraph(graph);
  if (!plan) throw new GraphError(problems);

  const writer = new Writer(plan, watch);
  writer.depth = 1;
  // The first script that starts gives a variable of the whole game its start value.
  const before = [...plan.variables.values()].filter(({ shared }) => shared)
    .map((variable) => ({ text: `${writer.variable(variable)} ??= ${writer.startOf(variable)};`, block: null }));
  const events = new Map(); // the head of a function -> the When blocks that run in it
  const inEvent = (head) => events.get(head) ?? events.set(head, []).get(head);
  if (before.length) inEvent('onStart()');
  const timed = []; // When blocks with a timer and a function of their own
  for (const when of plan.whens) {
    if (!when.next.next) continue; // nothing to do then
    const { def } = when;
    const args = writer.settings(when);
    const head = typeof def.event === 'function' ? def.event(args) : def.event;
    writer.nameGiven(when, head, args);
    if (def.interval) {
      inEvent(head);
      timed.push({ when, seconds: def.interval(args) });
    } else inEvent(head).push({ when, only: def.only?.(args) ?? null });
  }
  timed.forEach(({ when, seconds }, i) => before.push({ text: `setInterval(() => this.every${i + 1}(), ${seconds} * 1000);`, block: when.id }));

  // Steps that move by the second find the seconds of the last frame in this.dt, also after a wait.
  writer.usesDt = plan.order.some((block) => block.def.usesDt?.(writer.settings(block)));
  if (writer.usesDt) inEvent('onUpdate(dt)');
  const dtLine = { text: 'this.dt = dt;', block: null };

  for (const [head, whens] of events) {
    if (head === 'onStart()') writer.event(head, whens, before);
    else writer.event(head, whens, head === 'onUpdate(dt)' && writer.usesDt ? [dtLine] : []);
  }
  timed.forEach(({ when }, i) => writer.event(`every${i + 1}()`, [{ when, only: null }]));
  writer.sharedSteps();
  writer.waitingMethods();

  const fields = writer.fields();
  const body = [...fields, ...(fields.length ? writer.lines : writer.lines.slice(1))]; // no empty line at the top
  const all = [{ text: `class ${className} extends Script {`, block: null }, ...body, { text: '}', block: null }];
  const source = all.map(({ text }) => text).join('\n');
  if (source.length > LIMITS.graphSourceMax) {
    throw new GraphError([{ message: `These blocks make a script of ${Math.ceil(source.length / 1024)} KB, and the most is ${LIMITS.graphSourceMax / 1024} KB. Split them over two scripts, or store values in variables.` }]);
  }
  const lines = all.map(({ block }) => block);
  if (!watch) return { source, lines };
  return { source: all.map(watchedLine).join('\n'), lines, plain: source, places: [...writer.places.keys()] };
}
