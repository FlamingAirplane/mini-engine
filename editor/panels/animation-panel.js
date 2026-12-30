// Animation panel: lists a model's clips, previews them, and saves how Play should run them.
//
//   const panel = mountPanel({ root, editor });   // -> { update(), dispose() }
//
// The preview uses its own animation system on the editor's copy of the model. It never
// writes to the scene, and stopping it puts the model back in its rest pose. Settings are
// saved with editor.execute(), so they can be undone.
// Clip names come from imported files and are untrusted: textContent only.

import { createAnimationSystem } from '../../runtime/animation/animation.js';

const STYLE_ID = 'me-anim-style';
const CSS = `
.me-anim { display: flex; flex-direction: column; gap: 10px; min-width: 0; }
.me-anim h3 { margin: 0; font-size: 13px; }
.me-anim p { margin: 0; color: var(--muted, #93a0b5); }
.me-anim p.me-anim-error { color: var(--danger, #ff7b72); }
.me-anim-clips { display: flex; flex-direction: column; gap: 4px; margin: 0; padding: 4px; list-style: none;
  max-height: min(320px, 45vh); overflow-y: auto; border: 1px solid var(--line, #273041); border-radius: 8px; }
.me-anim-clips > li { flex: none; }
.me-anim button, .me-anim select, .me-anim input[type="number"] {
  min-height: 44px; border: 1px solid var(--line, #273041); border-radius: 8px;
  background: var(--panel-2, #181e2a); color: inherit; font: inherit;
}
.me-anim button { padding: 0 12px; cursor: pointer; }
.me-anim button:disabled, .me-anim select:disabled, .me-anim input:disabled { opacity: 0.45; cursor: not-allowed; }
.me-anim-clip { display: flex; align-items: center; justify-content: space-between; gap: 8px; width: 100%; text-align: left; }
.me-anim-clip[aria-pressed="true"] { border-color: var(--accent, #ffb454); background: var(--accent-soft, rgba(255,180,84,0.14)); }
.me-anim-name { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.me-anim-meta { flex: none; color: var(--muted, #93a0b5); font-size: 12px; }
.me-anim-row { display: flex; gap: 8px; align-items: center; min-width: 0; }
.me-anim-row > button { flex: 1; }
.me-anim-time { flex: none; min-width: 92px; text-align: right; font-variant-numeric: tabular-nums; color: var(--muted, #93a0b5); }
.me-anim input[type="range"] { flex: 1; min-width: 0; height: 44px; margin: 0; accent-color: var(--accent, #ffb454); touch-action: pan-y; }
.me-anim-field { display: flex; flex-direction: column; gap: 3px; min-width: 0; }
.me-anim-field > span { color: var(--muted, #93a0b5); font-size: 12px; }
.me-anim select, .me-anim input[type="number"] { width: 100%; min-width: 0; padding: 0 10px; font-size: 16px; }
.me-anim-check { display: flex; align-items: center; gap: 10px; min-height: 44px; cursor: pointer; }
.me-anim-check input { width: 22px; height: 22px; accent-color: var(--accent, #ffb454); }
.me-anim [hidden] { display: none !important; }
`;

const LOOP_LABELS = [['repeat', 'Repeat'], ['once', 'Play once'], ['pingpong', 'Back and forth']];

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function button(label, onClick, className) {
  const node = element('button', className, label);
  node.type = 'button';
  node.addEventListener('click', onClick);
  return node;
}

function option(value, label) {
  const node = element('option', null, label);
  node.value = value;
  return node;
}

function field(label, control) {
  const node = element('label', 'me-anim-field');
  node.append(element('span', null, label), control);
  return node;
}

const describe = (clip) => ({
  name: clip.name,
  duration: Number.isFinite(clip.duration) ? Math.round(clip.duration * 1e6) / 1e6 : 0,
  tracks: clip.userData?.tracks ?? (Array.isArray(clip.tracks) ? clip.tracks.length : clip.tracks ?? 0),
});

export function mountPanel({ root, editor }) {
  const preview = createAnimationSystem();
  const models = new Map(); // entity id -> { object, animations }
  const unsubscribes = [];
  let entityId = null; // the entity the panel shows
  let clipName = null; // the clip picked for preview
  let previewObject = null; // model object the preview is attached to
  let inPlayMode = editor.isPlaying === true;
  let waiting = false; // model not ready yet
  let listKey = '';
  let shownTime = -1;
  let shownPlaying = false;

  // ----- DOM -----

  if (!document.getElementById(STYLE_ID)) {
    const style = element('style', null, CSS);
    style.id = STYLE_ID;
    document.head.append(style);
  }

  const panel = element('section', 'me-anim');
  panel.setAttribute('aria-label', 'Animation');
  const message = element('p');
  message.setAttribute('role', 'status');
  const body = element('div', 'me-anim');
  const list = element('ul', 'me-anim-clips');
  list.setAttribute('aria-label', 'Animations in this model');

  const playButton = button('Play preview', togglePlay);
  const stopButton = button('Stop', () => stopPreview());
  const transport = element('div', 'me-anim-row');
  transport.append(playButton, stopButton);

  const scrub = element('input');
  scrub.type = 'range';
  scrub.min = '0';
  scrub.step = '0.01';
  scrub.value = '0';
  scrub.setAttribute('aria-label', 'Preview time in seconds');
  scrub.addEventListener('input', onScrub);
  const timeText = element('span', 'me-anim-time');
  const timeline = element('div', 'me-anim-row');
  timeline.append(scrub, timeText);

  const defaultSelect = element('select');
  defaultSelect.addEventListener('change', () => save('defaultClip', defaultSelect.value === '' ? null : defaultSelect.value));
  const loopSelect = element('select');
  for (const [value, label] of LOOP_LABELS) loopSelect.append(option(value, label));
  loopSelect.addEventListener('change', () => save('loop', loopSelect.value));
  const speedInput = element('input');
  speedInput.type = 'number';
  speedInput.min = '0';
  speedInput.step = '0.1';
  speedInput.inputMode = 'decimal';
  speedInput.addEventListener('change', () => {
    const value = speedInput.value.trim() === '' ? NaN : Number(speedInput.value);
    if (Number.isFinite(value) && value >= 0) save('speed', value);
    else update();
  });
  const autoplay = element('input');
  autoplay.type = 'checkbox';
  autoplay.addEventListener('change', () => save('autoplay', autoplay.checked));
  const autoplayRow = element('label', 'me-anim-check');
  autoplayRow.append(autoplay, element('span', null, 'Start by itself when you press Play'));

  body.append(
    transport,
    timeline,
    list,
    field('Animation to start with', defaultSelect),
    field('When it reaches the end', loopSelect),
    field('Speed (1 is normal)', speedInput),
    autoplayRow,
  );
  panel.append(element('h3', null, 'Animation'), message, body);
  root.append(panel);

  // ----- what is selected -----

  function currentEntity() {
    const id = editor.selectedId;
    return id === null || id === undefined ? null : editor.scene?.get?.(id) ?? null;
  }

  const assetOf = (entity) => entity?.components?.mesh?.model ?? null;

  function modelFor(entity) {
    const model = entity ? models.get(entity.id) : null;
    return model && assetOf(entity) !== null ? model : null;
  }

  function clipsFor(entity) {
    const model = modelFor(entity);
    if (model) return model.animations.map(describe);
    return entity?.components?.animator?.clips ?? [];
  }

  function settingsFor(entity) {
    const animator = entity?.components?.animator;
    return {
      defaultClip: animator?.defaultClip ?? null,
      loop: animator?.loop ?? 'repeat',
      speed: animator?.speed ?? 1,
      autoplay: animator?.autoplay ?? true,
    };
  }

  // ----- saving -----

  function save(key, value) {
    const entity = currentEntity();
    if (!entity || inPlayMode) return;
    const animator = entity.components.animator;
    const clips = clipsFor(entity);
    const complete = animator && clips.every((clip) => animator.clips.some((saved) => saved.name === clip.name));
    let command;
    if (complete) {
      if (animator[key] === value) return;
      command = { type: 'entity.set', id: entity.id, path: `components.animator.${key}`, value };
    } else {
      // No animator yet, or its clip list does not match the file: write the whole component.
      const next = { ...settingsFor(entity), [key]: value, clips };
      if (next.defaultClip !== null && !clips.some((clip) => clip.name === next.defaultClip)) next.defaultClip = null;
      command = { type: 'entity.set', id: entity.id, path: 'components.animator', value: next };
    }
    try {
      editor.execute(command);
    } catch (error) {
      editor.setStatus?.(`Could not change the animation: ${String(error?.message ?? error).split('\n')[0]}`);
    }
    update();
  }

  // ----- preview -----

  /** Attaches the preview to the shown model. Returns false when there is nothing to play. */
  function attach() {
    if (inPlayMode || entityId === null) return false;
    const model = models.get(entityId);
    if (!model || model.animations.length === 0) return false;
    if (preview.has(entityId) && previewObject === model.object) return true;
    preview.add(entityId, model.object, model.animations, { autoplay: false });
    previewObject = model.object;
    return true;
  }

  function startClip() {
    const settings = settingsFor(currentEntity());
    return preview.play(entityId, clipName, { loop: settings.loop, speed: settings.speed });
  }

  function isRunning() {
    if (entityId === null) return false;
    const state = preview.state(entityId);
    return Boolean(state && state.clip !== null && !state.paused && !state.finished);
  }

  function togglePlay() {
    if (!attach()) return;
    if (isRunning()) {
      preview.pause(entityId, true);
    } else {
      startClip(); // resumes a paused clip, restarts a finished one
      preview.pause(entityId, false);
    }
    refreshTransport();
    editor.viewport?.requestRender?.();
  }

  function pickClip(name) {
    clipName = name;
    if (attach()) {
      startClip();
      preview.seek(entityId, 0);
      preview.pause(entityId, false);
      editor.viewport?.requestRender?.();
    }
    refreshPressed();
    refreshTransport();
  }

  function onScrub() {
    if (!attach()) return;
    if (preview.state(entityId)?.clip !== clipName) startClip();
    preview.pause(entityId, true);
    preview.seek(entityId, Number(scrub.value));
    refreshTransport(true);
    editor.viewport?.requestRender?.();
  }

  /** Puts the model back in its rest pose. */
  function stopPreview() {
    if (entityId !== null && preview.remove(entityId)) editor.viewport?.requestRender?.();
    previewObject = null;
    refreshTransport();
  }

  function frame(dt) {
    if (waiting && entityId !== null) {
      const assetId = assetOf(currentEntity());
      if (assetId !== null && editor.loader?.errorFor?.('models', assetId)) update();
    }
    if (inPlayMode || previewObject === null || entityId === null) return;
    preview.update(dt);
    const running = preview.isPlaying(entityId);
    if (running) editor.viewport?.requestRender?.();
    const time = preview.time(entityId);
    if (Math.round(time * 100) !== shownTime || running !== shownPlaying) {
      // Only touch the DOM when what it shows would change.
      editor.viewport?.requestRender?.();
      refreshTransport();
    }
  }

  // ----- refreshing -----

  function refreshTransport(fromScrub = false) {
    const state = entityId === null ? null : preview.state(entityId);
    const running = isRunning();
    const entity = currentEntity();
    const clip = clipsFor(entity).find((item) => item.name === clipName);
    const duration = clip?.duration ?? 0;
    const time = state && state.clip === clipName ? state.time : 0;
    shownTime = Math.round(time * 100);
    shownPlaying = entityId !== null && preview.isPlaying(entityId);
    playButton.textContent = running ? 'Pause' : 'Play preview';
    const ready = Boolean(modelFor(entity)) && !inPlayMode;
    playButton.disabled = !ready;
    stopButton.disabled = !state;
    scrub.disabled = !ready || duration <= 0;
    scrub.max = String(duration);
    if (!fromScrub) scrub.value = String(time);
    timeText.textContent = `${time.toFixed(2)} / ${duration.toFixed(2)} s`;
  }

  function refreshPressed() {
    for (const item of list.children) {
      const node = item.firstChild;
      node.setAttribute('aria-pressed', String(node.dataset.clip === clipName));
    }
  }

  function refreshList(clips, defaultClip) {
    const key = JSON.stringify([clips.map((clip) => [clip.name, clip.duration]), defaultClip]);
    if (key === listKey) return;
    listKey = key;
    list.textContent = '';
    defaultSelect.textContent = '';
    defaultSelect.append(option('', 'None'));
    for (const clip of clips) {
      const node = button('', () => pickClip(clip.name), 'me-anim-clip');
      node.dataset.clip = clip.name;
      const starts = clip.name === defaultClip ? 'starts first · ' : '';
      node.append(element('span', 'me-anim-name', clip.name), element('span', 'me-anim-meta', `${starts}${clip.duration.toFixed(2)} s`));
      const item = element('li');
      item.append(node);
      list.append(item);
      defaultSelect.append(option(clip.name, clip.name));
    }
  }

  function showMessage(text, isError = false) {
    message.textContent = text;
    message.className = isError ? 'me-anim-error' : '';
    message.hidden = text === '';
  }

  function update() {
    const entity = currentEntity();
    const id = entity?.id ?? null;
    if (id !== entityId) {
      stopPreview();
      entityId = id;
      clipName = null;
    }

    const assetId = assetOf(entity);
    const model = modelFor(entity);
    const clips = clipsFor(entity);
    const failure = assetId === null || model ? null : editor.loader?.errorFor?.('models', assetId) ?? null;
    waiting = assetId !== null && !model && !failure;

    // The model was removed, swapped or rebuilt: the old pose target is gone.
    if (previewObject !== null && previewObject !== model?.object) stopPreview();

    // Only imported models have anything to show here.
    root.hidden = assetId === null;
    if (assetId === null) return;

    if (failure) showMessage(String(failure.message ?? failure), true);
    else if (inPlayMode) showMessage('Press Stop to preview or change animations.');
    else if (model && clips.length === 0) showMessage('This model has no animations.');
    else if (!model) showMessage('Loading the model…');
    else showMessage('');

    body.hidden = clips.length === 0 || Boolean(failure);
    if (body.hidden) return;

    const settings = settingsFor(entity);
    refreshList(clips, settings.defaultClip);
    if (!clips.some((clip) => clip.name === clipName)) clipName = settings.defaultClip ?? clips[0].name;
    refreshPressed();

    defaultSelect.value = settings.defaultClip ?? '';
    loopSelect.value = settings.loop;
    if (document.activeElement !== speedInput) speedInput.value = String(settings.speed);
    autoplay.checked = settings.autoplay;
    for (const control of [defaultSelect, loopSelect, speedInput, autoplay]) control.disabled = inPlayMode;
    for (const item of list.children) item.firstChild.disabled = inPlayMode;

    // Loop and speed changes apply to a running preview at once.
    const state = preview.state(id);
    if (state?.clip && !state.finished && (state.loop !== settings.loop || state.speed !== settings.speed)) {
      preview.play(id, state.clip, { loop: settings.loop, speed: settings.speed });
      if (state.paused) preview.pause(id, true);
    }
    refreshTransport();
  }

  // ----- wiring -----

  function listen(event, fn) {
    const off = editor.on?.(event, fn);
    if (typeof off === 'function') unsubscribes.push(off);
  }

  listen('change', update);
  listen('select', update);
  listen('play', () => {
    // Before the player poses the models: rest pose first.
    stopPreview();
    inPlayMode = true;
    update();
  });
  listen('stop', () => {
    inPlayMode = false;
    update();
  });

  const offModel = editor.sceneView?.onModelReady?.(({ id, object, animations }) => {
    models.set(id, { object, animations: animations ?? [] });
    if (id === entityId || id === editor.selectedId) update();
  });
  if (typeof offModel === 'function') unsubscribes.push(offModel);
  const offFrame = editor.viewport?.addFrameCallback?.(frame);
  if (typeof offFrame === 'function') unsubscribes.push(offFrame);

  update();

  return {
    update,
    dispose() {
      for (const off of unsubscribes.splice(0)) off();
      preview.dispose();
      previewObject = null;
      models.clear();
      panel.remove();
      root.hidden = false;
    },
  };
}
