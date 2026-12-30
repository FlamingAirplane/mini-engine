// Where the panels stand, as data (docs/design/workspace-layout.md section 3). Pure: no page,
// no storage. layout.js draws from it and keeps it in this browser.
//
//   { v: 1, areas: { left: [ids], rightTop: [ids], right: [ids], bottom: [ids] },
//     active: { area: id }, sizes: { rightTopShare, bottomHeight, leftWidth, rightWidth }, closed: [ids] }
//
// An id is a tab of panels/registry.js. A tab is in one area or in `closed`, never both. The
// Add tab (desk: 'none') lives behind the Add button in the top bar: it can be closed, not
// placed in an area. A size that is null means "as the style sheet has it".

export const AREAS = ['left', 'rightTop', 'right', 'bottom'];
export const AREA_NAMES = { left: 'Left', rightTop: 'Top right', right: 'Right', bottom: 'Bottom' };
// The area an arrow key leads to from each one, as they stand around the 3D view.
const NEIGHBOURS = {
  left: { ArrowRight: 'bottom', ArrowDown: 'bottom' },
  rightTop: { ArrowLeft: 'bottom', ArrowDown: 'right' },
  right: { ArrowLeft: 'bottom', ArrowUp: 'rightTop' },
  bottom: { ArrowLeft: 'left', ArrowRight: 'right' },
};
export const neighbourOf = (area, key) => NEIGHBOURS[area]?.[key] ?? null;
export const LAYOUT_KEY = 'mini-engine.layout.v1';
const SHARE = [0.15, 0.75];
const BOTTOM = [200, 2000]; // pixels
const WIDTH = [260, 640]; // pixels, a side column

/** The area a tab starts in, or null for one that lives in the top bar. */
export function homeOf(tab) {
  if (tab.desk === 'none') return null;
  if (tab.desk === 'top') return 'rightTop';
  return { left: 'left', right: 'right', wide: 'bottom' }[tab.place];
}

const clamp = (n, [low, high]) => Math.min(high, Math.max(low, n));
const isPlain = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

/** `rightTopShare` carries over the object list height that was kept before layouts were. */
export function defaultLayout(tabs, { rightTopShare = null } = {}) {
  const areas = Object.fromEntries(AREAS.map((area) => [area, []]));
  for (const tab of tabs) areas[homeOf(tab)]?.push(tab.id);
  const share = Number.isFinite(rightTopShare) && rightTopShare > 0 ? clamp(rightTopShare, SHARE) : null;
  // The bottom area starts shut: its tab opens it.
  const active = areas.right.length ? { right: areas.right[0] } : {};
  return { v: 1, areas, active, sizes: { rightTopShare: share, bottomHeight: null, leftWidth: null, rightWidth: null }, closed: [] };
}

/**
 * Reads a saved layout. Unknown ids are dropped, a tab that is nowhere goes home, sizes are
 * clamped. Anything else that is wrong returns null: use the default. No tab can get lost.
 */
export function parseLayout(text, tabs) {
  let saved;
  try { saved = JSON.parse(text); } catch { return null; }
  if (!isPlain(saved) || saved.v !== 1 || !isPlain(saved.areas)) return null;
  const known = new Map(tabs.map((tab) => [tab.id, tab]));
  const layout = defaultLayout([]);
  const placed = new Set();
  for (const area of AREAS) {
    const ids = saved.areas[area] ?? [];
    if (!Array.isArray(ids) || ids.some((id) => typeof id !== 'string')) return null;
    for (const id of ids) {
      if (!known.has(id) || !homeOf(known.get(id))) continue;
      if (placed.has(id)) return null;
      placed.add(id);
      layout.areas[area].push(id);
    }
  }
  const closed = saved.closed ?? [];
  if (!Array.isArray(closed)) return null;
  layout.closed = [...new Set(closed)].filter((id) => known.has(id) && !placed.has(id));
  for (const tab of tabs) {
    if (homeOf(tab) && !placed.has(tab.id) && !layout.closed.includes(tab.id)) layout.areas[homeOf(tab)].push(tab.id);
  }
  const active = saved.active ?? {};
  const sizes = saved.sizes ?? {};
  if (!isPlain(active) || !isPlain(sizes)) return null;
  for (const area of AREAS) {
    if (layout.areas[area].includes(active[area])) layout.active[area] = active[area];
  }
  for (const [name, range] of [['rightTopShare', SHARE], ['bottomHeight', BOTTOM], ['leftWidth', WIDTH], ['rightWidth', WIDTH]]) {
    const size = sizes[name] ?? null;
    if (size !== null && !Number.isFinite(size)) return null;
    layout.sizes[name] = size === null ? null : clamp(size, range);
  }
  return layout;
}

export const areaOf = (layout, id) => AREAS.find((area) => layout.areas[area].includes(id)) ?? null;

function without(layout, id) {
  const areas = Object.fromEntries(AREAS.map((area) => [area, layout.areas[area].filter((other) => other !== id)]));
  const active = Object.fromEntries(Object.entries(layout.active).filter(([, other]) => other !== id));
  // The neighbour of a tab that leaves takes its place, except at the bottom, which shuts.
  const from = areaOf(layout, id);
  if (from && from !== 'bottom' && layout.active[from] === id && areas[from].length) {
    active[from] = areas[from][Math.min(layout.areas[from].indexOf(id), areas[from].length - 1)];
  }
  return { ...layout, areas, active, closed: layout.closed.filter((other) => other !== id) };
}

/** Takes a tab off the screen. Nothing in the scene changes. */
export function closeTab(layout, id) {
  const next = without(layout, id);
  return { ...next, closed: [...next.closed, id] };
}

/** Puts a tab into an area and shows it there. */
export function moveTab(layout, id, area) {
  if (!AREAS.includes(area)) return layout;
  const next = without(layout, id);
  next.areas[area] = [...next.areas[area], id];
  next.active = { ...next.active, [area]: id };
  return next;
}

/** Brings a closed tab back to the area it started in. */
export function restoreTab(layout, tab) {
  if (!layout.closed.includes(tab.id)) return layout;
  const home = homeOf(tab);
  return home ? moveTab(layout, tab.id, home) : { ...layout, closed: layout.closed.filter((id) => id !== tab.id) };
}
