// Which action a key press starts. The keys are the `keys` lists of the action table, the same
// ones the tooltips show, so a changed list changes both. A list entry is written the way it is
// shown: 'F', 'Ctrl+Shift+Z', 'Del'. Words that name several keys ('Arrow keys') match nothing:
// the handler in editor.js moves by direction itself.
const NAMES = { del: 'delete', esc: 'escape', space: ' ' };

function chordOfSpec(spec) {
  const parts = spec.toLowerCase().split('+');
  const key = parts.pop();
  return [...['ctrl', 'alt', 'shift'].filter((name) => parts.includes(name)), NAMES[key] ?? key].join('+');
}

// The first action listed keeps a key that two share (Play, then Stop).
export function keyMap(actions) {
  const map = new Map();
  for (const { id, keys = [] } of actions) {
    for (const chord of keys.map(chordOfSpec)) if (!map.has(chord)) map.set(chord, id);
  }
  return map;
}

// Ctrl also means the Cmd key of a Mac. A Shift that no list names is passed over, so '?' and
// Shift+Delete still work. With Alt the letter is read by the place of the key: some keyboards
// type another one.
export function actionFor(map, event) {
  const ctrl = event.ctrlKey || event.metaKey;
  const placed = event.altKey && !ctrl && /^Key([A-Z])$/.exec(event.code ?? '');
  const key = (placed ? placed[1] : event.key).toLowerCase();
  const head = `${ctrl ? 'ctrl+' : ''}${event.altKey ? 'alt+' : ''}`;
  return (event.shiftKey ? map.get(`${head}shift+${key}`) : undefined) ?? map.get(head + key);
}
