// Times each frame of Play, split into scripts, physics, animation, drawing and the rest.
// Nothing here runs unless recording is on: attach() puts timing wrappers around the running game's
// own functions and detach() takes them off. An exported page carries it only with --profiler.
//
//   const profiler = createProfiler();
//   player.setProfiler(profiler);   // the player attaches it again after Stop/Play and game.loadScene
//   profiler.report();              // docs/CORE_API.md section 12e
//   player.setProfiler(null);

import { PROFILE_PARTS, buildProfileReport, describeBrowser } from '../core/profile-report.js';
import { deviceStore } from './quality.js';

const [SCRIPTS, PHYSICS, ANIMATION, DRAWING, OTHER] = PROFILE_PARTS.keys();
const KEPT = 3600; // frames: one minute at 60 a second
const DEPTH = 64;
export const SLOW_MS = 100; // a frame longer than this is listed with the time it happened
export const SLOW_KEPT = 40; // only the longest ones stay, so the report stays small
const PRESS_MS = 2000; // a press this close to a slow frame is listed with it
const PRESS_KEPT = 16; // presses remembered; the slots are made once and reused
const NEAR_M = 5; // objects this close to the character are listed on a slow frame
const NEAR_KEPT = 6;

const PICK_KEY = 'mini-engine.browser';
export const BROWSER_PICKS = ['Vivaldi', 'Safari', 'Chrome', 'Other'];
const PROBLEMS_KEPT = 10;
let choice = null; // { pick, other }: kept here too, for a page that may not store anything

function readChoice() {
  if (choice) return choice;
  try {
    const stored = JSON.parse(deviceStore.getItem(PICK_KEY));
    if (BROWSER_PICKS.includes(stored?.pick)) return { pick: stored.pick, other: String(stored.other ?? '').slice(0, 40) };
  } catch { /* nothing stored, or storage is off */ }
  return { pick: '', other: '' };
}

/** What the person said the browser is, or null. */
export function pickedBrowser() {
  const { pick, other } = readChoice();
  return pick === 'Other' ? other.trim() || 'Other' : pick || null;
}

/** The optional "Browser" list beside a save button, with a text box for "Other". Remembered on the device. */
export function browserPick(doc = document) {
  const box = doc.createElement('span');
  const list = doc.createElement('select');
  const other = doc.createElement('input');
  const style = 'min-height:44px;margin:4px 4px 0 0;font:16px system-ui,sans-serif;'; // under 16px some phones zoom in
  list.setAttribute('aria-label', 'Browser (optional)');
  list.style.cssText = style;
  for (const name of ['', ...BROWSER_PICKS]) {
    const option = doc.createElement('option');
    option.value = name;
    option.textContent = name || 'Browser (optional)';
    list.append(option);
  }
  other.type = 'text';
  other.maxLength = 40;
  other.placeholder = 'Browser name';
  other.setAttribute('aria-label', 'Browser name');
  other.style.cssText = `${style}width:10em;`;
  ({ pick: list.value, other: other.value } = readChoice());
  other.hidden = list.value !== 'Other';
  const keep = () => {
    other.hidden = list.value !== 'Other';
    choice = { pick: list.value, other: other.value };
    try {
      deviceStore.setItem(PICK_KEY, JSON.stringify(choice));
    } catch { /* storage is off: the pick holds until the page closes */ }
  };
  list.addEventListener('change', () => {
    keep();
    // A list that keeps the keyboard picks by first letter, so the next game key would change it.
    if (list.value !== 'Other') list.blur();
  });
  // The same when it was opened and left alone: letters never choose here.
  list.addEventListener('keydown', (event) => {
    if (event.key.length === 1 && event.key !== ' ' && !event.ctrlKey && !event.metaKey && !event.altKey) event.preventDefault();
  });
  other.addEventListener('input', keep);
  // Typing a name must not steer the game.
  for (const type of ['keydown', 'keyup']) other.addEventListener(type, (event) => event.stopPropagation());
  box.append(list, other);
  return box;
}

/** What this browser can do; a game part that is missing shows in the saved file. */
function features() {
  if (!globalThis.document) return null;
  let webgl2 = false;
  try {
    const gl = document.createElement('canvas').getContext('webgl2');
    webgl2 = Boolean(gl);
    gl?.getExtension('WEBGL_lose_context')?.loseContext();
  } catch { /* stays false */ }
  return {
    webgl2,
    worker: typeof globalThis.Worker === 'function',
    sound: typeof (globalThis.AudioContext ?? globalThis.webkitAudioContext) === 'function',
  };
}

/** The browser and the device. Nothing here says who the person is. */
function deviceNow() {
  const nav = globalThis.navigator;
  const touchPoints = nav?.maxTouchPoints ?? 0;
  const { browser, os, type } = describeBrowser({ userAgent: nav?.userAgent, touchPoints, brands: nav?.userAgentData?.brands });
  return {
    userAgent: nav?.userAgent ?? null,
    browser,
    device: {
      type,
      os,
      screenWidth: globalThis.screen?.width ?? null,
      screenHeight: globalThis.screen?.height ?? null,
      touchPoints,
      cores: nav?.hardwareConcurrency ?? null,
      memoryGB: nav?.deviceMemory ?? null,
    },
    pixelRatio: globalThis.devicePixelRatio ?? null,
    features: features(),
  };
}

const round = (value, places) => {
  const factor = 10 ** places;
  return Math.round(value * factor) / factor;
};

/**
 * @param {object} [options]
 * @param {() => number} [options.clock] milliseconds
 * @param {boolean} [options.browser] false without a browser: frame intervals and drawing mean nothing
 */
export function createProfiler({ clock = () => performance.now(), browser = true } = {}) {
  // All made once: a recorded frame makes nothing new.
  const rings = PROFILE_PARTS.map(() => new Float64Array(KEPT));
  const intervalRing = new Float64Array(KEPT);
  const current = new Float64Array(PROFILE_PARTS.length);
  const stack = new Uint8Array(DEPTH);
  const scripts = new Map(); // object id -> { id, name, total, worst }
  const animations = new Map();
  let frames = 0;
  let depth = 0;
  let since = 0; // clock at the last change of part
  let last = null; // clock at the previous frame
  let primed = false; // false until the first frame: start-up calls are not a frame
  let target = null;
  let undo = [];
  let drawn = null;
  let where = browser ? deviceNow() : { runtime: 'node', browser: { detected: 'No browser (Node)', version: globalThis.process?.versions?.node ?? null, engine: null, picked: null } };
  const problems = [];
  // The timeline: when the long freezes happened. Times are the clock's, so in a page: since page start.
  const marks = {};
  const slow = [];
  let slowTotal = 0;
  let waiting = null; // while watchLoading() runs: when it last saw the screen
  let hidden = false; // the page was put away during this frame
  let info = null; // three.js renderer.info
  let shaders = 0;
  let textures = 0;
  // Since the last frame: how often the picture was asked to be drawn, and how often its size changed.
  // A reflection picture is six drawings, so a frame with many is visible here without a new shader.
  let renders = 0;
  let resizes = 0;
  // The presses, the oldest overwritten first: a tap on an object or the floor, a hotspot, a key or the
  // on-screen button. Each slot is made once; a press only changes it.
  const pressSlots = Array.from({ length: PRESS_KEPT }, () => ({ atMs: 0, kind: '', name: null }));
  let pressTotal = 0;
  let inHotspot = 0; // a hotspot press also goes through runner.click: it is listed once

  /** Keeps the first time something happened. */
  function mark(name) {
    marks[name] ??= clock();
  }

  function keepSlow(entry) {
    if (hidden) entry.hidden = true;
    slowTotal += 1;
    if (slow.length < SLOW_KEPT) { slow.push(entry); return; }
    let least = 0;
    for (let i = 1; i < slow.length; i++) if (slow[i].frameMs < slow[least].frameMs) least = i;
    if (entry.frameMs > slow[least].frameMs) slow[least] = entry;
  }

  /** The screen was drawn again, or the part timers took over: was the wait long? */
  function loadingStep(now) {
    if (now - waiting > SLOW_MS) keepSlow({ atMs: waiting, frameMs: now - waiting, beforeTimers: true });
    hidden = false;
    waiting = now;
  }

  /** Lists long freezes while the game loads, before any part can be timed. Ends at the first timed frame. */
  function watchLoading(nextFrame) {
    mark('recorderStart');
    waiting = clock();
    const step = () => {
      if (waiting === null) return;
      loadingStep(clock());
      nextFrame(step);
    };
    nextFrame(step);
  }

  // Time is charged to the innermost part only, so nothing is counted twice.
  function enter(part) {
    const now = clock();
    if (depth > 0 && depth <= DEPTH) current[stack[depth - 1]] += now - since;
    if (depth < DEPTH) stack[depth] = part;
    depth += 1;
    since = now;
  }

  function leave() {
    if (depth === 0) return; // detached in the middle of a call
    const now = clock();
    depth -= 1;
    if (depth < DEPTH) current[stack[depth]] += now - since;
    since = now;
  }

  /** Puts `make(original)` in the place of object[name], and remembers how to take it off. */
  function replace(object, name, make) {
    const original = object?.[name];
    if (typeof original !== 'function') return;
    const own = Object.hasOwn(object, name);
    const state = { live: true };
    const wrapped = make(original, state);
    object[name] = wrapped;
    undo.push(() => {
      state.live = false; // someone may have kept a reference: it now only passes the call on
      if (object[name] !== wrapped) return;
      if (own) object[name] = original;
      else delete object[name];
    });
  }

  function time(object, names, part) {
    for (const name of names) {
      replace(object, name, (original, state) => function timed(a, b, c, d) {
        if (!state.live) return original.call(this, a, b, c, d);
        enter(part);
        try {
          return original.call(this, a, b, c, d);
        } finally {
          leave();
        }
      });
    }
  }

  function add(stat, ms) {
    stat.total += ms;
    if (ms > stat.worst) stat.worst = ms;
  }

  /** One press: no new object is made, so a press costs the same in every frame. */
  function notePress(kind, name) {
    const slot = pressSlots[pressTotal % PRESS_KEPT];
    slot.atMs = clock();
    slot.kind = kind;
    slot.name = name;
    pressTotal += 1;
  }

  /** The presses from `from` to `now`, oldest first. Only called for a slow frame. */
  function recentPresses(from, now) {
    const out = [];
    for (let i = Math.max(0, pressTotal - PRESS_KEPT); i < pressTotal; i++) {
      const slot = pressSlots[i % PRESS_KEPT];
      if (slot.atMs >= from && slot.atMs <= now) out.push({ atMs: Math.round(slot.atMs), kind: slot.kind, name: slot.name });
    }
    return out;
  }

  /**
   * What the game was like at a slow frame: the quality, the pixel look, the open panel, where the
   * character is and the objects near it. Read when the frame ends (the state is the end-of-frame one).
   * Only called for a slow frame, so it may allocate. Its readers are the same the headless report uses.
   */
  function readContext() {
    const out = {
      quality: target.quality?.() ?? null,
      pixelLook: target.retroLook?.() ?? null,
      panel: target.panel?.() ?? null,
    };
    const who = target.character?.();
    if (who) {
      const { position: p } = who;
      out.character = { source: who.source, x: round(p.x, 2), y: round(p.y, 2), z: round(p.z, 2), yaw: round(who.yaw, 2) };
      const near = [];
      for (const item of target.inspect?.() ?? []) {
        const [x, y, z] = item.position;
        const m = Math.hypot(x - p.x, y - p.y, z - p.z);
        if (m <= NEAR_M) near.push({ id: item.id, name: item.name, m: round(m, 1) });
      }
      near.sort((a, b) => a.m - b.m);
      out.near = near.slice(0, NEAR_KEPT);
    }
    return out;
  }

  function scriptTimes(runner) {
    replace(runner, 'run', (original, state) => function timed(instance, fn, a, b) {
      if (!state.live || !primed) return original.call(this, instance, fn, a, b);
      const start = clock();
      try {
        return original.call(this, instance, fn, a, b);
      } finally {
        const { record } = instance;
        let stat = scripts.get(record.id);
        if (!stat) scripts.set(record.id, stat = { id: record.id, name: record.data.name ?? record.id, total: 0, worst: 0 });
        add(stat, clock() - start);
      }
    });
  }

  // Each animated object has its own mixer; three.js gives them all one update().
  function animationTimes(prototype, world) {
    const byRoot = new WeakMap();
    function entry(root) {
      let node = root;
      while (node && node.userData?.entityId === undefined) node = node.parent;
      const id = node?.userData.entityId ?? root.name;
      let stat = animations.get(id);
      if (!stat) animations.set(id, stat = { id, name: world?.records.get(id)?.data.name ?? root.name ?? String(id), total: 0, worst: 0 });
      byRoot.set(root, stat);
      return stat;
    }
    replace(prototype, 'update', (original, state) => function timed(dt) {
      if (!state.live || !primed) return original.call(this, dt);
      const start = clock();
      try {
        return original.call(this, dt);
      } finally {
        const root = this.getRoot();
        add(byRoot.get(root) ?? entry(root), clock() - start);
      }
    });
  }

  function place({ viewport, canvas, quality }) {
    const out = {
      ...where,
      width: canvas?.clientWidth || null,
      height: canvas?.clientHeight || null,
      quality: quality?.() ?? null,
      renderer: null,
      software: null,
    };
    const gl = viewport?.renderer?.getContext?.();
    if (gl) {
      const info = gl.getExtension('WEBGL_debug_renderer_info');
      out.renderer = String(gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER));
      out.software = /swiftshader|llvmpipe|softpipe|software/i.test(out.renderer);
    }
    return out;
  }

  /** The drawn objects and their size. Read once, when asked: not part of any frame. */
  function sizes(view) {
    if (!view?.records) return null;
    const list = [];
    for (const record of view.records.values()) {
      if (record.shown === false) continue;
      let drawCalls = 0;
      let triangles = 0;
      let joined = false;
      for (const part of record.parts) {
        const { mesh } = part;
        const { geometry } = mesh;
        if (part.drawn === false || !geometry) continue;
        const points = geometry.index?.count ?? geometry.attributes?.position?.count ?? 0;
        drawCalls += Array.isArray(mesh.material) ? Math.max(1, geometry.groups.length) : 1;
        triangles += Math.floor(points / 3) * (mesh.isInstancedMesh ? mesh.count : 1);
        if (part.batch || part.merge) joined = true;
      }
      if (drawCalls > 0) list.push({ id: record.id, name: record.name ?? record.id, drawCalls, triangles, joined });
    }
    return list;
  }

  /** One frame ends and the next begins. */
  function tick() {
    if (!target) return;
    const now = clock();
    if (waiting !== null) {
      loadingStep(now);
      waiting = null;
    }
    // Two counters of three.js: they grow in the frame that first builds a shader or sends a texture.
    const builtShaders = (info?.programs?.length ?? 0) - shaders;
    const sentTextures = (info?.memory?.textures ?? 0) - textures;
    shaders += builtShaders;
    textures += sentTextures;
    if (target.paused?.()) {
      last = null;
      hidden = false;
      current.fill(0);
      renders = resizes = 0;
      return;
    }
    if (last !== null) {
      if (now - last > SLOW_MS) {
        const entry = { atMs: last, frameMs: now - last, parts: Array.from(current) };
        if (builtShaders > 0) entry.newShaders = builtShaders;
        if (sentTextures > 0) entry.newTextures = sentTextures;
        if (renders > 0) entry.renders = renders;
        if (resizes > 0) entry.resizes = resizes;
        const presses = recentPresses(last - PRESS_MS, now);
        if (presses.length > 0) entry.presses = presses;
        try {
          entry.context = readContext();
        } catch {
          entry.context = { unreadable: true }; // the profiler must never stop the game
        }
        keepSlow(entry);
      }
      hidden = false;
      const at = frames % KEPT;
      for (let i = 0; i < rings.length; i++) rings[i][at] = current[i];
      intervalRing[at] = now - last;
      frames += 1;
    }
    primed = true;
    last = now;
    current.fill(0);
    renders = resizes = 0;
  }

  /** Counts, without timing, what the picture is asked to do: each draw, and each change of its size. */
  function counted(renderer) {
    replace(renderer, 'render', (original, state) => function countedRender(a, b, c, d) {
      if (!state.live) return original.call(this, a, b, c, d);
      renders += 1;
      return original.call(this, a, b, c, d);
    });
    replace(renderer, 'setSize', (original, state) => function countedSize(a, b, c) {
      if (state.live) resizes += 1;
      return original.call(this, a, b, c);
    });
  }

  function detach() {
    if (!target) return;
    drawn = sizes(target.sceneView) ?? drawn;
    for (let i = undo.length - 1; i >= 0; i--) undo[i]();
    undo = [];
    target = null;
    depth = 0;
    last = null;
    primed = false;
    current.fill(0);
  }

  /** Called by the player with the parts of the game that is running. */
  function attach(game) {
    detach();
    target = game;
    const { runner, world, physics, animation, moods, walk, viewport } = game;
    time(runner, ['startNew', 'update', 'deliver', 'callRecord', 'click', 'runTimers', 'attachAll'], SCRIPTS);
    scriptTimes(runner);
    time(world, ['flushPhysics', 'readPhysics'], PHYSICS);
    time(physics, ['step', 'drainEvents'], PHYSICS);
    time(animation, ['update'], ANIMATION);
    animationTimes(game.AnimationMixer?.prototype, world);
    time(viewport?.renderer, ['render'], DRAWING);
    counted(viewport?.renderer);
    replace(runner, 'click', (original, state) => function notedClick(record, hit) {
      if (state.live && record && inHotspot === 0) notePress('tap', record.data?.name ?? record.id ?? null);
      return original.call(this, record, hit);
    });
    if (game.panels) {
      replace(game.panels, 'activateHotspot', (original, state) => function notedHotspot(id, press) {
        if (!state.live) return original.call(this, id, press);
        const label = game.panels.state?.hotspots?.find((item) => item.id === id)?.label;
        notePress('hotspot', label ?? id ?? null);
        inHotspot += 1;
        try {
          return original.call(this, id, press);
        } finally {
          inHotspot -= 1;
        }
      });
    }
    if (typeof game.input?.setPressListener === 'function') {
      game.input.setPressListener((code) => notePress(code === 'on-screen-button' ? 'button' : 'key', code));
      undo.push(() => game.input.setPressListener(null));
    }
    renders = resizes = 0;
    pressTotal = 0;
    inHotspot = 0;
    time(world, ['updateTweens', 'flushDestroyed', 'flushView', 'updateSounds'], OTHER);
    time(moods, ['update'], OTHER);
    time(walk, ['update'], OTHER);
    if (browser) where = place(game);
    mark('partTimersStart');
    info = viewport?.renderer?.info ?? null;
    shaders = info?.programs?.length ?? 0;
    textures = info?.memory?.textures ?? 0;
    const off = viewport?.addFrameCallback?.(tick);
    if (off) undo.push(off);
  }

  /** Forgets what was recorded and goes on recording, for example after a warm-up. */
  function reset() {
    frames = 0;
    last = null;
    scripts.clear();
    slow.length = 0;
    slowTotal = 0;
    // The mixers keep their entries, so only the numbers are cleared.
    for (const stat of animations.values()) stat.total = stat.worst = 0;
    current.fill(0);
  }

  function report(options) {
    const kept = Math.min(frames, KEPT);
    const unmeasured = browser ? {} : {
      drawing: 'nothing is drawn without a browser',
      animation: 'models are not loaded without a browser',
    };
    return buildProfileReport({
      frames,
      parts: rings.map((ring) => ring.subarray(0, kept)),
      intervals: browser ? intervalRing.subarray(0, kept) : null,
      unmeasured,
      scripts: [...scripts.values()],
      animations: [...animations.values()].filter((stat) => stat.total > 0),
      drawn: browser ? (target ? sizes(target.sceneView) : drawn) : null,
      where: browser ? { ...where, browser: { ...where.browser, picked: pickedBrowser() } } : where,
      problems,
      timeline: browser ? { marks, overMs: SLOW_MS, total: slowTotal, frames: slow } : null,
    }, options);
  }

  /** Keeps what went wrong, for the file. Addresses are taken out: they can hold a person's name. */
  function noteProblem(value) {
    const text = String(value?.message ?? value).replace(/\b(?:file|blob|https?|data):[^\s"')]+/g, '(address)').slice(0, 200);
    if (problems.length < PROBLEMS_KEPT && !problems.includes(text)) problems.push(text);
  }

  return {
    attach, detach, reset, report, mark, watchLoading, noteProblem,
    /** The page was hidden: the frame that holds that time says so. */
    noteHidden() { hidden = true; },
    get recording() { return target !== null; }, get frames() { return frames; },
  };
}

const BUTTON_STYLE = 'min-height:44px;margin:4px 4px 0 0;padding:0 14px;border:1px solid #9fb3d9;border-radius:6px;background:#0b0e14;color:#e8eefc;font:14px system-ui,sans-serif;';

/** Puts the text on the clipboard; false when the browser does not allow it. */
async function copyText(text, box) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch { /* try the older way */ }
  box.value = text;
  box.hidden = false;
  box.focus();
  box.select();
  let copied = false;
  try {
    copied = document.execCommand('copy');
  } catch { /* the text stays selected, to copy by hand */ }
  box.hidden = copied;
  return copied;
}

/**
 * For an exported page made with --profiler: records from the start and adds "Save timings" and "Copy
 * timings" buttons, which is how a real device is measured. It runs before the game, so the buttons and
 * the file are there even when the game cannot start. Gives the function the page calls with its player.
 */
export function startInPage() {
  const profiler = createProfiler();
  profiler.watchLoading((fn) => requestAnimationFrame(fn));
  window.addEventListener('error', (event) => profiler.noteProblem(event.error ?? event.message));
  window.addEventListener('unhandledrejection', (event) => profiler.noteProblem(event.reason));
  const log = console.error;
  console.error = (...args) => {
    profiler.noteProblem(args.map((arg) => arg?.message ?? arg).join(' '));
    log.apply(console, args);
  };
  document.addEventListener('visibilitychange', () => { if (document.hidden) profiler.noteHidden(); });

  const panel = document.createElement('div');
  panel.style.cssText = 'position:absolute;left:8px;top:4px;z-index:20;max-width:calc(100% - 16px);font:14px system-ui,sans-serif;color:#e8eefc;text-shadow:0 0 3px #000,0 0 3px #000;';
  const button = (label, press) => {
    const element = document.createElement('button');
    element.type = 'button';
    element.textContent = label;
    element.style.cssText = BUTTON_STYLE;
    element.addEventListener('click', press);
    panel.append(element);
  };
  const note = document.createElement('div');
  note.setAttribute('role', 'status');
  note.textContent = 'Play for a minute, then press Save timings and send the file back.';
  const box = document.createElement('textarea');
  box.hidden = true;
  box.readOnly = true;
  box.setAttribute('aria-label', 'Timings text');
  box.style.cssText = 'box-sizing:border-box;width:100%;height:6em;font:16px monospace;';
  const text = () => `${JSON.stringify(profiler.report(), null, 2)}\n`;
  button('Save timings', () => {
    const link = document.createElement('a');
    link.href = URL.createObjectURL(new Blob([text()], { type: 'application/json' }));
    link.download = 'mini-engine-timings.json';
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
    note.textContent = 'Send back the file mini-engine-timings.json. No file? Press Copy timings and paste it into a message.';
  });
  button('Copy timings', async () => {
    note.textContent = await copyText(text(), box)
      ? 'Copied. Paste it into a message and send it back.'
      : 'Copy the selected text below and send it back.';
  });
  panel.append(browserPick(), note, box);
  (document.getElementById('mini-engine-root') ?? document.body).append(panel);
  // The first tap or key of the player. An exported game has no Play button: it starts by itself.
  const input = (event) => {
    if (panel.contains(event.target)) return;
    profiler.mark('firstInput');
    if (box.hidden) note.textContent = '';
    window.removeEventListener('pointerdown', input, true);
    window.removeEventListener('keydown', input, true);
  };
  window.addEventListener('pointerdown', input, true);
  window.addEventListener('keydown', input, true);
  return (player) => {
    player.setProfiler(profiler);
    return profiler;
  };
}
