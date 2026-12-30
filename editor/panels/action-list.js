// The Actions panel: every action the open scene makes happen, one row each, with the sound and the
// animation it plays, or "none yet". It only draws. The rows come from editor/lib/action-list.js (the
// same rows the CLI gives), the search and kind filter from core/action-list.js, and the export from
// the action `action-list.export` in actions.js. A row click selects its object through editor.select.
// Text from scripts is shown as text only.

import { el } from '../lib/dom.js';
import { KINDS, NONE, CANT_TELL, filterActionRows } from '../../core/action-list.js';
import { actionListFor } from '../lib/action-list.js';

export function mountPanel({ root, editor }) {
  let disposed = false;
  let list = null; // the last rows, as built from the scene
  let drawn = ''; // the text that was last drawn, so nothing is rebuilt when nothing changed
  let token = 0; // a newer build wins over an older one that finishes later

  const query = el('input', { type: 'search', class: 'action-search', placeholder: 'Search actions', 'aria-label': 'Search actions' });
  const kind = el('select', { class: 'action-kind', 'aria-label': 'Kind of action' },
    el('option', { value: '' }, 'All kinds'), ...KINDS.map((name) => el('option', { value: name }, name)));
  const exportCsv = el('button', { type: 'button', class: 'btn quiet action-export', onclick: () => editor.do('action-list.export', { format: 'csv' }) }, 'Export CSV');
  const exportJson = el('button', { type: 'button', class: 'btn quiet action-export', onclick: () => editor.do('action-list.export', { format: 'json' }) }, 'Export JSON');
  const summary = el('p', { class: 'action-summary', role: 'status' });
  const help = el('p', { class: 'action-help' },
    'One row per action in the scene. "none yet" means nothing plays there yet, a to-do for sound and animation. '
    + "\"can't tell\" means the code does not say. Click a row to select its object.");
  const empty = el('p', { class: 'action-empty' }, 'No actions yet. Add a click, a trigger or a script, and it shows here.');
  const items = el('ul', { class: 'action-list', 'aria-label': 'Actions in the scene' });
  const idleCount = el('summary', {}, 'Objects with no action');
  const idleItems = el('ul', { class: 'action-idle-list', 'aria-label': 'Objects with no action' });
  const idle = el('details', { class: 'action-idle' }, idleCount, idleItems);

  root.classList.add('action-list-panel');
  root.replaceChildren(
    el('div', { class: 'action-bar' }, query, kind, exportCsv, exportJson),
    summary,
    help,
    empty,
    items,
    idle,
  );

  query.addEventListener('input', () => draw(true));
  kind.addEventListener('change', () => draw(true));

  function describe(row) {
    const cell = (label, value) => el('span', { class: `action-cell${value === NONE || value === CANT_TELL ? ' action-open' : ''}` },
      `${label}: ${value}`);
    const select = () => {
      if (row.objectId && editor.scene?.get(row.objectId)) editor.select(row.objectId);
      else editor.setStatus('This row has no object in the scene to select.', { problem: true });
    };
    return el('li', { class: `action-item ${row.status}` },
      el('button', { type: 'button', class: 'action-row', onclick: select, 'aria-label': `${row.object}: ${row.trigger}, ${row.happens}` },
        el('span', { class: 'action-object' }, row.object),
        el('span', { class: 'action-trigger' }, row.trigger),
        el('span', { class: 'action-happens' }, row.happens),
        el('span', { class: 'action-cells' }, cell('Sound', row.sound), cell('Animation', row.animation)),
        row.notes.length ? el('span', { class: 'action-note' }, row.notes.join('; ')) : null,
        el('span', { class: 'action-where' }, row.where)));
  }

  function draw(force = false) {
    if (!list) return;
    const shown = filterActionRows(list.rows, { query: query.value, kind: kind.value });
    const s = list.summary;
    const text = `${s.rows} actions. ${s.noneSound} with no sound yet, ${s.noneAnimation} with no animation yet, `
      + `${s.cantTell} the code does not say, ${s.notRead} not read, ${s.off} switched off, ${s.idle} objects with no action.`;
    const signature = `${text}|${query.value}|${kind.value}|${shown.map((row) => row.id).join(',')}`;
    if (!force && signature === drawn) return;
    drawn = signature;
    summary.textContent = text;
    empty.hidden = list.rows.length > 0;
    items.replaceChildren(...shown.map(describe));
    idleCount.textContent = `Objects with no action (${list.idle.length})`;
    idleItems.replaceChildren(...list.idle.map((item) => el('li', {}, item.object)));
  }

  async function build() {
    const mine = ++token;
    const data = editor.scene.toJSON();
    const next = await actionListFor(data);
    if (disposed || mine !== token) return;
    list = next;
    draw(true);
  }

  // Rebuild when the scene changes (a new scene or an edit). The editor does not call update()
  // for panels, so the panel listens itself, as the other panels do.
  const offs = [editor.on('change', () => update()), editor.on('scene', () => update())];
  function update() { if (!disposed && editor.scene) build(); }
  update();

  return {
    update,
    dispose() {
      disposed = true;
      for (const off of offs) off?.();
      root.replaceChildren();
    },
  };
}
