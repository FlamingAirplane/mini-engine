// Small DOM helpers. Text always goes in through textContent or value, never as HTML,
// because scene files are untrusted.

export const $ = (id) => document.getElementById(id);

export const hasDom = () => typeof document !== 'undefined';

/** el('button', { class: 'x', type: 'button', onclick: fn, 'aria-label': '...' }, 'text', node, ...) */
export function el(tag, props = null, ...children) {
  const node = document.createElement(tag);
  if (props) {
    for (const [key, value] of Object.entries(props)) {
      if (value === undefined || value === null || value === false) continue;
      if (key === 'class') node.className = value;
      else if (key === 'dataset') Object.assign(node.dataset, value);
      else if (key.startsWith('on') && typeof value === 'function') node.addEventListener(key.slice(2), value);
      else if (key === 'value' || key === 'checked' || key === 'disabled' || key === 'hidden' || key === 'selected') node[key] = value;
      else node.setAttribute(key, value === true ? '' : String(value));
    }
  }
  for (const child of children) if (child !== null && child !== undefined && child !== false) node.append(child);
  return node;
}

const SVG = 'http://www.w3.org/2000/svg';

/** Line icons, drawn here so the editor needs no icon files. Each is a list of path data. */
const ICONS = {
  cube: ['M12 3l8 4.5v9L12 21l-8-4.5v-9z', 'M4 7.5l8 4.5 8-4.5', 'M12 12v9'],
  sphere: ['M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z', 'M3 12c2.5 3.2 15.5 3.2 18 0'],
  plane: ['M3 15l9-6 9 6-9 5z'],
  blockout: ['M4 5h16v14H4z', 'M10 19v-6h4v6'],
  cylinder: ['M5 6c0-4 14-4 14 0v12c0 4-14 4-14 0z', 'M5 6c0 4 14 4 14 0'],
  cone: ['M12 3l7 14.500c0 4-14 4-14 0z', 'M5 17.500c0-3 14-3 14 0'],
  torus: ['M12 5c5 0 9 3 9 7s-4 7-9 7-9-3-9-7 4-7 9-7z', 'M12 10c2 0 3.5.8 3.5 2s-1.5 2-3.5 2-3.5-.8-3.5-2 1.5-2 3.5-2z'],
  empty: ['M12 4v16', 'M4 12h16', 'M7 7l10 10'],
  model: ['M4 8l8-4 8 4-8 4z', 'M4 12l8 4 8-4', 'M4 16l8 4 8-4'],
  point: ['M9 18h6', 'M10 21h4', 'M8.5 15a6 6 0 1 1 7 0c-.6.5-.8 1.2-.8 2H9.300c0-.8-.2-1.5-.8-2z'],
  directional: ['M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8z', 'M12 2v2.500M12 19.500V22M2 12h2.500M19.5 12H22M5 5l1.7 1.700M17.3 17.300L19 19M5 19l1.7-1.700M17.3 6.700L19 5'],
  spot: ['M9 3h6l2 6H7z', 'M7 9l-4 11h18L17 9'],
  ambient: ['M12 4a8 8 0 1 0 0 16z', 'M12 4a8 8 0 0 1 0 16'],
  picture: ['M4 5h16v14H4z', 'M4 16l5-5 4 4 3-3 4 4', 'M15 8.500h.01'],
  sound: ['M4 9v6h4l5 4V5L8 9z', 'M16.500 9a4 4 0 0 1 0 6'],
  folder: ['M3 6.500h6l2 2h10v10H3z'],
  console: ['M4 5h16v14H4z', 'M7 9l3 3-3 3', 'M12.5 15H17'],
  video: ['M3 6h18v12H3z', 'M10 9l5 3-5 3z'],
  move: ['M12 3v18M3 12h18', 'M9 6l3-3 3 3M9 18l3 3 3-3M6 9l-3 3 3 3M18 9l3 3-3 3'],
  turn: ['M20 12a8 8 0 1 1-2.5-5.8', 'M20 3v4.500h-4.5'],
  size: ['M4 14v6h6', 'M20 10V4h-6', 'M4 20l7-7M20 4l-7 7'],
  select: ['M5 3l14 8-6 1.500L10 19z'],
  snap: ['M6 4v8a6 6 0 0 0 12 0V4', 'M4 8h4M16 8h4'],
  focus: ['M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5', 'M12 10a2 2 0 1 0 0 4 2 2 0 0 0 0-4z'],
  home: ['M4 11l8-7 8 7', 'M6 10v10h12V10'],
  fly: ['M3 11l18-7-7 17-3-7z'],
  copy: ['M9 9h11v11H9z', 'M15 9V4H4v11h5'],
  trash: ['M4 7h16', 'M9 7V4h6v3', 'M6 7l1 13h10l1-13'],
  floor: ['M12 3v11M8 10l4 4 4-4', 'M4 20h16'],
  reset: ['M9 5L5 9l4 4', 'M5 9h9a5 5 0 0 1 0 10h-3'],
  undo: ['M8 5L4 9l4 4', 'M4 9h10a5 5 0 0 1 0 10h-4'],
  redo: ['M16 5l4 4-4 4', 'M20 9H10a5 5 0 0 0 0 10h4'],
  play: ['M7 4l13 8-13 8z'],
  pause: ['M8 5v14M16 5v14'],
  step: ['M6 5l9 7-9 7z', 'M18 5v14'],
  stop: ['M6 6h12v12H6z'],
  eye: ['M2.5 12s3.5-6 9.5-6 9.5 6 9.5 6-3.5 6-9.5 6-9.5-6-9.5-6z', 'M12 9.500a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5z'],
  gauge: ['M3.5 16a8.5 8.5 0 1 1 17 0', 'M12 16l4-5'],
  eyeOff: ['M4 4l16 16', 'M9.5 6.300A9.6 9.6 0 0 1 12 6c6 0 9.5 6 9.5 6a16 16 0 0 1-3 3.500M6 8c-2.3 1.7-3.5 4-3.5 4S6 18 12 18c1.3 0 2.5-.3 3.6-.8'],
  chevron: ['M9 6l6 6-6 6'],
  plus: ['M12 5v14M5 12h14'],
  list: ['M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01'],
  sliders: ['M4 8h9M17 8h3M4 16h3M11 16h9', 'M15 6v4M9 14v4'],
  world: ['M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z', 'M3 12h18', 'M12 3c5 5 5 13 0 18-5-5-5-13 0-18z'],
  menu: ['M4 7h16M4 12h16M4 17h16'],
  help: ['M9 9a3 3 0 1 1 4 2.800c-.8.4-1 1-1 2.2', 'M12 17.500h.01'],
  blocks: ['M3 4h8v6H3z', 'M13 14h8v6h-8z', 'M11 7h3a3 3 0 0 1 3 3v4'],
  camera: ['M4 7h11v10H4z', 'M15 11l5-3v8l-5-3'],
  code: ['M8 7l-5 5 5 5M16 7l5 5-5 5M14 4l-4 16'],
  effect: ['M12 3l2 6 6 2-6 2-2 6-2-6-6-2 6-2z', 'M19 16v4M17 18h4'],
  reflection: ['M12 3L3 12l9 9L21 12z', 'M12 3v18M3 12h18'],
};

export function icon(name) {
  const svg = document.createElementNS(SVG, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('class', 'icon');
  svg.setAttribute('aria-hidden', 'true');
  for (const data of ICONS[name] ?? ICONS.empty) {
    const path = document.createElementNS(SVG, 'path');
    path.setAttribute('d', data);
    svg.append(path);
  }
  return svg;
}

export function isTyping(target) {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT') return true;
  return target.tagName === 'INPUT' && !['checkbox', 'button', 'color', 'range', 'file'].includes(target.type);
}

/** Up to 4 decimals, no trailing zeros. */
export const tidy = (n, digits = 4) => {
  const value = Number(Number(n).toFixed(digits));
  return Object.is(value, -0) ? 0 : value;
};

export function downloadText(filename, text, type) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const link = el('a', { href: url, download: filename, hidden: true });
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

/**
 * Asks for files with the system picker and resolves to the picked File objects ([] on cancel).
 * Call it straight from a click: browsers only open a picker inside a user gesture.
 */
export function pickFiles({ accept = '', multiple = false } = {}) {
  return new Promise((resolve) => {
    const input = el('input', { type: 'file', accept, multiple, hidden: true });
    const done = (files) => { input.remove(); resolve(files); };
    input.addEventListener('change', () => done([...input.files]));
    input.addEventListener('cancel', () => done([]));
    document.body.append(input);
    input.click();
  });
}

export function slugify(name) {
  return String(name || 'scene').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'scene';
}

let counter = 0;
export const uid = (prefix) => `${prefix}-${++counter}`;
