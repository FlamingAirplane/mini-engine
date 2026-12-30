// "Find a setting": one search box above the settings (docs/design/ui-unreal.md, section 3). It looks
// at our names and at the Unreal names, opens what it finds, and an empty box puts everything back.

import { el } from './dom.js';

// Rows whose help text does not already carry the Unreal name.
const UNREAL = {
  'place and size': 'transform', 'inside of': 'attach parent', shape: 'static mesh', material: 'material',
  screen: 'media', light: 'light component', physics: 'collision physics simulate', sound: 'audio',
  'labels for scripts': 'tags', 'tags, separated by commas': 'tags', weight: 'mass', grip: 'friction',
  bounce: 'restitution', gravity: 'gravity scale', 'slows down': 'linear damping', 'stops spinning': 'angular damping',
  'solid shape': 'collision', layer: 'collision channel', 'touches layers': 'collision response',
  'notice touches only, do not block': 'generate overlap events', 'when something touches it': 'collision mobility simulate physics',
  volume: 'volume multiplier', repeat: 'looping', 'start when play starts': 'auto activate', speed: 'pitch multiplier',
  'sky and light': 'sky light directional', 'look of the picture': 'post process volume', 'start view': 'camera player start',
};

const ROW = '.override, .check-row, .field, label.check, button, .preview-picture';
const words = (node) => {
  const parts = [];
  for (const one of [node, ...node.querySelectorAll('label, .label, button, [aria-label], [title], [aria-description]')]) {
    if (one.matches('label, .label, button')) parts.push(one.textContent);
    parts.push(one.title ?? '', one.getAttribute('aria-label') ?? '', one.getAttribute('aria-description') ?? '');
  }
  const text = parts.join(' ').toLowerCase();
  const name = node.querySelector('label, .label')?.textContent ?? node.textContent;
  return `${text} ${UNREAL[name.trim().toLowerCase()] ?? ''}`;
};

/** Puts the box at the top of `pane`; call apply() again whenever the rows are built anew. */
export function createSettingFind({ pane }) {
  const input = el('input', { type: 'search', class: 'find-input', placeholder: 'Find a setting', 'aria-label': 'Find a setting', autocomplete: 'off' });
  const none = el('p', { class: 'hint', role: 'status', hidden: true });
  const box = el('div', { class: 'find-setting' }, input, none);
  pane.prepend(box);

  function show(node, visible) {
    node.classList.toggle('not-found', !visible);
    return visible;
  }

  function visit(node, query, all) {
    if (node.matches('details.section')) {
      const title = node.querySelector(':scope > summary').textContent.toLowerCase();
      const named = all || query.every((word) => `${title} ${UNREAL[title] ?? ''}`.includes(word));
      let found = false;
      for (const child of node.querySelector(':scope > .section-body').children) found = visit(child, query, named) || found;
      const visible = show(node, named || found);
      if (visible) {
        if (node.dataset.was === undefined) node.dataset.was = node.open ? 'open' : 'closed';
        node.open = true;
      }
      return visible;
    }
    if (node.matches(ROW)) {
      const text = words(node);
      return show(node, all || query.every((word) => text.includes(word)));
    }
    if (node.querySelector(`${ROW}, details.section`)) {
      let found = false;
      for (const child of node.children) found = visit(child, query, all) || found;
      return show(node, all || found);
    }
    return show(node, all);
  }

  function restore() {
    for (const node of pane.querySelectorAll('.not-found')) node.classList.remove('not-found');
    for (const node of pane.querySelectorAll('details[data-was]')) {
      node.open = node.dataset.was === 'open';
      delete node.dataset.was;
    }
  }

  function apply() {
    const query = input.value.trim().toLowerCase().split(/\s+/).filter(Boolean);
    if (!query.length) {
      restore();
      none.hidden = true;
      return;
    }
    for (const node of pane.querySelectorAll('.not-found')) node.classList.remove('not-found');
    let found = false;
    for (const child of pane.children) {
      if (child === box || child.id === 'messages' || child.hidden) continue;
      found = visit(child, query, false) || found;
    }
    none.hidden = found;
    none.textContent = found ? '' : `No setting is called "${input.value.trim()}".`;
  }

  input.addEventListener('input', apply);
  input.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    input.value = '';
    apply();
  });
  return { apply, show(visible) { box.hidden = !visible; } };
}
