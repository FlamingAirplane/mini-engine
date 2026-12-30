// Places the tabs from panels/registry.js: beside and below the 3D view on a computer, as one
// sheet at a time on a phone. Where each tab stands on a computer is data (layout-model.js),
// kept in this browser. Knows nothing about what the tabs contain.

import { el, icon } from './dom.js';
import { AREAS, AREA_NAMES, LAYOUT_KEY, areaOf, closeTab, defaultLayout, moveTab, neighbourOf, parseLayout, restoreTab } from './layout-model.js';
import { createPanelMenu } from './panel-menu.js';
import { createSizer } from './panel-sizer.js';
import { createTabDrag } from './panel-drag.js';

const DOCK_SIZE = 7; // six tabs + More: Add, Objects, Details, Script, Scene and Blocks stay in the dock; Files and Console sit under More
const SPLIT_KEY = 'mini-engine:object-list-height'; // the only size kept before layouts were
const EDGE = 90; // how wide the drop place of an empty side is

/** The box a tab stands in on a phone, where the saved layout has no say. */
const homeBox = (def) => ({ left: 'left', right: 'right', wide: 'bottom' })[def.place];

/**
 * `boxes`: the four areas of the page. `strips`: the tab bars the page already has.
 * `behind`: for a tab that is a button in the top bar, what to hide when it is closed.
 * `run(actionId, args)` starts an action; `moved(label, areaName)` hears of a moved panel.
 */
export function createLayout({ tabs: list, boxes, strips, splitter, dock, phone, behind = {}, run, moved }) {
  const tabs = new Map(); // id -> { def, pane, button }
  const defs = [...list];
  let data = read();
  let sheet = null; // the phone's open sheet
  let wideFull = false;
  let playing = false;

  function read() {
    let text = null;
    let share = null;
    try {
      text = localStorage.getItem(LAYOUT_KEY);
      share = Number(localStorage.getItem(SPLIT_KEY));
    } catch { /* no storage: the usual layout */ }
    return (text && parseLayout(text, defs)) || defaultLayout(defs, { rightTopShare: share });
  }
  function save() {
    // The bottom area is shut after a reload: its tab opens it.
    const { bottom, ...active } = data.active;
    try { localStorage.setItem(LAYOUT_KEY, JSON.stringify({ ...data, active })); } catch { /* not kept */ }
  }

  const tabButton = (def) => {
    const button = el('button', {
      type: 'button', role: 'tab', id: `tab-${def.id}`, dataset: { pane: def.id }, 'aria-controls': `pane-${def.id}`,
      onclick: () => (!phone.matches && data.active.bottom === def.id && areaOf(data, def.id) === 'bottom' ? closeBottom() : show(def.id)),
      oncontextmenu: (event) => { if (!phone.matches) { event.preventDefault(); openMenu(def.id); } },
    }, def.label);
    tabDrag.watch(button, def.id);
    return button;
  };

  const expand = el('button', { type: 'button', class: 'icon-btn', 'aria-label': 'Use the whole middle', title: 'Use the whole middle', 'aria-pressed': 'false', onclick: () => { wideFull = !wideFull; render(); } }, icon('focus'));

  // On a tab: the arrows pick the neighbour tab; with Alt and Shift they move the panel.
  function arrows(event) {
    const by = { ArrowRight: 1, ArrowLeft: -1 }[event.key];
    const row = [...event.currentTarget.querySelectorAll('[role="tab"]')];
    const at = row.indexOf(event.target);
    if (at < 0) return;
    const id = event.target.dataset.pane;
    if (event.key === 'ContextMenu' || (event.key === 'F10' && event.shiftKey)) {
      event.preventDefault();
      openMenu(id);
      return;
    }
    if (event.altKey && event.shiftKey && event.key.startsWith('Arrow')) {
      event.preventDefault();
      const to = neighbourOf(areaOf(data, id), event.key);
      if (to) moveAndFocus(id, to);
      return;
    }
    if (!by) return;
    event.preventDefault();
    const next = row[(at + by + row.length) % row.length];
    show(next.dataset.pane);
    next.focus();
  }

  // The left and the top right have no tab bar of their own in the page: they get one here.
  const bars = { ...strips };
  for (const [area, label] of [['left', 'Panels at the left'], ['rightTop', 'Panels at the top right']]) {
    bars[area] = el('div', { class: 'tabs', role: 'tablist', 'aria-label': label, hidden: true });
    boxes[area].prepend(bars[area]);
  }
  for (const area of AREAS) {
    boxes[area].dataset.area = area;
    bars[area].addEventListener('keydown', arrows);
  }

  /** Where a dragged tab can go: the areas as they stand, and a strip for each empty one. */
  function zones() {
    const box = (node) => node.getBoundingClientRect();
    const middle = box(boxes.bottom.parentElement);
    const left = boxes.left.hidden ? { left: middle.left, right: middle.left + EDGE, top: middle.top, bottom: middle.bottom } : box(boxes.left);
    const column = boxes.right.hidden ? { left: middle.right - EDGE, right: middle.right, top: middle.top, bottom: middle.bottom } : box(boxes.right);
    // The right column is two areas; where one of them is empty, it gets a share of the column.
    const both = !boxes.right.hidden && !boxes.rightTop.hidden && !splitter.hidden;
    const cut = both ? box(boxes.rightTop).bottom : column.top + (column.bottom - column.top) * 0.4;
    const open = !boxes.bottom.hidden && boxes.bottom.classList.contains('is-open');
    const rects = {
      left,
      rightTop: { left: column.left, right: column.right, top: column.top, bottom: cut },
      right: { left: column.left, right: column.right, top: cut, bottom: column.bottom },
      bottom: {
        left: boxes.left.hidden ? left.right : middle.left, right: boxes.right.hidden ? column.left : middle.right,
        top: open ? box(boxes.bottom).top : middle.bottom - (middle.bottom - middle.top) * 0.3, bottom: middle.bottom,
      },
    };
    return AREAS.map((area) => ({ area, name: AREA_NAMES[area], rect: rects[area] }));
  }
  const tabDrag = createTabDrag({
    host: boxes.left.parentElement, zones, ready: () => !phone.matches,
    drop: (id, area) => run('move-panel', { id, area }),
  });

  const panelMenu = createPanelMenu({
    host: boxes.left.parentElement, areas: AREA_NAMES, move: moveAndFocus,
    shut(id) {
      const area = areaOf(data, id);
      run('toggle-panel', { id });
      if (data.active[area]) focusTab(data.active[area]);
    },
  });

  /** Puts a panel into another area of the screen. The panel itself is carried over as it is. */
  function move(id, area) {
    const tab = tabs.get(id);
    if (phone.matches || !tab?.button || !AREAS.includes(area) || areaOf(data, id) === area) return false;
    sheet = id;
    change(moveTab(data, id, area));
    moved?.(tab.def.label, AREA_NAMES[area]);
    return true;
  }
  /** Gives the keyboard to a panel: its tab, or what it holds when it stands without one. */
  function focusTab(id) {
    const { button, pane } = tabs.get(id);
    if (button?.isConnected) button.focus();
    else pane.querySelector('button, input, select, textarea, [tabindex="0"]')?.focus();
  }
  function moveAndFocus(id, area) {
    run('move-panel', { id, area });
    focusTab(id);
  }
  /** The menu of one panel, at its tab or at `from`. */
  function openMenu(id, from) {
    const tab = tabs.get(id);
    if (phone.matches || !tab?.button) return;
    panelMenu.open({ id, label: tab.def.label, area: areaOf(data, id), from: from ?? tab.button });
  }

  const divider = createSplitter({
    splitter, column: boxes.right, share: data.sizes.rightTopShare,
    keep: (rightTopShare) => { data = { ...data, sizes: { ...data.sizes, rightTopShare } }; save(); },
  });

  // The edges that set a size: the open bottom area's height and the two side columns' widths.
  const keepSize = (name) => (pixels) => change({ ...data, sizes: { ...data.sizes, [name]: pixels } });
  const workspace = boxes.left.parentElement;
  const sizer = createSizer({
    box: boxes.bottom, edge: 'top', label: 'Height of the bottom panel', least: 200, set: keepSize('bottomHeight'),
    most: () => boxes.bottom.parentElement.getBoundingClientRect().height - 240,
  });
  const columns = [['leftWidth', boxes.left, 'right', 'Width of the left side', 260], ['rightWidth', boxes.right, 'left', 'Width of the right side', 340]]
    .map(([name, box, edge, label, usual]) => ({
      name, box,
      // Widening never leaves the 3D view less than 400 px, or less than the usual widths leave.
      node: createSizer({ box, edge, label, least: 260, set: keepSize(name), most: () => Math.min(640, Math.max(usual, workspace.getBoundingClientRect().width / 2 - 200)) }),
    }));

  /** Returns the tab's empty pane. */
  function addTab(def) {
    if (tabs.has(def.id)) throw new Error(`There is already a tab "${def.id}"`);
    if (!defs.some((other) => other.id === def.id)) {
      // A tab that was not in the list at the start goes where the saved layout had it.
      defs.push(def);
      const saved = read();
      const area = areaOf(saved, def.id);
      if (area) data.areas[area].push(def.id);
      else if (saved.closed.includes(def.id)) data.closed.push(def.id);
    }
    const pane = el('section', { class: 'pane', id: `pane-${def.id}`, 'aria-label': def.label, dataset: { place: def.place } });
    boxes[homeBox(def)].append(pane);
    tabs.set(def.id, { def, pane, button: def.desk === 'none' ? null : tabButton(def) });
    render();
    return pane;
  }

  function show(id, { restore = true } = {}) {
    const tab = tabs.get(id);
    if (!tab) return;
    if (!phone.matches && data.closed.includes(id)) {
      if (!restore) return; // a panel the person closed stays closed
      data = restoreTab(data, tab.def);
      save();
    }
    sheet = id;
    const area = areaOf(data, id);
    if (area) data.active = { ...data.active, [area]: id };
    render();
  }

  /** Shuts the open tab of one area; the tab stays in the layout, only closed. */
  function closeArea(area) {
    const { [area]: shut, ...rest } = data.active;
    data.active = rest;
    if (area === 'bottom') wideFull = false;
    if (shut !== undefined && sheet === shut) sheet = null;
    render();
  }
  const closeBottom = () => closeArea('bottom');

  function change(next) {
    data = next;
    if (!data.active.bottom) wideFull = false;
    save();
    render();
  }

  function dockButton(def, onclick) {
    return el('button', { type: 'button', dataset: { pane: def.id }, 'aria-expanded': String(sheet === def.id), onclick }, icon(def.icon), def.short ?? def.label);
  }

  function renderDock() {
    const all = [...tabs.values()].map((tab) => tab.def);
    const fits = all.length <= DOCK_SIZE ? all : all.slice(0, DOCK_SIZE - 1);
    const more = all.slice(fits.length);
    const toggle = (id) => { if (sheet === id) { sheet = null; render(); } else show(id); };
    // Keep the buttons when only the state changes, so keyboard focus stays where it is.
    const known = [...dock.querySelectorAll('button')].map((b) => b.dataset.pane).join();
    const wanted = [...fits.map((d) => d.id), ...(more.length ? ['more', ...more.map((d) => d.id)] : [])].join();
    if (known !== wanted) {
      const buttons = fits.map((def) => dockButton(def, () => toggle(def.id)));
      if (more.length) {
        const rest = el('div', { class: 'more', hidden: true }, ...more.map((def) => dockButton(def, () => { rest.hidden = true; show(def.id); })));
        buttons.push(dockButton({ id: 'more', label: 'More', icon: 'menu' }, () => { rest.hidden = !rest.hidden; }), rest);
      }
      dock.replaceChildren(...buttons);
    }
    for (const button of dock.querySelectorAll('button')) {
      const { pane } = button.dataset;
      button.setAttribute('aria-expanded', String(pane === 'more' ? more.some((def) => def.id === sheet) : pane === sheet));
    }
  }

  /** The ids an area holds on this screen, and the one it shows. */
  function held(area) {
    if (phone.matches) return [...tabs.values()].filter(({ def }) => homeBox(def) === area).map(({ def }) => def.id);
    return data.areas[area].filter((id) => tabs.has(id));
  }
  function shown(area, ids) {
    const on = data.active[area];
    if (ids.includes(on)) return on;
    return area === 'bottom' ? null : ids[0] ?? null;
  }

  /** Makes a tab bar hold these buttons in this order, moving none that already stands right. */
  function fill(bar, ids) {
    const wanted = ids.map((id) => tabs.get(id).button).filter(Boolean);
    for (const button of bar.querySelectorAll('[role="tab"]')) if (!wanted.includes(button)) button.remove();
    wanted.forEach((button, at) => { if (bar.children[at] !== button) bar.insertBefore(button, bar.children[at] ?? null); });
  }

  /** Moves a pane into another box. The browser forgets focus and scrolling on the way: the
   * returned function puts them back once the pane is on the screen again. */
  function carry(pane, box) {
    const focused = pane.querySelector(':focus');
    const scrolled = [pane, ...pane.querySelectorAll('*')].filter((n) => n.scrollTop || n.scrollLeft).map((n) => [n, n.scrollTop, n.scrollLeft]);
    box.append(pane);
    return () => {
      for (const [node, top, left] of scrolled) { node.scrollTop = top; node.scrollLeft = left; }
      focused?.focus({ preventScroll: true });
    };
  }

  function render() {
    const small = phone.matches;
    const carried = [];
    const ids = Object.fromEntries(AREAS.map((area) => [area, held(area)]));
    const on = Object.fromEntries(AREAS.map((area) => [area, shown(area, ids[area])]));
    for (const area of AREAS) {
      const side = area === 'left' || area === 'rightTop';
      // The object list alone needs no tab: it has a heading of its own.
      const bare = side && (small || (ids[area].length === 1 && tabs.get(ids[area][0]).def.desk === 'top'));
      fill(bars[area], bare ? [] : ids[area]);
      if (side) bars[area].hidden = !bars[area].childElementCount;
    }
    bars.right.hidden = !ids.right.length;

    for (const [id, { def, pane, button }] of tabs) {
      const area = small ? homeBox(def) : AREAS.find((name) => ids[name].includes(id));
      if (area && pane.parentElement !== boxes[area]) carried.push(carry(pane, boxes[area]));
      pane.hidden = small ? sheet !== id : !area || on[area] !== id;
      pane.inert = playing && !def.live;
      if (def.place !== 'left' || button?.isConnected) pane.setAttribute('role', 'tabpanel');
      else pane.removeAttribute('role');
      if (button) {
        const selected = Boolean(area) && on[area] === id;
        button.setAttribute('aria-selected', String(selected));
        button.tabIndex = selected || (area && on[area] === null && ids[area][0] === id) ? 0 : -1;
      }
    }
    for (const [id, part] of Object.entries(behind)) part.hidden = !small && data.closed.includes(id);

    const none = (area) => !ids[area].length;
    boxes.left.hidden = small ? !ids.left.includes(sheet) : none('left');
    boxes.rightTop.hidden = !small && none('rightTop');
    boxes.rightTop.classList.toggle('alone', !small && none('right'));
    boxes.right.hidden = small ? !ids.right.includes(sheet) : none('rightTop') && none('right');
    boxes.bottom.hidden = small ? !ids.bottom.includes(sheet) : none('bottom');
    splitter.hidden = !small && (none('rightTop') || none('right'));

    const open = small ? ids.bottom.includes(sheet) : on.bottom !== null;
    const front = small ? sheet : on.bottom;
    boxes.bottom.classList.toggle('is-open', open);
    sizer.hidden = small || !open || wideFull;
    for (const { name, box, node } of columns) {
      const width = data.sizes[name];
      node.hidden = small || box.hidden;
      box.classList.toggle('sized', !small && width !== null);
      if (width === null) box.style.removeProperty('--side-width');
      else box.style.setProperty('--side-width', `${width}px`);
    }
    boxes.bottom.classList.toggle('sized', data.sizes.bottomHeight !== null);
    if (data.sizes.bottomHeight === null) boxes.bottom.style.removeProperty('--bottom-height');
    else boxes.bottom.style.setProperty('--bottom-height', `${data.sizes.bottomHeight}px`);
    boxes.bottom.parentElement.classList.toggle('wide-full', wideFull && open && !small);
    // A tab with `full` (the block canvas) asks for more of the middle; the style sheet gives it.
    boxes.bottom.closest('.workspace').classList.toggle('full-open', Boolean(tabs.get(front)?.def.full));
    expand.setAttribute('aria-pressed', String(wideFull));
    if (open && !expand.isConnected) bars.bottom.append(expand);
    if (!open) expand.remove();
    renderDock();
    for (const settle of carried) settle();
  }
  phone.addEventListener('change', () => {
    panelMenu.close(false);
    sheet = shown('right', held('right'));
    render();
  });

  return {
    addTab,
    show,
    /** Phone only: closes the sheet so the 3D view gets the room. */
    closeSheet() { sheet = null; render(); },
    /** Opens a panel, or shuts it when it is the one open already (the Files drawer's Ctrl+Space). */
    toggleOpen(id) {
      if (phone.matches) { if (sheet === id) { sheet = null; render(); } else show(id); return; }
      const area = areaOf(data, id);
      if (area && data.active[area] === id) closeArea(area);
      else show(id);
    },
    pane: (id) => tabs.get(id)?.pane ?? null,
    setPlaying(on) { playing = on; render(); },
    /** Every tab, and whether it is on the screen: for the Window menu. */
    panels: () => [...tabs.values()].map(({ def, button }) => ({ id: def.id, label: def.label, open: !data.closed.includes(def.id), movable: Boolean(button) })),
    move,
    openMenu,
    /** Closes a panel or brings it back. Nothing in the scene changes. */
    toggle(id) {
      const tab = tabs.get(id);
      if (!tab) return false;
      change(data.closed.includes(id) ? restoreTab(data, tab.def) : closeTab(data, id));
      return true;
    },
    /** Forgets the saved layout and draws the usual one. */
    reset() {
      try {
        localStorage.removeItem(LAYOUT_KEY);
        localStorage.removeItem(SPLIT_KEY);
      } catch { /* nothing was kept */ }
      data = defaultLayout(defs);
      wideFull = false;
      divider.show(null);
      render();
    },
  };
}

/**
 * The line between the object list and the settings under it: drag it, or focus it and use the
 * arrow keys. The height is the share of the column, so it fits any window; `keep` stores it.
 */
function createSplitter({ splitter, column, share: saved, keep }) {
  const DEFAULT = 0.38;
  let share = DEFAULT;
  function set(next, store = true) {
    share = Math.min(0.75, Math.max(0.15, next));
    column.style.setProperty('--top-share', `${(share * 100).toFixed(1)}%`);
    splitter.setAttribute('aria-valuenow', String(Math.round(share * 100)));
    if (store) keep(share);
  }
  splitter.setAttribute('aria-valuemin', '15');
  splitter.setAttribute('aria-valuemax', '75');
  set(saved ?? DEFAULT, false);
  splitter.addEventListener('pointerdown', (event) => {
    if (event.button !== 0) return;
    event.preventDefault();
    splitter.focus();
    splitter.setPointerCapture(event.pointerId);
  });
  splitter.addEventListener('pointermove', (event) => {
    if (!splitter.hasPointerCapture(event.pointerId)) return;
    const box = column.getBoundingClientRect();
    set((event.clientY - box.top) / box.height);
  });
  splitter.addEventListener('dblclick', () => set(DEFAULT));
  splitter.addEventListener('keydown', (event) => {
    const to = { ArrowUp: share - 0.04, ArrowDown: share + 0.04, Home: 0, End: 1 }[event.key];
    if (to === undefined) return;
    event.preventDefault();
    event.stopPropagation();
    set(to);
  });
  /** Shows a height without keeping it; null is the usual one. */
  return { show: (next) => set(next ?? DEFAULT, false) };
}
