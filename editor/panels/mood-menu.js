// The Mood menu over the 3D view: show the plain scene or one of its moods, and make a new one.
// While a mood is shown or being made, a bar over the view says so. Names come from scene files:
// text only.

import { el, icon } from '../lib/dom.js';

const firstLine = (error) => String(error?.message ?? error).split('\n')[0].slice(0, 300);

export function mountPanel({ root, editor }) {
  const label = el('span', null, 'Mood');
  const button = el('button', { type: 'button', class: 'btn quiet', id: 'btn-mood', title: 'Moods: other light and colours for the same scene', 'aria-haspopup': 'dialog', 'aria-expanded': 'false', 'aria-controls': 'mood-menu' }, icon('ambient'), label);
  const view = editor.mood;

  const list = el('div', { class: 'mood-list', role: 'group', 'aria-label': 'Show' });
  const make = el('button', { type: 'button', class: 'btn primary', onclick: newMood });
  const edit = el('button', { type: 'button', class: 'btn', onclick: () => { close(); openEditor(); } }, 'Edit moods');
  const note = el('p', { class: 'hint' });
  const menu = el('div', { class: 'mood-menu', id: 'mood-menu', role: 'dialog', 'aria-label': 'Mood', hidden: true },
    list, make, edit, note);

  const words = el('p', { role: 'status' });
  const keep = el('button', { type: 'button', class: 'btn primary', onclick: () => attempt(() => { if (view.keep()) button.focus(); }) }, 'Keep as mood');
  const stop = el('button', { type: 'button', class: 'btn', onclick: () => { view.stop(); button.focus(); } }, 'Stop');
  const change = el('button', { type: 'button', class: 'btn', onclick: openEditor }, 'Edit');
  const plain = el('button', { type: 'button', class: 'btn', onclick: () => { view.show(null); button.focus(); } }, 'Plain scene');
  const bar = el('div', { class: 'mood-bar', role: 'group', 'aria-label': 'Mood', hidden: true }, words, keep, stop, change, plain);

  // What the last change did while a mood is shown: the other tabs change the plain scene, and the
  // mood may draw over it. Say so, so that a change that does not show is not a mystery.
  let plainNote = false;
  const touchesMood = (command) => command?.type?.startsWith('mood.') || (command?.type === 'batch' && command.commands.some(touchesMood));
  const hear = editor.history.subscribe(({ event, command }) => {
    if (!view.shown || view.recording || editor.isPlaying) { plainNote = false; return; }
    plainNote = event === 'execute' && Boolean(command) && !touchesMood(command);
    draw(); // this listener comes after the editor's own, so the bar is told again
  });

  function attempt(work) {
    try { work(); } catch (error) { editor.setStatus(`That did not work: ${firstLine(error)}`, { problem: true }); }
  }

  function openEditor() {
    editor.showTab('scene');
    editor.emit('edit-moods');
  }

  function newMood() {
    close(true);
    if (view.shown) attempt(() => view.duplicate());
    else if (view.begin()) {
      keep.focus();
      // The tools for the sky and the look are on the Scene tab. On a phone the view stays.
      if (!matchMedia('(max-width: 899px)').matches) editor.showTab('scene');
    }
  }

  function choose(id) {
    view.show(id);
    close(true);
  }

  function draw() {
    const { shown, recording } = view;
    const { moods, settings } = editor.scene;
    const name = shown ? moods[shown].name : null;
    label.textContent = name ?? 'Mood';
    button.classList.toggle('on', Boolean(shown) || recording);
    button.setAttribute('aria-label', name ? `Mood: ${name}` : 'Mood');

    bar.hidden = editor.isPlaying || (!shown && !recording);
    keep.hidden = stop.hidden = !recording;
    change.hidden = plain.hidden = recording;
    if (!bar.hidden) {
      const text = recording ? ['New mood', 'Change the sky, lights, colours, the look or where things stand.']
        : [`Mood: ${name}`, plainNote ? 'That change went into the plain scene. This mood may draw over it: press Edit to change the mood.' : 'The other tools still change the plain scene.'];
      const signature = text.join('|');
      if (words.dataset.says !== signature) {
        words.dataset.says = signature;
        words.replaceChildren(el('strong', null, text[0]), el('span', null, text[1]));
      }
    }

    if (menu.hidden) return;
    const held = list.contains(document.activeElement) ? document.activeElement.dataset.mood : null;
    const choice = (id, text, small) => el('button', {
      type: 'button', class: 'btn mood-choice', dataset: { mood: id ?? '' }, 'aria-pressed': String(shown === id),
      disabled: recording && id !== null, onclick: () => choose(id),
    }, el('span', null, text), small && el('small', null, small));
    list.replaceChildren(choice(null, 'Plain scene'), ...Object.entries(moods).map(([id, mood]) => choice(id, mood.name, settings.mood === id ? 'the game starts here' : null)));
    // Undo may take the mood with the focus away: the focus stays in the menu.
    if (held !== null) (list.querySelector(`[data-mood="${CSS.escape(held)}"]`) ?? list.firstElementChild).focus();
    make.hidden = recording;
    make.textContent = shown ? 'Save what I see as a mood' : 'New mood from my changes';
    note.textContent = recording ? 'Keep or stop the new mood first.'
      : shown ? 'Saving makes a copy of this mood.'
        : 'Change the scene as you like, then keep it as a mood. The plain scene stays as it was.';
  }

  function open() {
    if (editor.isPlaying) return;
    editor.closeSheet();
    menu.hidden = false;
    button.setAttribute('aria-expanded', 'true');
    draw();
    (list.querySelector('[aria-pressed="true"]') ?? list.firstElementChild).focus();
  }
  function close(focus = false) {
    if (menu.hidden) return;
    menu.hidden = true;
    button.setAttribute('aria-expanded', 'false');
    if (focus) button.focus();
  }

  /** While the menu is open its keys are its own: Del must not delete the selected object. */
  function keys(event) {
    if (menu.hidden || event.ctrlKey || event.metaKey) return;
    if (event.currentTarget === root && !menu.contains(event.target)) return;
    if (event.key === 'Escape') {
      event.preventDefault();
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

  const off = [
    editor.on('change', draw),
    editor.on('mood', () => { plainNote = false; draw(); }),
    editor.on('play', () => {
      close();
      bar.hidden = true;
      button.disabled = true;
    }),
    editor.on('stop', () => { button.disabled = false; draw(); }),
  ];
  button.disabled = editor.isPlaying;
  root.append(menu, bar);
  editor.slot('view-tools').append(button);

  return {
    update: draw,
    dispose() {
      for (const unhook of off) unhook();
      hear();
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
