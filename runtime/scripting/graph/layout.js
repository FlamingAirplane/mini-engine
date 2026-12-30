// Gives a place on the canvas to blocks that have none, for example from the CLI. Pure.
// Steps go from left to right in the order they run; values stand left of the block that uses them.

import { blockOf, outsOf } from './blocks.js';

const COLUMN = 280; // from one column to the next
const GAP = 40; // between two blocks in a column
const TITLE = 48;
const ROW = 32; // one input or output

function heightOf(type) {
  const def = blockOf(type);
  if (!def) return TITLE;
  const left = Object.keys(def.fields ?? {}).length + Object.keys(def.inputs ?? {}).length;
  const right = Object.keys(def.outputs ?? {}).length + Object.keys(outsOf(def)).length;
  return TITLE + ROW * Math.max(left, right);
}

/** The column of every block: one further than all that lead to it. */
function columnsOf(blocks, wires) {
  const before = new Map(blocks.map(({ id }) => [id, []]));
  const after = new Map(blocks.map(({ id }) => [id, []]));
  for (const [start, end] of wires) {
    const [from] = start.split('.');
    const [to] = end.split('.');
    if (!before.has(from) || !before.has(to)) continue;
    before.get(to).push(from);
    after.get(from).push(to);
  }
  const columns = new Map();
  const columnOf = (id) => {
    if (columns.has(id)) return columns.get(id);
    columns.set(id, 0); // also ends a circle, which the check refuses
    const column = before.get(id).reduce((most, from) => Math.max(most, columnOf(from) + 1), 0);
    columns.set(id, column);
    return column;
  };
  for (const { id } of blocks) columnOf(id);
  // A value moves up to the first block that uses it; the last ones first, as values use values.
  const values = blocks.filter(({ type }) => blockOf(type)?.value).sort((a, b) => columns.get(b.id) - columns.get(a.id));
  for (const { id } of values) {
    const users = after.get(id).map((to) => columns.get(to) - 1);
    if (users.length) columns.set(id, Math.max(columns.get(id), Math.min(...users)));
  }
  return columns;
}

/**
 * @param {object} graph as in the scene file; it does not change
 * @returns {object} the same graph when every block has a place; otherwise a copy in which the others got
 *   one, below the blocks that had one already
 */
export function placeBlocks(graph) {
  const placed = graph.blocks.filter(({ at }) => at);
  if (placed.length === graph.blocks.length) return graph;
  const left = Math.min(0, ...placed.map(({ at }) => at[0]));
  const top = placed.reduce((most, { at, type }) => Math.max(most, at[1] + heightOf(type) + 2 * GAP), 0);

  const columns = columnsOf(graph.blocks, graph.wires ?? []);
  const isValue = ({ type }) => Number(Boolean(blockOf(type)?.value));
  const bottoms = new Map();
  const places = new Map();
  for (const { id, type } of graph.blocks.filter(({ at }) => !at).sort((a, b) => isValue(a) - isValue(b))) {
    const column = columns.get(id);
    const y = bottoms.get(column) ?? top;
    places.set(id, [left + column * COLUMN, y]);
    bottoms.set(column, y + heightOf(type) + GAP);
  }
  return { ...graph, blocks: graph.blocks.map((block) => (block.at ? block : { ...block, at: places.get(block.id) })) };
}
