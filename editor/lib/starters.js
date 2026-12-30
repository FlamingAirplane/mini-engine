// The starter projects of the New project menu (docs/ROADMAP.md, 1.2). "empty" is the blank
// scene; the others are files that Content ships in examples/starters/<id>.json.

export const STARTERS = Object.freeze([
  { id: 'empty', name: 'Empty', note: 'A blank scene' },
  { id: 'room', name: 'Room', note: 'A furnished room with a door to open' },
  { id: 'first-person', name: 'First person', note: 'Walk and look around from the eyes' },
  { id: 'third-person', name: 'Third person', note: 'Walk with the character in view' },
  { id: 'top-down', name: 'Top-down', note: 'Move from above, like a map' },
  { id: 'platformer-2-5d', name: '2.5D platformer', note: 'Jump along a side view' },
]);

// The file of a starter, relative to the editor folder, or null for the blank scene.
export function starterFile(id) {
  const starter = STARTERS.find((item) => item.id === id);
  if (!starter) throw new Error(`Unknown starter "${id}".`);
  return starter.id === 'empty' ? null : `../examples/starters/${starter.id}.json`;
}
