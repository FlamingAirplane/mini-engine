// Prefabs in the editor UI: the plain words, the checks and the undoable commands each button runs.
// The rules themselves are core's (core/prefab.js and the prefab.* commands in core/commands.js);
// this file only reads the scene and plans, so the panels stay free of logic.

/** True when the entity is the main object of a prefab instance, not one of its parts. */
export function isInstanceRoot(entity) {
  return Boolean(entity?.prefab && entity.prefab.child == null);
}

/** A prefab id from a name: letters, digits, _, . and - (core's SLUG_RE, so it starts with a
 * letter or digit), unique in the scene. */
export function prefabIdFor(scene, name) {
  const base = String(name ?? '').replace(/[^A-Za-z0-9_.-]+/g, '-').replace(/^[^A-Za-z0-9]+/, '').slice(0, 48).replace(/[^A-Za-z0-9]+$/, '') || 'prefab';
  let id = base;
  let n = 2;
  while (scene?.prefabs && Object.hasOwn(scene.prefabs, id)) id = `${base}-${n++}`;
  return id;
}

const COMPONENT_WORDS = {
  mesh: 'Shape', material: 'Material', light: 'Light', script: 'Script', collider: 'Solid shape',
  rigidbody: 'Physics', audio: 'Sound', animator: 'Animation', screen: 'Screen',
  reflection: 'Reflection point', blockout: 'Block-out', panel: 'Side panel',
};

/** What one override key means in plain words, for the list in Details. */
export function overrideLabel(key) {
  if (key === 'name') return 'name';
  if (key === 'tags') return 'labels';
  if (key === 'transform.position') return 'place of a part';
  if (key === 'transform.rotation') return 'turn of a part';
  if (key === 'transform.scale') return 'size of a part';
  if (typeof key === 'string' && key.startsWith('components.')) {
    const name = key.slice('components.'.length);
    return (COMPONENT_WORDS[name] ?? name).toLowerCase();
  }
  return key;
}

/**
 * Where an object stands with prefabs: 'none', a copy ('root') or one part of a copy ('child').
 * `name` is the prefab's own name, so "a copy of X" and "a part of X" both name the prefab.
 */
export function prefabInfoOf(scene, entity) {
  if (!entity?.prefab) return { kind: 'none' };
  const template = scene?.prefabs?.[entity.prefab.id];
  const child = entity.prefab.child ?? null;
  const overrides = [...(entity.prefab.overrides ?? [])];
  return { kind: child == null ? 'root' : 'child', id: entity.prefab.id, name: template?.name ?? entity.prefab.id, child, overrides };
}

/**
 * Making a prefab from an object: the command, or a plain reason it cannot happen.
 * The name defaults to the object's own name. A prefab nests one level deep, so a part with
 * parts of its own is refused here, with the words, instead of a bare core CONFLICT.
 */
export function prefabCreatePlan(scene, entity, name) {
  if (!entity) return { problem: 'Pick an object first.' };
  if (entity.prefab) {
    const whose = prefabInfoOf(scene, entity);
    return { problem: entity.prefab.child == null
      ? `${entity.name} is already a copy of the prefab "${whose.name}".`
      : `${entity.name} is part of the prefab "${whose.name}". Make the prefab from the whole object.` };
  }
  const word = String(name ?? entity.name ?? '').trim().slice(0, 120);
  if (!word) return { problem: 'Give the object a name first.' };
  for (const kid of scene.entities.filter((e) => e.parent === entity.id)) {
    // A kid that is itself a whole prefab copy becomes a nested reference; anything else with
    // children of its own cannot come along (core refuses it: one level of nesting).
    if (!isInstanceRoot(kid) && scene.entities.some((e) => e.parent === kid.id)) {
      return { problem: `${kid.name} has objects inside it. A prefab holds its parts one level deep.` };
    }
  }
  const id = prefabIdFor(scene, word);
  return { id, name: word, command: { type: 'prefab.create', id, from: entity.id, name: word },
    message: `${entity.name} is now the reusable prefab "${word}". Its copies follow it.` };
}

/** Putting one more copy of a prefab in the scene, at a free spot the caller picks. */
export function prefabInstantiatePlan(scene, prefabId, pos) {
  const template = scene?.prefabs?.[prefabId];
  if (!template) return { problem: 'That prefab is not in this scene.' };
  const id = scene.nextId('ent');
  return { id, command: { type: 'prefab.instantiate', prefab: prefabId, id, pos },
    message: `Put another ${template.name} in the scene.` };
}

/**
 * Giving a copy's own changes to its prefab ('apply'), or taking the prefab again ('revert').
 * Both take the instance root or one of its parts; core carries the rest.
 */
export function prefabChangePlan(scene, entity, what) {
  if (!entity?.prefab) return { problem: 'This object is not a prefab copy.' };
  const whose = prefabInfoOf(scene, entity);
  if (entity.prefab.overrides.length === 0) return { problem: `${entity.name} has no changes of its own yet.` };
  const command = { type: `prefab.${what}`, id: entity.id };
  const message = what === 'apply'
    ? `${entity.name}'s own changes now belong to the prefab "${whose.name}", so every copy takes them.`
    : `${entity.name} takes the prefab "${whose.name}" again; its own changes are gone.`;
  return { command, message };
}

/** Removing a template, refused while a copy, a leftover part or another prefab still uses it. */
export function prefabRemovePlan(scene, prefabId) {
  const template = scene?.prefabs?.[prefabId];
  if (!template) return { problem: 'That prefab is not in this scene.' };
  const copies = scene.entities.filter((e) => e.prefab?.id === prefabId && e.prefab.child == null).length;
  if (copies > 0) return { problem: `${template.name} still has ${copies} cop${copies === 1 ? 'y' : 'ies'} in the scene. Delete those first.` };
  const parts = scene.entities.filter((e) => e.prefab?.id === prefabId && e.prefab.child != null);
  if (parts.length > 0) {
    return { problem: `${template.name} has no copies left, but ${parts.length === 1 ? 'one part still links' : `${parts.length} parts still link`} to it. Delete ${parts.length === 1 ? 'it' : 'those'} first.` };
  }
  const holder = Object.keys(scene.prefabs).find((pid) => pid !== prefabId && (scene.prefabs[pid].children ?? []).some((c) => c.prefab === prefabId));
  if (holder) return { problem: `${template.name} is used inside the prefab "${scene.prefabs[holder].name}".` };
  return { command: { type: 'prefab.remove', id: prefabId }, message: `Removed the prefab "${template.name}".` };
}

/** The Scene tab's list of prefabs: parts, copies in the scene, and prefabs held inside. */
export function prefabRows(scene) {
  const entities = scene?.entities ?? [];
  return Object.entries(scene?.prefabs ?? {}).map(([id, template]) => ({
    id,
    name: template.name,
    parts: (template.children ?? []).length,
    nested: (template.children ?? []).filter((c) => c.prefab).map((c) => c.prefab),
    copies: entities.filter((e) => e.prefab?.id === id && e.prefab.child == null).length,
  }));
}

/** What must change for the Scene tab's prefab list to draw again: the table and who links to it. */
export function prefabListKey(scene) {
  return JSON.stringify([
    scene?.prefabs ?? {},
    (scene?.entities ?? []).filter((e) => e.prefab).map((e) => [e.id, e.prefab.id, e.prefab.child ?? 0]),
  ]);
}

/** What must match for the Details prefab section to still fit the object. */
export function prefabSignature(entity) {
  return entity?.prefab
    ? [entity.prefab.id, entity.prefab.child ?? null, [...entity.prefab.overrides].sort().join(',')]
    : null;
}
