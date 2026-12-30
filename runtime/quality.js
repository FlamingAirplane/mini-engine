// Graphics quality levels, manual overrides, and automatic quality (docs/design/look-1.1.md 5,
// docs/design/phone-auto-quality.md). Pure rules with no three.js dependency so both runtime, editor
// preview, and Node tests share them.

export const QUALITY_KEY = 'mini-engine.quality';
export const RETRO_KEY = 'mini-engine.retro';
export const QUALITY_LEVELS = Object.freeze(['high', 'medium', 'low']);
export const PIXEL_RATIO_CAP = Object.freeze({ high: 2, medium: 1.5, low: 1 });
export const SCREEN_RATE_CAP = Object.freeze({ high: Infinity, medium: 12, low: 6 });
export const SCALE_FLOOR = 0.5;
export const PHONE_MAX_WIDTH = 640;

const SLOW_MS = 24; // whole-level step-down: median of a 2 s window (desktops, and phones after the ladder)
const LADDER_SLOW_MS = 20; // phone ladder: mean of a 2 s window above this is slow (below 50 fps)
const FAST_MS = 17.5; // phone ladder: mean at or below this, three windows in a row, may step back up
const RATE_SLOW_MS = 33.3; // phone ladder: screen refresh steps only when the mean is this slow
const WINDOW_MS = 2000;
const WARMUP_MS = 2000;
const COOLDOWN_MS = 3000; // one clock for every step, ladder or whole-level
const RECOVER_MS = 6000; // a step back up waits this long after any step
const RETRY_WAIT_MS = 12000; // after stepping back up, a rung is not taken again for this long (no flip-flop)
const FREEZE_MS = 100; // a freeze is a frame over this and over FREEZE_RATIO times the window's median
const FREEZE_RATIO = 3;
const MIN_FRAMES = 10;

// Phone ladder: pixel scale in 0.1 steps, rung 0 full size, rung SCALE_RUNGS at SCALE_FLOOR. After that the
// whole level steps down. The screens' own refresh caps (SCREEN_RATE_CAP, runtime/look/screens.js) are not part of it:
// capping the whole picture's refresh would hold a phone at 6 fps.
const SCALE_RUNGS = 5;
const LAST_RUNG = SCALE_RUNGS;

// 30 fps power-saving cap detection: probe one step down when frames sit tightly near 33.3 ms,
// then restore the previous level if stepping down did not shorten frame times at all.
const CAP_LOW_MS = 30.5;
const CAP_HIGH_MS = 36.5;
const CAP_SPREAD_MS = 5;
const CAP_IMPROVE_MS = 2.5;

const VALID_MODES = new Set(['auto', 'high', 'medium', 'low']);

/** Pixel scale of a ladder rung (1 at rung 0, SCALE_FLOOR from rung 5 on). */
export function rungScale(rung) {
  return rung <= SCALE_RUNGS ? Math.round((1 - 0.1 * rung) * 10) / 10 : SCALE_FLOOR;
}

/** Pixel ratio of the picture: the device ratio, capped by the level, times the ladder's scale. */
export function resolutionRatio(devicePixelRatio, cap, scale = 1) {
  const dpr = Number.isFinite(devicePixelRatio) && devicePixelRatio > 0 ? devicePixelRatio : 1;
  return Math.max(0.1, Math.min(dpr, cap) * scale);
}

/** Normalize a quality choice ('auto' | 'high' | 'medium' | 'low'), or null if unknown. */
export function normalizeQuality(value) {
  if (typeof value !== 'string') return null;
  const clean = value.trim().toLowerCase();
  return VALID_MODES.has(clean) ? clean : null;
}

/** Starting level for Automatic quality: Medium on touch or <= 4 GB memory, else High. */
export function initialQuality({ touch = false, memory = null } = {}) {
  if (touch) return 'medium';
  if (Number.isFinite(memory) && memory > 0 && memory <= 4) return 'medium';
  return 'high';
}

/** Best-effort read of browser touch, memory and width hints. A phone is a touch screen 640 px wide or less. */
export function detectDevice() {
  const nav = globalThis.navigator;
  const coarse = globalThis.matchMedia?.('(pointer: coarse)')?.matches === true;
  const touch = coarse || (Number(nav?.maxTouchPoints) > 0);
  const memory = Number.isFinite(nav?.deviceMemory) ? nav.deviceMemory : null;
  const widths = [globalThis.innerWidth, globalThis.screen?.width].map(Number).filter((w) => w > 0);
  const width = widths.length ? Math.min(...widths) : 0;
  return { touch, memory, phone: touch && width > 0 && width <= PHONE_MAX_WIDTH };
}

const onDisk = () => globalThis.location?.protocol === 'file:';

/** localStorage for the visitor's own settings. Chrome often loses a write of a page opened from
 * disk on reload, so there the tab's sessionStorage holds a second copy, which wins. */
export const deviceStore = {
  getItem: (key) => (onDisk() && sessionStorage.getItem(key)) || localStorage.getItem(key),
  setItem(key, value) {
    if (onDisk()) sessionStorage.setItem(key, value);
    localStorage.setItem(key, value);
  },
};

function safeStorage() {
  try {
    return globalThis.localStorage ? deviceStore : null;
  } catch {
    return null;
  }
}

/** Read the device's remembered quality choice, or null if none or storage is unavailable. */
export function readQualityChoice(storage = safeStorage()) {
  if (!storage) return null;
  try {
    return normalizeQuality(storage.getItem(QUALITY_KEY));
  } catch {
    return null;
  }
}

/** Save the device's quality choice. Never throws when storage is unavailable or blocked. */
export function writeQualityChoice(value, storage = safeStorage()) {
  const mode = normalizeQuality(value);
  if (!storage || !mode) return false;
  try {
    storage.setItem(QUALITY_KEY, mode);
    return true;
  } catch {
    return false;
  }
}

/** Read ?quality=... from a URL query string. */
export function readQualityParam(search = globalThis.location?.search) {
  if (!search || typeof search !== 'string') return null;
  try {
    return normalizeQuality(new URLSearchParams(search).get('quality'));
  } catch {
    return null;
  }
}

/** Normalize a retro look choice ('on'|'off'|'true'|'false'|'1'|'0'|boolean), or null if unknown. */
export function normalizeRetroChoice(value) {
  if (typeof value === 'boolean') return value;
  if (typeof value !== 'string') return null;
  const clean = value.trim().toLowerCase();
  if (clean === 'on' || clean === 'true' || clean === '1') return true;
  if (clean === 'off' || clean === 'false' || clean === '0') return false;
  return null;
}

/** Read the device's remembered retro look choice, or null if none or storage is unavailable. */
export function readRetroChoice(storage = safeStorage()) {
  if (!storage) return null;
  try {
    return normalizeRetroChoice(storage.getItem(RETRO_KEY));
  } catch {
    return null;
  }
}

/** Save the device's retro look choice ('on' or 'off'). Never throws when storage is blocked. */
export function writeRetroChoice(on, storage = safeStorage()) {
  const clean = normalizeRetroChoice(on);
  if (!storage || clean === null) return false;
  try {
    storage.setItem(RETRO_KEY, clean ? 'on' : 'off');
    return true;
  } catch {
    return false;
  }
}

/** Read ?retro=... from a URL query string. */
export function readRetroParam(search = globalThis.location?.search) {
  if (!search || typeof search !== 'string') return null;
  try {
    return normalizeRetroChoice(new URLSearchParams(search).get('retro'));
  } catch {
    return null;
  }
}

/** One step lower, staying at 'low'. */
export function stepDown(level) {
  if (level === 'high') return 'medium';
  return 'low';
}

/** Resolve a concrete quality level for non-playing views (e.g. editor preview). */
export function resolveQuality(setting, device = detectDevice()) {
  const mode = normalizeQuality(setting) ?? 'auto';
  return mode === 'auto' ? initialQuality(device) : mode;
}

function stats(samples) {
  const sorted = samples.slice().sort((a, b) => a - b);
  const pick = (q) => sorted[Math.min(sorted.length - 1, Math.max(0, Math.floor((sorted.length - 1) * q)))];
  const median = pick(0.5);
  // Freezes (one stalled frame far above the window's own pace) are left out of the mean. A device that
  // is slow all the time has no such outliers, so its frames all count.
  const limit = Math.max(FREEZE_MS, FREEZE_RATIO * median);
  const kept = samples.filter((ms) => ms < limit);
  const counted = kept.length > 0 ? kept : samples;
  const mean = counted.reduce((sum, ms) => sum + ms, 0) / counted.length;
  return { median, mean, spread: pick(0.9) - pick(0.1) };
}

const isNear30Cap = ({ median, spread }) => (
  median >= CAP_LOW_MS && median <= CAP_HIGH_MS && spread <= CAP_SPREAD_MS
);

/**
 * Pure quality controller (frame times in, quality level out).
 *
 * Desktops (and any device with ladder off): the whole level drops one step when the median frame
 * of a 2 s window is over 24 ms, at most every 3 s, and never steps back up on its own.
 *
 * Phones (ladder on): one ladder, in order: pixel scale 0.9 ... 0.5, then screen refresh 12 and 6.
 * A rung is taken when the mean of a 2 s window is over 20 ms (refresh only over 33.3 ms). After the
 * last rung, the whole level steps down as on desktops (median over 24 ms). Back up one rung when the
 * mean is at or below 17.5 ms for three windows (6 s), and not within 6 s of any step.
 *
 * Both share one clock: every step, ladder or whole-level, waits 3 s after the last one. A window
 * that looks like a 30 fps cap never runs the ladder; it runs the existing 30 fps probe only.
 * A freeze (a frame over 100 ms and over 3 times the window's median) is left out of that window's mean.
 */
export function createQualityController({
  authorSetting = 'auto',
  override,
  device = detectDevice(),
  storage = safeStorage(),
  remember = true,
  ladder = device.phone === true,
  onChange,
} = {}) {
  const saved = override !== undefined ? normalizeQuality(override) : readQualityChoice(storage);
  let mode = saved ?? normalizeQuality(authorSetting) ?? 'auto';
  let level = mode === 'auto' ? initialQuality(device) : mode;
  let rung = 0; // how far down the phone ladder we are; 0 is full size
  let samples = [];
  let windowStart = null;
  let warmupUntil = null;
  let lastStepAt = -Infinity;
  let skipFrames = 0;
  let fastWindows = 0; // windows in a row at or below FAST_MS
  let noDownBefore = -Infinity; // no ladder step down before this time (set by a step back up)
  let probe = null; // { from, beforeMs } while checking whether a step down shortened frames
  let held = false; // true once we confirmed the device is capped at 30 fps

  function clearWindow() {
    samples.length = 0;
    windowStart = null;
  }

  function changed(prev, reason) {
    const info = { prev, mode, reason, scale: rungScale(rung) };
    onChange?.(level, info);
    return { level, ...info };
  }

  function start(now = 0) {
    clearWindow();
    warmupUntil = now + WARMUP_MS;
    skipFrames = 0;
    lastStepAt = -Infinity;
    probe = null;
    held = false;
    rung = 0;
    fastWindows = 0;
    noDownBefore = -Infinity;
  }

  function setMode(next, { persist = remember } = {}) {
    const clean = normalizeQuality(next);
    if (!clean) throw new TypeError(`Quality must be 'auto', 'high', 'medium' or 'low', got ${JSON.stringify(next)}`);
    if (persist) writeQualityChoice(clean, storage);
    const prev = level;
    const hadRung = rung;
    mode = clean;
    level = mode === 'auto' ? initialQuality(device) : mode;
    rung = 0;
    fastWindows = 0;
    noDownBefore = -Infinity;
    clearWindow();
    skipFrames = 1;
    probe = null;
    held = false;
    lastStepAt = -Infinity;
    if (level !== prev || hadRung !== 0) onChange?.(level, { prev, mode, reason: 'manual', scale: 1 });
    return level;
  }

  function pause() {
    clearWindow();
    skipFrames = 1;
  }

  function resume() {
    clearWindow();
    skipFrames = 1;
  }

  function stepWhole(summary, now) {
    const prev = level;
    if (isNear30Cap(summary)) probe = { from: prev, beforeMs: summary.median };
    level = stepDown(level);
    lastStepAt = now;
    skipFrames = 1;
    return changed(prev, 'auto');
  }

  function ladderStep(summary, now) {
    const { mean, median } = summary;
    fastWindows = mean <= FAST_MS ? fastWindows + 1 : 0;
    if (mean > LADDER_SLOW_MS && now - lastStepAt >= COOLDOWN_MS) {
      const next = rung + 1;
      if (next <= SCALE_RUNGS && now >= noDownBefore) {
        rung = next;
        lastStepAt = now;
        fastWindows = 0;
        skipFrames = 1;
        return changed(level, 'auto');
      }
      if (rung === LAST_RUNG && level !== 'low' && median > SLOW_MS) return stepWhole(summary, now);
    }
    if (fastWindows >= 3 && rung > 0 && now - lastStepAt >= RECOVER_MS) {
      rung -= 1;
      lastStepAt = now;
      noDownBefore = now + RETRY_WAIT_MS;
      fastWindows = 0;
      skipFrames = 1;
      return changed(level, 'recover');
    }
    return null;
  }

  function recordFrame(frameMs, { now = 0, hidden = false, paused = false, loading = false } = {}) {
    if (mode !== 'auto' || hidden || paused || loading) {
      if (hidden || paused || loading) {
        clearWindow();
        skipFrames = 1;
      }
      return null;
    }
    if (!Number.isFinite(frameMs) || frameMs <= 0) return null;
    if (warmupUntil === null) warmupUntil = now + WARMUP_MS;
    if (now < warmupUntil) return null;
    if (skipFrames > 0) {
      skipFrames -= 1;
      return null;
    }

    if (windowStart === null) windowStart = now;
    samples.push(frameMs);
    if (now - windowStart < WINDOW_MS || samples.length < MIN_FRAMES) return null;

    const summary = stats(samples);
    const { median } = summary;
    clearWindow();

    if (probe) {
      const still30 = isNear30Cap(summary) && median >= probe.beforeMs - CAP_IMPROVE_MS;
      const from = probe.from;
      probe = null;
      if (still30) {
        const prev = level;
        level = from;
        held = true;
        skipFrames = 1;
        return changed(prev, 'held-30fps');
      }
    }

    if (held) {
      // Only unlock if the scene clearly slows past a 30 fps floor.
      if (median <= CAP_HIGH_MS + 1.5) return null;
      held = false;
    }

    if (ladder && !isNear30Cap(summary)) return ladderStep(summary, now);
    if (median > SLOW_MS && level !== 'low' && now - lastStepAt >= COOLDOWN_MS) return stepWhole(summary, now);
    return null;
  }

  return {
    get mode() { return mode; },
    get level() { return level; },
    get held() { return held; },
    /** Pixel scale the ladder is at now (1 = full size). */
    get scale() { return rungScale(rung); },
    get rung() { return rung; },
    start,
    setMode,
    pause,
    resume,
    recordFrame,
  };
}
