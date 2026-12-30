// The Breakpoints box, shown under the script: where the game stops (a block, or a code line), what is
// set now, and the stop on screen with its values and a Continue button. Every button starts an action
// in actions.js ('breakpoint.set', 'breakpoint.continue'); this only draws. Text is set with textContent.
//
//   mountBreakpointBox({ doc, editor }) -> { element, update(scriptId | null), dispose() }

import { blockName, hitWords } from './breakpoints.js';

export function mountBreakpointBox({ doc, editor }) {
  const cleanups = [];
  let scriptId = null;
  const lineDrafts = new Map(); // script id -> the line number typed, kept across re-renders

  const el = (tag, className, text) => {
    const node = doc.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  };
  const button = (text, onclick, className = 'btn') => {
    const node = el('button', className, text);
    node.type = 'button';
    node.addEventListener('click', onclick);
    return node;
  };

  const element = el('section', 'bp-box');
  element.setAttribute('aria-label', 'Breakpoints');
  const heading = el('h4', null, 'Breakpoints');
  const note = el('p', 'bp-note', 'Set them before Play. The game stops at the chosen line or block, and Continue goes on.');
  const body = el('div', 'bp-body');
  const stop = el('div', 'bp-stop');
  stop.setAttribute('role', 'status');
  element.append(heading, note, body, stop);

  // The panel also mounts on test harnesses that hold no breakpoints of their own: without the
  // real editor's store or actions, the box shows an empty list and its buttons do nothing.
  const set = (args) => editor.do?.('breakpoint.set', args);

  function renderBody(script) {
    const kept = editor.breakpointsOf?.(scriptId) ?? { blocks: [], lines: [] };
    body.replaceChildren();
    if (script.graph) {
      body.append(el('p', 'bp-hint', 'Stop at a block:'));
      const list = el('ul', 'bp-list');
      for (const block of script.graph.blocks ?? []) {
        const name = blockName(script.graph, block.id);
        const on = kept.blocks.includes(block.id);
        const item = el('li');
        item.append(button(on ? `Remove the stop at ${name}` : `Stop at ${name}`, () => set({ kind: 'block', scriptId, key: block.id, on: !on })));
        list.append(item);
      }
      body.append(list);
      return;
    }
    const number = el('input', 'bp-line-number');
    number.type = 'number';
    number.min = '1';
    number.step = '1';
    number.value = lineDrafts.get(scriptId) ?? '1';
    number.addEventListener('input', () => lineDrafts.set(scriptId, number.value));
    number.setAttribute('aria-label', 'Line number');
    const label = el('label', 'bp-line');
    label.append(el('span', null, 'Stop on line'), number);
    body.append(label, button('Stop on this line', () => set({ kind: 'line', scriptId, key: Number(number.value), on: true })));
    if (kept.lines.length) {
      body.append(el('p', 'bp-hint', 'Stops set:'));
      const list = el('ul', 'bp-list');
      for (const line of kept.lines) {
        const item = el('li');
        item.append(el('span', null, `Line ${line}`), button('Remove', () => set({ kind: 'line', scriptId, key: line, on: false })));
        list.append(item);
      }
      body.append(list);
    }
  }

  function renderStop() {
    const hit = editor.breakHit?.() ?? null;
    stop.hidden = !hit;
    if (!hit) { stop.replaceChildren(); return; }
    const words = hitWords({ hit, scene: editor.scene });
    const valueList = el('ul', 'bp-values');
    for (const text of words.values) valueList.append(el('li', null, text));
    stop.replaceChildren(
      el('p', 'bp-title', words.title),
      ...words.lines.map((text) => el('p', 'bp-line-note', text)),
      ...(words.values.length ? [valueList] : []),
      button('Continue', () => editor.do('breakpoint.continue'), 'btn primary'),
    );
  }

  function render() {
    const script = scriptId ? editor.scene?.scripts?.[scriptId] : null;
    body.hidden = !script;
    note.hidden = !script;
    element.hidden = !script && !editor.breakHit?.();
    if (script) renderBody(script);
    renderStop();
  }

  cleanups.push(editor.on('breakpoint', render), editor.on('breakpoint-set', render));

  return {
    element,
    update(next) {
      scriptId = next ?? null;
      render();
    },
    dispose() {
      for (const off of cleanups.splice(0)) if (typeof off === 'function') off();
      element.remove();
    },
  };
}
