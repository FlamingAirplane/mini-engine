// The Files drawer: what the scene holds and what the libraries offer, by kind folder, with search
// and the keyboard. The rows come from lib/asset-list.js; every button starts an action in
// actions.js, and this panel only draws. Names and addresses come from scene files, so they are
// untrusted: text only, never markup.

import { el, icon } from '../lib/dom.js';
import { FOLDERS, KINDS, listAssets, rowStatus, gridStep, canAdd, canAddToScene, canUseOn, panelSignature } from '../lib/asset-list.js';
import { loadMaterialLibrary, loadEnvironmentLibrary } from '../lib/presets.js';
import { loadSoundLibrary } from '../lib/sound-library.js';
import { writeDrag } from '../lib/asset-drop.js';
import { SCRIPT_TEMPLATES } from '../templates/index.js';

const ICON_OF = { models: 'model', textures: 'picture', references: 'picture', audio: 'sound', videos: 'video', materials: 'sliders', environments: 'world', scripts: 'code', stories: 'code' };
const keyOf = (row) => `${row.source}:${row.kind}:${row.id}`;

/** How many tiles fit one row: the tiles before the first one that sits lower. */
function columnsOf(tiles) {
  const top = tiles[0]?.offsetTop;
  const lower = tiles.findIndex((tile) => tile.offsetTop !== top);
  return lower < 0 ? tiles.length : lower;
}

export function mountPanel({ root, editor }) {
  let folder = 'all';
  let query = '';
  let library = {};
  let selected = null; // key of the tile that was picked
  let shown = ''; // what is drawn now, so an unchanged list is not drawn again
  let alive = true;
  let focusKey = null; // the tile that last had the keyboard focus

  const search = el('input', { type: 'search', id: 'files-search', class: 'files-search', placeholder: 'Search files', 'aria-label': 'Search files', autocomplete: 'off' });
  const folderBar = el('div', { class: 'files-folders', role: 'group', 'aria-label': 'Folders' });
  const message = el('p', { class: 'hint files-message', role: 'status' });
  const grid = el('div', { class: 'files-grid', role: 'group', 'aria-label': 'Files' });
  const detail = el('div', { class: 'files-detail', 'aria-live': 'polite' });
  grid.addEventListener('focusin', (event) => { focusKey = event.target.dataset?.key ?? null; });

  root.classList.add('files-drawer');
  root.replaceChildren(
    el('div', { class: 'files-bar' },
      search,
      el('button', { type: 'button', class: 'btn', id: 'btn-import-story', title: 'Add a Pen to Ink or Ink story', onclick: () => editor.do('story.pick') }, 'Import story')),
    folderBar,
    message,
    grid,
    detail,
  );

  /** Every row the drawer can show now, with the libraries once they are loaded. */
  const rowsNow = () => listAssets(editor.scene, { library, folder, query });

  function folderButton(id, name, count) {
    const pressed = folder === id;
    return el('button', { type: 'button', class: 'btn quiet', 'aria-pressed': String(pressed), dataset: { folder: id }, onclick: () => { folder = id; render(true); } },
      name, el('small', null, String(count)));
  }

  /** The object the Details panel would act on: the one picked in the scene, if any. */
  const chosenObject = () => (editor.selectedId ? editor.scene.get(editor.selectedId) : null);

  /** Starts asset.place: added to the scene, or put on the object `targetId`. */
  const place = (row, targetId = null) => editor.do('asset.place', { source: row.source, kind: row.kind, id: row.id, targetId });

  function tile(row) {
    const status = rowStatus(row);
    const problem = row.source === 'scene' ? editor.loader?.errorFor?.(row.kind, row.id) ?? null : null;
    const key = keyOf(row);
    const node = el('button', {
      type: 'button', class: 'files-tile', dataset: { key }, 'aria-pressed': String(selected === key),
      title: `${row.name}, ${KINDS[row.kind].name}, ${status}`,
      onclick: () => { selected = key; render(true); },
    },
    icon(ICON_OF[row.kind] ?? 'empty'),
    el('span', { class: 'files-name' }, row.name),
    el('small', null, `${KINDS[row.kind].name}, ${status}`),
    problem && el('small', { class: 'problem' }, problem));
    // Dragging is for a mouse or pen only: on a phone a drag would fight with scrolling.
    if (canAdd(row) && globalThis.matchMedia?.('(pointer: fine)').matches) {
      node.draggable = true;
      node.addEventListener('dragstart', (event) => writeDrag(event.dataTransfer, { source: row.source, kind: row.kind, id: row.id }));
    }
    return node;
  }

  /** Under the tiles: what the picked file can do. Each button starts an action. */
  function detailFor(row, target) {
    if (!row) return [el('p', { class: 'hint' }, 'Pick a file to see what it is used for.')];
    if (row.kind === 'stories' && row.source === 'scene') {
      const isOn = editor.scene.story?.asset === row.id;
      const buttons = [el('button', { type: 'button', class: 'btn', disabled: isOn, onclick: () => editor.do('story.use', { id: row.id }) }, isOn ? 'Used by this scene' : 'Use in this scene')];
      if (row.state === 'unused') buttons.push(el('button', { type: 'button', class: 'btn danger', onclick: () => editor.do('asset.remove', { kind: row.kind, id: row.id }) }, icon('trash'), 'Remove'));
      return [el('p', { class: 'hint' }, `${row.name}: ${rowStatus(row)}. A story is not an object: it plays through Scene, Story.`), el('div', { class: 'actions' }, ...buttons)];
    }
    const buttons = [];
    if (canAddToScene(row)) buttons.push(el('button', { type: 'button', class: 'btn', onclick: () => place(row) }, 'Add to the scene'));
    if (canUseOn(row) && target) buttons.push(el('button', { type: 'button', class: 'btn', onclick: () => place(row, target.id) }, `Use on ${target.name}`));
    if (canAdd(row) && !canAddToScene(row) && !target) {
      buttons.push(el('p', { class: 'hint' }, `${KINDS[row.kind].name}s go on an object. Pick an object in the 3D view or in the list first.`));
    }
    if (row.source === 'library' && !canAdd(row)) {
      return [el('p', { class: 'hint' }, `${row.name} is a library file. Materials and surroundings from the library are added with their own pickers for now.`)];
    }
    if (row.state === 'used' || row.state === 'view') {
      buttons.push(el('button', { type: 'button', class: 'btn', onclick: () => editor.do('asset.show-users', { kind: row.kind, id: row.id }) }, icon('focus'), 'Show what uses it'));
    }
    if (row.state === 'unused') {
      buttons.push(el('button', { type: 'button', class: 'btn danger', onclick: () => editor.do('asset.remove', { kind: row.kind, id: row.id }) }, icon('trash'), 'Remove'));
    }
    return [el('p', { class: 'hint' }, `${row.name}: ${rowStatus(row)}.`), el('div', { class: 'actions' }, ...buttons)];
  }

  function render(force = false) {
    if (!alive || !editor.scene) return;
    const result = rowsNow();
    const counts = listAssets(editor.scene, { library, folder: 'all', query: '' }).counts;
    const picked = result.rows.find((row) => keyOf(row) === selected) ?? null;
    const target = chosenObject();
    const signature = panelSignature({
      rows: result.rows, folder, query, selected, target, counts,
      libraryCount: Object.values(library).reduce((n, list) => n + list.length, 0),
      problemOf: (row) => (row.source === 'scene' ? editor.loader?.errorFor?.(row.kind, row.id) ?? null : null),
    });
    if (!force && signature === shown) return;
    shown = signature;

    const focused = grid.matches(':focus-within') ? focusKey : null;
    folderBar.replaceChildren(folderButton('all', 'All', counts.all), ...FOLDERS.map((f) => folderButton(f.id, f.name, counts[f.id])));
    message.textContent = result.message || (result.rows.length === 0 && !query && folder === 'all' ? 'No models, pictures, sounds, videos or scripts yet. Add them from the Add tab.' : '');
    message.hidden = !message.textContent;
    grid.replaceChildren(...result.rows.map(tile));
    detail.replaceChildren(...detailFor(picked, target));
    if (focused) [...grid.children].find((tile) => tile.dataset.key === focused)?.focus();
  }

  search.addEventListener('input', () => { query = search.value; render(true); });

  // A pick in the scene, or an edit, can change "Use on <name>" and the rows: draw again then.
  const offs = [editor.on('select', () => render(false)), editor.on('change', () => render(false))];

  // Keys inside the drawer stay here: arrows move between tiles, Delete does not delete the object.
  root.addEventListener('keydown', (event) => {
    const tiles = [...grid.querySelectorAll('.files-tile')];
    const index = tiles.indexOf(event.target);
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      if (event.target === search && search.value) { search.value = ''; query = ''; render(true); search.focus(); }
      else editor.do('files.toggle');
      return;
    }
    if (event.target === search) return; // the search box keeps its own keys
    if (index < 0) {
      // On a folder button: the keys that would move or delete an object stop here.
      if (/^(Arrow|Home|End|Delete|Backspace)/.test(event.key)) event.stopPropagation();
      return;
    }
    if (event.key === 'Enter') {
      // Enter adds the file, or uses it on the chosen object when the kind fits.
      event.preventDefault();
      event.stopPropagation();
      const row = rowsNow().rows[index];
      if (!row || !canAdd(row)) return;
      const target = chosenObject();
      if (canUseOn(row) && target) place(row, target.id);
      else if (canAddToScene(row)) place(row);
      else editor.setStatus('Pick an object first. Scripts and materials go on an object.');
      return;
    }
    if (event.key === 'Delete' || event.key === 'Backspace') {
      event.preventDefault();
      event.stopPropagation();
      const row = rowsNow().rows[index];
      if (row?.source === 'scene' && row.state === 'unused') editor.do('asset.remove', { kind: row.kind, id: row.id });
      return;
    }
    const to = gridStep(event.key, index, tiles.length, columnsOf(tiles));
    if (to === null) return;
    event.preventDefault();
    event.stopPropagation();
    tiles[to].focus();
  });

  // Ready materials and surroundings, and the script templates, can be listed once they are here.
  Promise.allSettled([loadMaterialLibrary(), loadEnvironmentLibrary(), loadSoundLibrary()]).then(([materials, environments, sounds]) => {
    if (!alive) return;
    library = {
      materials: materials.value?.presets ?? [],
      environments: environments.value?.presets ?? [],
      audio: sounds.value ?? [],
      scripts: SCRIPT_TEMPLATES.map(({ id, name, source }) => ({ id, name, source })),
    };
    render(true);
  });

  render(true);

  return {
    update() { render(false); },
    dispose() {
      alive = false;
      for (const off of offs) off();
      root.replaceChildren();
      root.classList.remove('files-drawer');
    },
  };
}
