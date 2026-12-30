// Turns a script's text into its class, and finds the line of any mistake.
// No DOM, works in Node. A convenience wrapper, not a security wall.
//
// A script is one class that extends Script. The text runs once per game and gives that class;
// every object then gets its own instance (runner.js).

/** The functions the engine calls, with their values as the messages show them. */
const SIGNATURES = {
  onStart: '',
  onUpdate: 'dt',
  onClick: 'hit',
  onCollision: 'other',
  onCollisionEnd: 'other',
  onTriggerEnter: 'other',
  onTriggerExit: 'other',
  onMessage: 'name, data',
  onAnimationFinished: 'clip',
  onMood: 'mood',
  onDestroy: '',
};
export const HANDLERS = Object.keys(SIGNATURES);

/** Names a script can use without declaring them, in the order the text receives them. */
export const SCRIPT_GLOBALS = ['Script', 'game', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'];

const PREFIX = '"use strict";'; // same line as the script's first line, so lines keep their numbers
const FILE = 'mini-engine-script-';
const GAP = String.raw`(?:\s|/\*[\s\S]*?\*/|//.*)+`;
const CLASS_NAMES = new RegExp(String.raw`\bclass${GAP}([\p{ID_Start}$_][\p{ID_Continue}$]*)${GAP}extends\b`, 'gu');
const LOOSE = new RegExp(String.raw`\b(?:function|const|let|var)${GAP}(?:${HANDLERS.join('|')})\b`);

const example = (handler) => `class MyScript extends Script { ${handler}(${SIGNATURES[handler]}) { ... } }`;
const NO_CLASS = `A script needs one class, like this: ${example('onUpdate')}`;

/** The text is valid JavaScript, but not a script. */
export class ScriptFormError extends Error {
  name = 'ScriptFormError';
}

let counter = 0;
let lineOffset = null;

function buildFunction(text, tag) {
  return new Function(...SCRIPT_GLOBALS, `${PREFIX}${text}\n//# sourceURL=${tag}`);
}

function lineInStack(error, tag) {
  const stack = typeof error?.stack === 'string' ? error.stack : '';
  const at = stack.indexOf(`${tag}:`);
  if (at < 0) return null;
  const line = Number.parseInt(stack.slice(at + tag.length + 1), 10);
  return Number.isInteger(line) ? line : null;
}

// `new Function` puts its own lines above the script. How many depends on the browser: measure once.
function measureLineOffset() {
  if (lineOffset !== null) return lineOffset;
  lineOffset = 2;
  const tag = `${FILE}probe.js`;
  try {
    buildFunction('throw new Error("probe");', tag)();
  } catch (error) {
    const line = lineInStack(error, tag);
    if (line !== null) lineOffset = line - 1;
  }
  return lineOffset;
}

/** Readable, short, and never with the contents of an imported file in it. */
export function errorMessage(error) {
  let text;
  try {
    text = String(error?.message || error);
  } catch {
    text = 'Unknown error';
  }
  return text.replace(/(data|blob):[^\s"')]+/g, '$1:...').slice(0, 300);
}

/** Script line (from 1) of an error thrown while the script ran, or null if the browser does not say. */
export function runtimeErrorLine(error, compiled) {
  const line = lineInStack(error, compiled.tag);
  if (line === null) return null;
  return Math.min(Math.max(1, line - measureLineOffset()), compiled.lineCount);
}

/** The tag of the script an error was thrown in, or null when it was not in a script. */
export function errorTag(error) {
  const found = /mini-engine-script-\d+\.js/.exec(typeof error?.stack === 'string' ? error.stack : '');
  return found ? found[0] : null;
}

/** Names of classes that extend something. Comments can add wrong ones; load() sorts those out. */
function classNames(text) {
  const names = [...new Set([...text.matchAll(CLASS_NAMES)].map((match) => match[1]))];
  if (names.length < 2) return names;
  return names.filter((name) => {
    try {
      return new Function(`"use strict"; let ${name};`);
    } catch {
      return false; // a word from a comment that cannot be a name
    }
  });
}

/**
 * Compiles without running. Throws the browser's SyntaxError when the text is not valid.
 * `load(Script, game, setTimeout, ...)` runs the text once and gives its class, or throws
 * ScriptFormError when there is not exactly one. `doubtful` says that findProblem() should look first.
 */
export function compileScript(source) {
  const text = String(source ?? '');
  counter += 1;
  const tag = `${FILE}${counter}.js`;
  const names = classNames(text);
  const list = [...names, ...HANDLERS].map((name) => `typeof ${name} === "function" ? ${name} : null`);
  const run = buildFunction(`${text}\nreturn [${list.join(', ')}];`, tag);

  function load(Script, ...values) {
    const found = run(Script, ...values) ?? [];
    const classes = found.slice(0, names.length).filter((value) => value && value.prototype instanceof Script);
    const loose = HANDLERS.find((_, i) => found[names.length + i]);
    if (loose) throw new ScriptFormError(looseMessage(loose, classes[0]?.name));
    if (classes.length > 1) throw new ScriptFormError(secondClassMessage(classes[1].name));
    if (classes.length === 0) throw new ScriptFormError(NO_CLASS);
    return classes[0];
  }
  return { tag, lineCount: text.split('\n').length, load, doubtful: names.length !== 1 || LOOSE.test(text) };
}

const looseMessage = (handler, className) => (className
  ? `"${handler}" must be inside the class "${className}"`
  : `"${handler}" must be inside a class, like this: ${example(handler)}`);
const secondClassMessage = (name) => `One script holds one class that extends Script. Move "${name}" to a script of its own`;

// --- misspelled event functions ----------------------------------------------

const PAIR_WORD = /^(on.+?)(start|begin|enter|end|exit|leave|stop)$/;
const isFirst = (word) => word === 'start' || word === 'begin' || word === 'enter';

/** "oncollisionend" is the last half of a pair, "oncollision" and "ontriggerenter" are the first. */
function half(lower) {
  const [, about, word] = PAIR_WORD.exec(lower) ?? [null, lower, 'start'];
  return `${about} ${isFirst(word) ? 'first' : 'last'}`;
}

// Halves that only pairs have, so that "onClickStart" is not taken for "onClick".
const HALVES = new Map();
for (const handler of HANDLERS) {
  const own = half(handler.toLowerCase());
  const other = own.replace(/\w+$/, (word) => (word === 'first' ? 'last' : 'first'));
  if (own.endsWith('last') || HANDLERS.some((name) => half(name.toLowerCase()) === other)) HALVES.set(own, handler);
}

/** How many letters are missing, extra, wrong or swapped with their neighbour. */
function distance(a, b) {
  const rows = [Array.from({ length: b.length + 1 }, (_, j) => j)];
  for (let i = 1; i <= a.length; i++) {
    rows.push([i]);
    for (let j = 1; j <= b.length; j++) {
      let least = Math.min(rows[i - 1][j] + 1, rows[i][j - 1] + 1, rows[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) least = Math.min(least, rows[i - 2][j - 2] + 1);
      rows[i].push(least);
    }
  }
  return rows[a.length][b.length];
}

/** The event function that was probably meant by this name, or null when the name is right or a script's own. */
export function meantHandler(name) {
  if (HANDLERS.includes(name)) return null;
  const lower = name.toLowerCase().replace(/_/g, '');
  if (!lower.startsWith('on')) return null;
  const plain = lower.replace(/(?:ed|ing)$/, ''); // onClicked, onUpdating
  const same = HANDLERS.find((handler) => [lower, plain, `${plain}e`].includes(handler.toLowerCase()));
  if (same) return same;
  const pair = HALVES.get(half(lower)) ?? HALVES.get(half(plain)); // onCollisionStart, onTriggerLeave
  if (pair) return pair;
  let meant = null;
  let least = Infinity;
  for (const handler of HANDLERS) {
    const mistakes = distance(lower, handler.toLowerCase());
    if (mistakes < least && mistakes <= (handler.length > 10 ? 2 : 1)) [meant, least] = [handler, mistakes];
  }
  return meant;
}

// --- finding the place of a mistake ------------------------------------------

/** Reads the text with the parser. Gives { problem } or { className, handlers }. */
function inspect(acorn, text) {
  const attempt = (before, after) => {
    const open = [];
    const options = {
      ecmaVersion: 'latest',
      sourceType: 'script',
      allowReturnOutsideFunction: true,
      locations: true,
      onToken(token) {
        const label = token.type.label;
        if (label === '{' || label === '(' || label === '[' || label === '${') open.push(token);
        else if (label === '}' || label === ')' || label === ']') open.pop();
      },
    };
    try {
      return { program: acorn.parse(before + text + after, options) };
    } catch (error) {
      return { error, open };
    }
  };
  // The second try has the engine's own names in it, to catch `let game = ...`.
  let prefix = PREFIX;
  let result = attempt(prefix, '');
  if (!result.error) {
    const { program } = result;
    prefix = `(function(${SCRIPT_GLOBALS.join(',')}){${PREFIX}`;
    result = attempt(prefix, '\n})');
    if (!result.error) return checkForm(program.body);
  }
  if (!result.error.loc) return { problem: null };
  return { problem: syntaxProblem(text, prefix, result) };
}

function syntaxProblem(text, prefix, { error, open }) {
  const position = error.pos - prefix.length;
  const end = text.trimEnd().length;
  if (position >= end) {
    const before = text.slice(0, end);
    const opener = open[open.length - 1];
    const message = opener && opener.start >= prefix.length
      ? `The script ends too early: the "${opener.type.label}" from line ${opener.loc.start.line} is never closed`
      : 'The script ends too early';
    return { line: before.split('\n').length, column: end - before.lastIndexOf('\n'), message };
  }
  let message = error.message.replace(/ \(\d+:\d+\)$/, '');
  const word = /\b(function|let|const|var)\s+$/.exec(text.slice(0, position));
  if (/'import' and 'export'/.test(message)) message = 'Scripts cannot use import or export. Write the class without it';
  else if (/has already been declared/.test(message)) {
    const name = SCRIPT_GLOBALS.find((g) => message.includes(`'${g}'`));
    if (name) message = `The name "${name}" belongs to the engine. Use another name`;
  } else if (message === 'Unexpected token' && word && /^[\p{ID_Start}$_]/u.test(text.slice(position))) {
    message = `Inside a class, leave out the word "${word[1]}"`; // the only place where this is not allowed
  }
  const column = error.loc.column + 1 - (error.loc.line === 1 ? prefix.length : 0);
  return { line: error.loc.line, column: Math.max(1, column), message };
}

/** The rules for a valid text: exactly one class that extends Script, and no event function outside it. */
function checkForm(body) {
  const at = (node, message) => ({
    problem: { line: node.loc.start.line, column: node.loc.start.column + 1 - (node.loc.start.line === 1 ? PREFIX.length : 0), message },
  });
  const classes = body.filter((node) => node.type === 'ClassDeclaration');
  const known = new Set(['Script']);
  const scripts = classes.filter((node) => {
    if (node.superClass?.type !== 'Identifier' || !known.has(node.superClass.name)) return false;
    known.add(node.id.name);
    return true;
  });
  for (const node of body) {
    const ids = node.type === 'VariableDeclaration' ? node.declarations.map((d) => d.id) : node.type === 'FunctionDeclaration' ? [node.id] : [];
    const loose = ids.find((id) => HANDLERS.includes(id.name));
    if (loose) return at(loose, looseMessage(loose.name, scripts[0]?.id.name));
  }
  if (scripts.length > 1) return at(scripts[1], secondClassMessage(scripts[1].id.name));
  if (scripts.length === 0) {
    if (classes.length > 0) return at(classes[0], `The class must extend Script: class ${classes[0].id.name} extends Script { ... }`);
    return { problem: { line: 1, column: 1, message: NO_CLASS } };
  }
  const written = scripts[0].body.body.filter((member) => !member.static && !member.computed).map((member) => member.key?.name);
  return { className: scripts[0].id.name, handlers: HANDLERS.filter((handler) => written.includes(handler)) };
}

/**
 * What is wrong with a script, or null. The parser loads only when needed; an exported game does
 * not carry it and then says what `error` says, without a line.
 */
export async function findProblem(source, error = null) {
  const fallback = error && { line: null, column: null, message: errorMessage(error) };
  let acorn;
  try {
    acorn = await import('./vendor/acorn.mjs');
  } catch {
    return fallback;
  }
  return inspect(acorn, String(source ?? '')).problem ?? fallback;
}

/**
 * Checks a script without running it.
 * @returns {Promise<{ok: true, className: string, handlers: string[]}
 *   | {ok: false, line: number|null, column: number|null, message: string}>}
 */
export async function checkScript(source) {
  const text = String(source ?? '');
  try {
    compileScript(text);
  } catch (error) {
    return { ok: false, ...(await findProblem(text, error)) };
  }
  const { problem, className, handlers } = inspect(await import('./vendor/acorn.mjs'), text);
  return problem ? { ok: false, ...problem } : { ok: true, className, handlers };
}
