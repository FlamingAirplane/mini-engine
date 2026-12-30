// Reads one class script's text for the Action List: which method it is in, and which calls it makes
// that play a sound or animation, set a mood, send a message or change an object. It only parses the
// text with the engine's own parser (vendor/acorn.mjs); it never runs the script. A text that does not
// parse gives `problem`, and the list shows "can't read this script" for it.
//
// Used by the editor and `mini-engine actions`. core/action-list.js reads what this returns.

/** Loads the parser and gives back a function: text -> { problem, handlers, calls }. */
export async function loadActionScanner() {
  const acorn = await import('./vendor/acorn.mjs');
  return (text) => scanSource(acorn, String(text ?? ''));
}

/** Properties whose assignment moves, turns, resizes or shows an object. */
const MOVED = new Set(['position', 'rotation', 'scale', 'visible', 'screen']);
// Vector methods that change the vector they are called on (`position.set(...)`, `scale.copy(...)`).
const VECTOR_MOVES = new Set(['set', 'setX', 'setY', 'setZ', 'copy', 'add', 'sub', 'multiply', 'addScaledVector', 'lerp', 'setScalar', 'multiplyScalar', 'addScalar']);
// Methods that move or turn the object itself, and the property they change.
const DIRECT_MOVES = { translateX: 'position', translateY: 'position', translateZ: 'position', rotateX: 'rotation', rotateY: 'rotation', rotateZ: 'rotation' };

const TRACKED = new Set(['playSound', 'playAnimation', 'setMood', 'send', 'tween', 'setColor', 'setHeight', 'lookAt',
  'moveToward', 'applyForce', 'applyImpulse', 'moveCharacter', 'destroy', 'setSoundEffect', 'stopSound', 'stopAnimation', 'openPanel',
  'startEffect', 'stopEffect', 'burst']);

/**
 * @param {object} acorn the parser module
 * @param {string} text the script's text
 * @returns {{ problem: string|null, handlers: string[], calls: object[] }}
 */
export function scanSource(acorn, text) {
  let program;
  try {
    program = acorn.parse(text, { ecmaVersion: 'latest', sourceType: 'script', allowReturnOutsideFunction: true, allowAwaitOutsideFunction: true, locations: true });
  } catch (error) {
    return { problem: `line ${error?.loc?.line ?? '?'}: ${error?.message ?? 'cannot read'}`, handlers: [], calls: [] };
  }
  const handlers = [];
  const calls = [];

  // `const hero = game.find('Hero')`: a name declared once, to a literal object name, is certain. Anything else is not.
  const declared = new Map();
  const count = new Map();
  // Any other binding of a name (a parameter, a catch, a destructuring, a function or class name) makes it unknown.
  const markBound = (pattern) => {
    if (!pattern) return;
    if (pattern.type === 'Identifier') count.set(pattern.name, 99);
    else if (pattern.type === 'ObjectPattern') for (const prop of pattern.properties) markBound(prop.type === 'RestElement' ? prop.argument : prop.value);
    else if (pattern.type === 'ArrayPattern') for (const element of pattern.elements) markBound(element);
    else if (pattern.type === 'AssignmentPattern') markBound(pattern.left);
    else if (pattern.type === 'RestElement') markBound(pattern.argument);
  };
  const collect = (node) => {
    if (!node || typeof node.type !== 'string') return;
    if (node.type === 'VariableDeclarator' && node.id?.type === 'Identifier') {
      count.set(node.id.name, (count.get(node.id.name) ?? 0) + 1);
      declared.set(node.id.name, node.init ?? null);
    } else if (node.type === 'VariableDeclarator') markBound(node.id);
    if (node.type === 'FunctionDeclaration' || node.type === 'FunctionExpression' || node.type === 'ArrowFunctionExpression') {
      for (const param of node.params ?? []) markBound(param);
      if (node.type === 'FunctionDeclaration') markBound(node.id);
    }
    if (node.type === 'CatchClause') markBound(node.param);
    if (node.type === 'ClassDeclaration') markBound(node.id);
    // Any later assignment makes the name unknown again.
    if (node.type === 'AssignmentExpression' && node.left?.type === 'Identifier') count.set(node.left.name, 99);
    for (const key of Object.keys(node)) {
      if (key === 'loc') continue;
      const child = node[key];
      if (Array.isArray(child)) for (const item of child) collect(item);
      else if (child && typeof child === 'object') collect(child);
    }
  };
  collect(program);
  const receiverOfName = (object) => {
    if (object?.type === 'Identifier' && count.get(object.name) === 1) return receiverOf(declared.get(object.name));
    return receiverOf(object);
  };

  const visit = (node, method) => {
    if (!node || typeof node.type !== 'string') return;
    let inside = method;
    if (node.type === 'MethodDefinition' && node.key && !node.computed) {
      const name = node.key.name ?? node.key.value ?? null;
      if (typeof name === 'string') {
        inside = name;
        if (name.startsWith('on') && node.kind === 'method' && !handlers.includes(name)) handlers.push(name);
      }
    }
    if (node.type === 'CallExpression' && node.callee?.type === 'MemberExpression' && !node.callee.computed
      && node.callee.property?.type === 'Identifier') {
      const method = node.callee.property.name;
      const receiver = receiverOfName(node.callee.object);
      // `hero.position.set(...)` and `hero.translateX(...)` move the object: the same row as an assignment.
      const vector = node.callee.object;
      if (vector?.type === 'MemberExpression' && !vector.computed && MOVED.has(vector.property?.name)
        && VECTOR_MOVES.has(method) && vector.object?.type !== 'ThisExpression') {
        calls.push({ method: `set ${vector.property.name}`, receiver: receiverOfName(vector.object), argKind: 'none', arg: null,
          inMethod: inside ?? null, line: node.loc?.start?.line ?? null });
      } else if (Object.hasOwn(DIRECT_MOVES, method) && node.callee.object?.type !== 'ThisExpression') {
        calls.push({ method: `set ${DIRECT_MOVES[method]}`, receiver, argKind: 'none', arg: null,
          inMethod: inside ?? null, line: node.loc?.start?.line ?? null });
      }
      // Any call on the game counts (broadcast, loadScene, spawn...) except finding an object.
      if (TRACKED.has(method) || (receiver.kind === 'game' && method !== 'find')) {
        const first = node.arguments?.[0];
        let argKind = 'none';
        let arg = null;
        if (first && first.type === 'Literal' && typeof first.value === 'string') { argKind = 'literal'; arg = first.value; }
        else if (first) argKind = 'dynamic';
        calls.push({ method, receiver, argKind, arg, inMethod: inside ?? null, line: node.loc?.start?.line ?? null });
      }
    }
    // `this.entity.position.z = 1`, `hero.visible = false`: the object whose property is set.
    if (node.type === 'AssignmentExpression' && node.left?.type === 'MemberExpression') {
      let cur = node.left;
      while (cur?.type === 'MemberExpression' && !cur.computed) {
        const prop = cur.property?.name;
        if (MOVED.has(prop)) {
          // `this.position` is the script's own field, not an object's.
          if (cur.object?.type !== 'ThisExpression') {
            calls.push({ method: `set ${prop}`, receiver: receiverOfName(cur.object), argKind: 'none', arg: null,
              inMethod: inside ?? null, line: node.loc?.start?.line ?? null });
          }
          break;
        }
        cur = cur.object;
      }
    }
    for (const key of Object.keys(node)) {
      if (key === 'loc' || key === 'start' || key === 'end') continue;
      const child = node[key];
      if (Array.isArray(child)) for (const item of child) visit(item, inside);
      else if (child && typeof child === 'object') visit(child, inside);
    }
  };
  visit(program, null);
  return { problem: null, handlers, calls };
}

/**
 * Who a call is made on: this object (`this` or `this.entity`), the game (`game` or `this.game`), an object
 * named by a plain text (`game.find('Door')`), or nothing we can be sure of (a parameter, a name built at
 * run time such as `game.find('Score ' + n)`).
 */
function receiverOf(object) {
  if (isThisMember(object, 'entity') || object?.type === 'ThisExpression') return { kind: 'self' };
  if (isGame(object)) return { kind: 'game' };
  if (object?.type === 'CallExpression' && object.callee?.type === 'MemberExpression' && isGame(object.callee.object)
    && object.callee.property?.name === 'find') {
    const first = object.arguments?.[0];
    if (first?.type === 'Literal' && typeof first.value === 'string') return { kind: 'named', name: first.value };
  }
  return { kind: 'unknown' };
}

const isThisMember = (node, name) => node?.type === 'MemberExpression' && !node.computed
  && node.object?.type === 'ThisExpression' && node.property?.name === name;

const isGame = (node) => (node?.type === 'Identifier' && node.name === 'game') || isThisMember(node, 'game');
