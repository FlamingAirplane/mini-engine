// The shape of a visual script's `graph` (docs/design/visual-scripting.md, section 1).
// Core knows shapes, not blocks: which block types, inputs and value types exist, and whether
// the wires make sense, is checked by the builder. An export carries no graph.

import { LIMITS, GRAPH_ID_RE, GRAPH_PORT_RE, GRAPH_VERSION, isPlainObject, isFiniteNumber, isVec3, describe, checkKeys } from './schema.js';

/**
 * Check the shape of one graph. Never throws for invalid content.
 * @param {*} graph
 * @param {string} [path] where the graph is, put in front of every error path
 * @returns {Array<{path: string, message: string}>} empty means valid
 */
export function validateGraph(graph, path = 'graph') {
  const errors = [];
  const fail = (at, message) => errors.push({ path: at, message });
  if (!isPlainObject(graph)) {
    fail(path, `must be an object {version, blocks, ...}, got ${describe(graph)}`);
    return errors;
  }
  if (graph.version !== GRAPH_VERSION) {
    // A newer graph may hold things this build does not know: say that and nothing else.
    fail(`${path}.version`, graph.version === undefined
      ? `is required (expected ${GRAPH_VERSION})`
      : `Unsupported graph version ${describe(graph.version)}. This build reads version ${GRAPH_VERSION} only.`);
    return errors;
  }
  checkKeys(graph, ['version', 'variables', 'blocks', 'wires', 'comments'], path, 'graph', errors);

  /** Calls check(item, path) for every entry of graph[key], unless there are too many. */
  const list = (key, max, required, check) => {
    const at = `${path}.${key}`;
    if (!Object.hasOwn(graph, key)) {
      if (required) fail(at, 'is required (use [] for none)');
      return;
    }
    const items = graph[key];
    if (!Array.isArray(items)) fail(at, `must be an array, got ${describe(items)}`);
    else if (items.length > max) fail(at, `holds at most ${max} ${key}, got ${items.length}`);
    else for (let i = 0; i < items.length; i++) check(items[i], `${at}[${i}]`);
  };
  const object = (item, at, keys, what) => {
    if (!isPlainObject(item)) {
      fail(at, `must be an object {${keys.join(', ')}}, got ${describe(item)}`);
      return false;
    }
    checkKeys(item, keys, at, what, errors);
    return true;
  };
  const string = (value, at, min, max) => {
    if (typeof value !== 'string' || value.length < min || value.length > max) {
      fail(at, `must be a string of ${min} to ${max} characters, got ${describe(value)}`);
    }
  };
  // What can be typed into a block or given to a variable as its start.
  const value = (v, at) => {
    if (typeof v === 'string') string(v, at, 0, LIMITS.graphTextMax);
    else if (!(isFiniteNumber(v) || typeof v === 'boolean' || isVec3(v))) {
      fail(at, `must be a finite number, text, true or false, or three finite numbers, got ${describe(v)}`);
    }
  };
  const pair = (v, at, ok, expected) => {
    if (!(Array.isArray(v) && v.length === 2 && ok(v[0]) && ok(v[1]))) fail(at, `must be ${expected}, got ${describe(v)}`);
  };
  const place = (v, at) => pair(v, at, isFiniteNumber, 'two finite numbers [x, y]');

  const ids = new Set(); // blocks and comments share one set
  const blocks = new Set();
  const id = (v, at) => {
    if (typeof v !== 'string' || !GRAPH_ID_RE.test(v)) fail(at, `must match ${GRAPH_ID_RE}, got ${describe(v)}`);
    else if (ids.has(v)) fail(at, `duplicate id ${describe(v)}`);
    else ids.add(v);
  };

  list('variables', LIMITS.graphVariablesMax, false, (variable, at) => {
    if (!object(variable, at, ['name', 'type', 'start', 'shared'], 'variable')) return;
    string(variable.name, `${at}.name`, 1, LIMITS.graphTextMax);
    string(variable.type, `${at}.type`, 1, LIMITS.graphTypeMax);
    if (Object.hasOwn(variable, 'start')) value(variable.start, `${at}.start`);
    if (Object.hasOwn(variable, 'shared') && typeof variable.shared !== 'boolean') fail(`${at}.shared`, `must be a boolean, got ${describe(variable.shared)}`);
  });

  list('blocks', LIMITS.graphBlocksMax, true, (block, at) => {
    if (!object(block, at, ['id', 'type', 'at', 'set'], 'block')) return;
    id(block.id, `${at}.id`);
    if (typeof block.id === 'string') blocks.add(block.id);
    string(block.type, `${at}.type`, 1, LIMITS.graphTypeMax);
    if (Object.hasOwn(block, 'at')) place(block.at, `${at}.at`);
    if (!Object.hasOwn(block, 'set')) return;
    if (!isPlainObject(block.set)) {
      fail(`${at}.set`, `must be an object {input: value}, got ${describe(block.set)}`);
      return;
    }
    for (const name of Object.keys(block.set)) {
      if (!GRAPH_PORT_RE.test(name)) fail(`${at}.set.${name}`, `input name must match ${GRAPH_PORT_RE}`);
      else value(block.set[name], `${at}.set.${name}`);
    }
  });

  list('wires', LIMITS.graphWiresMax, false, (wire, at) => {
    if (!Array.isArray(wire) || wire.length !== 2) {
      fail(at, `must be ["block.output", "block.input"], got ${describe(wire)}`);
      return;
    }
    for (let i = 0; i < 2; i++) {
      const end = wire[i];
      const dot = typeof end === 'string' ? end.indexOf('.') : -1;
      if (dot < 0 || !GRAPH_PORT_RE.test(end.slice(dot + 1))) fail(`${at}[${i}]`, `must be "block.${i ? 'input' : 'output'}", got ${describe(end)}`);
      else if (!blocks.has(end.slice(0, dot))) fail(`${at}[${i}]`, `block ${describe(end.slice(0, dot))} does not exist`);
    }
  });

  list('comments', LIMITS.graphCommentsMax, false, (comment, at) => {
    if (!object(comment, at, ['id', 'text', 'at', 'size'], 'comment')) return;
    id(comment.id, `${at}.id`);
    string(comment.text, `${at}.text`, 0, LIMITS.graphTextMax);
    place(comment.at, `${at}.at`);
    pair(comment.size, `${at}.size`, (n) => isFiniteNumber(n) && n > 0, 'two numbers greater than 0 [width, height]');
  });

  return errors;
}
