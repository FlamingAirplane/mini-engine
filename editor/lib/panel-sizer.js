// The edge of an area that sets its size: drag it, or focus it and use the arrow keys.
// A double-click goes back to the usual size. It knows nothing of panels or of the saved layout.

import { el } from './dom.js';

const STEP = 24;
// The edge that is dragged: the size a pointer asks for there, and the key that gives more room.
const EDGES = {
  top: { across: 'height', more: 'ArrowUp', less: 'ArrowDown', at: (box, event) => box.bottom - event.clientY },
  right: { across: 'width', more: 'ArrowRight', less: 'ArrowLeft', at: (box, event) => event.clientX - box.left },
  left: { across: 'width', more: 'ArrowLeft', less: 'ArrowRight', at: (box, event) => box.right - event.clientX },
};

/** `set(pixels)` gets a size between `least` and `most()`, or null for the usual one. */
export function createSizer({ box, edge, label, least, most, set }) {
  const { across, more, less, at } = EDGES[edge];
  const node = el('div', {
    class: `sizer sizer-${edge}`, role: 'separator', tabindex: '0', 'aria-label': label,
    'aria-orientation': across === 'height' ? 'horizontal' : 'vertical',
    title: `Drag, or use the ${across === 'height' ? 'up and down' : 'left and right'} arrow keys, for more or less room`, hidden: true,
  });
  box.prepend(node);
  const size = () => Math.round(box.getBoundingClientRect()[across]);
  const tallest = () => Math.round(Math.max(least, most()));
  function tell() {
    node.setAttribute('aria-valuemin', String(least));
    node.setAttribute('aria-valuemax', String(tallest()));
    node.setAttribute('aria-valuenow', String(size()));
  }
  function ask(pixels) {
    set(pixels === null ? null : Math.round(Math.min(tallest(), Math.max(least, pixels))));
    tell();
  }
  node.addEventListener('focus', tell);
  let held = 0; // where on the edge it was taken, so that taking it moves nothing
  node.addEventListener('pointerdown', (event) => {
    if (event.button !== 0) return;
    event.preventDefault();
    node.focus();
    node.setPointerCapture(event.pointerId);
    held = size() - at(box.getBoundingClientRect(), event);
  });
  node.addEventListener('pointermove', (event) => {
    if (node.hasPointerCapture(event.pointerId)) ask(at(box.getBoundingClientRect(), event) + held);
  });
  node.addEventListener('dblclick', () => ask(null));
  node.addEventListener('keydown', (event) => {
    const to = { [more]: () => size() + STEP, [less]: () => size() - STEP, Home: () => least, End: tallest }[event.key];
    if (!to) return;
    event.preventDefault();
    event.stopPropagation();
    ask(to());
  });
  return node;
}
