// Ink story runner and tag bridge for Mini Engine.
// Wraps vendored inkjs Story, manages beats/choices/variables, and dispatches Ink tags.

import { Story } from '../../vendor/inkjs/ink.mjs';

const SCENE_ID = /^[a-z0-9_-]+$/;

// "bell.png" or "door_creak.wav" -> the scene asset id ("bell", "door_creak"), as the converter names its files.
function assetIdOf(file) {
  return String(file).trim().replace(/\.[a-z0-9]+$/i, '');
}

/**
 * Parse a single Ink tag string into { key, value, raw }.
 * Supports `key:value` (trimmed) and bare flags like `pause` / `resume`.
 * @param {string} raw
 */
export function parseStoryTag(raw) {
  const trimmed = String(raw ?? '').trim();
  const colon = trimmed.indexOf(':');
  if (colon === -1) return { key: trimmed.toLowerCase(), value: '', raw: trimmed };
  return {
    key: trimmed.slice(0, colon).trim().toLowerCase(),
    value: trimmed.slice(colon + 1).trim(),
    raw: trimmed,
  };
}

/**
 * Create a story runner around compiled Ink JSON.
 * @param {object} options
 * @param {string|object} options.compiledJson Compiled Ink JSON string or object
 * @param {object} [options.config] Scene `story` config ({ startKnot, autoStart, hud, characters })
 * @param {object} [options.hooks] Runtime hooks ({ setMood, playSound, loadScene, setCamera, pauseGame, isPaused, clipsHeld })
 * @param {(msg: string) => void} [options.onWarn]
 */
export function createStoryRunner({ compiledJson, config = {}, hooks = {}, onWarn = () => {} }) {
  const ink = new Story(typeof compiledJson === 'string' ? compiledJson : JSON.stringify(compiledJson));
  const characters = config.characters ?? {};
  const listeners = new Map();
  const onceTriggered = new Set();

  let active = false;
  let pausedByStory = false;
  let lines = [];
  let tags = [];
  let speaker = null;
  let speakerValue = null; // the #speaker value as written in the story ("mira"), for telling speakers apart
  let image = null;
  let choices = [];
  // One Ink passage is read whole before any of it is shown (so a scene switch sees every sound in it). It is
  // shown one speaker at a time: `held` keeps the lines that wait for a Next step, and `passageSwitching` says
  // whether the passage switches scene.
  let held = null;
  let passageSwitching = false;
  // #audio voice clips: one plays at a time. The next starts when the current clip's length is over
  // (its decoded duration, from hooks.clipSeconds). Unknown length: clipGapMs. clipRun changes on every drop,
  // so a late duration or timer from an old queue does nothing.
  let clips = [];
  let clipBusy = false;
  let clipTimer = null;
  let clipRun = 0;
  const clipGapMs = config.audioGapMs ?? 2500;

  // While the story has the game paused, the queue is held: no new clip starts and the timer waits.
  function pumpClips() {
    if (clipBusy || clips.length === 0) return;
    if (hooks.clipsHeld?.()) {
      if (!clipTimer) clipTimer = setTimeout(() => { clipTimer = null; pumpClips(); }, 100);
      return;
    }
    const clip = clips.shift();
    if (hooks.playSound?.(clip.id, clip.target) === false) return pumpClips();
    clipBusy = true;
    const run = clipRun;
    Promise.resolve(hooks.clipSeconds?.(clip.id)).then((seconds) => {
      if (run !== clipRun) return;
      const ms = typeof seconds === 'number' && seconds > 0 ? seconds * 1000 + 50 : clipGapMs;
      // Counts down only the unpaused time, so a pause does not eat into the clip's length.
      let left = ms;
      let last = Date.now();
      const tick = () => {
        if (run !== clipRun) return;
        const now = Date.now();
        if (!hooks.clipsHeld?.()) left -= now - last;
        last = now;
        if (left <= 0) {
          clipTimer = null;
          clipBusy = false;
          pumpClips();
          return;
        }
        clipTimer = setTimeout(tick, Math.min(100, left));
      };
      tick();
    });
  }

  // Drops the queue and stops the voice that is playing. Runs on every new passage (start, goTo, choose, continue) and on stop.
  function dropClips() {
    clipRun += 1;
    clearTimeout(clipTimer);
    clipTimer = null;
    clips = [];
    if (clipBusy) hooks.stopSound?.();
    clipBusy = false;
  }

  function on(event, fn) {
    let set = listeners.get(event);
    if (!set) listeners.set(event, set = new Set());
    set.add(fn);
    return () => set.delete(fn);
  }

  function emit(event, data) {
    for (const fn of listeners.get(event) ?? []) {
      try {
        fn(data);
      } catch (error) {
        onWarn(`Story listener error (${event}): ${error?.message ?? error}`);
      }
    }
  }

  function resolveSpeaker(value) {
    if (!value || value.toLowerCase() === 'none') return null;
    const def = Object.hasOwn(characters, value) ? characters[value] : null;
    if (def) {
      return {
        id: value,
        name: def.name ?? value,
        color: def.color ?? null,
        portrait: def.portrait ?? null,
        entityId: def.entityId ?? null,
      };
    }
    return { id: null, name: value, color: null, portrait: null, entityId: null };
  }

  // Pen to Ink puts the name in front of each spoken line ("MIRA (V.O.): text") and the HUD header shows it too.
  function stripSpeakerName(text) {
    if (!speaker) return text;
    for (const name of [speaker.name, speaker.id]) {
      if (!name) continue;
      const found = new RegExp(`^${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?: \\([^)]*\\))?:\\s*`, 'i').exec(text);
      if (found) return text.slice(found[0].length);
    }
    return text;
  }

  // The speaker tag value of one line's tags, or undefined when the line has none.
  function speakerTagOf(rawTags) {
    for (const raw of rawTags) {
      const parsed = parseStoryTag(raw);
      if (parsed.key === 'speaker') return parsed.value;
    }
    return undefined;
  }

  // `switching` is set for the whole passage: sound effects wait in the voice queue, so they play in the new scene.
  function applyTags(rawTags, switching) {
    for (const raw of rawTags) {
      const parsed = parseStoryTag(raw);
      if (!parsed.key) continue;
      tags.push(parsed.raw);
      switch (parsed.key) {
        case 'speaker':
          speakerValue = parsed.value;
          speaker = resolveSpeaker(parsed.value);
          break;
        case 'mood':
          hooks.setMood?.(parsed.value || null);
          break;
        case 'sound':
          if (!parsed.value) break;
          if (switching) clips.push({ id: parsed.value, target: speaker?.entityId ?? null });
          else hooks.playSound?.(parsed.value, speaker?.entityId ?? null);
          break;
        case 'scene':
          // Pen to Ink writes the screenplay heading ("INT. HALL - NIGHT") here; only a slug id (e.g. "street") loads a scene.
          if (SCENE_ID.test(parsed.value)) hooks.loadScene?.(parsed.value);
          break;
        case 'image':
          image = assetIdOf(parsed.value);
          break;
        case 'audio':
          // Voice clips play one after another, not on top of each other (see pumpClips).
          if (parsed.value) clips.push({ id: assetIdOf(parsed.value), target: speaker?.entityId ?? null });
          break;
        case 'camera':
          if (parsed.value) hooks.setCamera?.(parsed.value);
          break;
        case 'pause':
          if (!hooks.isPaused?.()) {
            hooks.pauseGame?.(true);
            pausedByStory = true;
          }
          break;
        case 'resume':
          if (pausedByStory && hooks.isPaused?.()) {
            hooks.pauseGame?.(false);
            pausedByStory = false;
          }
          break;
        default:
          break;
      }
      emit('tag', parsed);
    }
  }

  function snapshot() {
    return {
      active,
      hud: config.hud ?? 'bottom',
      canContinue: canGoOn(),
      text: lines.join('\n'),
      lines: [...lines],
      tags: [...tags],
      speaker: speaker ? { ...speaker } : null,
      image,
      choices: choices.map((c) => ({ index: c.index, text: c.text, tags: [...(c.tags ?? [])] })),
      ended: active && !canGoOn() && choices.length === 0,
    };
  }

  // True while lines of the passage wait for a Next step, or while Ink has more to read.
  function canGoOn() {
    return (held !== null && held.length > 0) || ink.canContinue;
  }

  // Reads the rest of the Ink passage without applying any tag yet. Each entry keeps its line, its tags and the
  // speaker it belongs to (a line with no #speaker tag keeps the speaker before it).
  function readPassage() {
    const entries = [];
    let heard = speakerValue;
    while (ink.canContinue) {
      const line = ink.Continue();
      // Copied now: the next Continue replaces currentTags.
      const rawTags = Array.isArray(ink.currentTags) ? [...ink.currentTags] : [];
      const own = speakerTagOf(rawTags);
      if (own !== undefined) heard = own;
      entries.push({ text: typeof line === 'string' ? line.trimEnd() : '', tags: rawTags, speaker: heard });
    }
    passageSwitching = entries.some((entry) => entry.tags.some((raw) => {
      const found = parseStoryTag(raw);
      return found.key === 'scene' && SCENE_ID.test(found.value);
    }));
    return entries;
  }

  // Shows the next part of the passage: the lines of one speaker. A part with no text is skipped, so the
  // box always has something to show.
  function showNextPart() {
    lines = [];
    tags = [];
    if (held.length === 0) return;
    do {
      const first = held[0].speaker;
      const part = [];
      while (held.length > 0 && held[0].speaker === first) part.push(held.shift());
      for (const entry of part) {
        // A line's own tags come first, so its speaker is known before its name is removed.
        applyTags(entry.tags, passageSwitching);
        const trimmed = entry.text.length > 0 ? stripSpeakerName(entry.text) : '';
        if (trimmed.length > 0) lines.push(trimmed);
      }
    } while (lines.length === 0 && held.length > 0);
  }

  // Shows the next part of the current passage, or starts reading a new passage when `fresh`.
  function advance(fresh = true) {
    if (fresh) {
      held = readPassage();
      image = null;
    }
    showNextPart();
    pumpClips();
    choices = held.length > 0 ? [] : ink.currentChoices.map((c, index) => ({
      index,
      text: c.text,
      tags: Array.isArray(c.tags) ? [...c.tags] : [],
    }));
    const state = snapshot();
    emit('update', state);
    if (state.ended) emit('end', state);
    return state;
  }

  function start(knot = null) {
    dropClips();
    const target = knot ?? config.startKnot ?? null;
    if (target) ink.ChoosePathString(String(target));
    else ink.ResetState();
    active = true;
    speaker = null;
    speakerValue = null;
    held = null;
    return advance();
  }

  function goToKnot(knot, { pause = false } = {}) {
    if (!knot || typeof knot !== 'string') {
      throw new TypeError('story.goToKnot needs a knot name');
    }
    dropClips();
    ink.ChoosePathString(knot);
    active = true;
    if (pause && !hooks.isPaused?.()) {
      hooks.pauseGame?.(true);
      pausedByStory = true;
    }
    return advance();
  }

  function choose(index) {
    if (!active) throw new Error('Story is not active');
    if (held !== null && held.length > 0) throw new RangeError('Story has more lines to show before its choices');
    const i = Number(index);
    if (!Number.isInteger(i) || i < 0 || i >= ink.currentChoices.length) {
      throw new RangeError(`Story choice index ${index} is out of range`);
    }
    dropClips();
    ink.ChooseChoiceIndex(i);
    return advance();
  }

  function continueStory() {
    if (!active) return snapshot();
    // The next speaker of the same passage: its voices queue on, they are not dropped.
    if (held !== null && held.length > 0) return advance(false);
    if (choices.length === 0) {
      // The story ends here, but the lines on screen keep their voices: the queue plays on (see endStory).
      endStory();
      return snapshot();
    }
    return snapshot();
  }

  function stop() {
    dropClips();
    endStory();
  }

  // Ends the story without touching the voice queue: when the last line is read, the voices already queued still play.
  function endStory() {
    if (!active && !pausedByStory) return;
    active = false;
    lines = [];
    tags = [];
    choices = [];
    held = null;
    speaker = null;
    speakerValue = null;
    if (pausedByStory && hooks.isPaused?.()) {
      hooks.pauseGame?.(false);
    }
    pausedByStory = false;
    const state = snapshot();
    emit('update', state);
    emit('stop', state);
  }

  function getVar(name) {
    return ink.variablesState[String(name)];
  }

  function setVar(name, value) {
    ink.variablesState[String(name)] = value;
  }

  function triggerComponent(entityId, comp) {
    if (!comp?.knot) return false;
    if (comp.once && onceTriggered.has(entityId)) return false;
    if (comp.once) onceTriggered.add(entityId);
    goToKnot(comp.knot, { pause: comp.pause === true });
    return true;
  }

  return {
    start,
    goTo: goToKnot,
    goToKnot,
    choose,
    continue: continueStory,
    stop,
    getVar,
    setVar,
    on,
    triggerComponent,
    get state() { return snapshot(); },
    get active() { return active; },
    get hud() { return config.hud ?? 'bottom'; },
    get canContinue() { return canGoOn(); },
    get currentText() { return lines.join('\n'); },
    get choices() { return choices.map((c) => ({ index: c.index, text: c.text, tags: [...(c.tags ?? [])] })); },
    get tags() { return [...tags]; },
    get speaker() { return speaker ? { ...speaker } : null; },
  };
}
