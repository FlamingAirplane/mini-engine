// The menu of one panel: where on the screen to put it, and Close. It opens from the panel's
// tab (right click, long press, the menu key) and from the Window menu, so no drag is needed.

import { el } from './dom.js';

/**
 * `areas`: { id: name } in the order of the menu. `host`: the box the menu must stay inside.
 * `move(id, area)` and `shut(id)` do the work.
 */
export function createPanelMenu({ host, areas, move, shut }) {
  // A press inside keeps the focus where it is: some browsers would drop it, and the menu with it.
  const list = el('div', { class: 'menu panel-menu', role: 'menu', hidden: true, onpointerdown: (event) => event.preventDefault() });
  host.append(list);
  let anchor = null;

  function close(back = true) {
    if (list.hidden) return;
    list.hidden = true;
    if (back && anchor?.isConnected) anchor.focus();
  }

  function open({ id, label, area, from }) {
    anchor = from;
    const item = (role, text, run, more = {}) => el('button', {
      type: 'button', role, tabindex: '-1', ...more,
      onclick: () => { list.hidden = true; run(); },
    }, el('span', { class: 'tick', 'aria-hidden': 'true' }, more['aria-checked'] === 'true' ? '✓' : ''), text);
    list.setAttribute('aria-label', `${label} panel`);
    list.replaceChildren(
      el('small', { 'aria-hidden': 'true' }, `Move ${label} to`),
      ...Object.entries(areas).map(([to, name]) => item('menuitemradio', name, () => move(id, to), { 'aria-checked': String(to === area), 'aria-label': `Move to ${name.toLowerCase()}`, dataset: { to } })),
      el('hr'),
      item('menuitem', `Close ${label}`, () => shut(id), { dataset: { close: id } }),
    );
    list.hidden = false;
    const at = from.getBoundingClientRect();
    const room = host.getBoundingClientRect();
    const left = Math.max(room.left + 4, Math.min(at.left, room.right - list.offsetWidth - 4));
    const below = at.bottom + 4;
    const top = below + list.offsetHeight > room.bottom - 4 ? Math.max(room.top + 4, at.top - list.offsetHeight - 4) : below;
    list.style.left = `${left}px`;
    list.style.top = `${top}px`;
    (list.querySelector('[aria-checked="true"]') ?? list.querySelector('button')).focus();
  }

  list.addEventListener('keydown', (event) => {
    const items = [...list.querySelectorAll('button')];
    const index = items.indexOf(list.querySelector(':focus'));
    const to = { ArrowDown: index + 1, ArrowUp: index - 1 + items.length, Home: 0, End: items.length - 1 }[event.key];
    if (event.key === 'Escape') close();
    else if (event.key === 'Tab') { close(); return; } else if (to === undefined) return;
    else items[to % items.length].focus();
    event.preventDefault();
    event.stopPropagation();
  });
  list.addEventListener('focusout', (event) => { if (!list.contains(event.relatedTarget)) close(false); });
  return { open, close };
}
