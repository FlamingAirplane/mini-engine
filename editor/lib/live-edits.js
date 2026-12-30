// Turns the changes a user made during Play (the log from runtime/scripting/user-edits.js) into
// editor commands, so Keep is one undo step. Pure: no DOM, no editor state.

const TRANSFORM_COMMAND = {
  'transform.position': 'entity.move',
  'transform.rotation': 'entity.rotate',
  'transform.scale': 'entity.scale',
};

const same = (a, b) => Array.isArray(a) && Array.isArray(b)
  ? a.length === b.length && a.every((n, i) => Math.abs(n - b[i]) < 1e-4)
  : a === b;

/**
 * `records` is the play log, oldest first. Several edits to one field count as one: the last value wins.
 * Returns { commands, count, skipped } where `count` is how many fields Keep would change and `skipped`
 * counts edits that cannot be kept (the object is not in the scene any more).
 */
export function keepCommands(scene, records = []) {
  const last = new Map();
  for (const record of records) last.set(`${record.entityId}\n${record.field}`, record);
  const commands = [];
  let skipped = 0;
  for (const record of last.values()) {
    const entity = scene.get(record.entityId);
    if (!entity) { skipped += 1; continue; }
    if (same(readField(entity, record.field), record.to)) continue;
    const to = Array.isArray(record.to) ? [...record.to] : record.to;
    if (TRANSFORM_COMMAND[record.field]) {
      commands.push({ type: TRANSFORM_COMMAND[record.field], id: entity.id, to });
    } else {
      commands.push({ type: 'entity.set', id: entity.id, path: record.field, value: to });
    }
  }
  return { commands, count: commands.length, skipped };
}

function readField(entity, field) {
  let at = entity;
  for (const key of field.split('.')) at = at?.[key];
  return Array.isArray(at) ? [...at] : at;
}

/**
 * The editor commands a user can make during Play (move, turn, size, colour, and any entity.set the game
 * allows), turned into the operations the running game takes (player.userEdit). Anything else throws, so
 * nothing is applied when one command in a list is refused.
 */
export function liveOps(commands) {
  const list = Array.isArray(commands) ? commands : [commands];
  return list.map((command) => {
    if (command?.type === 'entity.move' || command?.type === 'entity.rotate') {
      if (command.to === undefined) throw new Error('Changes during Play need an absolute value ("to"), not a change by an amount.');
      return { type: command.type, id: command.id, to: command.to };
    }
    if (command?.type === 'entity.scale') return { type: 'entity.set', id: command.id, path: 'transform.scale', value: command.to };
    if (command?.type === 'entity.set') return { type: 'entity.set', id: command.id, path: command.path, value: command.value };
    throw new Error('Press Stop before making this change.');
  });
}
