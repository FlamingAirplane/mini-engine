// The Console panel: what scripts said while the game ran, what went wrong, and the scene's numbers
// beside it. The messages come from editor.console (lib/console.js), which editor.js fills during
// Play; this panel only draws. Text from scripts is untrusted, so it goes in as text only.
// Every button starts an action in actions.js: Clear is console.clear, and "Show it" on an error is
// console.goto, which picks the object and opens the tab its script lives in.

import { el } from '../lib/dom.js';
import { entryWhere, sceneNumbers, statsText } from '../lib/console.js';

export function mountPanel({ root, editor }) {
  let disposed = false;
  let shownEntries = ''; // the list as drawn, so it is not built again when nothing changed
  let shownStats = '';
  let pinned = true; // the newest message stays in sight until the person scrolls up

  const statsLine = el('p', { class: 'console-stats', role: 'status' });
  const clearButton = el('button', { type: 'button', class: 'btn quiet console-clear', onclick: () => editor.do('console.clear') }, 'Clear');
  const empty = el('p', { class: 'console-empty' }, 'Nothing yet. Press Play, and what the scripts write shows here.');
  const list = el('ol', { class: 'console-list', 'aria-label': 'Messages from the game' });
  const box = el('div', { class: 'console-box' }, empty, list);

  root.classList.add('console-panel');
  root.replaceChildren(el('div', { class: 'console-bar' }, statsLine, clearButton), box);

  const nameOf = (id) => editor.scene?.get(id)?.name ?? null;

  function row(entry) {
    const where = entryWhere(entry, nameOf);
    const line = el('span', { class: 'console-line' }, `${where ? `${where}: ` : ''}${entry.text}`);
    const li = el('li', { class: entry.kind }, line);
    if (entry.kind === 'problem' && entry.entityId) {
      li.append(el('button', {
        type: 'button', class: 'btn quiet console-goto',
        onclick: () => editor.do('console.goto', { entityId: entry.entityId, scriptId: entry.scriptId }),
      }, 'Show it'));
    }
    return li;
  }

  function draw(follow = false) {
    const entries = editor.console.entries();
    const last = entries[entries.length - 1];
    const signature = `${entries.length}:${last?.seq ?? 0}`;
    if (signature === shownEntries) return;
    shownEntries = signature;
    empty.hidden = entries.length > 0;
    list.replaceChildren(...entries.map(row));
    if (follow && pinned) list.scrollTop = list.scrollHeight;
  }

  function drawStats() {
    const text = statsText(sceneNumbers(editor.scene));
    const next = text ? `Scene at a glance: ${text}.` : 'This scene is empty.';
    if (next !== shownStats) { shownStats = next; statsLine.textContent = next; }
  }

  // Follow the newest message until the person scrolls up to read older ones.
  list.addEventListener('scroll', () => { pinned = list.scrollTop + list.clientHeight >= list.scrollHeight - 4; }, { passive: true });

  const stopStore = editor.console.subscribe(() => draw(true));
  const stopChange = editor.on('change', drawStats);
  drawStats();
  draw();

  return {
    update() { drawStats(); draw(); },
    dispose() {
      if (disposed) return;
      disposed = true;
      stopStore();
      stopChange();
      root.classList.remove('console-panel');
      root.replaceChildren();
    },
  };
}
