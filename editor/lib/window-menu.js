// The Window menu: every panel with a tick, and Reset layout. Closing a panel is never
// deleting: nothing in the scene changes, and the menu brings it back.

import { el } from './dom.js';

/**
 * `panels()` gives { id, label, open, movable }; `run(actionId, args)` goes through the action
 * table; `move(id)` opens the menu that places that panel.
 */
export function createWindowMenu({ button, list, panels, run, move }) {
  function close(focus = true) {
    if (list.hidden) return;
    list.hidden = true;
    button.setAttribute('aria-expanded', 'false');
    if (focus) button.focus();
  }
  function open() {
    list.replaceChildren(
      ...panels().map((panel) => el('div', { class: 'window-row', role: 'none' },
        el('button', {
          type: 'button', role: 'menuitemcheckbox', tabindex: '-1', 'aria-checked': String(panel.open), dataset: { panel: panel.id },
          onclick: () => { close(); run('toggle-panel', { id: panel.id }); },
        }, el('span', { class: 'tick', 'aria-hidden': 'true' }, panel.open ? '✓' : ''), panel.label),
        panel.open && panel.movable && el('button', {
          type: 'button', role: 'menuitem', tabindex: '-1', class: 'mover', 'aria-label': `Move ${panel.label}`, title: `Move ${panel.label}`, dataset: { move: panel.id },
          onclick: () => { close(); move(panel.id); },
        }, '⋯'),
      )),
      el('hr'),
      el('button', { type: 'button', role: 'menuitem', tabindex: '-1', onclick: () => { close(); run('reset-layout'); } }, 'Reset layout'),
    );
    list.hidden = false;
    button.setAttribute('aria-expanded', 'true');
    list.querySelector('button').focus();
  }
  button.addEventListener('click', () => (list.hidden ? open() : close()));
  return { close };
}
