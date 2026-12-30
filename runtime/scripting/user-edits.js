// Edits the user makes in the editor while Play runs. Each one changes the play copy at once
// and is written to a log. Stop drops the play copy; Engine Editor can keep the log as one undo step.
// Only edits to objects that are in the scene count: objects made during Play cannot be kept.

const HEX = /^#[0-9a-f]{6}$/;

// The fields a user may change during Play, and how each one is checked.
const LIVE_FIELDS = {
  'transform.position': 'vector',
  'transform.rotation': 'vector',
  'transform.scale': 'vector',
  'components.material.color': 'color',
};

/** Turns an editor operation into { entityId, field, value }. */
export function editOf(op) {
  if (!op || typeof op !== 'object') throw new TypeError('An edit must be an object, such as { type: "entity.set", id, path, value }');
  if (op.type === 'entity.set') return { entityId: op.id, field: op.path, value: op.value };
  if (op.type === 'entity.move') return { entityId: op.id, field: 'transform.position', value: op.to };
  if (op.type === 'entity.rotate') return { entityId: op.id, field: 'transform.rotation', value: op.to };
  throw new TypeError(`Changing things during Play does not support "${op.type}" yet`);
}

function checkValue(field, value) {
  kindOf(field); // throws for an unsupported field
  if (LIVE_FIELDS[field] === 'color') {
    if (typeof value !== 'string' || !HEX.test(value)) throw new TypeError(`${field} must be a '#rrggbb' colour, got ${JSON.stringify(value)}`);
    return value;
  }
  if (!Array.isArray(value) || value.length !== 3 || !value.every(Number.isFinite)) {
    throw new TypeError(`${field} must be three numbers, got ${JSON.stringify(value)}`);
  }
  return [value[0], value[1], value[2]];
}

function kindOf(field) {
  if (!Object.hasOwn(LIVE_FIELDS, field)) {
    throw new TypeError(`${field} cannot be changed during Play yet`);
  }
  return LIVE_FIELDS[field];
}

function parts(field) {
  return field.split('.');
}

function readField(entity, field) {
  let at = entity;
  for (const key of parts(field)) at = at?.[key];
  return Array.isArray(at) ? [...at] : at;
}

function writeField(entity, field, value) {
  const keys = parts(field);
  const last = keys.pop();
  let at = entity;
  for (let i = 0; i < keys.length; i++) {
    if (!at[keys[i]]) throw new TypeError(`The object has no ${keys.slice(0, i + 1).join('.')}, so ${field} cannot be set`);
    at = at[keys[i]];
  }
  at[last] = value;
}

/**
 * The edit log for one play session.
 * `scene` is the play copy; `sceneId` names the scene being edited; `live(entityId, field, value)` shows the
 * change in the running game.
 */
export function createUserEdits({ scene, sceneId, live }) {
  const log = [];
  return {
    /** Applies one edit and logs it. Throws a readable message when the edit cannot be made. */
    apply(op) {
      const { entityId, field, value } = editOf(op);
      const clean = checkValue(field, value);
      const entity = scene.entities.find((item) => item.id === entityId);
      if (!entity) throw new RangeError(`No object "${entityId}" in this scene. Only objects in the scene can be changed during Play`);
      const from = readField(entity, field);
      writeField(entity, field, Array.isArray(clean) ? [...clean] : clean);
      live(entityId, field, Array.isArray(clean) ? [...clean] : clean);
      const record = { sceneId, entityId, field, from, to: Array.isArray(clean) ? [...clean] : clean };
      log.push(record);
      return structuredClone(record);
    },
    /** Every edit so far, oldest first. Copies: changing one does not change the log. */
    list() {
      return log.map((record) => structuredClone(record));
    },
    get size() { return log.length; },
  };
}
