// The Views menu over the 3D view: save where you look from, jump back to it, and lay a reference
// picture over it to compare. Views are scene data (scene.bookmarks, docs/CORE_API.md 2.5), and
// every change goes through editor.execute(). The picture is an <img> above the canvas, not 3D.
// Names and addresses come from scene files, so they are untrusted: text only, and an address is
// only ever the src of an <img>, after pictureAddress() allows it.

import { el, icon } from '../lib/dom.js';
import { steadyRange } from '../lib/fields.js';
import { ACCEPT, kindOfFile, pictureAddress, readAssetFile, shrinkPicture } from '../lib/files.js';
import { freeName } from '../lib/edits.js';

// How the picture is looked at: not part of the scene, and kept while the editor is open.
let seeThrough = 50; // percent
let wipe = false;
let wipeAt = 50; // percent from the left edge of the picture

const firstLine = (error) => String(error?.message ?? error).split('\n')[0].slice(0, 300);
const copyOf = (view) => ({ name: view.name, position: [...view.position], target: [...view.target], fov: view.fov });
const sameCamera = (a, b) => a.fov === b.fov && a.position.every((n, i) => n === b.position[i]) && a.target.every((n, i) => n === b.target[i]);
const clamp = (n) => Math.min(100, Math.max(0, n));

export function mountPanel({ root, editor }) {
  const button = el('button', { type: 'button', class: 'btn quiet', id: 'btn-views', title: 'Saved views and reference picture', 'aria-haspopup': 'dialog', 'aria-expanded': 'false', 'aria-controls': 'views-menu' }, icon('camera'), 'Views');
  let active = null; // the view that was jumped to
  let wanted = false; // its picture should show
  let openName = null; // the view whose "More" is open
  let shownSrc = null;
  let broken = false;
  const rows = new Map(); // view name -> its row in the list
  let pickFor = null; // the view a picture is being chosen for
  let disposed = false;
  const allowed = new Set(); // internet addresses the user asked for, for this scene

  const views = () => editor.scene.bookmarks;
  const find = (name) => views().find((view) => view.name === name) ?? null;

  function act(commands, message) {
    try {
      editor.execute(commands);
      if (message) editor.setStatus(message);
      return true;
    } catch (error) {
      editor.setStatus(`That did not work: ${firstLine(error)}`, { problem: true });
      return false;
    }
  }

  /** The command that takes a picture out of the scene, when only this view uses it. */
  const dropPicture = (id, viewName) => (id && editor.core.assetUsers(editor.scene, 'references', id).every((user) => user.view === viewName)
    ? [{ type: 'asset.remove', kind: 'references', id }] : []);

  // ----- the menu -----

  const list = el('ul', { 'aria-label': 'Saved views' });
  const none = el('p', { class: 'hint' }, 'No saved views yet. Turn the 3D view the way you like, then save it.');
  const saveButton = el('button', { type: 'button', class: 'btn primary', onclick: save }, 'Save this view');
  const menu = el('div', { class: 'views-menu', id: 'views-menu', role: 'dialog', 'aria-label': 'Views', hidden: true },
    saveButton, none, list,
    el('p', { class: 'hint' }, 'A reference picture stays in the editor and never goes into the exported game.'));
  const fileInput = el('input', { type: 'file', id: 'reference-input', accept: ACCEPT.textures, hidden: true });

  function save() {
    if (views().length >= editor.core.LIMITS.bookmarksMax) {
      editor.setStatus(`A scene can hold ${editor.core.LIMITS.bookmarksMax} views. Delete one first.`, { problem: true });
      return;
    }
    let n = 1;
    while (find(`View ${n}`)) n += 1;
    act({ type: 'view.add', name: `View ${n}`, ...editor.cameraView() }, `Saved as View ${n}.`);
  }

  /** Looks from a view and shows its picture. */
  function choose(name) {
    const view = find(name);
    if (!view || editor.isPlaying) return;
    editor.jumpTo(view);
    active = copyOf(view);
    wanted = true;
    showPicture();
    draw();
  }

  function rename(from, typed) {
    const name = typed.trim().slice(0, editor.core.LIMITS.bookmarkNameMax);
    if (!name || name === from || !find(from)) return false;
    const others = views().filter((view) => view.name !== from);
    const next = others.some((view) => view.name === name) ? freeName(others, name.slice(0, 110)) : name;
    // The row and the picture follow the new name, so set it before the command announces the change.
    const move = (a, b) => {
      const row = rows.get(a);
      if (row) { rows.delete(a); rows.set(b, row); row.name = b; }
      if (openName === a) openName = b;
      if (active?.name === a) active.name = b;
    };
    move(from, next);
    if (act({ type: 'view.update', name: from, rename: next }, next === name ? `Renamed to ${next}.` : `There is already a view called ${name}, so this one is ${next}.`)) {
      // The box still has the focus, so draw() left what was typed in it.
      const input = rows.get(next)?.input;
      if (input) input.value = next;
      return true;
    }
    move(next, from);
    return false;
  }

  /** Takes a name that was typed and not yet confirmed. -> [old name, new name] or null. */
  function commit() {
    if (menu.hidden || editor.isPlaying) return null;
    for (const row of rows.values()) {
      const input = row.input;
      if (!input || input.value === row.name) continue;
      const from = row.name;
      if (rename(from, input.value)) return [from, row.name];
      input.value = row.name;
    }
    return null;
  }

  function move(name, by) {
    const index = views().findIndex((view) => view.name === name) + by;
    if (index >= 0 && index < views().length) act({ type: 'view.update', name, index });
  }

  function replace(name) {
    if (!find(name)) return;
    const now = editor.cameraView();
    if (active?.name === name) active = { name, ...now };
    act({ type: 'view.update', name, ...now }, `${name} is now the present view.`);
  }

  function takeOff(name) {
    const view = find(name);
    if (view?.reference) act([{ type: 'view.update', name, reference: null }, ...dropPicture(view.reference, name)], 'Took the picture off.');
  }

  function remove(name) {
    const index = views().findIndex((view) => view.name === name);
    if (index < 0) return;
    if (active?.name === name) active = null;
    openName = null;
    if (!act([{ type: 'view.remove', name }, ...dropPicture(views()[index].reference, name)], `Deleted ${name}. Undo brings it back.`)) return;
    const next = list.children[Math.min(index, list.children.length - 1)];
    (next?.querySelector('.view-jump') ?? saveButton).focus();
  }

  /** One line of the list. It is changed in place, so a press is never lost to a redraw. */
  function makeRow(name) {
    const row = { name, input: null, more: null };
    // A name still being typed is taken first, then the button does its work.
    const press = (action) => () => { commit(); action(row.name); };
    row.jump = el('button', { type: 'button', class: 'btn view-jump', onclick: press((now) => { choose(now); close(true); }) });
    row.toggle = el('button', { type: 'button', class: 'btn quiet view-toggle', onclick: press((now) => { openName = openName === now ? null : now; draw(); }) }, 'More');
    row.li = el('li', null, el('div', { class: 'view-row' }, row.jump, row.toggle));

    row.build = () => {
      const small = (label, action, look = '') => el('button', { type: 'button', class: `btn ${look}`, onclick: press(action) }, label);
      row.input = el('input', {
        type: 'text', value: row.name, maxlength: String(editor.core.LIMITS.bookmarkNameMax), autocomplete: 'off', enterkeyhint: 'done',
        onchange: commit,
        onkeydown: (event) => { if (event.key === 'Enter') commit(); },
      });
      row.up = small('Move up', (now) => move(now, -1));
      row.down = small('Move down', (now) => move(now, 1));
      row.picture = el('p', { class: 'hint' });
      row.choosePicture = small('Choose a picture…', (now) => { pickFor = now; fileInput.value = ''; fileInput.click(); });
      row.takeOff = small('Take the picture off', takeOff);
      row.wipe = el('input', { type: 'checkbox', onchange: (event) => { wipe = event.target.checked; showPicture(); } });
      row.wipeRow = el('label', { class: 'check' }, row.wipe, el('span', null, 'Wipe line', el('small', null, 'Picture left of a line you drag, in place of see-through')));
      row.more = el('div', { class: 'view-more' },
        el('label', { class: 'field' }, 'Name', row.input),
        el('div', { class: 'actions' }, row.up, row.down, small('Replace with this view', replace)),
        row.picture,
        el('div', { class: 'actions' }, row.choosePicture, row.takeOff),
        row.wipeRow,
        small('Delete view', remove, 'danger'));
      row.li.append(row.more);
    };
    return row;
  }

  function fill(row, view, index) {
    row.li.dataset.name = view.name;
    row.jump.textContent = view.name;
    if (active?.name === view.name) row.jump.setAttribute('aria-current', 'true');
    else row.jump.removeAttribute('aria-current');
    const open = view.name === openName;
    row.toggle.setAttribute('aria-expanded', String(open));
    row.toggle.setAttribute('aria-label', `More for ${view.name}`);
    if (!open) {
      row.more?.remove();
      row.more = row.input = null;
      return;
    }
    if (!row.more) row.build();
    if (document.activeElement !== row.input) row.input.value = view.name;
    row.up.disabled = index === 0;
    row.down.disabled = index === views().length - 1;
    const asset = view.reference ? editor.scene.assets.references[view.reference] : null;
    row.picture.textContent = asset ? `Reference picture: ${asset.name || view.reference}` : 'No reference picture.';
    row.choosePicture.textContent = asset ? 'Choose another picture…' : 'Choose a picture…';
    row.takeOff.hidden = row.wipeRow.hidden = !asset;
    row.wipe.checked = wipe;
  }

  /** Brings the list up to date. Keyboard focus stays where it was. */
  function draw() {
    if (menu.hidden) return;
    const held = list.contains(document.activeElement) ? document.activeElement : null;
    const heldRow = held && [...rows.values()].find((row) => row.li.contains(held));
    const all = views();
    const names = new Set(all.map((view) => view.name));
    for (const [name, row] of rows) {
      if (!names.has(name)) { row.li.remove(); rows.delete(name); }
    }
    all.forEach((view, index) => {
      if (!rows.has(view.name)) rows.set(view.name, makeRow(view.name));
      const row = rows.get(view.name);
      row.name = view.name;
      fill(row, view, index);
      if (list.children[index] !== row.li) list.insertBefore(row.li, list.children[index] ?? null);
    });
    none.hidden = all.length > 0;
    // Moving a row, or a button that is now switched off, lets go of the keyboard. Take it back.
    if (held && document.activeElement !== held) {
      if (held.isConnected && !held.disabled && !held.hidden) held.focus();
      else (heldRow?.li.isConnected ? heldRow.jump : saveButton).focus();
    }
  }

  function open() {
    if (editor.isPlaying) return;
    editor.closeSheet();
    menu.hidden = false;
    button.setAttribute('aria-expanded', 'true');
    draw();
    saveButton.focus();
  }
  function close(focus = false) {
    if (menu.hidden) return;
    commit();
    menu.hidden = true;
    button.setAttribute('aria-expanded', 'false');
    if (focus) button.focus();
  }

  // ----- the picture -----

  const image = el('img', { alt: 'Reference picture', draggable: 'false', referrerpolicy: 'no-referrer' });
  const line = el('div', { class: 'wipe-line', 'aria-hidden': 'true' });
  const knob = el('div', { class: 'wipe-knob', role: 'slider', tabindex: '0', 'aria-label': 'Wipe line', 'aria-valuemin': '0', 'aria-valuemax': '100' }, '◂▸');
  // The <img> is on the page only while it has a picture.
  const box = el('div', { class: 'reference-box', hidden: true }, line, knob);
  const overlay = el('div', { class: 'reference', hidden: true }, box);

  const slider = el('input', { type: 'range', min: '0', max: '100', step: '1', 'aria-label': 'See-through' });
  steadyRange(slider, { input: () => { seeThrough = Number(slider.value); look(); } });
  const sliderLabel = el('label', null, 'See-through', slider);
  const wipeLabel = el('span', null, 'Wipe line');
  const note = el('p');
  const loadButton = el('button', { type: 'button', class: 'btn primary', onclick: () => {
    const where = pictureOf(active);
    if (where?.internet) allowed.add(where.internet);
    showPicture();
    hideButton.focus();
  } }, 'Load it');
  const hideButton = el('button', { type: 'button', class: 'btn', onclick: () => { wanted = false; showPicture(); button.focus(); } }, 'Hide picture');
  const bar = el('div', { class: 'picture-bar', role: 'group', 'aria-label': 'Reference picture', hidden: true }, sliderLabel, wipeLabel, note, loadButton, hideButton);

  function pictureOf(view) {
    const id = view && find(view.name)?.reference;
    const asset = id ? editor.scene.assets.references[id] : null;
    return asset ? pictureAddress(asset.uri, editor.baseUrl()) ?? {} : null;
  }

  /** The see-through amount or the place of the wipe line. Only the page changes, the 3D view does not draw. */
  function look() {
    image.style.opacity = wipe ? '1' : String(1 - seeThrough / 100);
    image.style.clipPath = wipe ? `inset(0 ${100 - wipeAt}% 0 0)` : 'none';
    line.hidden = knob.hidden = !wipe;
    line.style.left = `${wipeAt}%`;
    knob.style.left = `clamp(22px, ${wipeAt}%, calc(100% - 22px))`;
    knob.setAttribute('aria-valuenow', String(Math.round(wipeAt)));
    slider.value = String(seeThrough);
    slider.setAttribute('aria-valuetext', `${seeThrough} percent`);
  }

  function showPicture() {
    const where = wanted && !editor.isPlaying ? pictureOf(active) : null;
    const src = where?.src ?? (allowed.has(where?.internet) ? where.internet : null);
    if (src !== shownSrc) {
      shownSrc = src;
      broken = false;
      box.hidden = true; // until it has arrived: never an empty box
      if (src) {
        image.src = src;
        box.prepend(image);
      } else {
        image.remove();
        image.removeAttribute('src');
      }
    }
    overlay.hidden = bar.hidden = !where;
    if (!where) return;
    const ask = !src && Boolean(where.internet);
    const bad = broken || (!src && !where.internet);
    note.textContent = bad ? 'This picture could not be read.' : ask ? 'This picture is on the internet.' : '';
    note.hidden = !note.textContent;
    loadButton.hidden = !ask;
    sliderLabel.hidden = bad || ask || wipe;
    wipeLabel.hidden = bad || ask || !wipe;
    look();
  }
  image.addEventListener('load', () => {
    box.style.setProperty('--ratio', String(image.naturalWidth && image.naturalHeight ? image.naturalWidth / image.naturalHeight : 1.5));
    box.hidden = false;
  });
  image.addEventListener('error', () => {
    if (!image.hasAttribute('src')) return;
    broken = true;
    box.hidden = true;
    showPicture();
  });

  const setWipe = (percent) => { wipeAt = clamp(percent); look(); };
  knob.addEventListener('pointerdown', (event) => {
    event.preventDefault();
    knob.setPointerCapture(event.pointerId);
    knob.focus();
  });
  knob.addEventListener('pointermove', (event) => {
    if (!knob.hasPointerCapture(event.pointerId)) return;
    const rect = box.getBoundingClientRect();
    setWipe(((event.clientX - rect.left) / rect.width) * 100);
  });
  knob.addEventListener('keydown', (event) => {
    const step = event.shiftKey ? 10 : 2;
    const to = { ArrowLeft: wipeAt - step, ArrowDown: wipeAt - step, ArrowRight: wipeAt + step, ArrowUp: wipeAt + step, PageDown: wipeAt - 10, PageUp: wipeAt + 10, Home: 0, End: 100 }[event.key];
    if (to === undefined) return;
    event.preventDefault();
    setWipe(to);
  });

  fileInput.addEventListener('change', async () => {
    const file = fileInput.files[0];
    const name = pickFor;
    if (!file) return;
    const { scene } = editor;
    try {
      if (kindOfFile(file) !== 'textures') throw new Error(`“${file.name}” is not a picture.`);
      editor.setStatus(`Reading ${file.name}…`);
      const asset = await readAssetFile(await shrinkPicture(file), (_, id) => Object.hasOwn(scene.assets.references, id));
      if (disposed || scene !== editor.scene) return;
      const view = find(name);
      if (!view) return;
      const done = act([
        { type: 'asset.add', kind: 'references', id: asset.id, uri: asset.uri, name: asset.name },
        { type: 'view.update', name, reference: asset.id },
        ...dropPicture(view.reference, name),
      ], `Picture added to ${name}. It stays in the editor, not in the exported game.`);
      if (done) choose(name);
    } catch (error) {
      if (!disposed) editor.setStatus(`The picture could not be added. ${firstLine(error)}`, { problem: true });
    }
  });

  // ----- keys, presses and the editor -----

  /** While the menu is open its keys are its own: Del must not delete the selected object. */
  function keys(event) {
    if (menu.hidden || event.ctrlKey || event.metaKey) return; // Undo, Save and Play stay
    if (event.currentTarget === root && !menu.contains(event.target)) return; // the picture's controls
    if (event.key === 'Escape') {
      event.preventDefault();
      // Esc in the name box gives up what was typed.
      const typed = event.target.matches('.view-more input[type="text"]');
      if (typed) event.target.value = event.target.closest('li').dataset.name;
      close(true);
    }
    event.stopPropagation();
  }
  const toggle = () => (menu.hidden ? open() : close(true));
  const outside = (event) => { if (!menu.contains(event.target) && !button.contains(event.target)) close(); };
  root.addEventListener('keydown', keys);
  button.addEventListener('keydown', keys);
  button.addEventListener('click', toggle);
  document.addEventListener('pointerdown', outside);
  menu.addEventListener('focusout', (event) => {
    const to = event.relatedTarget;
    if (to && !menu.contains(to) && to !== button) close();
  });

  /** After any change to the scene: the view may be renamed, gone, or have another picture. */
  function sync() {
    if (active) {
      const view = find(active.name) ?? views().find((other) => sameCamera(other, active));
      active = view ? copyOf(view) : null;
    }
    showPicture();
    draw();
  }

  const off = [
    editor.on('change', sync),
    editor.on('play', () => {
      close();
      wanted = false;
      showPicture();
      button.disabled = true;
    }),
    editor.on('stop', () => { button.disabled = false; }),
  ];
  button.disabled = editor.isPlaying;
  root.append(overlay, menu, bar, fileInput);
  editor.slot('view-tools').append(button);

  return {
    update: sync,
    flush: commit,
    dispose() {
      disposed = true;
      for (const stop of off) stop();
      menu.hidden = true;
      root.removeEventListener('keydown', keys);
      button.removeEventListener('keydown', keys);
      button.removeEventListener('click', toggle);
      document.removeEventListener('pointerdown', outside);
      button.remove();
      root.replaceChildren();
    },
  };
}
