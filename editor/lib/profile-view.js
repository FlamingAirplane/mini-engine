// The words and numbers of the Profiler bar, from a report of runtime/profiler.js (built by
// core/profile-report.js). Pure: no DOM, so the tests can read every line it makes.

export const PART_LABELS = [
  ['scripts', 'Scripts'],
  ['physics', 'Physics'],
  ['animation', 'Animation'],
  ['drawing', 'Drawing'],
  ['other', 'Other'],
];

const ms = (value) => `${(Math.round(value * 100) / 100).toFixed(2)} ms`;

/** One line of frame timing, or the reason there is none (no browser: no frame clock). */
export function frameLine(report) {
  if (!report || !report.frames) return 'No frame recorded yet. Wait a moment while the game runs.';
  if (!report.frameMs) return `${report.frames} frames recorded. Frame times need a browser.`;
  const fps = report.fps === null ? '' : `${report.fps} frames a second, `;
  return `${fps}${ms(report.frameMs.mean)} a frame (95% of frames take up to ${ms(report.frameMs.p95)})`;
}

/**
 * The five parts, each with its average time a frame and its worst frame. A part that cannot be
 * measured says why, and never shows 0.
 */
export function partRows(report) {
  return PART_LABELS.map(([key, label]) => {
    const part = report?.parts?.[key];
    if (part?.notMeasured) return { key, label, text: `Not measured: ${part.notMeasured}`, measured: false };
    if (!part) return { key, label, text: 'No time yet', measured: false };
    return { key, label, text: `${ms(part.mean)} a frame, worst ${ms(part.worst)}`, measured: true };
  });
}

/** Time the parts do not explain (waiting for the screen, the graphics chip, the browser). */
export function restLine(report) {
  if (report?.restMs === null || report?.restMs === undefined) return '';
  return `Waiting for the screen, the graphics chip or the browser: ${ms(report.restMs)} a frame`;
}

/**
 * The slowest objects, most time first. Scripts and animation are measured time; drawing is
 * ranked by size (draw calls, then triangles) and says so, because its time is not measured.
 */
export function slowRows(report, { top = 5 } = {}) {
  const rows = [];
  for (const row of (report?.slowest?.scripts ?? []).slice(0, top)) {
    rows.push({ group: 'scripts', id: row.id, name: row.name, text: `Scripts: ${ms(row.msPerFrame)} a frame` });
  }
  for (const row of (report?.slowest?.animation ?? []).slice(0, top)) {
    rows.push({ group: 'animation', id: row.id, name: row.name, text: `Animation: ${ms(row.msPerFrame)} a frame` });
  }
  for (const row of (report?.slowest?.drawing ?? []).slice(0, top)) {
    const calls = row.drawCalls ?? 0;
    rows.push({ group: 'drawing', id: row.id, name: row.name ?? row.id, text: `Drawing size: ${calls} draw calls, ${row.triangles ?? 0} triangles (size, not time)` });
  }
  return rows;
}

/** One object can be slow in more than one group, so a row is known by its group and its id. */
export function slowKey(row) {
  return `${row.group}:${row.id}`;
}

/**
 * What to add and remove so the list shows `rows` (from slowRows) and keeps the buttons it already
 * has. `previous` is the keys shown now. Each row says where it goes in the list (index).
 */
export function slowChanges(previous, rows) {
  const before = new Set(previous);
  const after = new Set(rows.map(slowKey));
  return {
    remove: [...before].filter((key) => !after.has(key)),
    add: rows.map((row, index) => ({ key: slowKey(row), index, row })).filter((item) => !before.has(item.key)),
    keep: rows.map((row, index) => ({ key: slowKey(row), index, row })).filter((item) => before.has(item.key)),
  };
}

/** The file that Save makes: the report as it is, with its limits in notes. */
export function reportFileText(report) {
  return `${JSON.stringify(report, null, 2)}\n`;
}
