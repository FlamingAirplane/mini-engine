// What the block canvas does to a graph, without a page: sizes, which ports fit, and every edit.
// Each edit returns a new graph; the panel turns it into one command. Graphs come from scene files and
// the clipboard, so names are only ever compared, never run.

import { blockOf, outsOf, TYPES } from '../../../runtime/scripting/graph/blocks.js';
import { placeBlocks } from '../../../runtime/scripting/graph/layout.js';

export const WIDTH = 240;
export const HEAD = 36;
export const ROW = 32;
/** The most text a paste may hold. */
export const MOST_PASTED = 256 * 1024;

/** A graph in which every block has a place and every list exists. A copy. */
export function prepare(graph) {
  const copy = structuredClone(placeBlocks(graph));
  copy.variables ??= [];
  copy.wires ??= [];
  copy.comments ??= [];
  return copy;
}

/** The graph as it is stored: without the empty lists. */
export function tidyGraph(graph) {
  const copy = { ...graph };
  for (const key of ['variables', 'wires', 'comments']) if (copy[key]?.length === 0) delete copy[key];
  return copy;
}

/** Do two pieces of a graph say the same? Edits keep what they do not change, so most is the very same object. */
export function same(a, b) {
  if (a === b) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null || Array.isArray(a) !== Array.isArray(b)) return false;
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every((key) => Object.hasOwn(b, key) && same(a[key], b[key]));
}

/** Is all the same that the check looks at: everything but where blocks are, and the comments? */
export const sameWork = (a, b) => Boolean(a) && same(a.wires, b.wires) && same(a.variables, b.variables) && a.blocks.length === b.blocks.length
  && a.blocks.every((block, i) => block.id === b.blocks[i].id && block.type === b.blocks[i].type && same(block.set, b.blocks[i].set));

export const split = (end) => {
  const dot = end.indexOf('.');
  return [end.slice(0, dot), end.slice(dot + 1)];
};
const byId = new WeakMap(); // by list of blocks; edits make a new list
export function blockIn(graph, id) {
  let map = byId.get(graph.blocks);
  if (!map) byId.set(graph.blocks, (map = new Map(graph.blocks.map((block) => [block.id, block]))));
  return map.get(id);
}
export const variableOf = (graph, block) => graph.variables?.find((v) => v.name === block.set?.variable);

/** The rows of a card, top to bottom. `in` and `out` are ports; `field` and `input` hold a value. */
const rows_ = new Map(); // by type: the catalogue never changes
export function rowsOf(type) {
  let rows = rows_.get(type);
  if (!rows) rows_.set(type, (rows = makeRows(type)));
  return rows;
}

function makeRows(type) {
  const def = blockOf(type);
  if (!def) return [];
  const rows = [];
  const outs = Object.entries(outsOf(def)).map(([name, label]) => ({ name, label, step: true }));
  if (def.run) rows.push({ in: { name: 'run', label: 'run', step: true }, out: outs.shift() });
  for (const out of outs) rows.push({ out });
  for (const [name, port] of Object.entries(def.outputs ?? {})) rows.push({ out: { name, label: port.label } });
  for (const [name, field] of Object.entries(def.fields ?? {})) {
    if (name !== 'again') rows.push({ field: { name, ...field } });
  }
  for (const [name, port] of Object.entries(def.inputs ?? {})) rows.push({ input: { name, ...port }, in: { name, label: port.label } });
  return rows;
}

export const heightOf = (type) => HEAD + ROW * Math.max(1, rowsOf(type).length) + 8;

/** Where a port is, from the top left of its card; null when the block has no such port. */
export function portAt(type, side, name) {
  const row = rowsOf(type).findIndex((one) => one[side]?.name === name);
  return row < 0 ? null : [side === 'out' ? WIDTH : 0, HEAD + ROW * row + ROW / 2];
}

/** 'step', a type, or 'any' when it is not known yet. */
export function outType(graph, id, output) {
  const block = blockIn(graph, id);
  const def = block && blockOf(block.type);
  if (!def) return 'any';
  if (Object.hasOwn(outsOf(def), output)) return 'step';
  const type = def.outputs?.[output]?.type;
  if (type === 'variable') return variableOf(graph, block)?.type ?? 'any';
  if (type === 'chosen') return block.set?.kind ?? def.fields.kind.start;
  return type ?? 'any';
}

export function inType(graph, id, input) {
  const block = blockIn(graph, id);
  const def = block && blockOf(block.type);
  if (!def) return 'any';
  if (input === 'run' && def.run) return 'step';
  const type = def.inputs?.[input]?.type;
  if (type === 'variable') return variableOf(graph, block)?.type ?? 'any';
  if (type === 'same') return 'any';
  return type ?? 'any';
}

export function typeFits(from, to) {
  if (from === 'step' || to === 'step') return from === to;
  if (to === 'place') return from === 'object' || from === 'position' || from === 'any';
  return from === 'any' || to === 'any' || from === to;
}

/** May a wire go from output "a.x" to input "b.y", as far as the types tell? The check has the last word. */
export function fits(graph, start, end) {
  const [from, output] = split(start);
  const [to, input] = split(end);
  return from !== to && typeFits(outType(graph, from, output), inType(graph, to, input));
}

/**
 * The blocks that can be wired to a port: [{ type, ports: [names on the new block] }].
 * @param {{ side: 'in'|'out', id: string, name: string }|null} from the loose end, or null for all blocks
 */
export function fittingBlocks(graph, catalogue, from) {
  const found = [];
  const type = from && (from.side === 'out' ? outType(graph, from.id, from.name) : inType(graph, from.id, from.name));
  for (const [key, def] of Object.entries(catalogue)) {
    let ports = [];
    if (from?.side === 'out') {
      if (type === 'step') ports = def.run ? ['run'] : [];
      else {
        ports = Object.entries(def.inputs ?? {})
          .filter(([, port]) => typeFits(type, port.type === 'variable' || port.type === 'same' ? 'any' : port.type))
          .map(([name]) => name);
      }
    } else if (from) {
      if (type === 'step') ports = Object.keys(outsOf(def));
      else {
        ports = Object.entries(def.outputs ?? {})
          .filter(([, port]) => typeFits(port.type === 'variable' || port.type === 'chosen' ? 'any' : port.type, type))
          .map(([name]) => name);
      }
    }
    if (!from || ports.length) found.push({ type: key, ports });
  }
  return found;
}

export function newId(graph, prefix = 'b') {
  const used = new Set([...graph.blocks, ...(graph.comments ?? [])].map(({ id }) => id));
  let n = 1;
  while (used.has(`${prefix}${n}`)) n++;
  return `${prefix}${n}`;
}

/** The nearest place at or below `at` where a card of this height covers no other card. */
export function freeAt(graph, at, height) {
  let [x, y] = at.map(Math.round);
  for (let tries = 0; tries < 200; tries++) {
    const hit = graph.blocks.find((block) => block.at && Math.abs(block.at[0] - x) < WIDTH && y < block.at[1] + heightOf(block.type) && block.at[1] < y + height);
    if (!hit) break;
    y = hit.at[1] + heightOf(hit.type) + 16;
  }
  return [x, y];
}

export function addBlock(graph, type, at, set = {}) {
  const id = newId(graph);
  const block = { id, type, at: freeAt(graph, at, heightOf(type)) };
  if (Object.keys(set).length) block.set = set;
  return { graph: { ...graph, blocks: [...graph.blocks, block] }, id };
}

/** A new wire takes the place of one into the same input, and of one from the same step output. */
export function connect(graph, start, end) {
  const [from, output] = split(start);
  const step = outType(graph, from, output) === 'step';
  const wires = graph.wires.filter(([a, b]) => !(step && a === start) && !(b === end && !(step && end.endsWith('.run'))));
  return { ...graph, wires: [...wires, [start, end]] };
}

export const disconnect = (graph, index) => ({ ...graph, wires: graph.wires.filter((_, i) => i !== index) });

/** Takes blocks and comments away, with all their wires. */
export function removeParts(graph, ids) {
  return {
    ...graph,
    blocks: graph.blocks.filter(({ id }) => !ids.has(id)),
    wires: graph.wires.filter(([a, b]) => !ids.has(split(a)[0]) && !ids.has(split(b)[0])),
    comments: graph.comments.filter(({ id }) => !ids.has(id)),
  };
}

export function moveParts(graph, ids, dx, dy) {
  const moved = (part) => (ids.has(part.id) ? { ...part, at: [Math.round(part.at[0] + dx), Math.round(part.at[1] + dy)] } : part);
  return { ...graph, blocks: graph.blocks.map(moved), comments: graph.comments.map(moved) };
}

/** Sets what is typed into a block; `undefined` goes back to the usual value. */
export function setValue(graph, id, name, value) {
  return {
    ...graph,
    blocks: graph.blocks.map((block) => {
      if (block.id !== id) return block;
      const set = { ...block.set };
      if (value === undefined) delete set[name];
      else set[name] = value;
      const next = { ...block, set };
      if (!Object.keys(set).length) delete next.set;
      return next;
    }),
  };
}

export function addComment(graph, ids, at) {
  const inside = graph.blocks.filter((block) => ids.has(block.id));
  let box = { at: at.map(Math.round), size: [280, 120] };
  if (inside.length) {
    const left = Math.min(...inside.map((b) => b.at[0])) - 20;
    const top = Math.min(...inside.map((b) => b.at[1])) - 76;
    box = {
      at: [left, top],
      size: [Math.max(...inside.map((b) => b.at[0] + WIDTH)) + 20 - left, Math.max(...inside.map((b) => b.at[1] + heightOf(b.type))) + 20 - top],
    };
  }
  const id = newId(graph, 'c');
  return { graph: { ...graph, comments: [...graph.comments, { id, text: 'Comment', ...box }] }, id };
}

export const setComment = (graph, id, changes) => ({ ...graph, comments: graph.comments.map((c) => (c.id === id ? { ...c, ...changes } : c)) });

// --- variables -----------------------------------------------------------------

export function freeName(graph, wanted) {
  const used = new Set(graph.variables.map((v) => v.name));
  let name = wanted;
  for (let n = 2; used.has(name); n++) name = `${wanted} ${n}`;
  return name;
}

export const addVariable = (graph, { name, type, shared = false }) => ({
  ...graph,
  variables: [...graph.variables, { name, type, ...(type === 'object' ? {} : { start: structuredClone(TYPES[type].start) }), ...(shared ? { shared } : {}) }],
});

/** Changes a variable. A new name goes into every block that uses it. */
export function changeVariable(graph, name, changes) {
  const variables = graph.variables.map((v) => {
    if (v.name !== name) return v;
    const next = { ...v, ...changes };
    if (changes.type && changes.type !== v.type) {
      delete next.start;
      if (changes.type !== 'object') next.start = structuredClone(TYPES[changes.type].start);
    }
    return next;
  });
  const renamed = changes.name !== undefined && changes.name !== name;
  return {
    ...graph,
    variables,
    blocks: graph.blocks.map((block) => (renamed && block.set?.variable === name ? { ...block, set: { ...block.set, variable: changes.name } } : block)),
  };
}

export const removeVariable = (graph, name) => ({ ...graph, variables: graph.variables.filter((v) => v.name !== name) });

// --- copy and paste ------------------------------------------------------------

/** The chosen parts as text for the clipboard. */
export function copyText(graph, ids) {
  const blocks = graph.blocks.filter(({ id }) => ids.has(id));
  const names = new Set(blocks.map((block) => block.set?.variable).filter(Boolean));
  return JSON.stringify({
    miniEngineBlocks: 1,
    blocks,
    wires: graph.wires.filter(([a, b]) => ids.has(split(a)[0]) && ids.has(split(b)[0])),
    comments: graph.comments.filter(({ id }) => ids.has(id)),
    variables: graph.variables.filter((v) => names.has(v.name)),
  });
}

const isPoint = (at) => Array.isArray(at) && at.length === 2 && at.every(Number.isFinite);
const isRecord = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

/**
 * Puts copied text into a graph, with new ids and the variables it needs.
 * Returns null when the text is not copied blocks. The result still has to pass the check.
 * @param {[number, number]} at where the top left of the paste goes
 */
export function pasteText(graph, text, at) {
  if (typeof text !== 'string' || text.length > MOST_PASTED) return null;
  let clip;
  try {
    clip = JSON.parse(text);
  } catch {
    return null;
  }
  if (!isRecord(clip) || clip.miniEngineBlocks !== 1) return null;
  const { blocks = [], wires = [], comments = [], variables = [] } = clip;
  if (![blocks, wires, comments, variables].every(Array.isArray) || ![...blocks, ...comments, ...variables].every(isRecord)) return null;
  const parts = [...blocks, ...comments];
  if (!parts.length || !parts.every((part) => typeof part.id === 'string' && isPoint(part.at))) return null;

  let next = graph;
  const renames = new Map();
  for (const variable of variables) {
    if (typeof variable.name !== 'string' || !Object.hasOwn(TYPES, variable.type)) return null;
    const own = next.variables.find((v) => v.name === variable.name);
    if (own && own.type === variable.type) continue;
    const name = freeName(next, variable.name);
    renames.set(variable.name, name);
    next = { ...next, variables: [...next.variables, { ...variable, name }] };
  }
  const left = Math.min(...parts.map((p) => p.at[0]));
  const top = Math.min(...parts.map((p) => p.at[1]));
  const place = (part) => [Math.round(part.at[0] - left + at[0]), Math.round(part.at[1] - top + at[1])];
  // One pass with one set of used ids: a long text must not stall the page before it is refused.
  const used = new Set([...next.blocks, ...next.comments].map((part) => part.id));
  const last = { b: 1, c: 1 };
  const freeId = (prefix) => {
    while (used.has(`${prefix}${last[prefix]}`)) last[prefix]++;
    const id = `${prefix}${last[prefix]}`;
    used.add(id);
    return id;
  };
  const ids = new Map();
  const added = new Set();
  const newBlocks = blocks.map((block) => {
    const id = freeId('b');
    ids.set(block.id, id);
    added.add(id);
    const copy = { ...block, id, at: place(block) };
    if (renames.has(copy.set?.variable)) copy.set = { ...copy.set, variable: renames.get(copy.set.variable) };
    return copy;
  });
  const newComments = comments.map((comment) => {
    const id = freeId('c');
    added.add(id);
    return { ...comment, id, at: place(comment) };
  });
  next = { ...next, blocks: [...next.blocks, ...newBlocks], comments: [...next.comments, ...newComments] };
  const moved = [];
  for (const wire of wires) {
    if (!Array.isArray(wire) || wire.length !== 2 || !wire.every((end) => typeof end === 'string')) return null;
    const [[a, output], [b, input]] = wire.map(split);
    if (ids.has(a) && ids.has(b)) moved.push([`${ids.get(a)}.${output}`, `${ids.get(b)}.${input}`]);
  }
  return { graph: { ...next, wires: [...next.wires, ...moved] }, ids: added };
}

/** Takes away whatever the check marks, until what is left can be built. Null when that is not enough. */
export function repair(graph, check) {
  let next = graph;
  for (let round = 0; round < 10; round++) {
    const { problems } = check(tidyGraph(next));
    if (!problems.length) return next;
    const blocks = new Set(problems.map((p) => p.block).filter(Boolean));
    const variables = new Set(problems.map((p) => p.variable).filter(Boolean));
    if (!blocks.size && !variables.size) return null;
    next = removeParts(next, blocks);
    for (const name of variables) next = removeVariable(next, name);
  }
  return null;
}
