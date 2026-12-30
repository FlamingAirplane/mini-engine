// The object list: a tree you can click, drag, rename, fold and drive with the keyboard.

import { el, icon } from './dom.js';
import { isInstanceRoot } from './prefab.js';

export function iconFor(entity) {
  const { mesh, light } = entity.components;
  if (light) return light.type;
  if (mesh) return mesh.primitive ?? 'model';
  return 'empty';
}

export function createOutliner({ list, search, getScene, getSelected, isHidden, onSelect, onHide, onRename, onReparent,
  isPicked = () => false, pickMode = () => false, onTogglePick = () => {} }) {
  const open = new Set();
  let signature = '';
  let rows = [];
  let dragId = null;
  let renaming = null;

  function visibleRows(scene) {
    const children = new Map();
    for (const entity of scene.entities) {
      const key = entity.parent ?? '';
      if (!children.has(key)) children.set(key, []);
      children.get(key).push(entity);
    }
    const result = [];
    const query = search.value.trim().toLowerCase();
    if (query) {
      for (const entity of scene.entities) {
        if (entity.name.toLowerCase().includes(query) || entity.tags.some((tag) => tag.toLowerCase().includes(query))) {
          result.push({ entity, depth: 0, kids: 0, expanded: false, place: entity.parent ? scene.get(entity.parent)?.name : '' });
        }
      }
      return result;
    }
    const walk = (key, depth) => {
      for (const entity of children.get(key) ?? []) {
        const kids = children.get(entity.id)?.length ?? 0;
        const expanded = kids > 0 && open.has(entity.id);
        result.push({ entity, depth, kids, expanded });
        if (expanded) walk(entity.id, depth + 1);
      }
    };
    walk('', 0);
    return result;
  }

  function reveal(id) {
    const scene = getScene();
    for (let entity = scene.get(id); entity?.parent; entity = scene.get(entity.parent)) open.add(entity.parent);
  }

  function row({ entity, depth, kids, expanded, place }) {
    const hidden = isHidden(entity.id);
    const fold = el('button', {
      type: 'button', class: 'fold', tabindex: '-1', 'aria-hidden': 'true', hidden: kids === 0,
      onclick: (event) => { event.stopPropagation(); toggle(entity.id); },
    }, icon('chevron'));
    const eye = el('button', {
      type: 'button', class: 'eye', tabindex: '-1', 'aria-pressed': String(hidden),
      'aria-label': hidden ? `Show ${entity.name}` : `Hide ${entity.name} while editing`,
      title: hidden ? 'Show' : 'Hide while editing',
      onclick: (event) => { event.stopPropagation(); onHide(entity.id, !hidden); },
    }, icon(hidden ? 'eyeOff' : 'eye'));
    const label = el('span', { class: 'name' }, entity.name, place && el('small', null, ` in ${place}`));
    // A prefab copy wears a small mark, so a reusable object is told from a one-off.
    const prefab = isInstanceRoot(entity) ? el('span', { class: 'prefab-chip', title: 'A reusable prefab copy' }, 'prefab') : null;
    const picked = isPicked(entity.id);
    const node = el('li', {
      role: 'treeitem', class: `row${hidden ? ' is-hidden' : ''}${expanded ? ' is-open' : ''}${picked ? ' is-picked' : ''}`, draggable: 'true', tabindex: '-1',
      'aria-level': depth + 1, 'aria-label': `${entity.name}${kids ? `, holds ${kids}` : ''}${prefab ? ', prefab' : ''}${picked ? ', picked' : ''}`,
      style: `--depth:${depth}`, dataset: { id: entity.id },
    }, fold, icon(iconFor(entity)), label, kids > 0 && el('span', { class: 'kids', 'aria-hidden': 'true' }, String(kids)), prefab, eye);
    if (kids) node.setAttribute('aria-expanded', String(expanded));
    return node;
  }

  function toggle(id, value = !open.has(id)) {
    if (value) open.add(id);
    else open.delete(id);
    update();
  }

  function update() {
    if (renaming) return;
    const scene = getScene();
    rows = visibleRows(scene);
    const next = rows.map((r) => `${r.entity.id}|${r.entity.name}|${r.depth}|${r.kids}|${r.expanded}|${iconFor(r.entity)}|${isHidden(r.entity.id)}|${isInstanceRoot(r.entity) ? 1 : 0}|${isPicked(r.entity.id) ? 1 : 0}`).join('\n');
    if (next !== signature) {
      const hadFocus = list.contains(document.activeElement);
      signature = next;
      list.replaceChildren(...rows.map(row));
      if (hadFocus) (list.querySelector(`[data-id="${getSelected()}"]`) ?? list.firstElementChild)?.focus();
    }
    paintSelection();
  }

  function paintSelection({ scroll = false } = {}) {
    const selected = getSelected();
    let tabStop = null;
    for (const node of list.children) {
      const on = node.dataset.id === selected;
      node.setAttribute('aria-selected', String(on));
      node.tabIndex = -1;
      if (on) {
        tabStop = node;
        if (scroll) node.scrollIntoView({ block: 'nearest' });
      }
    }
    tabStop ??= list.firstElementChild;
    if (tabStop) tabStop.tabIndex = 0;
  }

  function rename(id) {
    const node = list.querySelector(`[data-id="${id}"]`);
    const entity = getScene().get(id);
    if (!node || !entity || renaming) return;
    renaming = id;
    const input = el('input', { type: 'text', class: 'rename', maxlength: 200, 'aria-label': 'New name', value: entity.name });
    const finish = (save) => {
      if (renaming !== id) return;
      renaming = null;
      const value = input.value.trim();
      signature = '';
      if (save && value && value !== entity.name) onRename(id, value);
      update();
      list.querySelector(`[data-id="${id}"]`)?.focus();
    };
    input.addEventListener('keydown', (event) => {
      event.stopPropagation();
      if (event.key === 'Enter') finish(true);
      if (event.key === 'Escape') finish(false);
    });
    input.addEventListener('blur', () => finish(true));
    node.draggable = false;
    node.querySelector('.name').replaceChildren(input);
    input.focus();
    input.select();
  }

  // ---- mouse and touch ----
  const idAt = (event) => event.target.closest?.('.row')?.dataset.id ?? null;
  list.addEventListener('click', (event) => {
    const id = idAt(event);
    if (id && !renaming) {
      // Multi-select: Ctrl (or Cmd, or Shift) picks for arranging; the Pick-several mode makes plain taps do it.
      if (pickMode() || event.ctrlKey || event.metaKey || event.shiftKey) { onTogglePick(id); return; }
      onSelect(id);
      list.querySelector(`[data-id="${id}"]`)?.focus({ preventScroll: true });
    }
  });
  list.addEventListener('dblclick', (event) => {
    if (event.target.closest('button')) return;
    const id = idAt(event);
    if (id) rename(id);
  });

  // ---- drag into a group ----
  const clearDrop = () => list.querySelectorAll('.drop').forEach((node) => node.classList.remove('drop'));
  const canDrop = (target) => {
    if (!dragId || target === dragId) return false;
    const scene = getScene();
    if ((scene.get(dragId)?.parent ?? null) === target) return false;
    return !target || !scene.descendants(dragId).some((entity) => entity.id === target);
  };
  list.addEventListener('dragstart', (event) => {
    dragId = idAt(event);
    if (!dragId) return;
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData('text/plain', dragId);
    list.parentElement.classList.add('is-dragging');
  });
  list.parentElement.addEventListener('dragover', (event) => {
    if (!dragId) return;
    clearDrop();
    const target = idAt(event);
    if (!canDrop(target)) return;
    event.preventDefault();
    (event.target.closest('.row') ?? list.parentElement).classList.add('drop');
  });
  list.parentElement.addEventListener('drop', (event) => {
    if (!dragId) return;
    event.preventDefault();
    const target = idAt(event);
    const id = dragId;
    clearDrop();
    list.parentElement.classList.remove('drop');
    if (!canDrop(target)) return;
    if (target) open.add(target);
    onReparent(id, target);
  });
  list.addEventListener('dragend', () => {
    dragId = null;
    clearDrop();
    list.parentElement.classList.remove('is-dragging', 'drop');
  });

  // ---- keyboard ----
  list.addEventListener('keydown', (event) => {
    if (renaming || event.ctrlKey || event.metaKey || event.altKey) return;
    const index = rows.findIndex((r) => r.entity.id === getSelected());
    const current = rows[index];
    const go = (i) => {
      const target = rows[Math.max(0, Math.min(rows.length - 1, i))];
      if (!target) return;
      onSelect(target.entity.id);
      list.querySelector(`[data-id="${target.entity.id}"]`)?.focus();
    };
    switch (event.key) {
      case 'ArrowDown': go(index + 1); break;
      case 'ArrowUp': go(index < 0 ? 0 : index - 1); break;
      case 'Home': go(0); break;
      case 'End': go(rows.length - 1); break;
      case 'ArrowRight':
        if (current?.kids && !current.expanded) toggle(current.entity.id, true);
        else if (current?.expanded) go(index + 1);
        break;
      case 'ArrowLeft':
        if (current?.expanded) toggle(current.entity.id, false);
        else if (current?.entity.parent) go(rows.findIndex((r) => r.entity.id === current.entity.parent));
        break;
      case 'Enter': case 'F2': if (current) rename(current.entity.id); break;
      case ' ': if (current) onTogglePick(current.entity.id); break;
      default: return;
    }
    event.preventDefault();
    event.stopPropagation();
  });
  search.addEventListener('input', update);

  return {
    update,
    rename,
    paintSelection,
    reveal(id) { reveal(id); update(); paintSelection({ scroll: true }); },
    reset() { open.clear(); signature = ''; search.value = ''; },
  };
}
