// Code-line breakpoints for typed scripts (docs/design/scripts-1.2.md, section 2).
//
// A hook is put only on a line that has a breakpoint, and only in debug Play. It is put where a
// statement begins in a statement list of the script's own class, found with acorn, so a call
// cannot land inside an expression or where `this` is not the script object. It stays on the same
// line, so every line number remains as it was. Nothing here runs in an exported game: the whole
// graph/ folder is loaded only by the editor and watch.js.
//
// Pure: the same source and line always give the same answer.

import * as acorn from '../vendor/acorn.mjs';

const PARSE_OPTIONS = { ecmaVersion: 'latest', sourceType: 'script', locations: true };
const LIST_PARENTS = new Set(['Program', 'BlockStatement', 'StaticBlock', 'SwitchCase']);
const NOT_HERE = 'A breakpoint cannot go inside an expression, a static method, a nested function, or before super() in a constructor.';

/** What a code-line hit does not show, in the words of the screen. */
export const LINE_NOTE = 'Locals are not shown in this release.';

/** The class of the script: the one top-level class that extends Script (also through a helper class). */
function scriptClassOf(program) {
  const known = new Set(['Script']);
  let script = null;
  let count = 0;
  for (const node of program.body) {
    if (node.type !== 'ClassDeclaration') continue;
    if (node.superClass?.type !== 'Identifier' || !known.has(node.superClass.name)) continue;
    if (node.id?.name) known.add(node.id.name);
    count += 1;
    if (count === 1) script = node;
  }
  return count === 1 ? script : null;
}

/** Does this node stand in a statement list (body of a block, program, switch case)? */
function inStatementList(parent, key) {
  if (!parent || !LIST_PARENTS.has(parent.type)) return false;
  return key === 'body' || key === 'consequent';
}

/** A statement or declaration that can take a call in front of it inside a statement list. */
function isStatement(node) {
  return /(?:Statement|Declaration)$/.test(node.type)
    && node.type !== 'ImportDeclaration' && node.type !== 'ExportNamedDeclaration'
    && node.type !== 'ExportDefaultDeclaration' && node.type !== 'ExportAllDeclaration';
}

/** The end of a direct super() statement in a constructor, or null. Only statements after it can use `this`. */
function superStatementEnd(method) {
  let end = null;
  for (const statement of method.value?.body?.body ?? []) {
    const call = statement.type === 'ExpressionStatement' ? statement.expression : null;
    if (call?.type === 'CallExpression' && call.callee?.type === 'Super') end = statement.end;
  }
  return end;
}

/**
 * Finds the first place on each line where a call can be put without changing what the script means:
 * a statement in a statement list of the script's class, in an instance method or an arrow that
 * keeps `this`, and after super() in a constructor. Returns { starts: Map line -> offset } or null
 * when the text has a syntax mistake; `starts` is null when there is no single script class.
 */
function safeStarts(source) {
  let program;
  try {
    program = acorn.parse(source, PARSE_OPTIONS);
  } catch {
    return { starts: null, syntax: true };
  }
  const script = scriptClassOf(program);
  if (!script) return { starts: null, syntax: false };
  const scriptBodies = new WeakSet([script.body]);
  const starts = new Map();

  const visit = (node, parent, key, context) => {
    if (!node || typeof node.type !== 'string') return;
    // A statement itself uses the context around it; a function or class member resets it for what is inside.
    let ctx = context;
    if (node.type === 'MethodDefinition') {
      const own = Boolean(parent && scriptBodies.has(parent));
      if (node.kind === 'constructor') {
        ctx = { thisSafe: false, constructor: own ? node : null, superEnd: own ? superStatementEnd(node) : null };
      } else {
        ctx = { thisSafe: own && !node.static, constructor: null, superEnd: null };
      }
    } else if (node.type === 'PropertyDefinition') {
      const own = Boolean(parent && scriptBodies.has(parent));
      ctx = { ...context, thisSafe: own && !node.static, constructor: null, superEnd: null };
    } else if (node.type === 'StaticBlock') {
      ctx = { ...context, thisSafe: false, constructor: null, superEnd: null };
    } else if (node.type === 'FunctionDeclaration' || node.type === 'FunctionExpression') {
      // A method's value is the method itself; its context was set on MethodDefinition (or the
      // object property) above. Any other function has its own `this`, not the script object.
      const methodValue = parent && (parent.type === 'MethodDefinition'
        || (parent.type === 'Property' && (parent.method || parent.kind === 'get' || parent.kind === 'set')));
      if (!methodValue) ctx = { ...context, thisSafe: false, constructor: null, superEnd: null };
    } else if (node.type === 'Property' && (node.method || node.kind === 'get' || node.kind === 'set')) {
      // An object method has its own `this`, which is not the script object.
      ctx = { ...context, thisSafe: false, constructor: null, superEnd: null };
    }

    if (parent && inStatementList(parent, key) && isStatement(node) && !node.directive) {
      const safe = context.constructor
        ? context.superEnd !== null && node.start > context.superEnd
        : context.thisSafe;
      if (safe) {
        const line = node.loc.start.line;
        const was = starts.get(line);
        if (was === undefined || node.start < was) starts.set(line, node.start);
      }
    }

    for (const [childKey, value] of Object.entries(node)) {
      if (childKey === 'loc' || childKey === 'start' || childKey === 'end') continue;
      if (Array.isArray(value)) {
        for (const child of value) visit(child, node, childKey, ctx);
      } else if (value && typeof value === 'object' && typeof value.type === 'string') {
        visit(value, node, childKey, ctx);
      }
    }
  };
  visit(program, null, null, { thisSafe: false, constructor: null, superEnd: null });
  return { starts, syntax: false };
}

/** Whether a code-line breakpoint can go on this line of this script. Pure. */
export function canBreakOnLine(source, line) {
  return !lineProblem(source, line);
}

/** Null when the line can take a breakpoint, or a plain message saying why not. */
export function lineProblem(source, line) {
  const number = typeof line === 'number' ? line
    : (typeof line === 'string' && /^\d+$/.test(line.trim()) ? Number(line.trim()) : NaN);
  if (!Number.isInteger(number) || number < 1) return `Line ${line} is not a line number in this script.`;
  const text = String(source ?? '');
  const found = safeStarts(text);
  if (found.syntax) return `This script has a syntax mistake, so a code-line breakpoint cannot be put on line ${number}.`;
  if (!found.starts) return `This script needs one class that extends Script, so a code-line breakpoint cannot be put on line ${number}.`;
  if (number > text.split('\n').length) return `Line ${number} is not in this script.`;
  if (!found.starts.has(number)) return `Line ${number} is not where a statement starts. ${NOT_HERE}`;
  return null;
}

/**
 * Puts a hook on each of these lines that can take one, on the same line, so line numbers stay put.
 * Returns the new text, how many lines got a hook, and the set of lines hooked.
 */
export function addLineHooks(source, lines) {
  const text = String(source ?? '');
  const found = safeStarts(text);
  const hookedLines = new Set();
  if (!found.starts) return { source: text, added: 0, hookedLines };
  const cuts = [];
  for (const line of new Set(lines)) {
    if (!Number.isInteger(line)) continue;
    const at = found.starts.get(line);
    if (at === undefined) continue;
    cuts.push({ at, line });
    hookedLines.add(line);
  }
  cuts.sort((a, b) => b.at - a.at);
  let out = text;
  for (const { at, line } of cuts) out = `${out.slice(0, at)}this.__line(${line}); ${out.slice(at)}`;
  return { source: out, added: cuts.length, hookedLines };
}
