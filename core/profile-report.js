// Turns what runtime/profiler.js recorded into the profiler report (docs/CORE_API.md section 12e).
// Pure: numbers in, plain JSON out. No DOM, no clock.

export const PROFILE_PARTS = ['scripts', 'physics', 'animation', 'drawing', 'other'];
export const PROFILE_VERSION = 1;

const round = (n) => Math.round(n * 1000) / 1000;

/** mean, median, 95th percentile and worst of a list of milliseconds; null for an empty list. */
export function summarizeTimes(values) {
  const n = values.length;
  if (n === 0) return null;
  const sorted = Float64Array.from(values).sort();
  const at = (share) => sorted[Math.min(n - 1, Math.ceil(share * n) - 1)];
  let sum = 0;
  for (let i = 0; i < n; i++) sum += sorted[i];
  const mid = n >> 1;
  return {
    mean: round(sum / n),
    median: round(n % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2),
    p95: round(at(0.95)),
    worst: round(sorted[n - 1]),
  };
}

/** Objects by the time they took: mean per recorded frame, and the longest single call. */
function slowest(stats, frames, top) {
  return [...stats]
    .sort((a, b) => b.total - a.total)
    .slice(0, top)
    .map(({ id, name, total, worst }) => ({ id, name, msPerFrame: round(total / frames), worstCallMs: round(worst) }));
}

/** Objects by drawing size: draw calls first, then triangles. */
function heaviest(drawn, top) {
  return [...drawn]
    .sort((a, b) => b.drawCalls - a.drawCalls || b.triangles - a.triangles)
    .slice(0, top);
}

/** When the long frames happened, in the order they happened. */
function timelineOf({ marks, overMs, total, frames }) {
  const tenth = (n) => Math.round(n * 10) / 10;
  const list = [...frames].sort((a, b) => a.atMs - b.atMs).map(({ atMs, frameMs, parts, ...flags }) => ({
    atMs: Math.round(atMs),
    frameMs: tenth(frameMs),
    ...(parts ? { parts: Object.fromEntries(PROFILE_PARTS.map((name, i) => [name, tenth(parts[i])])) } : {}),
    ...flags,
  }));
  return {
    marks: Object.fromEntries(Object.entries(marks).map(([name, at]) => [`${name}Ms`, Math.round(at)])),
    slowFrames: { overMs, total, list },
  };
}

// Checked in this order: most browsers also carry the names of Chrome and Safari in their user agent.
const BROWSERS = [
  ['Vivaldi', /Vivaldi\/([\d.]+)/],
  ['Edge', /Edg(?:A|iOS)?\/([\d.]+)/],
  ['Opera', /(?:OPR|OPT|OPiOS)\/([\d.]+)/],
  ['Samsung Internet', /SamsungBrowser\/([\d.]+)/],
  ['Yandex', /YaBrowser\/([\d.]+)/],
  ['DuckDuckGo', /(?:DuckDuckGo|Ddg)\/([\d.]+)/],
  ['Firefox', /(?:Firefox|FxiOS)\/([\d.]+)/],
  ['Headless Chrome', /HeadlessChrome\/([\d.]+)/],
  ['Chrome', /(?:Chrome|CriOS)\/([\d.]+)/],
  ['Safari', /Version\/([\d.]+).*Safari\//],
];
const SYSTEMS = [['iOS', /iPhone|iPad|iPod/], ['Android', /Android/], ['Windows', /Windows/], ['ChromeOS', /CrOS/], ['macOS', /Mac OS X/], ['Linux', /Linux/]];

/**
 * The browser and kind of device, as far as they can be told. Some browsers call themselves another
 * one (on an iPhone most can look like Safari), so this is a best guess: the person can also say.
 * @param {{userAgent?: string|null, touchPoints?: number, brands?: {brand: string, version: string}[]}} seen
 */
export function describeBrowser({ userAgent, touchPoints = 0, brands = [] } = {}) {
  const ua = userAgent ?? '';
  let [detected, version] = [null, null];
  for (const [name, pattern] of BROWSERS) {
    const found = pattern.exec(ua);
    if (found) { [detected, version] = [name, found[1]]; break; }
  }
  // Some browsers say their name only in the list of brands.
  const brand = brands.find((item) => /Brave|Vivaldi|Edge|Opera/.test(item.brand));
  if (brand && (detected === 'Chrome' || detected === null)) [detected, version] = [/Brave|Vivaldi|Edge|Opera/.exec(brand.brand)[0], brand.version];
  let os = SYSTEMS.find(([, pattern]) => pattern.test(ua))?.[0] ?? null;
  if (os === 'macOS' && touchPoints > 1) os = 'iOS'; // an iPad that asks for desktop pages
  let engine = null;
  if (os === 'iOS') engine = 'WebKit'; // the usual engine of every browser there
  else if (/Firefox\//.test(ua)) engine = 'Gecko';
  else if (/Chrome\//.test(ua)) engine = 'Blink';
  else if (/AppleWebKit\//.test(ua)) engine = 'WebKit';
  let type = os === null ? null : 'computer';
  if (os === 'iOS') type = /iPhone|iPod/.test(ua) ? 'phone' : 'tablet';
  else if (os === 'Android') type = /Mobile/.test(ua) ? 'phone' : 'tablet';
  return { browser: { detected, version, engine, picked: null }, os, type };
}

/** Says where the numbers come from, so a computer run is never read as a phone run. */
function placeNotes(where) {
  if (where.runtime === 'node') return ['Recorded in Node without a browser: nothing was drawn. This is not a measurement of a browser or a phone.'];
  const notes = [];
  const size = where.width ? ` at ${where.width}x${where.height}` : '';
  const phone = (/Android|iPhone|iPad|Mobile/.test(where.userAgent ?? '') || where.device?.type === 'tablet') && !/Headless/.test(where.userAgent ?? '');
  notes.push(phone
    ? `Recorded on a device that says it is a phone or tablet${size}.`
    : `Recorded on a computer${size}. A phone-sized window on a computer is NOT a phone measurement.`);
  if (where.software) notes.push('The graphics renderer is software (no graphics chip), so drawing is much slower than on a real device.');
  return notes;
}

/**
 * @param {object} data what the profiler holds
 * @param {number} data.frames frames recorded in all
 * @param {ArrayLike<number>[]} data.parts one list of milliseconds for each of PROFILE_PARTS, over the kept frames
 * @param {ArrayLike<number>|null} data.intervals frame intervals, or null when they mean nothing (no browser)
 * @param {object} [data.unmeasured] part name -> why it was not measured
 * @param {object[]} [data.scripts] {id, name, total, worst}
 * @param {object[]} [data.animations] {id, name, total, worst}
 * @param {object[]|null} [data.drawn] {id, name, drawCalls, triangles, joined}
 * @param {object} [data.where] browser, device, window size and graphics renderer
 * @param {string[]} [data.problems] errors the page saw
 * @param {{marks: object, overMs: number, total: number, frames: object[]}|null} [data.timeline] when things happened:
 *   `frames` are {atMs, frameMs, parts?, newShaders?, newTextures?, renders?, resizes?, presses?, context?, hidden?, beforeTimers?},
 *   `parts` in PROFILE_PARTS order
 * @param {{top?: number}} [options]
 */
export function buildProfileReport(data, { top = 10 } = {}) {
  const { frames = 0, parts, intervals = null, unmeasured = {}, scripts = [], animations = [], drawn = null, where = {}, timeline = null, problems = [] } = data;
  const kept = parts[0].length;
  const out = { version: PROFILE_VERSION, frames, framesKept: kept, where };
  if (problems.length > 0) out.problems = [...problems];
  const frameMs = intervals ? summarizeTimes(intervals) : null;
  out.frameMs = frameMs;
  out.fps = frameMs && frameMs.mean > 0 ? round(1000 / frameMs.mean) : null;
  out.parts = {};
  let measured = 0;
  PROFILE_PARTS.forEach((name, i) => {
    if (unmeasured[name]) {
      out.parts[name] = { notMeasured: unmeasured[name] };
      return;
    }
    const times = summarizeTimes(parts[i]);
    out.parts[name] = times;
    measured += times?.mean ?? 0;
  });
  // What no part explains: waiting for the screen, the graphics chip, the browser.
  out.restMs = frameMs ? round(Math.max(0, frameMs.mean - measured)) : null;
  const per = Math.max(1, frames);
  out.slowest = {
    scripts: slowest(scripts, per, top),
    animation: unmeasured.animation ? null : slowest(animations, per, top),
    drawing: drawn ? heaviest(drawn, top) : null,
  };
  const notes = placeNotes(where);
  if (frames === 0) notes.push('No frame was recorded.');
  if (timeline) {
    Object.assign(out, timelineOf(timeline));
    notes.push('Times ending in "Ms" under marks, and slowFrames.list[].atMs, are milliseconds since the page started; atMs is when the frame began.');
    notes.push('Parts are timed from marks.partTimersStartMs. Earlier freezes are marked beforeTimers and have no parts. A change of scene is not listed.');
  }
  if (drawn) {
    notes.push('Drawing time is the processor time spent sending the picture, not the graphics chip\'s time.');
    notes.push('slowest.drawing is ranked by size (draw calls, then triangles), not by measured time.');
    if (drawn.some((object) => object.joined)) notes.push('Objects marked "joined" are drawn together with others, so they cost fewer draw calls than listed.');
  }
  if (!unmeasured.physics) notes.push('Physics has one total: there is no time for each body. Physics that a script asks for (such as a ray) mostly counts as scripts.');
  if (!unmeasured.drawing) notes.push('Browsers round their clock (up to 0.1 ms): single small times are rough, averages are usable.');
  out.notes = notes;
  return out;
}
