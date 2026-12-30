// Drag a tab onto another area of the screen. While it is held, the places it can go to are
// marked; Escape, or letting go elsewhere, leaves everything as it was. A finger does not drag
// (it scrolls): it holds the tab for the menu.

import { el } from './dom.js';

const START = 6; // pixels before a press becomes a drag

const inside = (rect, { clientX: x, clientY: y }) => x >= rect.left && x < rect.right && y >= rect.top && y < rect.bottom;

/**
 * `zones()` gives [{ area, name, rect: { left, top, right, bottom } }]; `drop(id, area)` moves;
 * `ready()` says whether dragging makes sense on this screen.
 */
export function createTabDrag({ host, zones, drop, ready }) {
  let drag = null;

  function clear() {
    for (const { mark } of drag?.marks ?? []) mark.remove();
    drag?.button.classList.remove('dragging');
  }

  function watch(button, id) {
    let dragged = false; // the click that follows a drag is not a click
    button.addEventListener('pointerdown', (event) => {
      dragged = false;
      if (event.button !== 0 || event.pointerType === 'touch' || !ready()) return;
      drag = { button, x: event.clientX, y: event.clientY, marks: null, over: null };
      button.setPointerCapture(event.pointerId);
    });
    button.addEventListener('pointermove', (event) => {
      if (drag?.button !== button || drag.off) return;
      if (!drag.marks) {
        if (Math.hypot(event.clientX - drag.x, event.clientY - drag.y) < START) return;
        button.focus(); // so that Escape reaches it
        button.classList.add('dragging');
        drag.marks = zones().map((zone) => {
          const { left, top, right, bottom } = zone.rect;
          const mark = el('div', { class: 'drop-zone', 'aria-hidden': 'true', dataset: { drop: zone.area } }, zone.name);
          Object.assign(mark.style, { left: `${left}px`, top: `${top}px`, width: `${right - left}px`, height: `${bottom - top}px` });
          host.append(mark);
          return { ...zone, mark };
        });
      }
      const at = drag.marks.find((zone) => inside(zone.rect, event));
      drag.over = at?.area ?? null;
      for (const zone of drag.marks) zone.mark.classList.toggle('over', zone === at);
    });
    button.addEventListener('pointerup', () => {
      if (drag?.button !== button) return;
      const { over, off, marks } = drag;
      dragged = Boolean(marks);
      clear();
      drag = null;
      if (over && !off) drop(id, over);
      if (dragged) setTimeout(() => { dragged = false; });
    });
    button.addEventListener('lostpointercapture', () => {
      if (drag?.button !== button) return;
      clear();
      drag = null;
    });
    button.addEventListener('keydown', (event) => {
      if (event.key !== 'Escape' || drag?.button !== button || !drag.marks) return;
      event.preventDefault();
      clear();
      drag.off = true; // the release still comes, and must neither move nor click
    });
    button.addEventListener('click', (event) => { if (dragged) event.stopImmediatePropagation(); }, true);
  }

  return { watch };
}
