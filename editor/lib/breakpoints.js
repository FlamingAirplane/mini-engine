// Breakpoints in the editor: the checks before one is set, the list kept for each script, and the
// words a stop shows. Pure: no page and no game. editor.js hands the accepted ones to the player's
// watcher (runtime/scripting/graph/watch.js), and the Play screen draws the words from hitWords().
//
// Breakpoints are set only before Play. A stop can be continued, but a new one waits until Stop.

import { lineProblem, LINE_NOTE } from '../../runtime/scripting/graph/code-lines.js';
import { BLOCKS } from '../../runtime/scripting/graph/blocks.js';

export const PLAYING_PROBLEM = 'Breakpoints are set before Play. Press Stop first.';
export const VALUE_BLOCK_PROBLEM = 'A breakpoint works on a block that does something, not on a block that only gives a value. Put it on a block after the value.';

/**
 * The problem with setting (on = true) or removing (on = false) one breakpoint, or null when it may be done.
 * `kind` is 'block' (key = block id, the script is made of blocks) or 'line' (key = line number, typed code).
 * `canBreakOn(graph, blockId)` is the watcher's check (watch.js); it is passed in so this file stays light.
 */
export function breakpointProblem({ scene, kind, scriptId, key, on = true, playing = false, canBreakOn }) {
  if (on && playing) return PLAYING_PROBLEM;
  const script = scene?.scripts?.[scriptId];
  if (!script) return 'That script is not in the scene.';
  if (kind === 'block') {
    if (!script.graph) return 'This script is not made of blocks, so a breakpoint goes on a line.';
    if (!script.graph.blocks?.some((block) => block.id === key)) return 'That block is not in this script.';
    if (!on) return null;
    return canBreakOn(script.graph, key) ? null : VALUE_BLOCK_PROBLEM;
  }
  if (kind === 'line') {
    if (script.graph) return 'This script is made of blocks. Put a breakpoint on a block instead.';
    if (!on) return null;
    return lineProblem(script.source ?? '', key);
  }
  return 'That kind of breakpoint is not known.';
}

/** The breakpoints kept for each script: what the Breakpoints box lists and what is handed to the watcher. */
export function createBreakpointStore() {
  const blocks = new Map(); // script id -> Set of block ids
  const lines = new Map(); // script id -> Set of line numbers
  const mapOf = (kind) => (kind === 'block' ? blocks : lines);

  return {
    /** { blocks: [...ids], lines: [...numbers, sorted] } for one script. */
    list(scriptId) {
      return {
        blocks: [...(blocks.get(scriptId) ?? [])],
        lines: [...(lines.get(scriptId) ?? [])].sort((a, b) => a - b),
      };
    },
    has(scriptId, kind, key) {
      return mapOf(kind).get(scriptId)?.has(key) ?? false;
    },
    set(scriptId, kind, key, on) {
      const map = mapOf(kind);
      if (on) {
        if (!map.has(scriptId)) map.set(scriptId, new Set());
        map.get(scriptId).add(key);
        return;
      }
      const set = map.get(scriptId);
      if (!set) return;
      set.delete(key);
      if (set.size === 0) map.delete(scriptId);
    },
    /** Forgets every breakpoint, such as when another scene opens. */
    clear() {
      blocks.clear();
      lines.clear();
    },
    /** Every breakpoint as [scriptId, key] pairs, for handing them to a new watcher. */
    entries() {
      const pairs = (map) => [...map].flatMap(([scriptId, set]) => [...set].map((key) => [scriptId, key]));
      return { blocks: pairs(blocks), lines: pairs(lines) };
    },
  };
}

/**
 * Takes away every stop: the watcher's (when there is one) and the kept list. Used when another scene
 * opens, so one scene's stops cannot reach the next. `watch` is runtime/scripting/graph/watch.js's watcher or null.
 */
export function clearAllStops({ watch, store }) {
  if (watch) {
    for (const [scriptId, blockId] of watch.breakpoints()) watch.setBreakpoint(scriptId, blockId, false);
    for (const [scriptId, line] of watch.lineBreakpoints()) watch.setLineBreakpoint(scriptId, line, false);
    watch.clearHit();
  }
  store.clear();
}

/** The name a block shows in the editor and on the Play screen, such as "Game starts". */
export function blockName(graph, blockId) {
  const node = graph?.blocks?.find((block) => block.id === blockId);
  if (!node) return blockId;
  return BLOCKS[node.type]?.name ?? node.type;
}

/**
 * The words the Play screen shows for a stop: a title, the lines under it, and the values (for a line).
 * `hit` is the watcher's record (`kind`, `scriptId`, `blockId` or `line`, `entityName`, `values`).
 * Locals are never shown: the note says so.
 */
export function hitWords({ hit, scene }) {
  const script = scene?.scripts?.[hit.scriptId];
  const who = hit.entityName || 'an object';
  const scriptName = script?.name || hit.scriptId;
  const rest = 'The rest of this frame finished, then the game stopped.';
  if (hit.kind === 'block') {
    return {
      title: `Paused after block "${blockName(script?.graph, hit.blockId)}" ran for ${who}.`,
      lines: [rest],
      values: [],
    };
  }
  const values = [];
  if (hit.values?.position) values.push(`Position: ${hit.values.position}`);
  for (const [name, text] of Object.entries(hit.values?.fields ?? {})) values.push(`${name}: ${text}`);
  return {
    title: `Paused on line ${hit.line} of ${scriptName} for ${who}.`,
    lines: [rest, LINE_NOTE],
    values,
  };
}
