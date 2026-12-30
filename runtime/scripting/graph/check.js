// Checks a visual script before it is built: known blocks, fitting types, no circles, no endless work
// (docs/design/visual-scripting.md, sections 1 and 3). Pure: no page, no clock, no random.
// Core has checked the shape of a graph in a scene; a graph from anywhere else gets the same check here.

import { EngineError } from '../../../core/errors.js';
import { validateGraph } from '../../../core/graph-format.js';
import { TYPES, blockOf, outsOf, thenOf, waitsOf } from './blocks.js';

/** The most blocks one event may run at once, without a Wait. */
export const MOST_WORK = 10_000;

const CIRCLE = 'This would go round in a circle. Use Repeat, or Every N seconds.';
const ITSELF = 'This value would need itself to be worked out.';
const COLOUR = /^#[0-9a-f]{6}$/i;

/**
 * A graph that cannot be built. `problems` lists what is wrong: { message, block?, input?, output?, wire?, path? },
 * where `wire` is a place in the list of wires, and `path` is there when the shape itself is wrong.
 */
export class GraphError extends EngineError {
  constructor(problems) {
    const named = problems.slice(0, 8).map(({ message, block, input, path }) => {
      const where = path ?? (block && `${block}${input ? `.${input}` : ''}`);
      return where ? `${where}: ${message}` : message;
    });
    if (problems.length > 8) named.push(`... and ${problems.length - 8} more`);
    super('GRAPH_INVALID', named.join('\n'), { problems });
    this.name = 'GraphError';
    this.problems = problems;
  }
}

/** The type of a typed value. Text can also be meant as a colour. */
function typeOfTyped(value) {
  if (Array.isArray(value)) return 'position';
  return { number: 'number', string: 'text', boolean: 'yes-no' }[typeof value];
}

/** What is wrong with a value typed for this port, or null. */
function typedProblem(port, type, value) {
  const own = typeOfTyped(value);
  if (type === 'object') return `'${port.label}' needs an object. Connect one, or leave it empty for this object.`;
  if (type === 'colour' ? !(own === 'text' && COLOUR.test(value)) : own !== type) {
    return `'${port.label}' needs ${TYPES[type].words}${type === 'colour' ? ' like #ff8800' : ''}.`;
  }
  if (type !== 'number') return null;
  if (port.min !== undefined && value < port.min) return `'${port.label}' cannot be less than ${port.min}.`;
  if (port.max !== undefined && value > port.max) return `'${port.label}' cannot be more than ${port.max}.`;
  return port.whole && !Number.isInteger(value) ? `'${port.label}' needs a whole number.` : null;
}

/** What to put between two types that do not fit. */
function between(from, to) {
  if (to === 'yes-no') return from === 'object' ? " Put an 'Is there' between them." : ' Put a Compare between them.';
  if (to === 'position' && from === 'object') return " Put a 'Position of' between them.";
  if (to === 'position' && from === 'number') return " Put a 'Position' between them.";
  if (to === 'text') return " Put a 'Text' between them.";
  return '';
}

const quoted = (block) => `'${block.def.name}'`;

/** Reads the variables: name -> { name, type, start, shared, index }. */
function readVariables(list, problems) {
  const variables = new Map();
  list.forEach(({ name, type, start, shared = false }, index) => {
    const fail = (message) => problems.push({ message, variable: name });
    if (variables.has(name)) fail(`Two variables are called '${name}'. Give one another name.`);
    else if (!Object.hasOwn(TYPES, type)) fail(`The variable '${name}' has a type that does not exist: '${type}'. Use one of: ${Object.keys(TYPES).join(', ')}.`);
    else {
      const wrong = start === undefined ? null : typedProblem({ label: name }, type, start);
      if (wrong) fail(type === 'object' ? `The variable '${name}' is for an object, so it starts empty. Leave out its start.` : `The variable ${wrong}`);
    }
    if (!variables.has(name)) variables.set(name, { name, type, start: start ?? TYPES[type]?.start, shared, index });
  });
  return variables;
}

/** Finds the entry of a block and checks what was typed into it. */
function readBlock(raw, index, variables, problems) {
  const { id, type, set = {} } = raw;
  const def = blockOf(type);
  if (!def) {
    problems.push({ block: id, message: `There is no block '${type}'.` });
    return null;
  }
  const block = { id, index, def, set, variable: null, types: {}, wires: {}, next: {} };
  const { fields = {}, inputs = {} } = def;
  const fail = (input, message) => problems.push({ block: id, input, message });

  for (const [name, field] of Object.entries(fields)) {
    const typed = Object.hasOwn(set, name) ? set[name] : field.start;
    if (field.variable) {
      block.variable = typeof typed === 'string' ? variables.get(typed) ?? null : null;
      if (typed === undefined) fail(name, `Choose a variable for ${quoted(block)}.`);
      else if (!block.variable) fail(name, `There is no variable '${typed}'. Add it first.`);
      else if (field.variable !== true && Object.hasOwn(TYPES, block.variable.type) && !field.variable.includes(block.variable.type)) {
        fail(name, `${quoted(block)} needs ${field.variable.map((kind) => TYPES[kind].words).join(' or ')}, but the variable '${typed}' is ${TYPES[block.variable.type].words}.`);
      }
    } else if (field.choices) {
      if (!field.choices.includes(typed)) fail(name, `'${field.label}' can be: ${field.choices.join(', ')}.`);
    } else {
      const wrong = typedProblem(field, field.type, typed);
      if (wrong) fail(name, wrong);
    }
  }
  if (def.refuse) {
    const valueOf = (name) => (Object.hasOwn(set, name) ? set[name] : fields[name]?.start);
    for (const { input, message } of def.refuse(valueOf)) fail(input, message);
  }
  for (const [name, port] of Object.entries(inputs)) {
    block.types[name] = port.type === 'variable' ? block.variable?.type : port.type;
  }
  if (block.variable) block.types.variable = block.variable.type;
  for (const name of Object.keys(set)) {
    if (!Object.hasOwn(fields, name) && !Object.hasOwn(inputs, name)) fail(name, `${quoted(block)} has no input '${name}'.`);
  }
  return block;
}

export const outputType = (block, output) => {
  const { type } = block.def.outputs[output];
  if (type === 'chosen') { // by the field `kind`; a kind that is not in its list has its own message
    const { choices, start } = block.def.fields.kind;
    const kind = Object.hasOwn(block.set, 'kind') ? block.set.kind : start;
    return choices.includes(kind) ? kind : undefined;
  }
  return type === 'variable' ? block.variable?.type : type;
};

/** Puts the wires on the blocks: `wires` for values (input -> { block, output }), `next` for steps. */
function readWires(wires, blocks, problems) {
  wires.forEach(([start, end], wire) => {
    const [from, output] = start.split('.');
    const [to, input] = end.split('.');
    const a = blocks.get(from);
    const b = blocks.get(to);
    if (!a || !b) return; // an unknown block has its own message
    const fail = (message) => problems.push({ block: to, input, wire, message });
    const isStep = Object.hasOwn(outsOf(a.def), output);
    if (!isStep && !Object.hasOwn(a.def.outputs ?? {}, output)) {
      problems.push({ block: from, output, wire, message: `${quoted(a)} has no output '${output}'.` });
    } else if (b.def.run && input === 'run') {
      if (!isStep) fail(`${quoted(a)} gives a value there. Only steps can start ${quoted(b)}.`);
      else if (a.next[output]) {
        problems.push({ block: from, output, wire, message: `'${outsOf(a.def)[output]}' of ${quoted(a)} already goes to ${quoted(a.next[output])}. Use a Sequence to start more than one.` });
      } else a.next[output] = b;
    } else if (Object.hasOwn(b.def.fields ?? {}, input)) fail(`'${b.def.fields[input].label}' is chosen in the block ${quoted(b)}. It cannot be wired.`);
    else if (!Object.hasOwn(b.def.inputs ?? {}, input)) fail(`${quoted(b)} has no input '${input}'.`);
    else if (isStep) fail(`'${b.def.inputs[input].label}' needs a value, but '${outsOf(a.def)[output]}' of ${quoted(a)} starts steps.`);
    else if (b.wires[input]) fail(`'${b.def.inputs[input].label}' already has a wire. Take that one away first.`);
    else b.wires[input] = { block: a, output, wire };
  });
}

/** Do the types fit? Also settles the type of "any" inputs, and of inputs that must be the same. */
function checkTypes(block, problems) {
  const { def, set, wires, types } = block;
  const inputs = Object.entries(def.inputs ?? {});
  const fail = (input, message) => problems.push({ block: block.id, input, wire: wires[input]?.wire, message });
  const given = (input) => {
    if (wires[input]) return outputType(wires[input].block, wires[input].output);
    return Object.hasOwn(set, input) ? typeOfTyped(set[input]) : undefined;
  };

  for (const [name, port] of inputs) {
    const type = types[name];
    const from = given(name);
    if (type === 'place') { // an object, or a position
      types[name] = wires[name] && from === 'object' ? 'object' : 'position';
      if (wires[name] && from !== undefined && from !== 'object' && from !== 'position' && Object.hasOwn(TYPES, from)) {
        fail(name, `${quoted(wires[name].block)} gives ${TYPES[from].words}, but '${port.label}' needs an object or a position.${between(from, 'position')}`);
      } else if (!wires[name] && Object.hasOwn(set, name)) {
        const wrong = typedProblem(port, 'position', set[name]);
        if (wrong) fail(name, wrong);
      }
    } else if (type === 'any') types[name] = from ?? 'text';
    else if (type === 'same' || type === undefined) continue;
    else if (wires[name]) {
      if (from === undefined || from === type || !Object.hasOwn(TYPES, type) || !Object.hasOwn(TYPES, from)) continue;
      fail(name, `${quoted(wires[name].block)} gives ${TYPES[from].words}, but '${port.label}' needs ${TYPES[type].words}.${between(from, type)}`);
    } else if (Object.hasOwn(set, name) && Object.hasOwn(TYPES, type)) {
      const wrong = typedProblem(port, type, set[name]);
      if (wrong) fail(name, wrong);
    }
  }

  const alike = inputs.filter(([, port]) => port.type === 'same').map(([name]) => name);
  if (alike.length === 0) return;
  const [a, b] = alike;
  const type = [given(a), given(b)].find((one, i) => one && wires[alike[i]]) ?? given(a) ?? given(b) ?? 'number';
  for (const name of alike) {
    types[name] = type;
    const own = given(name);
    if (own === undefined || own === type || (type === 'colour' && !wires[name] && COLOUR.test(set[name]))) continue;
    fail(name, `${quoted(block)} needs two values of the same type, but one is ${TYPES[type].words} and the other is ${TYPES[own].words}.`);
    return;
  }
  if ((set.how === '<' || set.how === '>') && type !== 'number') {
    fail(a, `${quoted(block)} can say which is smaller only for numbers. Use = or not = here.`);
  }
}

/** Follows `links` from every block and reports each link that closes a circle. */
function findCircles(blocks, links, report) {
  const state = new Map(); // block -> 'open' while its links are followed, then 'done'
  const visit = (block) => {
    state.set(block, 'open');
    for (const link of links(block)) {
      if (state.get(link.block) === 'open') report(block, link);
      else if (!state.has(link.block)) visit(link.block);
    }
    state.set(block, 'done');
  };
  for (const block of blocks) if (!state.has(block)) visit(block);
}

/** The value blocks a block needs, and the outputs of steps: `sources`, key -> { block, output, user, input }. */
function readNeeds(block) {
  const values = new Set();
  const sources = new Map();
  const visit = (user) => {
    for (const [input, { block: from, output }] of Object.entries(user.wires)) {
      if (!from.def.value) {
        const key = `${from.id}.${output}`;
        if (!sources.has(key)) sources.set(key, { key, block: from, output, user, input });
      } else if (!values.has(from)) {
        values.add(from);
        visit(from);
      }
    }
  };
  visit(block);
  return { values, sources };
}

/** The reached blocks, each after all blocks that lead to it. */
function inOrder(whens) {
  const seen = new Set();
  const order = [];
  const visit = (block) => {
    seen.add(block);
    for (const next of Object.values(block.next).reverse()) if (!seen.has(next)) visit(next);
    order.push(block);
  };
  for (const when of [...whens].reverse()) visit(when);
  return order.reverse();
}

/** Is every output that a block uses known on every way to it? */
function checkKnown(order, problems) {
  const known = new Map(); // block -> keys of the outputs that are known when it runs
  const ways = new Map(order.map((block) => [block, []])); // block -> [{ from, keys }]
  for (const block of order) {
    const incoming = ways.get(block);
    const keys = incoming.length ? incoming.map((way) => way.keys).reduce((a, b) => new Set([...a].filter((key) => b.has(key)))) : new Set();
    known.set(block, keys);
    for (const { key, block: from, output, user, input } of block.needs.sources.values()) {
      if (keys.has(key)) continue;
      const problem = { block: user.id, input, wire: user.wires[input].wire };
      const label = from.def.outputs[output].label;
      if (from === block) problems.push({ ...problem, message: ITSELF });
      else if (!incoming.some((way) => way.keys.has(key))) {
        problems.push({ ...problem, message: `${quoted(block)} does not come after ${quoted(from)}, so '${label}' is not known there. Store it in a variable first.` });
      } else {
        // Walk back along the way that does not have it, to a block with a telling name.
        let at = block;
        for (let way; at !== from && (way = ways.get(at).find((one) => !one.keys.has(key))); ) at = way.from;
        problems.push({ ...problem, message: `${quoted(block)} can also be reached from ${quoted(at)}, where there is no '${label}'. Store it in a variable first.` });
      }
    }
    for (const [out, next] of Object.entries(block.next)) {
      const given = Object.entries(block.def.outputs ?? {}).filter(([, { on }]) => on === undefined || on === out);
      ways.get(next).push({ from: block, keys: given.length ? new Set([...keys, ...given.map(([output]) => `${block.id}.${output}`)]) : keys });
    }
  }
}

// --- work ----------------------------------------------------------------------
// The most blocks that steps can run without a pause. With waits in them, steps are cut in pieces:
//   through   the most on a way without any wait (-Infinity when every way waits)
//   first     the most before the first wait; last: after the last one; most: between two waits

const NEVER = -Infinity;
const LOTS = 1e12;
const sum = (...parts) => (parts.includes(NEVER) ? NEVER : Math.min(LOTS, parts.reduce((a, b) => a + b, 0)));
const NOTHING = { through: 0, first: NEVER, last: NEVER, most: NEVER };
const PAUSE = { through: NEVER, first: 0, last: 0, most: NEVER };
const blocksRun = (count) => ({ ...NOTHING, through: count });

const inTurn = (a, b) => ({
  through: sum(a.through, b.through),
  first: Math.max(a.first, sum(a.through, b.first)),
  last: Math.max(b.last, sum(a.last, b.through)),
  most: Math.max(a.most, b.most, sum(a.last, b.first)),
});
const either = (a, b) => ({
  through: Math.max(a.through, b.through),
  first: Math.max(a.first, b.first),
  last: Math.max(a.last, b.last),
  most: Math.max(a.most, b.most),
});
/** `more` rounds after or before the one that waits, all without waiting. */
const rounds = (work, more) => (work.through === NEVER || more <= 0 ? 0 : Math.min(LOTS, work.through * more));
function repeated(work, count) {
  if (count < 1) return NOTHING;
  return {
    through: work.through === NEVER ? NEVER : rounds(work, count),
    first: sum(work.first, rounds(work, count - 1)),
    last: sum(work.last, rounds(work, count - 1)),
    most: count < 2 ? work.most : Math.max(work.most, sum(work.last, rounds(work, count - 2), work.first)),
  };
}

function workOf(block, known) {
  if (!block) return NOTHING;
  if (known.has(block)) return known.get(block);
  const { def, next, set, wires } = block;
  const then = thenOf(def);
  const parts = Object.keys(outsOf(def)).filter((out) => out !== then).map((out) => workOf(next[out], known));
  let work = blocksRun(1 + block.needs.values.size);
  if (waitsOf(def, set)) work = inTurn(work, PAUSE);
  if (def.ways === 'all') work = parts.reduce(inTurn, work);
  if (def.ways === 'one') work = inTurn(work, parts.reduce(either, def.skips ? NOTHING : parts[0]));
  if (def.ways === 'rounds') {
    const { fields, inputs } = def;
    const count = wires.times ? set.most ?? fields.most.start : set.times ?? inputs.times.start;
    const all = repeated(parts[0], Math.floor(count));
    work = inTurn(work, wires.times ? either(all, NOTHING) : all);
  }
  if (then) work = inTurn(work, workOf(next[then], known));
  known.set(block, work);
  return work;
}

/** 42,318 as "about 40,000". */
function about(count) {
  if (count >= 1e9) return 'more than 1,000,000,000';
  const unit = 10 ** Math.floor(Math.log10(count));
  return `about ${String(Math.round(count / unit) * unit).replace(/\B(?=(\d{3})+$)/g, ',')}`;
}

/**
 * Reads a graph for the builder.
 * @returns {{ problems: object[], warnings: object[], plan: null | { variables: Map, whens: object[], order: object[] } }}
 *   `plan` is null when there are problems. `order` has only the blocks that an event reaches.
 */
export function readGraph(graph) {
  const shape = validateGraph(graph);
  if (shape.length) return { problems: shape, warnings: [], plan: null };

  const problems = [];
  const failed = () => ({ problems, warnings: [], plan: null });
  const variables = readVariables(graph.variables ?? [], problems);
  const blocks = new Map();
  graph.blocks.forEach((raw, index) => {
    const block = readBlock(raw, index, variables, problems);
    if (block) blocks.set(raw.id, block);
  });
  readWires(graph.wires ?? [], blocks, problems);
  const all = [...blocks.values()];
  for (const block of all) checkTypes(block, problems);

  const wires = graph.wires ?? [];
  const steps = ({ next }) => Object.entries(next).map(([output, block]) => ({ output, block }));
  findCircles(all, steps, (block, { output, block: to }) => {
    const wire = wires.findIndex(([a, b]) => a === `${block.id}.${output}` && b === `${to.id}.run`);
    problems.push({ block: block.id, output, wire, message: CIRCLE });
  });
  const values = ({ def, wires: used }) => (def.value ? Object.entries(used).map(([input, from]) => ({ input, ...from })).filter((from) => from.block.def.value) : []);
  findCircles(all, values, (block, { input, wire }) => problems.push({ block: block.id, input, wire, message: ITSELF }));
  if (problems.length) return failed();

  const whens = all.filter(({ def }) => def.event);
  const order = inOrder(whens);
  for (const block of order) block.needs = readNeeds(block);
  checkKnown(order, problems);
  const known = new Map();
  for (const when of whens) {
    const { through, first, last, most } = workOf(when, known);
    when.work = Math.max(through, first, last, most);
    if (when.work > MOST_WORK) {
      problems.push({ block: when.id, message: `${quoted(when)} could run ${about(when.work)} blocks at once, which would freeze the page. Make a Repeat smaller or put a Wait inside it.` });
    }
  }
  if (problems.length) return failed();

  const used = new Set(order);
  for (const block of order) for (const value of block.needs.values) used.add(value);
  const warnings = all.filter((block) => !used.has(block)).map(({ id }) => ({ block: id, message: 'Not connected, does not run.' }));
  return { problems, warnings, plan: { variables, whens, order } };
}

/**
 * Checks a graph without building it.
 * @returns {{ problems: object[], warnings: object[] }} a graph with problems cannot be built (GraphError says
 *   what is in them); warnings do no harm
 */
export function checkGraph(graph) {
  const { problems, warnings } = readGraph(graph);
  return { problems, warnings };
}
