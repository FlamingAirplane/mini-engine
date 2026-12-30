// The block canvas of a visual script (docs/design/visual-scripting.md, section 6).
//
//   mountPanel({ root, editor }) -> { update(), dispose(), flush() }
//
// - Blocks are HTML cards in one moved and scaled layer; wires are drawn on a canvas behind them.
//   Only the cards in view are shown, and zoomed far out they show their title only.
// - Every edit is one graphCommand through editor.execute(), so it is one Undo step. An edit that
//   the check refuses is never run. Moving the view and selecting are not edits.
// - While a game plays nothing can be changed. editor.watch() says which blocks ran and what they gave.
// - Scene files and the clipboard are untrusted: their text goes in through textContent and value only.

import { BLOCKS, TYPES, blockOf } from '../../runtime/scripting/graph/blocks.js';
import { checkGraph } from '../../runtime/scripting/graph/check.js';
import { graphCommand } from '../../runtime/scripting/graph/sync.js';
import { scriptRefs } from '../../core/index.js';
import { el, icon } from '../lib/dom.js';
import { section, resetArrow, sayValue, sameValue } from '../lib/fields.js';
import { ADVANCED_ROWS, blockHelp, UNREAL_BLOCK } from '../lib/graph/unreal-names.js';
import * as model from '../lib/graph/model.js';
import { addVisualScriptCommand } from './script-panel.js';

const { WIDTH, ROW } = model;
const MIN_ZOOM = 0.25;
const MAX_ZOOM = 2;
const FAR = 0.5; // below this zoom a card is only its title
const NEAR = 0.6; // how far the view may zoom out by itself when a block is added
const LIT = 250; // ms that a block which ran stays lit
const MARGIN = 192; // the wires are drawn this far past the view, so sliding it does not redraw them

const COLOURS = { step: '#e8edf5', number: '#82c4ff', text: '#8fe08f', 'yes-no': '#ff8a80', position: '#d3a6ff', colour: '#ffd166', object: '#ffb454', place: '#d3a6ff', any: '#a3afc2' };
const curve = ([x1, y1], [x2, y2]) => {
  const bend = Math.max(40, Math.abs(x2 - x1) / 2);
  return [[x1, y1], [x1 + bend, y1], [x2 - bend, y2], [x2, y2]];
};
const pointOn = ([a, b, c, d], t) => [0, 1].map((i) => (1 - t) ** 3 * a[i] + 3 * (1 - t) ** 2 * t * b[i] + 3 * (1 - t) * t * t * c[i] + t ** 3 * d[i]);

// A block from the list starts with an amount that shows on the first Play; with all zeros nothing would happen.
const FIRST = { 'do.turn': { degrees: [0, 90, 0] }, 'do.move': { by: [0, 1, 0] }, 'do.scale': { size: [1.5, 1.5, 1.5] } };

let clipboard = ''; // stays for another script or scene

export function mountPanel({ root, editor }) {
  const win = root.ownerDocument.defaultView;
  const doc = root.ownerDocument;
  const cleanups = [];
  const coarse = () => win.matchMedia('(pointer: coarse)').matches;

  // ----- the page -----

  const button = (text, label, onclick, extra = {}) => el('button', { type: 'button', class: 'bg-btn', title: label, 'aria-label': label, onclick, ...extra }, text);
  const which = el('select', { class: 'bg-which', 'aria-label': 'Script shown' });
  const addButton = button('+ Block', 'New block (A)', () => openLibrary(null, middle()), { class: 'bg-btn bg-primary bg-add' });
  const variablesButton = button('Variables', 'Variables', () => openVariables(), { class: 'bg-btn bg-variables' });
  const moreButton = button('More', 'Copy, paste, delete, comment', () => openMore(), { class: 'bg-btn bg-more' });
  const selectMore = button('Select more', 'Select more than one', () => { several = !several; selectMore.setAttribute('aria-pressed', String(several)); }, { class: 'bg-btn bg-several', 'aria-pressed': 'false' });
  const zoomOut = button('−', 'Zoom out (-)', () => zoomBy(1 / 1.25), { class: 'bg-btn bg-zoom-out' });
  const zoomIn = button('+', 'Zoom in (+)', () => zoomBy(1.25), { class: 'bg-btn bg-zoom-in' });
  const fitButton = button('All', 'Show all blocks (0)', () => fit(), { class: 'bg-btn bg-fit' });
  const bar = el('div', { class: 'bg-toolbar', role: 'toolbar', 'aria-label': 'Blocks' }, which, addButton, variablesButton, moreButton, selectMore, zoomOut, zoomIn, fitButton);

  const grid = el('div', { class: 'bg-grid', 'aria-hidden': 'true' }); // moved, not repainted, when panning
  const wireCanvas = el('canvas', { class: 'bg-wires', 'aria-hidden': 'true' });
  // While blocks are dragged, only the wires that move with them are drawn here, so the others stay as they are.
  const svg = (tag) => doc.createElementNS('http://www.w3.org/2000/svg', tag);
  const overlay = svg('svg');
  overlay.setAttribute('class', 'bg-moving');
  overlay.setAttribute('aria-hidden', 'true');
  const layer = el('div', { class: 'bg-layer' });
  const frame = el('div', { class: 'bg-frame', hidden: true });
  const view = el('div', { class: 'bg-view', tabindex: '0', role: 'application', 'aria-label': 'Canvas of blocks. A adds a block, arrows go from block to block, C connects, 0 shows all.' }, grid, wireCanvas, overlay, layer, frame);
  const notice = el('div', { class: 'bg-notice', role: 'status', hidden: true });
  const details = el('div', { class: 'bg-details', hidden: true });
  const popup = el('div', { class: 'bg-popup', role: 'dialog', hidden: true });
  const emptyText = el('p', { class: 'hint' });
  const emptyButton = button('Visual script', 'Visual script', () => startScript(), { class: 'bg-btn bg-primary bg-start' });
  const empty = el('div', { class: 'bg-empty' }, emptyText, emptyButton);
  const main = el('div', { class: 'bg-main' }, view, details);
  const panel = el('div', { class: 'graph-panel' }, bar, notice, main, popup, empty);
  root.append(panel);

  // ----- state -----

  let scene = editor.scene;
  let src = null; // the script shown
  let graph = null; // prepared copy of its graph
  let stored = null; // the graph object in the scene that `graph` was made from
  let check = { problems: [], warnings: [] };
  let playing = editor.isPlaying;
  let selected = new Set();
  let wire = -1; // the selected wire
  let loose = null; // a port that waits for its other end: { side, id, name }
  let aim = null; // the port a wire is being dragged from
  let several = false;
  let ghost = null; // the wire being dragged: [from, to] in canvas places
  let drag = null; // blocks being moved: { ids, dx, dy }
  let size = null; // comment being sized: { id, size }
  const views = new Map(); // script id -> { x, y, z }
  let at = { x: 40, y: 40, z: 1 };
  const cards = new Map(); // block or comment id -> { node, signature }
  const wanted = new Map(); // object id -> script id chosen for it
  const errors = new Map(); // script id -> { block, message }
  let lit = new Map(); // block id -> { frame, until }
  let drawing = 0;
  let placing = 0;
  let painted = null; // the view the wires were last drawn for
  let strokes = new Map(); // what is on the wire canvas now: key -> { line, colours, box }
  let flying = null; // while blocks are dragged: the wires that move with them
  let watching = 0;
  let entered = null; // the field that made the last step: { key, depth }
  let committing = false;
  let disposed = false;
  let leaving = false; // a value box of the side panel is being left
  let waiting = 0; // the side panel is to be drawn again
  let pressed = false; // a pointer is down

  const status = (message, options) => editor.setStatus(message, options);
  const broken = () => check.problems.length > 0;
  const editable = () => Boolean(graph) && !playing && !broken();
  const script = () => (src && Object.hasOwn(scene.scripts, src) ? scene.scripts[src] : null);
  const visible = () => root.getClientRects().length > 0 && view.clientWidth > 0;

  /** The visual scripts of the selected object. */
  function choices() {
    const entity = editor.selectedId ? scene.get(editor.selectedId) : null;
    return entity ? scriptRefs(entity).filter((ref) => scene.scripts[ref.src]?.graph).map((ref) => ref.src) : [];
  }

  // ----- edits -----

  /** Runs one edit as one Undo step. Returns whether it happened. */
  function commit(next, message, key) {
    if (!graph || playing) return false;
    const clean = model.tidyGraph(next);
    if (model.same(clean, model.tidyGraph(graph))) return false;
    // All that is done in one field, from entering it to leaving it, is one step. Arrow keys in
    // a number box report every press: the step of the press before is taken back first.
    const again = Boolean(key) && entered?.key === key && entered.depth === editor.history.undoDepth;
    committing = true;
    try {
      if (again) editor.history.undo();
      editor.execute(graphCommand(src, clean));
      entered = key ? { key, depth: editor.history.undoDepth } : null;
    } catch (error) {
      if (again) editor.history.redo();
      status(String(error?.problems?.[0]?.message ?? error?.message ?? error).split('\n')[0], { problem: true });
      redraw();
      return false;
    } finally {
      committing = false;
    }
    if (message) status(message);
    return true;
  }

  function startScript() {
    const entity = editor.selectedId && scene.get(editor.selectedId);
    if (!entity || playing) return;
    const command = addVisualScriptCommand(scene, entity.id);
    wanted.set(entity.id, command.src);
    try { editor.execute(command); } catch (error) { status(String(error.message), { problem: true }); }
  }

  function remove() {
    if (!editable()) return;
    if (wire >= 0) {
      const next = model.disconnect(graph, wire);
      wire = -1;
      commit(next, 'Wire removed.');
    } else if (selected.size) {
      const count = selected.size;
      if (commit(model.removeParts(graph, selected), count === 1 ? 'Deleted.' : `Deleted ${count}.`)) select([]);
    }
  }

  function copy() {
    if (!graph || !selected.size) return false;
    clipboard = model.copyText(graph, selected);
    win.navigator.clipboard?.writeText(clipboard).catch(() => {});
    status(selected.size === 1 ? 'Copied.' : `Copied ${selected.size}.`);
    return true;
  }

  function paste(text = clipboard, place = middle()) {
    if (!editable()) return;
    const result = model.pasteText(graph, text, model.freeAt(graph, place, 120));
    if (!result) {
      status(text.length > model.MOST_PASTED ? 'That text is too long to paste.'
        : text.trim() ? 'That is not copied blocks, so nothing was pasted.' : 'There are no copied blocks to paste.');
      return;
    }
    if (commit(result.graph, 'Pasted.')) select(result.ids);
  }

  async function pasteFromMenu() {
    let text = '';
    try {
      // A browser may leave the question "may this page read the clipboard?" open for ever.
      text = await Promise.race([win.navigator.clipboard.readText(), new Promise((done) => win.setTimeout(() => done(''), 700))]);
    } catch { /* not allowed: use our own copy */ }
    paste(text.includes('miniEngineBlocks') ? text : clipboard);
  }

  function duplicate() {
    if (!editable() || !selected.size) return;
    const first = graph.blocks.find((b) => selected.has(b.id)) ?? graph.comments.find((c) => selected.has(c.id));
    paste(model.copyText(graph, selected), [first.at[0] + 40, first.at[1] + 40]);
  }

  function comment() {
    if (!editable()) return;
    const result = model.addComment(graph, selected, middle());
    if (commit(result.graph, 'Comment added.')) {
      select([result.id]);
      layer.querySelector(`[data-comment="${result.id}"] textarea`)?.select();
    }
  }

  /** Wires two ports, or says why not. `a` is the output, `b` the input. */
  function join(a, b) {
    if (!editable()) return false;
    loose = null;
    ghost = null;
    const done = commit(model.connect(graph, a, b), 'Connected.');
    redraw();
    return done;
  }

  const endOf = (port) => `${port.id}.${port.name}`;
  const couple = (one, other) => (one.side === 'out' ? [endOf(one), endOf(other)] : [endOf(other), endOf(one)]);

  /** Adds a block, wired to the loose end `from` when there is one. */
  function addBlock(type, place, from) {
    if (!editable()) return;
    const def = blockOf(type);
    const ports = from ? model.fittingBlocks(graph, BLOCKS, from).find((one) => one.type === type)?.ports ?? [] : [];
    const finish = (port, base, set) => {
      const made = model.addBlock(base, type, place, { ...structuredClone(FIRST[type]), ...set });
      let next = made.graph;
      if (port) next = model.connect(next, ...couple(from, { side: from.side === 'out' ? 'in' : 'out', id: made.id, name: port }));
      loose = null;
      if (commit(next, `Added “${def.name}”.`)) {
        select([made.id]);
        reveal(made.id, from?.id);
      }
      redraw();
    };
    const withVariable = (port) => {
      const field = Object.entries(def.fields ?? {}).find(([, one]) => one.variable);
      if (!field) { finish(port, graph, {}); return; }
      let types = field[1].variable === true ? Object.keys(TYPES) : field[1].variable;
      // The wire that brought us here says which type the variable must be.
      const other = from && (from.side === 'out' ? model.outType(graph, from.id, from.name) : model.inType(graph, from.id, from.name));
      const takes = from?.side === 'out' ? def.inputs?.[port]?.type === 'variable' : def.outputs?.[port]?.type === 'variable';
      if (takes && types.includes(other)) types = [other];
      askVariable(def.name, types, (name, base) => finish(port, base, { [field[0]]: name }));
    };
    if (ports.length > 1) {
      menu(`Wire it to which part of “${def.name}”?`, ports.map((name) => [def.inputs?.[name]?.label ?? def.outputs?.[name]?.label ?? name, () => withVariable(name)]));
    } else withVariable(ports[0]);
  }

  // ----- popups -----

  function closePopup(focus = true) {
    if (popup.hidden) return;
    popup.hidden = true;
    popup.replaceChildren();
    if (ghost) { ghost = null; schedule(); }
    if (focus) view.focus({ preventScroll: true });
  }

  function openPopup(title, ...content) {
    popup.replaceChildren(
      el('div', { class: 'bg-popup-head' }, el('h3', null, title), button('Close', 'Close', () => { loose = null; closePopup(); redraw(); }, { class: 'bg-btn bg-close' })),
      ...content,
    );
    popup.setAttribute('aria-label', title);
    popup.hidden = false;
  }

  function menu(title, items) {
    openPopup(title, el('div', { class: 'bg-list' }, ...items.map(([label, action, off]) => el('button', {
      type: 'button', class: 'bg-item', disabled: Boolean(off), onclick: () => { closePopup(); action(); },
    }, label))));
    popup.querySelector('.bg-item:not(:disabled)')?.focus();
  }

  /** The list of blocks that fit, with a search box. */
  function openLibrary(from, place) {
    if (!editable()) return;
    const found = model.fittingBlocks(graph, BLOCKS, from);
    const search = el('input', { type: 'search', class: 'bg-search', placeholder: 'Search blocks', 'aria-label': 'Search blocks', autocomplete: 'off' });
    const list = el('div', { class: 'bg-list' });
    const fill = () => {
      const words = search.value.toLowerCase().split(/\s+/).filter(Boolean);
      const shown = found.filter(({ type }) => {
        const def = BLOCKS[type];
        const text = `${def.group} ${def.name} ${def.help} ${UNREAL_BLOCK[type] ?? ''}`.toLowerCase();
        return words.every((word) => text.includes(word));
      });
      let group = '';
      list.replaceChildren(...shown.flatMap(({ type }) => {
        const def = BLOCKS[type];
        const item = el('button', { type: 'button', class: 'bg-item', dataset: { block: type }, onclick: () => { closePopup(); addBlock(type, place, from); } },
          el('strong', null, def.name), el('small', null, def.help));
        item.title = blockHelp(type, def.name, def.help);
        if (def.group === group) return [item];
        group = def.group;
        return [el('h4', null, group), item];
      }));
      if (!shown.length) list.append(el('p', { class: 'hint' }, 'No block fits that search.'));
    };
    search.addEventListener('input', fill);
    search.addEventListener('keydown', (event) => { if (event.key === 'Enter') { event.preventDefault(); list.querySelector('.bg-item')?.click(); } });
    openPopup(from ? 'Blocks that fit' : 'New block', search, list);
    fill();
    if (coarse()) popup.querySelector('.bg-close').focus(); // no keyboard over the list until asked for
    else search.focus();
  }

  function openMore() {
    const off = !editable();
    menu('More', [
      ['Copy', () => copy(), !selected.size],
      ['Paste', () => pasteFromMenu(), off],
      ['Duplicate', () => duplicate(), off || !selected.size],
      ['Delete', () => remove(), off || (!selected.size && wire < 0)],
      ['Add a comment', () => comment(), off],
      ['Connect…', () => connectByList(), off || selected.size !== 1],
    ]);
  }

  /** Connecting without pointing: choose an output, then a place it fits. */
  function connectByList() {
    if (!editable() || selected.size !== 1) return;
    const block = model.blockIn(graph, [...selected][0]);
    if (!block) return;
    const def = blockOf(block.type);
    const outputs = model.rowsOf(block.type).filter((row) => row.out).map((row) => row.out);
    const targets = (output) => {
      const start = `${block.id}.${output.name}`;
      const list = graph.blocks.flatMap((other) => model.rowsOf(other.type)
        .filter((row) => row.in && model.fits(graph, start, `${other.id}.${row.in.name}`))
        .map((row) => [`${blockOf(other.type).name} (${other.id}): ${row.in.label}`, () => join(start, `${other.id}.${row.in.name}`)]));
      menu(`Connect “${output.label}” to`, [...list, ['A new block…', () => openLibrary({ side: 'out', id: block.id, name: output.name }, [block.at[0] + WIDTH + 40, block.at[1]])]]);
    };
    if (outputs.length === 1) targets(outputs[0]);
    else if (outputs.length) menu(`Connect from “${def.name}”`, outputs.map((output) => [output.label, () => targets(output)]));
  }

  const typeSelect = (types, value, label) => el('select', { 'aria-label': label, class: 'bg-type' }, ...types.map((type) => el('option', { value: type, selected: type === value }, TYPES[type].words)));

  /** A Memory block needs a variable: offer the ones there are, and a new one. */
  function askVariable(title, types, done) {
    const fitting = graph.variables.filter((v) => types.includes(v.type));
    const name = el('input', { class: 'bg-var-name', 'aria-label': 'Name of the new variable', maxlength: '40', value: model.freeName(graph, 'score'), autocomplete: 'off' });
    const type = typeSelect(types, types[0], 'Type of the new variable');
    const make = () => {
      const given = name.value.trim();
      if (!given || graph.variables.some((v) => v.name === given)) { status('Give the variable a name that is not used yet.'); return; }
      closePopup();
      done(given, model.addVariable(graph, { name: given, type: type.value }));
    };
    name.addEventListener('keydown', (event) => { if (event.key === 'Enter') { event.preventDefault(); make(); } });
    openPopup(`${title}: which variable?`,
      el('div', { class: 'bg-list' }, ...fitting.map((v) => el('button', { type: 'button', class: 'bg-item', onclick: () => { closePopup(); done(v.name, graph); } }, `${v.name} (${TYPES[v.type].words})`))),
      el('p', { class: 'hint' }, fitting.length ? 'Or make a new one:' : 'A variable keeps a value. Name it:'),
      el('div', { class: 'bg-form' }, name, type, button('Make it', 'Make the variable', make, { class: 'bg-btn bg-primary bg-make' })),
    );
    if (coarse()) popup.querySelector('.bg-close').focus();
    else name.select();
  }

  function openVariables() {
    if (!graph) return;
    const off = !editable();
    const again = (next, message) => { commit(next, message); openVariables(); };
    const rows = graph.variables.map((v) => {
      const start = v.type === 'object' ? el('span', { class: 'hint' }, 'starts empty')
        : valueEditor(v.type, v.start ?? TYPES[v.type]?.start, `Start value of ${v.name}`, (value) => again(model.changeVariable(graph, v.name, { start: value ?? TYPES[v.type].start })));
      const row = el('div', { class: 'bg-variable' },
        el('input', { class: 'bg-var-name', 'aria-label': `Name of variable ${v.name}`, maxlength: '40', value: v.name, onchange: (event) => {
          const next = event.target.value.trim();
          if (!next || graph.variables.some((other) => other.name === next)) { status('Give the variable a name that is not used yet.'); openVariables(); return; }
          again(model.changeVariable(graph, v.name, { name: next }));
        } }),
        el('select', { 'aria-label': `Type of variable ${v.name}`, onchange: (event) => again(model.changeVariable(graph, v.name, { type: event.target.value })) },
          ...Object.keys(TYPES).map((type) => el('option', { value: type, selected: type === v.type }, TYPES[type].words))),
        start,
        el('label', { class: 'bg-check' }, el('input', { type: 'checkbox', checked: Boolean(v.shared), onchange: (event) => again(model.changeVariable(graph, v.name, { shared: event.target.checked })) }), 'for the whole game'),
        button('Remove', `Remove variable ${v.name}`, () => again(model.removeVariable(graph, v.name))),
      );
      if (off) for (const control of row.querySelectorAll('input, select, button')) control.disabled = true;
      return row;
    });
    const name = el('input', { class: 'bg-new-name', 'aria-label': 'Name of a new variable', placeholder: 'Name', maxlength: '40', autocomplete: 'off' });
    const type = typeSelect(Object.keys(TYPES), 'number', 'Type of a new variable');
    const add = button('Add', 'Add variable', () => {
      const given = name.value.trim();
      if (!given || graph.variables.some((v) => v.name === given)) { status('Give the variable a name that is not used yet.'); return; }
      again(model.addVariable(graph, { name: given, type: type.value }), `Variable “${given}” added.`);
    });
    add.disabled = off;
    openPopup('Variables', el('div', { class: 'bg-list' },
      ...rows, el('p', { class: 'hint' }, 'A variable keeps a value while the game runs.'), el('div', { class: 'bg-form' }, name, type, add)));
  }

  // ----- value editors -----

  function valueEditor(type, value, label, onchange) {
    if (type === 'yes-no') return el('input', { type: 'checkbox', 'aria-label': label, checked: value === true, onchange: (e) => onchange(e.target.checked, e.target) });
    if (type === 'colour') return el('input', { type: 'color', 'aria-label': label, value: /^#[0-9a-f]{6}$/i.test(value) ? value : '#ffffff', onchange: (e) => onchange(e.target.value, e.target) });
    if (type === 'position') {
      const parts = Array.isArray(value) ? [...value] : [0, 0, 0];
      return el('span', { class: 'bg-xyz' }, ...['x', 'y', 'z'].map((axis, i) => el('input', {
        type: 'number', step: 'any', 'aria-label': `${label} ${axis}`, value: parts[i], onchange: (e) => {
          const next = [...parts];
          next[i] = Number(e.target.value) || 0;
          parts[i] = next[i];
          onchange(next, e.target);
        },
      })));
    }
    if (type === 'number') {
      return el('input', { type: 'number', step: 'any', 'aria-label': label, value: value ?? 0, onchange: (e) => onchange(e.target.value === '' ? undefined : Number(e.target.value), e.target) });
    }
    return el('input', { type: 'text', 'aria-label': label, value: value ?? '', maxlength: '2000', autocomplete: 'off', onchange: (e) => onchange(e.target.value, e.target) });
  }

  const wireInto = (id, name) => graph.wires.findIndex(([, end]) => end === `${id}.${name}`);
  const sourceName = (index) => {
    const [from, output] = model.split(graph.wires[index][0]);
    const def = blockOf(model.blockIn(graph, from)?.type);
    return def ? `${def.name}: ${def.outputs?.[output]?.label ?? output}` : from;
  };

  /** The kind of box an input gets now: a type, 'object' (no box) or undefined. */
  function kindOf(block, row) {
    let type = row.type;
    if (row.isField || type === 'object') return type;
    if (type === 'place') return 'position';
    if (type === 'variable') return model.variableOf(graph, block)?.type ?? 'text';
    if (type !== 'any' && type !== 'same') return type;
    // What was typed says what kind of box it is; Compare follows what its other side gives.
    const other = type === 'same' && ['a', 'b'].map((name) => wireInto(block.id, name)).find((i) => i >= 0);
    const wired = other >= 0 && other !== false ? model.outType(graph, ...model.split(graph.wires[other][0])) : null;
    const typed = block.set?.[row.name];
    return wired ?? (Array.isArray(typed) ? 'position' : { number: 'number', boolean: 'yes-no', string: 'text' }[typeof typed] ?? (type === 'same' ? 'number' : 'text'));
  }

  /** The control for one field or input of a block. */
  function control(block, def, row, where) {
    const set = block.set ?? {};
    const label = `${row.label ?? row.name} of ${def.name}`;
    const change = (value, box) => {
      const kept = doc.activeElement === box;
      const key = kept && box.matches('input[type="number"]') ? `${src} ${block.id} ${box.getAttribute('aria-label')}` : null;
      box.defaultValue = box.value; // no longer half typed: the side panel may be drawn again
      // Tab or a press elsewhere takes the focus away: the side panel is drawn again only when
      // that has happened, so that what was moved to or pressed is not taken away first.
      leaving = where === 'bar' && !kept;
      try {
        commit(model.setValue(graph, block.id, row.name, value), undefined, key);
      } finally {
        leaving = false;
      }
    };
    if (row.isField) {
      const value = Object.hasOwn(set, row.name) ? set[row.name] : row.start;
      if (row.variable) {
        const types = row.variable === true ? Object.keys(TYPES) : row.variable;
        return el('select', { 'aria-label': label, onchange: (e) => change(e.target.value, e.target) },
          ...graph.variables.filter((v) => types.includes(v.type) || v.name === value).map((v) => el('option', { value: v.name, selected: v.name === value }, v.name)));
      }
      if (row.choices) return el('select', { 'aria-label': label, onchange: (e) => change(e.target.value, e.target) }, ...row.choices.map((c) => el('option', { value: c, selected: c === value }, c)));
      return valueEditor(row.type, value, label, change);
    }
    const index = wireInto(block.id, row.name);
    if (index >= 0) {
      if (where === 'card') return el('span', { class: 'bg-wired' }, 'wired');
      return el('span', { class: 'bg-wired' }, el('span', null, `from ${sourceName(index)}`),
        button('Disconnect', `Disconnect ${row.label}`, () => { wire = -1; commit(model.disconnect(graph, index), 'Disconnected.'); }, { class: 'bg-btn bg-disconnect', disabled: !editable() }));
    }
    if (row.type === 'object') return el('span', { class: 'bg-wired' }, row.optional ? 'nothing' : 'this object');
    const type = kindOf(block, row);
    if (type === 'object') return el('span', { class: 'bg-wired' }, 'nothing');
    const value = Object.hasOwn(set, row.name) ? set[row.name] : row.start ?? TYPES[type]?.start;
    return valueEditor(type, value, label, change);
  }

  // ----- cards -----

  function port(block, side, one) {
    const type = side === 'out' ? model.outType(graph, block.id, one.name) : model.inType(graph, block.id, one.name);
    const def = blockOf(block.type);
    const node = el('button', {
      type: 'button', class: `bg-port bg-${side}${one.step ? ' bg-step' : ''}`, tabindex: '-1',
      dataset: { id: block.id, side, name: one.name }, 'aria-label': `${side === 'out' ? 'Output' : 'Input'} ${one.label} of ${def.name}`,
    });
    node.style.setProperty('--type', COLOURS[type] ?? COLOURS.any);
    node.addEventListener('click', (event) => { if (event.detail === 0) tapPort({ side, id: block.id, name: one.name }); });
    return node;
  }

  function buildCard(block, problem, idle) {
    const def = blockOf(block.type);
    const name = def?.name ?? String(block.type);
    const node = el('div', { class: 'bg-card', tabindex: '-1', role: 'group', dataset: { block: block.id }, 'aria-label': name },
      el('div', { class: `bg-head bg-${(def?.group ?? 'none').toLowerCase()}` }, el('span', null, name)));
    node.style.width = `${WIDTH}px`;
    node.style.minHeight = `${model.heightOf(block.type)}px`;
    for (const row of model.rowsOf(block.type)) {
      const line = el('div', { class: 'bg-row' });
      if (row.in) line.append(port(block, 'in', row.in));
      const entry = row.field ? { ...row.field, isField: true } : row.input;
      if (entry) line.append(el('span', { class: 'bg-label' }, entry.label), control(block, def, entry, 'card'));
      else {
        if (row.in) line.append(el('span', { class: 'bg-label' }, row.in.label));
        if (row.out) line.append(el('span', { class: 'bg-value' }), el('span', { class: 'bg-out-label' }, row.out.label));
      }
      if (row.out) line.append(port(block, 'out', row.out));
      node.append(line);
    }
    if (problem) node.append(el('p', { class: 'bg-problem' }, problem));
    if (idle) node.append(el('p', { class: 'bg-idle-note' }, 'Not connected, does not run'));
    node.classList.toggle('bg-broken', Boolean(problem));
    node.classList.toggle('bg-idle', idle);
    if (!editable()) for (const input of node.querySelectorAll('input, select')) input.disabled = true;
    node.addEventListener('focus', () => { if (!selected.has(block.id) && !several) select([block.id]); });
    return node;
  }

  function buildComment(one) {
    const text = el('textarea', { 'aria-label': 'Comment', maxlength: '2000', value: one.text, readonly: !editable(), onchange: (e) => commit(model.setComment(graph, one.id, { text: e.target.value })) });
    return el('div', { class: 'bg-comment', tabindex: '-1', role: 'group', 'aria-label': 'Comment', dataset: { comment: one.id } },
      el('div', { class: 'bg-head' }, el('span', null, 'Comment')), text, el('span', { class: 'bg-size', 'aria-hidden': 'true' }));
  }

  function renderCards() {
    const problems = new Map();
    for (const p of check.problems) if (p.block && !problems.has(p.block)) problems.set(p.block, p.message);
    const error = errors.get(src);
    if (error) problems.set(error.block, error.message);
    const idle = new Set(check.warnings.map((w) => w.block));
    const keep = new Set();
    const focused = doc.activeElement && layer.contains(doc.activeElement) ? doc.activeElement : null;
    const focusKey = focused && [focused.closest('[data-block], [data-comment]')?.dataset.block ?? focused.closest('[data-comment]')?.dataset.comment, focused.getAttribute('aria-label')];

    const put = (id, signature, build, comment) => {
      keep.add(id);
      let card = cards.get(id);
      if (!card || !model.same(card.signature, signature)) {
        const node = build();
        if (card) card.node.replaceWith(node);
        else if (comment) layer.prepend(node);
        else layer.append(node);
        card = { node, signature };
        cards.set(id, card);
      }
      return card.node;
    };
    for (const one of graph.comments) {
      const node = put(one.id, [one.text, editable()], () => buildComment(one), true);
      node.classList.toggle('bg-selected', selected.has(one.id));
    }
    const into = new Map();
    for (const one of graph.wires) {
      const id = model.split(one[1])[0];
      into.set(id, [...(into.get(id) ?? []), one]);
    }
    for (const block of graph.blocks) {
      const wired = into.get(block.id) ?? [];
      const signature = [block.type, block.set, wired, graph.variables, problems.get(block.id), idle.has(block.id), editable()];
      const node = put(block.id, signature, () => buildCard(block, problems.get(block.id), idle.has(block.id)), false);
      node.classList.toggle('bg-selected', selected.has(block.id));
    }
    markPorts();
    for (const [id, card] of cards) if (!keep.has(id)) { card.node.remove(); cards.delete(id); }
    if (focusKey && !focused.isConnected) {
      const card = cards.get(focusKey[0])?.node;
      const again = card && (card.getAttribute('aria-label') === focusKey[1] ? card : [...card.querySelectorAll('input, select, textarea')].find((n) => n.getAttribute('aria-label') === focusKey[1]));
      (again ?? view).focus({ preventScroll: true });
    }
    place();
  }

  /** While a wire is being made, from a press or a drag, dims the ports that cannot end it. */
  function markPorts() {
    const from = aim ?? loose;
    for (const block of graph.blocks) {
      const node = cards.get(block.id)?.node;
      if (!node || (!from && !node.marked)) continue;
      node.marked = Boolean(from);
      for (const p of node.querySelectorAll('.bg-port')) {
        const { side, name } = p.dataset;
        const same = from && from.side === side && from.id === block.id && from.name === name;
        const dim = Boolean(from) && !same && (side === from.side || !model.fits(graph, ...couple(from, { side, id: block.id, name })));
        p.classList.toggle('bg-dim', dim);
        p.classList.toggle('bg-loose', Boolean(same));
      }
    }
  }

  /** Puts the cards where they belong and hides those out of view. */
  function place(slide = false) {
    if (!graph) return;
    win.cancelAnimationFrame(placing);
    placing = 0;
    layer.style.transform = `translate(${at.x}px, ${at.y}px) scale(${at.z})`;
    view.classList.toggle('bg-far', at.z < FAR);
    const step = 24 * Math.max(at.z, 0.5);
    if (grid.step !== step) { grid.step = step; grid.style.backgroundSize = `${step}px ${step}px`; }
    grid.style.transform = `translate(${(at.x % step) - step}px, ${(at.y % step) - step}px)`;
    const move = mover();
    for (const block of graph.blocks) move(block, WIDTH, model.heightOf(block.type) + 60);
    for (const one of graph.comments) {
      const [w, h] = size?.id === one.id ? size.size : one.size;
      const node = cards.get(one.id)?.node;
      if (node) { node.style.width = `${w}px`; node.style.height = `${h}px`; }
      move(one, w, h);
    }
    if (drag) { startFlying(); return; }
    flying = null;
    overlay.replaceChildren();
    const dx = painted ? at.x - painted.x : 0;
    const dy = painted ? at.y - painted.y : 0;
    if (slide && !size && painted?.z === at.z && Math.abs(dx) < MARGIN && Math.abs(dy) < MARGIN) {
      wireCanvas.style.transform = `translate(${dx}px, ${dy}px)`;
    } else draw();
  }

  /** Puts one card at its place, and hides it when it is out of view. */
  function mover() {
    const width = view.clientWidth || 800;
    const height = view.clientHeight || 500;
    const focused = doc.activeElement;
    return (part, w, h) => {
      const node = cards.get(part.id)?.node;
      if (!node) return;
      const [x, y] = positionOf(part);
      const spot = `${x} ${y}`;
      if (node.spot !== spot) {
        node.spot = spot;
        node.style.left = `${x}px`;
        node.style.top = `${y}px`;
      }
      const seen = (x + w) * at.z + at.x > -80 && x * at.z + at.x < width + 80 && (y + h) * at.z + at.y > -80 && y * at.z + at.y < height + 80;
      const hide = !seen && !node.contains(focused);
      if (node.hidden !== hide) node.hidden = hide;
    };
  }

  /** The first frame of a drag: the still wires stay on the canvas, the moving ones go on the layer above. */
  function startFlying() {
    const wires = graph.wires.flatMap(([a, b], i) => (drag.ids.has(model.split(a)[0]) || drag.ids.has(model.split(b)[0]) ? [i] : []));
    const paths = wires.map((i) => {
      const [under, over] = [svg('path'), svg('path')];
      return { i, under, over };
    });
    overlay.replaceChildren(...paths.flatMap((one) => [one.under, one.over]));
    flying = {
      drag,
      graph,
      view: at,
      paths,
      moving: new Set(wires),
      blocks: graph.blocks.filter((b) => drag.ids.has(b.id)),
      comments: graph.comments.filter((c) => drag.ids.has(c.id)),
    };
    draw();
    moveDragged();
  }

  /** The next frame of a drag: nothing but the dragged cards and their wires, when the rest is as it was. */
  const dragLater = () => {
    placing ||= win.requestAnimationFrame(() => {
      placing = 0;
      if (flying && flying.drag === drag && flying.graph === graph && flying.view === at) moveDragged();
      else place();
    });
  };

  function moveDragged() {
    const move = mover();
    for (const block of flying.blocks) move(block, WIDTH, model.heightOf(block.type) + 60);
    for (const one of flying.comments) move(one, ...one.size);
    const lines = wireLines(flying.moving);
    for (const { i, under, over } of flying.paths) {
      const line = lines[i];
      if (!line) continue;
      const [a, b, c, d] = line;
      const path = `M${a}C${b} ${c} ${d}`;
      for (const [node, stroke] of [[under, styleOf(i)[0]], [over, styleOf(i)[1]]]) {
        node.setAttribute('d', stroke ? path : '');
        if (!stroke) continue;
        node.setAttribute('stroke', stroke[0]);
        node.setAttribute('stroke-width', stroke[1]);
      }
    }
  }

  let slideOnly = true;
  const later = (slide = false) => {
    slideOnly = slide && (placing ? slideOnly : true);
    placing ||= win.requestAnimationFrame(() => { placing = 0; place(slideOnly); });
  };

  const positionOf = (part) => (drag?.ids.has(part.id) ? [part.at[0] + drag.dx, part.at[1] + drag.dy] : part.at);

  // ----- wires -----

  const portPoint = (end, side, blocks) => {
    const [id, name] = model.split(end);
    const block = blocks.get(id);
    const offset = block && model.portAt(block.type, side, name);
    if (!offset) return null;
    const [x, y] = positionOf(block);
    const y2 = at.z < FAR ? y + model.HEAD / 2 : y + offset[1];
    return [(x + offset[0]) * at.z + at.x, y2 * at.z + at.y];
  };

  /** The curve of every wire in the view's own places; only those in `wanted` when that is given. */
  function wireLines(wanted) {
    const blocks = new Map(graph.blocks.map((b) => [b.id, b]));
    return graph.wires.map(([start, end], i) => {
      if (wanted && !wanted.has(i)) return null;
      const a = portPoint(start, 'out', blocks);
      const b = portPoint(end, 'in', blocks);
      return a && b ? curve(a, b) : null;
    });
  }

  /** How a wire looks now: [what lies under it, the wire itself], each [colour, width] or null. */
  function styleOf(i, now = win.performance.now()) {
    const [from, output] = model.split(graph.wires[i][0]);
    const [to] = model.split(graph.wires[i][1]);
    const a = lit.get(from);
    const b = lit.get(to);
    const running = a && b && a.until > now && b.until > now && a.frame === b.frame;
    const under = running ? ['#fff3b0', 6] : i === wire ? ['#ffb454', 7] : null;
    return [under, [running ? '#ffb454' : COLOURS[model.outType(graph, from, output)] ?? COLOURS.any, Math.max(1.5, 2.5 * at.z)]];
  }

  /** The strokes that should be on the canvas, in the order they are painted. */
  function strokesFor(width, height) {
    const list = new Map();
    if (!graph) return list;
    const add = (line, under, over) => {
      const xs = line.map((p) => p[0]);
      const ys = line.map((p) => p[1]);
      const box = [Math.min(...xs) - 5, Math.min(...ys) - 5, Math.max(...xs) + 5, Math.max(...ys) + 5];
      if (box[2] < -MARGIN || box[0] > width - MARGIN || box[3] < -MARGIN || box[1] > height - MARGIN) return;
      list.set(`${line} ${under} ${over}`, { line, under, over, box });
    };
    const now = win.performance.now();
    wireLines().forEach((line, i) => {
      if (line && !flying?.moving.has(i)) add(line, ...styleOf(i, now));
    });
    if (ghost) add(curve(...ghost), null, ['#ffb454', 2.5]);
    return list;
  }

  /** Paints the wires. Only the places where something changed are painted again. */
  function draw() {
    win.cancelAnimationFrame(drawing);
    drawing = 0;
    const ratio = win.devicePixelRatio || 1;
    const width = view.clientWidth + 2 * MARGIN;
    const height = view.clientHeight + 2 * MARGIN;
    painted = { ...at };
    wireCanvas.style.transform = '';
    let fresh = false;
    if (wireCanvas.width !== Math.round(width * ratio) || wireCanvas.height !== Math.round(height * ratio)) {
      wireCanvas.width = Math.round(width * ratio);
      wireCanvas.height = Math.round(height * ratio);
      wireCanvas.style.width = `${width}px`;
      wireCanvas.style.height = `${height}px`;
      fresh = true;
    }
    const before = strokes;
    strokes = strokesFor(width, height);
    // The places to paint again, in whole pixels of the screen so that no seam shows.
    const whole = (low, high) => [Math.floor((low + MARGIN) * ratio) / ratio - MARGIN, Math.ceil((high + MARGIN) * ratio) / ratio - MARGIN];
    let areas = [];
    for (const [one, other] of [[before, strokes], [strokes, before]]) {
      for (const [key, { box }] of one) {
        if (other.has(key)) continue;
        const [x1, x2] = whole(box[0], box[2]);
        const [y1, y2] = whole(box[1], box[3]);
        areas.push([x1, y1, x2, y2]);
      }
    }
    if (!fresh && !areas.length) return;
    const area = areas.reduce((sum, [x1, y1, x2, y2]) => sum + (x2 - x1) * (y2 - y1), 0);
    if (fresh || areas.length > 40 || area > 0.6 * width * height) areas = null; // painting it all is cheaper
    const touches = (box) => !areas || areas.some(([x1, y1, x2, y2]) => box[0] < x2 && box[2] > x1 && box[1] < y2 && box[3] > y1);

    const pen = wireCanvas.getContext('2d');
    pen.setTransform(ratio, 0, 0, ratio, 0, 0);
    pen.translate(MARGIN, MARGIN);
    pen.save();
    if (areas) {
      pen.beginPath();
      for (const [x1, y1, x2, y2] of areas) pen.rect(x1, y1, x2 - x1, y2 - y1);
      pen.clip();
    }
    pen.clearRect(-MARGIN, -MARGIN, width, height);
    for (const { line: [a, b, c, d], under, over, box } of strokes.values()) {
      if (!touches(box)) continue;
      pen.beginPath();
      pen.moveTo(...a);
      pen.bezierCurveTo(...b, ...c, ...d);
      for (const stroke of [under, over]) {
        if (!stroke) continue;
        [pen.strokeStyle, pen.lineWidth] = stroke;
        pen.stroke();
      }
    }
    pen.restore();
  }
  const schedule = () => { drawing ||= win.requestAnimationFrame(draw); };

  // ----- the view -----

  /** The canvas place under a point of the page. */
  const toCanvas = (x, y) => {
    const rect = view.getBoundingClientRect();
    return [(x - rect.left - at.x) / at.z, (y - rect.top - at.y) / at.z];
  };
  /** Where a new block goes: a little above and left of the middle. */
  const middle = () => [Math.round((view.clientWidth / 2 - at.x) / at.z - WIDTH / 2), Math.round((view.clientHeight / 3 - at.y) / at.z)];

  function zoomTo(z, x = view.clientWidth / 2, y = view.clientHeight / 2, soon = false) {
    const next = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, z));
    at = { x: x - ((x - at.x) / at.z) * next, y: y - ((y - at.y) / at.z) * next, z: next };
    keepView(soon);
  }
  const zoomBy = (factor) => zoomTo(at.z * factor);
  const pan = (dx, dy, soon) => { at = { ...at, x: at.x + dx, y: at.y + dy }; keepView(soon, true); };
  function keepView(soon, slide) {
    views.set(src, at);
    if (soon) later(slide);
    else place();
  }

  function bounds() {
    const parts = [
      ...graph.blocks.map((b) => [...b.at, WIDTH, model.heightOf(b.type)]),
      ...graph.comments.map((c) => [...c.at, ...c.size]),
    ];
    if (!parts.length) return [0, 0, WIDTH, 100];
    const left = Math.min(...parts.map((p) => p[0]));
    const top = Math.min(...parts.map((p) => p[1]));
    return [left, top, Math.max(...parts.map((p) => p[0] + p[2])) - left, Math.max(...parts.map((p) => p[1] + p[3])) - top];
  }

  function fit(least = MIN_ZOOM) {
    if (!graph || !visible()) return false;
    const [left, top, w, h] = bounds();
    const z = Math.max(least, Math.min(1, (view.clientWidth - 32) / w, (view.clientHeight - 32) / h));
    at = { z, x: Math.max(16, (view.clientWidth - w * z) / 2) - left * z, y: Math.max(16, (view.clientHeight - h * z) / 2) - top * z };
    keepView();
    return true;
  }

  /**
   * Moves the view so that a block can be seen, together with the one it was wired from
   * (`beside`). Zooms out a little for the two, but never so far that the values are hidden.
   */
  function reveal(id, beside) {
    const block = graph && model.blockIn(graph, id);
    if (!block || !visible()) return;
    const w = view.clientWidth;
    const h = view.clientHeight;
    const other = beside && model.blockIn(graph, beside);
    if (other) {
      const pair = [block, other];
      const left = Math.min(...pair.map((b) => b.at[0]));
      const top = Math.min(...pair.map((b) => b.at[1]));
      const wide = Math.max(...pair.map((b) => b.at[0])) + WIDTH - left;
      const high = Math.max(...pair.map((b) => b.at[1] + model.heightOf(b.type))) - top;
      const z = Math.min(at.z, (w - 16) / wide, (h - 16) / high);
      if (z >= Math.min(at.z, NEAR)) {
        const into = (now, start, length, room) => Math.min(Math.max(now, 8 - start * z), room - 8 - (start + length) * z);
        const x = into(at.x + (at.z - z) * (left + wide / 2), left, wide, w);
        const y = into(at.y + (at.z - z) * (top + high / 2), top, high, h);
        if (x !== at.x || y !== at.y || z !== at.z) { at = { x, y, z }; keepView(); }
        return;
      }
    }
    const left = block.at[0] * at.z + at.x;
    const top = block.at[1] * at.z + at.y;
    const dx = left < 8 ? 8 - left : Math.min(0, w - 8 - (left + WIDTH * at.z));
    const dy = top < 8 ? 8 - top : Math.min(0, h - 8 - (top + Math.min(model.heightOf(block.type) * at.z, h - 16)));
    if (dx || dy) pan(dx, dy);
  }

  // ----- selection and the bar below -----

  function select(ids) {
    selected = new Set(ids);
    wire = -1;
    redraw();
  }

  /** The reset arrow of one block setting. Its place is kept free; it shows while the value was changed. */
  function settingReset(row, block, def, entry) {
    // Without a start of its own, the usual value is what the box shows with nothing typed.
    const start = entry.start ?? TYPES[kindOf({ ...block, set: { ...block.set, [entry.name]: undefined } }, entry)]?.start;
    const arrow = row.querySelector('input, select');
    if (!arrow || start === undefined || start === null || entry.variable || !editable()) return;
    const value = Object.hasOwn(block.set ?? {}, entry.name) ? block.set[entry.name] : start;
    const said = sayValue(start);
    resetArrow(row, {
      label: entry.label, get: () => value, def: start, said, focus: arrow,
      reset: () => commit(model.setValue(graph, block.id, entry.name, undefined), `Reset ${entry.label} to ${said}.`),
    });
  }

  function renderDetails() {
    if (leaving) { detailsLater(); return; }
    const block = graph && selected.size === 1 ? model.blockIn(graph, [...selected][0]) : null;
    const def = block && blockOf(block.type);
    const content = [];
    if (loose && graph) {
      content.push(el('div', { class: 'bg-connecting' },
        el('p', null, 'Now press the other end. What does not fit is dim.'),
        button('New block', 'New block for this wire', () => {
          const from = loose;
          const b = model.blockIn(graph, from.id);
          openLibrary(from, [b.at[0] + (from.side === 'out' ? WIDTH + 40 : -WIDTH - 40), b.at[1]]);
        }, { class: 'bg-btn bg-new' }),
        button('Cancel', 'Cancel connecting', () => { loose = null; redraw(); }, { class: 'bg-btn bg-cancel' })));
    }
    if (def) {
      const help = blockHelp(block.type, def.name, def.help);
      content.push(el('h3', { title: help }, def.name), el('p', { class: 'hint' }, help));
      const error = errors.get(src);
      const problem = (error?.block === block.id && error.message) || check.problems.find((p) => p.block === block.id)?.message;
      if (problem) content.push(el('p', { class: 'bg-problem' }, problem));
      const outputs = model.rowsOf(block.type).filter((row) => row.out);
      if (outputs.length && editable()) {
        content.push(el('div', { class: 'bg-outputs' }, el('span', { class: 'hint' }, 'Connect from:'),
          ...outputs.map(({ out }) => button(out.label, `Connect from ${out.label}`, () => tapPort({ side: 'out', id: block.id, name: out.name }),
            { class: `bg-btn bg-from${loose?.id === block.id && loose.name === out.name ? ' bg-on' : ''}`, dataset: { name: out.name } }))));
      }
      const entries = [
        ...Object.entries(def.fields ?? {}).map(([name, field]) => ({ ...field, name, isField: true })),
        ...Object.entries(def.inputs ?? {}).map(([name, input]) => ({ ...input, name })),
      ];
      const rows = (list) => list.map((entry) => {
        const input = control(block, def, entry, 'bar');
        if (!editable()) for (const node of input.matches('input, select') ? [input] : input.querySelectorAll('input, select')) node.disabled = true;
        const row = el('div', { class: 'bg-setting' }, el('span', null, entry.label), input);
        settingReset(row, block, def, entry);
        return row;
      });
      const usual = rows(entries.filter((entry) => !ADVANCED_ROWS.includes(entry.name)));
      // Wires that start this step. They have no value of their own, so they get their own lines.
      graph.wires.forEach(([, end], index) => {
        if (end !== `${block.id}.run`) return;
        usual.push(el('div', { class: 'bg-setting' }, el('span', null, 'run'), el('span', { class: 'bg-wired' }, el('span', null, `from ${sourceName(index)}`),
          button('Disconnect', 'Disconnect run', () => { wire = -1; commit(model.disconnect(graph, index), 'Disconnected.'); }, { class: 'bg-btn bg-disconnect', disabled: !editable() }))));
      });
      if (usual.length) content.push(section('Settings', 'block-settings', usual, { help: `The settings of this block. ${help}` }));
      const rare = rows(entries.filter((entry) => ADVANCED_ROWS.includes(entry.name)));
      if (rare.length) content.push(section('Advanced', 'block-advanced', rare, { open: false, help: 'Settings that most people leave as they are.' }));
    } else if (selected.size > 1) content.push(el('p', null, `${selected.size} selected. Drag a title to move them, or use More.`));
    else if (graph && wire >= 0) content.push(el('p', null, 'Wire selected.'));
    if ((selected.size || wire >= 0) && editable()) {
      content.push(el('div', { class: 'bg-outputs' }, button('Delete', 'Delete (Del)', remove, { class: 'bg-btn bg-delete' }),
        button('Done', 'Close this bar', () => { select([]); view.focus({ preventScroll: true }); }, { class: 'bg-btn bg-done' })));
    }
    // Do not pull the box from under someone who is typing in it.
    if (details.contains(doc.activeElement) && doc.activeElement.matches('input[type="text"], input[type="number"]') && details.dataset.for === `${src} ${block?.id}` && doc.activeElement.value !== doc.activeElement.defaultValue) return;
    const held = details.contains(doc.activeElement) ? doc.activeElement : null;
    const had = held?.getAttribute('aria-label');
    const heading = held?.matches('summary') ? held.textContent : null;
    details.dataset.for = `${src} ${block?.id}`;
    details.replaceChildren(...content);
    details.hidden = content.length === 0;
    // What a box was built with: it is half typed only when it says something else.
    for (const box of details.querySelectorAll('input[type="text"], input[type="number"]')) box.defaultValue = box.value;
    if (had) {
      let again = [...details.querySelectorAll('[aria-label]')].find((n) => n.getAttribute('aria-label') === had);
      // A reset arrow that was just used is gone: the box it reset has the focus then.
      if (again?.matches('.reset.off')) again = again.closest('.bg-setting').querySelector('input, select');
      (again ?? view).focus({ preventScroll: true });
    } else if (heading) [...details.querySelectorAll('summary')].find((n) => n.textContent === heading)?.focus({ preventScroll: true });
  }

  /** Draws the side panel after the focus has moved, and after a press that moved it has ended. */
  function detailsLater() {
    if (waiting) return;
    const soon = () => {
      waiting = win.setTimeout(() => {
        waiting = 0;
        if (!disposed && graph) renderDetails();
      });
    };
    if (pressed) {
      waiting = -1;
      const up = () => {
        win.removeEventListener('pointerup', up);
        win.removeEventListener('pointercancel', up);
        soon();
      };
      win.addEventListener('pointerup', up);
      win.addEventListener('pointercancel', up);
    } else soon();
  }

  // ----- drawing everything -----

  function redraw() {
    if (disposed) return;
    scene = editor.scene;
    const list = choices();
    const entity = editor.selectedId ? scene.get(editor.selectedId) : null;
    let next = null;
    if (list.length) next = list.includes(wanted.get(entity.id)) ? wanted.get(entity.id) : list[0];
    // While a game plays the selection goes away; the canvas keeps showing what it had.
    else if (playing && script()?.graph) next = src;
    if (next !== src) {
      src = next;
      stored = null;
      selected = new Set();
      wire = -1;
      loose = null;
      lit = new Map();
      for (const card of cards.values()) card.node.remove();
      cards.clear();
      details.replaceChildren();
      closePopup(false);
    }
    const current = script();
    if (!current?.graph) {
      graph = null;
      stored = null;
    } else if (current.graph !== stored) {
      const first = stored === null;
      stored = current.graph;
      const before = graph;
      graph = model.prepare(current.graph);
      // Moving blocks and writing comments cannot change what the check says.
      if (first || !model.sameWork(before, graph)) check = checkGraph(current.graph);
      if (!first) errors.delete(src); // the blocks changed: an old error says nothing any more
      wire = -1;
      const ids = new Set([...graph.blocks, ...graph.comments].map((p) => p.id));
      selected = new Set([...selected].filter((id) => ids.has(id)));
      if (loose && !ids.has(loose.id)) loose = null;
    }

    empty.hidden = Boolean(graph);
    for (const part of [bar, main]) part.hidden = !graph;
    if (!graph) {
      details.hidden = notice.hidden = true;
      emptyText.textContent = entity ? `“${entity.name}” has no visual script yet. Blocks are a way to make it do things without typing code.` : 'Select an object to see or make its blocks.';
      emptyButton.hidden = !entity;
      emptyButton.disabled = playing;
      return;
    }
    which.replaceChildren(...(list.length ? list : [src]).map((id) => el('option', { value: id, selected: id === src }, scene.scripts[id].name)));
    which.hidden = list.length < 2;
    addButton.disabled = !editable();
    renderNotice();
    if (!views.has(src)) {
      at = { x: 40, y: 40, z: 1 };
      renderCards();
      fit(coarse() ? 0.75 : 0.6);
    } else at = views.get(src);
    at ??= { x: 40, y: 40, z: 1 };
    renderCards();
    renderDetails();
  }

  function renderNotice() {
    const parts = [];
    if (broken()) {
      parts.push(el('p', null, `These blocks have a mistake, so the script does nothing: ${check.problems[0].message}`));
      parts.push(button('Remove the marked blocks', 'Remove the marked blocks', () => {
        const next = model.repair(graph, checkGraph);
        if (!next) { status('That cannot be repaired here. Convert it to code in the Script tab.', { problem: true }); return; }
        commit(next, 'The marked blocks are gone. Undo brings them back.');
      }, { class: 'bg-btn bg-repair', disabled: playing }));
    } else if (playing) parts.push(el('p', null, 'Playing: lit wires show what runs. Press Stop to change blocks.'));
    notice.replaceChildren(...parts);
    notice.hidden = parts.length === 0;
  }

  // ----- pointing -----

  const pointers = new Map(); // id -> [x, y]
  let act = null;

  const sameSide = (side) => `Those are both on the ${side === 'out' ? 'right' : 'left'} of a block. A wire goes from the right of one block to the left of another.`;

  function tapPort(target) {
    if (!editable()) return;
    if (loose && loose.side !== target.side) { join(...couple(loose, target)); return; }
    const same = loose && loose.side === target.side && loose.id === target.id && loose.name === target.name;
    // A dim port of the same side starts over from there, and says why it did not join.
    if (loose && !same && loose.id !== target.id) {
      const def = blockOf(model.blockIn(graph, target.id).type);
      const row = model.rowsOf(model.blockIn(graph, target.id).type).map((one) => one[target.side]).find((one) => one?.name === target.name);
      status(`${sameSide(target.side)} Now joining from “${row.label}” of “${def.name}” instead.`);
    }
    loose = same ? null : target;
    selected = new Set([target.id]);
    wire = -1;
    redraw();
  }

  /** The port under a point of the page, if it can end this wire. */
  function portUnder(x, y, from) {
    const hit = doc.elementFromPoint(x, y);
    const node = hit?.closest('.bg-port');
    if (node && layer.contains(node)) return node.dataset.side === from.side ? { ...node.dataset, same: true } : node.dataset;
    const card = hit?.closest('[data-block]');
    if (!card || card.dataset.block === from.id) return null;
    const id = card.dataset.block;
    const side = from.side === 'out' ? 'in' : 'out';
    const ports = [...card.querySelectorAll(`.bg-port.bg-${side}`)].map((p) => p.dataset.name)
      .filter((name) => model.fits(graph, ...couple(from, { side, id, name })));
    if (!ports.length) return { side, id, name: card.querySelector(`.bg-port.bg-${side}`)?.dataset.name, none: !card.querySelector(`.bg-port.bg-${side}`) };
    if (ports.length === 1) return { side, id, name: ports[0] };
    return { side, id, many: ports };
  }

  function wireUnder(x, y) {
    const rect = view.getBoundingClientRect();
    const reach = coarse() ? 16 : 8;
    let best = -1;
    let near = reach;
    wireLines().forEach((line, i) => {
      if (!line) return;
      for (let t = 0; t <= 1; t += 1 / 40) {
        const [px, py] = pointOn(line, t);
        const d = Math.hypot(x - rect.left - px, y - rect.top - py);
        if (d < near) { near = d; best = i; }
      }
    });
    return best;
  }

  view.addEventListener('pointerdown', (event) => {
    if (!graph || event.button > 1) return;
    closePopup(false);
    pointers.set(event.pointerId, [event.clientX, event.clientY]);
    if (pointers.size === 2) { // pinch
      const [a, b] = [...pointers.values()];
      drag = size = ghost = aim = null;
      markPorts();
      frame.hidden = true;
      act = { kind: 'pinch', distance: Math.hypot(a[0] - b[0], a[1] - b[1]) || 1, middle: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], z: at.z };
      for (const id of pointers.keys()) view.setPointerCapture(id);
      place();
      return;
    }
    if (pointers.size > 2) return;
    const target = event.target;
    const portNode = target.closest('.bg-port');
    const card = target.closest('[data-block], [data-comment]');
    if (!portNode && target.closest('input, select, textarea, button')) return; // the browser's own
    const id = card?.dataset.block ?? card?.dataset.comment;
    const start = { x: event.clientX, y: event.clientY, moved: false, id, touch: event.pointerType !== 'mouse' };
    event.preventDefault();
    doc.activeElement?.blur?.(); // a value that is being typed is stored first
    view.focus({ preventScroll: true });
    view.setPointerCapture(event.pointerId);
    if (portNode) {
      const { dataset } = portNode;
      act = { ...start, kind: 'wire', from: { side: dataset.side, id: dataset.id, name: dataset.name } };
    } else if (card && target.closest('.bg-size')) {
      act = { ...start, kind: 'size', size: graph.comments.find((c) => c.id === id).size };
    } else if (card) {
      // By finger, a block moves once it is selected, so that the view can be slid from anywhere.
      const head = target.closest('.bg-head') || view.classList.contains('bg-far');
      const movable = editable() && head && (!start.touch || selected.has(id));
      act = { ...start, kind: movable ? 'move' : start.touch ? 'pan' : 'card' };
    } else {
      act = { ...start, kind: event.shiftKey ? 'frame' : 'pan' };
    }
    act.last = [event.clientX, event.clientY];
    act.add = event.shiftKey || several;
  });

  view.addEventListener('pointermove', (event) => {
    if (!act || !pointers.has(event.pointerId)) return;
    pointers.set(event.pointerId, [event.clientX, event.clientY]);
    if (act.kind === 'pinch') {
      const [a, b] = [...pointers.values()];
      if (!b) return;
      const rect = view.getBoundingClientRect();
      const now = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
      pan(now[0] - act.middle[0], now[1] - act.middle[1]);
      act.middle = now;
      zoomTo(act.z * (Math.hypot(a[0] - b[0], a[1] - b[1]) / act.distance), now[0] - rect.left, now[1] - rect.top);
      return;
    }
    const dx = event.clientX - act.x;
    const dy = event.clientY - act.y;
    if (!act.moved && Math.hypot(dx, dy) < (act.touch ? 10 : 4)) return;
    act.moved = true;
    if (act.kind === 'pan') pan(event.clientX - act.last[0], event.clientY - act.last[1], true);
    act.last = [event.clientX, event.clientY];
    if (act.kind === 'move') {
      if (!drag) {
        if (!selected.has(act.id)) select(act.add ? [...selected, act.id] : [act.id]);
        const ids = new Set(selected);
        for (const one of graph.comments) { // a comment takes the blocks on it along
          if (!ids.has(one.id)) continue;
          for (const b of graph.blocks) {
            if (b.at[0] >= one.at[0] && b.at[1] >= one.at[1] && b.at[0] <= one.at[0] + one.size[0] && b.at[1] <= one.at[1] + one.size[1]) ids.add(b.id);
          }
        }
        drag = { ids, dx: 0, dy: 0 };
      }
      drag.dx = dx / at.z;
      drag.dy = dy / at.z;
      dragLater();
    } else if (act.kind === 'size') {
      size = { id: act.id, size: [Math.max(120, Math.round(act.size[0] + dx / at.z)), Math.max(60, Math.round(act.size[1] + dy / at.z))] };
      place();
    } else if (act.kind === 'wire' && editable()) {
      if (!aim) { aim = act.from; markPorts(); }
      const block = model.blockIn(graph, act.from.id);
      const offset = model.portAt(block.type, act.from.side, act.from.name);
      const here = [(block.at[0] + offset[0]) * at.z + at.x, (block.at[1] + offset[1]) * at.z + at.y];
      const rect = view.getBoundingClientRect();
      const there = [event.clientX - rect.left, event.clientY - rect.top];
      ghost = act.from.side === 'out' ? [here, there] : [there, here];
      schedule();
    } else if (act.kind === 'frame') {
      const rect = view.getBoundingClientRect();
      Object.assign(frame.style, {
        left: `${Math.min(act.x, event.clientX) - rect.left}px`, top: `${Math.min(act.y, event.clientY) - rect.top}px`,
        width: `${Math.abs(dx)}px`, height: `${Math.abs(dy)}px`,
      });
      frame.hidden = false;
    }
  });

  function release(event) {
    if (!pointers.delete(event.pointerId) || !act) return;
    const done = act;
    if (done.kind === 'pinch') {
      if (!pointers.size) act = null;
      return;
    }
    act = null;
    frame.hidden = true;
    if (aim) { aim = null; markPorts(); }
    const cancelled = event.type === 'pointercancel';
    if (done.kind === 'move' && drag) {
      const { ids, dx, dy } = drag;
      drag = null;
      if (!cancelled) commit(model.moveParts(graph, ids, dx, dy));
      place();
      return;
    }
    if (done.kind === 'size' && size) {
      const next = size;
      size = null;
      if (!cancelled) commit(model.setComment(graph, next.id, { size: next.size }));
      place();
      return;
    }
    if (cancelled) { ghost = null; schedule(); return; }
    if (done.kind === 'wire') {
      if (!done.moved) { tapPort(done.from); return; }
      if (!editable()) return;
      const found = portUnder(event.clientX, event.clientY, done.from);
      if (found?.many) {
        menu('Connect to which part?', found.many.map((name) => [name, () => join(...couple(done.from, { side: found.side, id: found.id, name }))]));
      } else if (found) {
        ghost = null;
        if (found.same) { if (found.id !== done.from.id) status(sameSide(done.from.side)); }
        else if (found.none) status('That block has nothing to connect to here.');
        else join(...couple(done.from, found));
        schedule();
      } else {
        const [x, y] = toCanvas(event.clientX, event.clientY);
        openLibrary(done.from, [done.from.side === 'out' ? x : x - WIDTH, y - 20]);
      }
      return;
    }
    if (done.kind === 'frame' && done.moved) {
      const [x1, y1] = toCanvas(Math.min(done.x, event.clientX), Math.min(done.y, event.clientY));
      const [x2, y2] = toCanvas(Math.max(done.x, event.clientX), Math.max(done.y, event.clientY));
      select([...graph.blocks.filter((b) => b.at[0] < x2 && b.at[0] + WIDTH > x1 && b.at[1] < y2 && b.at[1] + model.heightOf(b.type) > y1).map((b) => b.id),
        ...graph.comments.filter((c) => c.at[0] >= x1 && c.at[1] >= y1 && c.at[0] + c.size[0] <= x2 && c.at[1] + c.size[1] <= y2).map((c) => c.id)]);
      return;
    }
    if (done.moved) return;
    // A tap or a click.
    if (done.id) {
      if (loose) { // tapping the target block connects, when one thing fits
        const found = portUnder(event.clientX, event.clientY, loose);
        if (found?.many) {
          const from = loose;
          menu('Connect to which part?', found.many.map((name) => [name, () => join(...couple(from, { side: found.side, id: found.id, name }))]));
          return;
        }
        if (found && !found.none) { join(...couple(loose, found)); return; }
      }
      if (done.add) select(selected.has(done.id) ? [...selected].filter((id) => id !== done.id) : [...selected, done.id]);
      else select([done.id]);
      return;
    }
    const found = wireUnder(event.clientX, event.clientY);
    loose = null;
    select([]);
    if (found >= 0) { wire = found; redraw(); schedule(); }
  }
  view.addEventListener('pointerup', release);
  view.addEventListener('pointercancel', release);
  view.addEventListener('wheel', (event) => {
    if (!graph) return;
    event.preventDefault();
    const rect = view.getBoundingClientRect();
    zoomTo(at.z * Math.exp(-event.deltaY * 0.0015), event.clientX - rect.left, event.clientY - rect.top);
  }, { passive: false });
  view.addEventListener('dblclick', (event) => {
    if ([view, layer, wireCanvas, grid].includes(event.target)) openLibrary(null, toCanvas(event.clientX, event.clientY));
  });
  // A right click on an empty place offers the block list there, as in Unreal. A mouse only: a long
  // press of a finger is for moving the view.
  let pressedWith = 'mouse';
  view.addEventListener('pointerdown', (event) => { pressedWith = event.pointerType; }, true);
  view.addEventListener('contextmenu', (event) => {
    if (![view, layer, wireCanvas, grid].includes(event.target) || pressedWith !== 'mouse') return;
    event.preventDefault();
    if (graph && editable()) openLibrary(null, toCanvas(event.clientX, event.clientY));
  });
  // The browser may scroll the box to show what has the focus; only our own view moves.
  view.addEventListener('scroll', () => { view.scrollLeft = 0; view.scrollTop = 0; });

  // ----- keyboard and clipboard -----

  function goTo(dx, dy) {
    const from = model.blockIn(graph, [...selected][0]) ?? graph.blocks[0];
    if (!from) return;
    let best = selected.size ? null : from;
    let score = Infinity;
    for (const block of graph.blocks) {
      if (block === from) continue;
      const ahead = (block.at[0] - from.at[0]) * dx + (block.at[1] - from.at[1]) * dy;
      const aside = Math.abs((block.at[0] - from.at[0]) * dy) + Math.abs((block.at[1] - from.at[1]) * dx);
      if (ahead <= 0 || ahead + 2 * aside >= score) continue;
      score = ahead + 2 * aside;
      best = block;
    }
    if (!best) return;
    select([best.id]);
    reveal(best.id);
    cards.get(best.id)?.node.focus({ preventScroll: true });
  }

  panel.addEventListener('keydown', (event) => {
    const key = event.key.length === 1 ? event.key.toLowerCase() : event.key;
    const ctrl = event.ctrlKey || event.metaKey;
    // Save, undo, redo, Play and Stop stay the editor's.
    if (ctrl && ['s', 'z', 'y', 'Enter'].includes(key)) return;
    if (key === 'Escape' && playing) return;
    event.stopPropagation();
    if (!popup.hidden) {
      if (key === 'Escape') { event.preventDefault(); loose = null; closePopup(); redraw(); }
      else if (key === 'ArrowDown' || key === 'ArrowUp') {
        const items = [...popup.querySelectorAll('.bg-item:not(:disabled)')];
        const index = items.indexOf(doc.activeElement);
        event.preventDefault();
        items[(index + (key === 'ArrowDown' ? 1 : index < 0 ? 0 : -1) + items.length) % items.length]?.focus();
      }
      return;
    }
    const typing = event.target.matches('input, select, textarea');
    if (typing) {
      if (key === 'Escape' || (key === 'Enter' && !event.target.matches('textarea'))) {
        event.preventDefault();
        const card = event.target.closest('[data-block]');
        event.target.blur();
        (card ?? view).focus({ preventScroll: true });
      }
      return;
    }
    if (!graph) return;
    const done = () => event.preventDefault();
    if (ctrl) {
      if (key === 'c') { done(); copy(); } else if (key === 'd') { done(); duplicate(); }
      return; // Ctrl V becomes the paste event below
    }
    const arrow = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[key];
    if (arrow) {
      done();
      if (event.shiftKey) pan(-arrow[0] * 60, -arrow[1] * 60);
      else if (event.altKey) { if (editable() && selected.size) commit(model.moveParts(graph, selected, arrow[0] * 20, arrow[1] * 20)); }
      else goTo(...arrow);
    } else if (key === '+' || key === '=') { done(); zoomBy(1.25); }
    else if (key === '-') { done(); zoomBy(1 / 1.25); }
    else if (key === '0') { done(); fit(); }
    else if (key === 'a') { done(); openLibrary(null, middle()); }
    else if (key === 'c') { done(); connectByList(); }
    else if (key === 'm') { done(); comment(); }
    else if (key === 'Delete') { done(); remove(); }
    else if (key === 'Backspace') {
      done();
      if (wire >= 0) remove();
      else if (editable() && selected.size) commit({ ...graph, wires: graph.wires.filter(([, end]) => !selected.has(model.split(end)[0])) }, 'Disconnected.');
    } else if (key === 'Escape') { done(); loose = null; select([]); view.focus({ preventScroll: true }); }
    else if (key === 'Enter' && event.target.matches('[data-block], [data-comment]')) {
      done();
      (event.target.querySelector('input, select, textarea') ?? details.querySelector('input, select'))?.focus();
    }
  });
  panel.addEventListener('paste', (event) => {
    if (event.target.matches('input, textarea')) return;
    event.preventDefault();
    // A browser that keeps pages from the clipboard gives nothing: then it is our own copy.
    paste(event.clipboardData?.getData('text/plain') || clipboard);
  });

  // Leaving a field ends its step. Redrawing a card around the focus is not leaving it.
  panel.addEventListener('focusout', () => { if (!committing) entered = null; });

  which.addEventListener('change', () => {
    wanted.set(editor.selectedId, which.value);
    redraw();
  });

  // ----- while playing -----

  function tick() {
    watching = 0;
    const watch = editor.watch?.();
    if (!playing || !watch) return;
    watching = win.requestAnimationFrame(tick);
    if (!graph || !visible()) return;
    const now = win.performance.now();
    let changed = false;
    for (const block of graph.blocks) {
      const ran = watch.ranIn(src, block.id);
      let state = lit.get(block.id);
      if (ran > (state?.frame ?? 0)) {
        if (!state || state.until <= now) changed = true;
        state = { frame: ran, until: now + LIT };
        lit.set(block.id, state);
      }
      const node = cards.get(block.id)?.node;
      if (!node || node.hidden) continue;
      const on = Boolean(state && state.until > now);
      if (node.classList.contains('bg-lit') !== on) { node.classList.toggle('bg-lit', on); changed = true; }
      const label = node.querySelector('.bg-value');
      const value = watch.valueOf(src, block.id);
      if (!label) continue;
      // The one value of a block stands beside its value output.
      const def = blockOf(block.type);
      const output = Object.keys(def?.outputs ?? {})[0];
      const spot = output ? node.querySelector(`.bg-out[data-name="${output}"]`)?.parentElement.querySelector('.bg-value') : null;
      const text = value === undefined ? '' : editor.valueText(value).slice(0, 40);
      if (spot && spot.textContent !== text) spot.textContent = text;
    }
    if (changed) schedule();
  }

  // ----- wiring to the editor -----

  const on = (name, fn) => cleanups.push(editor.on(name, fn));
  on('change', redraw);
  on('select', redraw);
  on('play', () => {
    playing = true;
    errors.clear();
    loose = null;
    closePopup(false);
    lit = new Map();
    stored = null;
    redraw();
    watching ||= win.requestAnimationFrame(tick);
    // A phone gives the game half the screen; show the whole script in what is left.
    win.requestAnimationFrame(() => { if (coarse() && graph && visible()) fit(); });
  });
  on('stop', () => {
    playing = false;
    win.cancelAnimationFrame(watching);
    watching = 0;
    lit = new Map();
    for (const card of cards.values()) {
      card.node.classList.remove('bg-lit');
      for (const label of card.node.querySelectorAll('.bg-value')) label.textContent = '';
      card.signature = null;
    }
    // Show the block that stopped, on whichever object it was. Stop puts the old selection back first.
    win.queueMicrotask(() => {
      const [scriptId, error] = [...errors][0] ?? [];
      if (!error || disposed) return redraw();
      if (error.entityId && editor.scene.get(error.entityId)) {
        wanted.set(error.entityId, scriptId);
        if (editor.selectedId !== error.entityId) editor.select(error.entityId);
      }
      redraw();
      if (src === scriptId) { select([error.block]); reveal(error.block); }
    });
  });
  /** A block stopped during Play: show it and mark it. */
  on('block-error', ({ scriptId, entityId, block, message }) => {
    errors.set(scriptId, { block, message, entityId });
    if (entityId) wanted.set(entityId, scriptId);
    if (scriptId !== src) src = null;
    stored = null;
    if (!script()?.graph) { src = scriptId; views.delete(scriptId); }
    redraw();
    if (graph && src === scriptId) {
      selected = new Set([block]);
      redraw();
      reveal(block);
    }
  });
  on('open-blocks', ({ entityId, scriptId }) => {
    wanted.set(entityId, scriptId);
    redraw();
    view.focus({ preventScroll: true });
  });

  const press = (event) => { pressed = event.type === 'pointerdown'; };
  for (const type of ['pointerdown', 'pointerup', 'pointercancel']) {
    win.addEventListener(type, press, true);
    cleanups.push(() => win.removeEventListener(type, press, true));
  }

  // The pane gets its size when its tab is opened.
  let seen = false;
  const sizes = new win.ResizeObserver(() => {
    if (!graph) return;
    if (visible() && !seen) { seen = true; fit(coarse() ? 0.75 : 0.6); }
    place();
  });
  sizes.observe(view);
  cleanups.push(() => sizes.disconnect());

  redraw();
  if (playing) watching = win.requestAnimationFrame(tick);

  return {
    update: redraw,
    flush() { if (panel.contains(doc.activeElement) && doc.activeElement.matches('input, textarea')) doc.activeElement.blur(); },
    dispose() {
      if (disposed) return;
      disposed = true;
      win.cancelAnimationFrame(drawing);
      win.cancelAnimationFrame(placing);
      win.cancelAnimationFrame(watching);
      for (const off of cleanups.splice(0)) off();
      panel.remove();
    },
  };
}
