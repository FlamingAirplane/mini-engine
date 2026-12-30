// Script settings in the Details tab (release 1.2): the fields a script exposes, the values one
// object gives them, and the ready-made behaviours a person can put on an object in one press.
// Pure helpers only; the inspector draws them, and every button starts an action in actions.js.
//
// The scene holds only overrides (core/commands.js script.setting.*): a field the object does not
// set uses the script's default. The five behaviours come from core/behaviours.js; nothing is in a
// scene until it is placed on an object.

import { BEHAVIOURS } from '../../core/behaviours.js';
import { scriptRefs } from '../../core/index.js';
import { freeId } from './files.js';

/** The rows of one attachment: every field the script exposes, with this object's value on it. */
export function settingRows(def, ref = {}) {
  const values = ref?.values ?? {};
  return Object.entries(def?.settings ?? {}).map(([name, field]) => ({
    name,
    label: field.label || name,
    type: field.type,
    def: field.default,
    min: field.min,
    max: field.max,
    value: Object.hasOwn(values, name) ? values[name] : field.default,
    own: Object.hasOwn(values, name),
  }));
}

/** The scripts on an object that expose fields, in the order they sit on it. [{ src, name, rows }] */
export function settingsOf(scene, entity) {
  const out = [];
  for (const ref of scriptRefs(entity ?? {})) {
    const def = scene?.scripts?.[ref.src];
    const rows = settingRows(def, ref);
    if (rows.length > 0) out.push({ src: ref.src, name: def?.name || ref.src, rows });
  }
  return out;
}

/**
 * A short key that changes when the scripts with fields on an object change: which script, and
 * which fields with which shape. Values are left out on purpose - the Details fields refresh on
 * their own - so only a real change (a script comes or goes, a field is added or narrowed) redraws.
 */
export function settingsKey(scene, entity) {
  return settingsOf(scene, entity).map(({ src, rows }) => [src, ...rows.map((row) => [row.name, row.type, row.min, row.max])]);
}

/** The ready-made behaviours a person can put on an object, with what each one does. */
export function behaviourRows(behaviours = BEHAVIOURS) {
  return behaviours.map(({ id, name, description, settings }) => ({
    id, name, description,
    fields: Object.keys(settings ?? {}).length,
  }));
}

/**
 * The commands that put a ready-made behaviour on an object, or { problem } when they cannot.
 * A behaviour is a library script: the first object that takes it brings the text into the scene,
 * and a second object only attaches the same script. The object's own numbers sit in its values.
 */
export function behaviourPlace({ scene, entity, behaviour, playing = false }) {
  const known = BEHAVIOURS.find((one) => one.id === behaviour);
  if (!known) return { problem: 'That behaviour is not one of the five.' };
  if (playing) return { problem: 'Adding a behaviour waits until you press Stop.' };
  if (!entity) return { problem: 'Pick an object first.' };
  const scripts = scene?.scripts ?? {};
  if (scriptRefs(entity).some((ref) => scripts[ref.src]?.source === known.source)) {
    return { problem: `${entity.name} already has ${known.name}.` };
  }
  const existing = Object.entries(scripts).find(([, def]) => def.source === known.source)?.[0];
  const src = existing ?? freeId(known.id, (id) => Object.hasOwn(scripts, id));
  const commands = [];
  if (!existing) commands.push({ type: 'script.behaviour.add', src, behaviour: known.id });
  commands.push({ type: 'script.attach', id: entity.id, src, add: true });
  return { commands, src, message: `Added ${known.name} to ${entity.name}. Its numbers are under its settings.` };
}
