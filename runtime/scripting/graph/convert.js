// "Convert to code": the blocks of a visual script as the text of an ordinary script, under its own name.
// Pure. The script tab and the command line call it; the player never does.

import { PHYSICS_WORDS, LOOK_WORDS, AUDIO_WORDS } from '../../../core/script-words.js';
import { CLASS_NAME, buildGraph } from './build.js';

const NAME_LENGTH = 40;

// Names of the engine, and of JavaScript's own things that a script works with. A class must not hide them.
const TAKEN = new Set([
  'Script', 'Game', 'Entity', 'ScriptEntity', 'LiveVector', 'THREE', 'Vector3',
  'Array', 'ArrayBuffer', 'Atomics', 'BigInt', 'Boolean', 'DataView', 'Date', 'Function', 'Infinity', 'Intl', 'Iterator',
  'JSON', 'Map', 'Math', 'NaN', 'Number', 'Object', 'Promise', 'Proxy', 'Reflect', 'RegExp', 'Set', 'String', 'Symbol',
  'WeakMap', 'WeakSet',
]);

// The compiler and the export look for these words anywhere in a script: a name must not switch a part on.
const LISTED = new RegExp([...PHYSICS_WORDS, ...LOOK_WORDS, ...AUDIO_WORDS].join('|'), 'i');

/** "front door 2" -> FrontDoor2. ASCII letters and digits; VisualScript when nothing usable is left. */
export function classNameFor(name) {
  // Accents come off their letters. A letter that is still not ASCII goes, without cutting its word in two.
  const plain = String(name ?? '').normalize('NFKD').replace(/\p{M}|(?![A-Za-z])\p{L}/gu, '');
  const words = plain.match(/[A-Za-z0-9]+/g) ?? [];
  let own = words.map((word) => word[0].toUpperCase() + word.slice(1)).join('').slice(0, NAME_LENGTH);
  if (own === '' || own === 'Script' || LISTED.test(own)) return CLASS_NAME;
  if (/^\d/.test(own)) own = `Script${own}`;
  // Every keyword starts with a small letter, so none is left to avoid.
  return TAKEN.has(own) || /(Array|Error)$/.test(own) ? `${own}Script` : own;
}

/**
 * The source of the script that the blocks make, with a class named after `name`.
 * @param {object} graph as in the scene file
 * @param {string} name what the script is called
 * @returns {string}
 * @throws {import('./check.js').GraphError} when the graph cannot be built
 */
export function convertToCode(graph, name) {
  return buildGraph(graph, { className: classNameFor(name) }).source;
}
