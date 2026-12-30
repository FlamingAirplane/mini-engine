// Form fields for the property panels. Every field has a real label, commits once when the
// value is finished, and reports drags and colour picking live through onLive.
//
//   const f = numberField({ label, get, commit, live, ... });  f.node; f.refresh();
//
// get() reads the present value, commit(value) stores it.
//
// Every field also takes (docs/design/ui-unreal.md, 3.2 and 3.3):
//   def     the value when nothing is stored (from DEFAULTS in the core). A field with one gets a
//           reset arrow, shown only while the value differs.
//   reset   what the arrow does, when commit(def) is not right
//   help    the plain words and the Unreal name, for the mouse and for a screen reader

import { el, icon, tidy, uid } from './dom.js';

const busy = (input) => document.activeElement === input;

export function sameValue(a, b) {
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((value, i) => sameValue(value, b[i]));
  if (typeof a === 'number' && typeof b === 'number') return Math.abs(a - b) < 1e-6;
  if (typeof a === 'string' && typeof b === 'string') return a.toLowerCase() === b.toLowerCase();
  return a === b;
}

export function sayValue(value) {
  if (Array.isArray(value)) return value.map(sayValue).join(', ');
  if (typeof value === 'boolean') return value ? 'on' : 'off';
  if (value === '') return 'empty';
  return typeof value === 'number' ? String(tidy(value, 3)) : String(value);
}

/** The help text of one row: a tooltip for the mouse, a description for a screen reader. */
function explain(node, controls, help) {
  if (!help) return;
  node.title = help;
  for (const control of controls) control.setAttribute('aria-description', help);
}

/**
 * Adds the reset arrow to a row. Its place stays free while the value is the default, so nothing
 * jumps. Returns a function that brings it in step.
 */
export function resetArrow(node, { label, get, def, reset, commit, said, focus }) {
  if (def === undefined) return () => {};
  const name = `Reset ${label} to ${said ?? sayValue(def)}`;
  const button = el('button', { type: 'button', class: 'reset', 'aria-label': name, title: name }, icon('reset'));
  button.addEventListener('click', (event) => {
    event.preventDefault();
    (reset ?? (() => commit(def)))();
    refresh();
    focus?.focus({ preventScroll: true }); // the arrow is gone now
  });
  const refresh = () => button.classList.toggle('off', sameValue(get(), def));
  node.classList.add('resettable');
  node.append(button);
  refresh();
  return refresh;
}

/**
 * A slider under a finger: the browser sets the value the moment the finger lands, and only then
 * finds out that the finger is scrolling the panel. So a touch changes nothing until it moves
 * sideways or lifts again, and a touch that turns into scrolling puts the handle back.
 */
export function steadyRange(range, { input, end = () => {}, cancel = () => {} }) {
  let touch = null; // { id, x, y, start, state: 'waiting' | 'sliding' | 'scrolling' }
  const SLOP = 8;
  const putBack = () => {
    if (touch.state === 'sliding') cancel();
    touch.state = 'scrolling';
    range.value = touch.start;
  };
  range.addEventListener('pointerdown', (event) => {
    touch = event.pointerType === 'mouse' ? null : { id: event.pointerId, x: event.clientX, y: event.clientY, start: range.value, state: 'waiting' };
  });
  range.addEventListener('pointermove', (event) => {
    if (touch?.id !== event.pointerId || touch.state !== 'waiting') return;
    const across = Math.abs(event.clientX - touch.x);
    const down = Math.abs(event.clientY - touch.y);
    if (Math.max(across, down) < SLOP) return;
    if (down >= across) { putBack(); return; }
    touch.state = 'sliding';
    if (range.value !== touch.start) input();
  });
  range.addEventListener('pointerup', (event) => {
    if (touch?.id !== event.pointerId || touch.state !== 'waiting') return;
    touch.state = 'sliding'; // a tap
    if (range.value !== touch.start) input();
  });
  range.addEventListener('pointercancel', (event) => { if (touch?.id === event.pointerId) putBack(); });
  range.addEventListener('keydown', () => { touch = null; });
  range.addEventListener('input', () => {
    if (!touch || touch.state === 'sliding') input();
    else if (touch.state === 'scrolling') range.value = touch.start;
  });
  range.addEventListener('change', () => {
    if (!touch || touch.state === 'sliding') end();
    else if (touch.state === 'scrolling') range.value = touch.start;
  });
}

/** Accepts "1,5" and simple sums such as "2+0.5" or "90/2". Returns NaN for anything else. */
export function readNumber(text) {
  const clean = String(text).trim().replace(/,/g, '.').replace(/\s+/g, '');
  const parts = /^(-?\d*\.?\d+)(?:([+\-*/])(-?\d*\.?\d+))?$/.exec(clean);
  if (!parts) return NaN;
  const a = Number(parts[1]);
  if (!parts[2]) return a;
  const b = Number(parts[3]);
  return { '+': a + b, '-': a - b, '*': a * b, '/': a / b }[parts[2]];
}

function numberInput({ get, commit, step = 0.1, min = -Infinity, max = Infinity, digits = 3, ...attributes }) {
  const input = el('input', { type: 'text', inputmode: min >= 0 ? 'decimal' : 'text', autocomplete: 'off', class: 'num', ...attributes });
  const show = () => { input.value = String(tidy(get(), digits)); };
  const store = (value) => {
    const next = Math.min(max, Math.max(min, value));
    if (!Number.isFinite(value) || Math.abs(next - get()) < 1e-6) show();
    else commit(next);
  };
  input.addEventListener('change', () => { store(readNumber(input.value)); show(); });
  input.addEventListener('focus', () => input.select());
  input.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') input.blur();
    if (event.key === 'Escape') { show(); input.blur(); }
    if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
    event.preventDefault();
    const typed = readNumber(input.value);
    const by = step * (event.shiftKey ? 10 : 1) * (event.key === 'ArrowUp' ? 1 : -1);
    store(tidy((Number.isFinite(typed) ? typed : get()) + by, 6));
    show();
  });
  return { input, refresh: () => { if (!busy(input)) show(); } };
}

export function numberField({ label, unit, def, reset, help, ...options }) {
  const id = uid('num');
  const field = numberInput({ id, ...options });
  field.refresh();
  const node = el('div', { class: 'field' }, el('label', { for: id }, label), el('span', { class: 'with-unit' }, field.input, unit && el('span', { class: 'unit' }, unit)));
  explain(node, [field.input], help);
  const arrow = resetArrow(node, { label, get: options.get, def, reset, commit: options.commit, focus: field.input });
  return { node, refresh: () => { field.refresh(); arrow(); } };
}

/** Two or three numbers in a row. commit gets the whole list and which one changed. */
export function vectorField({ label, get, commit, names = ['X', 'Y', 'Z'], def, reset, help, ...options }) {
  const parts = names.map((name, i) => numberInput({
    ...options,
    'aria-label': `${label}, ${name}`,
    get: () => get()[i],
    commit: (value) => commit(get().map((old, j) => (j === i ? value : old)), i),
  }));
  const node = el('div', { class: 'field vector', role: 'group', 'aria-label': label },
    el('span', { class: 'label', 'aria-hidden': 'true' }, label),
    el('div', { class: names.length === 2 ? 'triple pair' : 'triple' }, ...parts.map((part, i) => el('span', { class: `axis axis-${'xyz'[i]}` }, el('i', { 'aria-hidden': 'true' }, names[i]), part.input))));
  explain(node, [node, ...parts.map((part) => part.input)], help);
  const arrow = resetArrow(node, { label, get, def, reset, commit, focus: parts[0].input });
  const refresh = () => { parts.forEach((part) => part.refresh()); arrow(); };
  refresh();
  return { node, refresh };
}

export function sliderField({ label, get, commit, live, min = 0, max = 1, step = 0.01, digits = 2, limit = max, def, reset, help }) {
  const id = uid('range');
  const range = el('input', { type: 'range', id, min, max, step });
  const number = numberInput({ get, commit, step: step * 5, min, max: limit, digits, 'aria-label': `${label}, exact value` });
  const node = el('div', { class: 'field slider' }, el('label', { for: id }, label), range, number.input);
  explain(node, [range, number.input], help);
  const arrow = resetArrow(node, { label, get, def, reset, commit, focus: range });
  const refresh = () => {
    if (!busy(range) || !range.matches(':active')) range.value = String(get());
    number.refresh();
    arrow();
  };
  steadyRange(range, {
    input: () => { (live ?? commit)(Number(range.value)); number.input.value = String(tidy(range.value, digits)); },
    end: () => live?.end(),
    cancel: () => { live?.cancel(); refresh(); },
  });
  refresh();
  return { node, refresh };
}

export function colorField({ label, get, commit, live, def, reset, help }) {
  const id = uid('color');
  const swatch = el('input', { type: 'color', id });
  const text = el('input', { type: 'text', class: 'hex', maxlength: 7, spellcheck: 'false', autocomplete: 'off', 'aria-label': `${label}, colour code` });
  const node = el('div', { class: 'field color' }, el('label', { for: id }, label), swatch, text);
  explain(node, [swatch, text], help);
  const arrow = resetArrow(node, { label, get, def, reset, commit, focus: swatch });
  const refresh = () => {
    swatch.value = get();
    if (!busy(text)) text.value = get();
    arrow();
  };
  swatch.addEventListener('input', () => { (live ?? commit)(swatch.value); text.value = swatch.value; });
  if (live) swatch.addEventListener('change', () => live.end());
  text.addEventListener('change', () => {
    let value = text.value.trim().toLowerCase();
    if (!value.startsWith('#')) value = `#${value}`;
    if (/^#[0-9a-f]{3}$/.test(value)) value = `#${[...value.slice(1)].map((c) => c + c).join('')}`;
    if (/^#[0-9a-f]{6}$/.test(value) && value !== get()) commit(value);
    text.value = get();
  });
  refresh();
  return { node, refresh };
}

/** options: [[value, label], ...] or a function that returns such a list. */
export function selectField({ label, get, commit, options, hint, def, reset, help }) {
  const id = uid('select');
  const select = el('select', { id });
  const listed = () => (typeof options === 'function' ? options() : options);
  const node = el('div', { class: 'field' }, el('label', { for: id }, label), select, hint && el('p', { class: 'hint' }, hint));
  explain(node, [select], help);
  const said = def === undefined ? undefined : listed().find(([value]) => value === String(def))?.[1];
  const arrow = resetArrow(node, { label, get: () => String(get() ?? ''), def: def === undefined ? undefined : String(def), reset, commit, said, focus: select });
  let shown = '';
  const refresh = () => {
    const list = listed();
    const signature = JSON.stringify(list);
    if (signature !== shown) {
      shown = signature;
      select.replaceChildren(...list.map(([value, text]) => el('option', { value }, text)));
    }
    select.value = String(get() ?? '');
    arrow();
  };
  select.addEventListener('change', () => { commit(select.value); refresh(); });
  refresh();
  return { node, refresh };
}

export function checkField({ label, get, commit, hint, def, reset, help }) {
  const box = el('input', { type: 'checkbox' });
  const check = el('label', { class: 'check' }, box, el('span', null, label, hint && el('small', null, hint)));
  const node = def === undefined ? check : el('div', { class: 'check-row' }, check);
  explain(node, [box], help);
  const arrow = resetArrow(node, { label, get: () => Boolean(get()), def, reset, commit, focus: box });
  const refresh = () => { box.checked = Boolean(get()); arrow(); };
  box.addEventListener('change', () => { commit(box.checked); refresh(); });
  refresh();
  return { node, refresh };
}

export function textField({ label, get, commit, placeholder, maxlength = 200, help }) {
  const id = uid('text');
  const input = el('input', { type: 'text', id, maxlength, placeholder, autocomplete: 'off' });
  const node = el('div', { class: 'field' }, el('label', { for: id }, label), input);
  explain(node, [input], help);
  const refresh = () => { if (!busy(input)) input.value = get(); };
  input.addEventListener('change', () => { if (input.value !== get()) commit(input.value); input.value = get(); });
  input.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') input.blur();
    if (event.key === 'Escape') { input.value = get(); input.blur(); }
  });
  refresh();
  return { node, refresh, input };
}

export function textareaField({ label, get, commit, placeholder, maxlength = 4000, rows = 4, help }) {
  const id = uid('area');
  const input = el('textarea', { id, maxlength, placeholder, rows, autocomplete: 'off' });
  const node = el('div', { class: 'field' }, el('label', { for: id }, label), input);
  explain(node, [input], help);
  const refresh = () => { if (!busy(input)) input.value = get(); };
  input.addEventListener('change', () => { if (input.value !== get()) commit(input.value); input.value = get(); });
  input.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') { input.value = get(); input.blur(); }
  });
  refresh();
  return { node, refresh, input };
}

/** A titled block that can fold. Remembers whether it was open while the page lives. */
const folded = new Map();
export function section(title, key, children, { open = true, help } = {}) {
  const summary = el('summary', null, title);
  explain(summary, [summary], help);
  const node = el('details', { class: 'section', open: folded.get(key) ?? open }, summary, el('div', { class: 'section-body' }, ...children));
  // A search opens sections for a moment; that is not the user's choice, so it is not remembered.
  node.addEventListener('toggle', () => { if (node.dataset.was === undefined) folded.set(key, node.open); });
  return node;
}

/** A small heading over a few rows that belong together. */
export const groupTitle = (title) => el('p', { class: 'group-title', role: 'heading', 'aria-level': '4' }, title);

/** A row that is there only while it has an effect. */
export function when(field, shown) {
  const refresh = () => { field.node.hidden = !shown(); field.refresh(); };
  refresh();
  return { node: field.node, refresh };
}
