// Mini Engine core: prefab helpers. Plain ES module, no dependencies, no DOM.
// The rules live in schema.js (validation, normalization); the commands that edit
// prefabs and instances live in commands.js. Here: building instances, reading and
// writing the values an override covers, and saving or restoring state for undo.

import { cloneJson, DEFAULTS } from './schema.js';

const hasOwn = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key);
const COMP_PREFIX = 'components.';

const TRANSFORM_FIELDS = ['position', 'rotation', 'scale'];
const TRANSFORM_PREFIX = 'transform.';

/** True for an override key that covers one field of a plain child's local transform ("transform.position", ...). */
export function isTransformKey(key) {
  return typeof key === 'string' && key.startsWith(TRANSFORM_PREFIX) && TRANSFORM_FIELDS.includes(key.slice(TRANSFORM_PREFIX.length));
}

/**
 * The override key a scene path changes on an instance: "name", "tags", "components.<name>",
 * or "transform.<field>". Root transforms are placement and return null; so do other paths.
 */
export function overrideKeyForPath(path) {
  if (path === 'name' || path === 'tags') return path;
  if (typeof path === 'string' && path.startsWith(COMP_PREFIX)) return `${COMP_PREFIX}${path.split('.')[1]}`;
  if (typeof path === 'string' && isTransformKey(path)) return path;
  return null;
}

/**
 * The template part an override key reads from: the prefab's root (child null) or one plain
 * child ("children[i]"). A child has no "name" of its own unless one is written.
 */
function partOf(prefab, child) {
  if (child === null || child === undefined) return { root: true, holder: prefab.root };
  return { root: false, holder: prefab.children[child] };
}

/** Value of an override key on a template part. Absent components read as null. */
export function templateValue(prefab, key, child = null) {
  const { root, holder } = partOf(prefab, child);
  if (key === 'name') return root ? prefab.name : holder.name ?? DEFAULTS.entityName;
  if (isTransformKey(key)) {
    const field = key.slice(TRANSFORM_PREFIX.length);
    return cloneJson(holder?.transform?.[field] ?? DEFAULTS.transform[field]);
  }
  if (key === 'tags') return cloneJson(holder?.tags ?? []);
  return cloneJson(holder?.components?.[key.slice(COMP_PREFIX.length)] ?? null);
}

/** Writes one override key into a template part. A null component is removed. */
export function setTemplateValue(prefab, key, value, child = null) {
  const { root, holder } = partOf(prefab, child);
  if (key === 'name') {
    if (root) prefab.name = value;
    else holder.name = value;
    return;
  }
  if (isTransformKey(key)) {
    const field = key.slice(TRANSFORM_PREFIX.length);
    holder.transform ??= {};
    holder.transform[field] = cloneJson(value);
    return;
  }
  const target = root ? (prefab.root ??= {}) : holder;
  if (key === 'tags') {
    target.tags = cloneJson(value);
    return;
  }
  const comp = key.slice(COMP_PREFIX.length);
  target.components ??= {};
  if (value === null) delete target.components[comp];
  else target.components[comp] = cloneJson(value);
}

/** Value of an override key on an entity. Absent components read as null. */
export function entityValue(entity, key) {
  if (key === 'name') return entity.name;
  if (isTransformKey(key)) return cloneJson(entity.transform[key.slice(TRANSFORM_PREFIX.length)]);
  if (key === 'tags') return cloneJson(entity.tags ?? []);
  return cloneJson(entity.components[key.slice(COMP_PREFIX.length)] ?? null);
}

/** Writes one override key onto an entity. A null component is removed. */
export function setEntityValue(entity, key, value) {
  if (key === 'name') {
    entity.name = value;
    return;
  }
  if (isTransformKey(key)) {
    entity.transform[key.slice(TRANSFORM_PREFIX.length)] = cloneJson(value);
    return;
  }
  if (key === 'tags') {
    entity.tags = cloneJson(value);
    return;
  }
  const comp = key.slice(COMP_PREFIX.length);
  if (value === null) delete entity.components[comp];
  else entity.components[comp] = cloneJson(value);
}

/**
 * Copies the template's value for each key into every instance of the prefab that does
 * not override that key. Instances that override it keep their own value.
 */
export function propagate(scene, prefabId, keys, child = null) {
  const prefab = scene.prefabs[prefabId];
  for (const entity of scene.entities) {
    if (!entity.prefab || entity.prefab.id !== prefabId) continue;
    if ((entity.prefab.child ?? null) !== child) continue;
    for (const key of keys) {
      if (entity.prefab.overrides.includes(key)) continue;
      setEntityValue(entity, key, templateValue(prefab, key, child));
    }
  }
}

function transformOf(source) {
  const d = DEFAULTS.transform;
  return {
    position: [...(source?.position ?? d.position)],
    rotation: [...(source?.rotation ?? d.rotation)],
    scale: [...(source?.scale ?? d.scale)],
  };
}

function componentsOf(part) {
  const out = {};
  for (const [name, value] of Object.entries(part?.components ?? {})) out[name] = cloneJson(value);
  return out;
}

/**
 * Entities for one new instance of a prefab, root first. Ids come from `freshId`.
 * The root gets the given name and transform; children keep their own local transforms.
 * Nested prefab children are built from their prefab, one level down.
 */
export function buildPrefabInstance(scene, prefabId, { id, name, parent = null, transform, freshId }) {
  const prefab = scene.prefabs[prefabId];
  const overrides = name !== undefined && name !== prefab.name ? ['name'] : [];
  const root = {
    id,
    name: name ?? prefab.name,
    tags: cloneJson(prefab.root?.tags ?? []),
    parent,
    transform: transformOf(transform),
    components: componentsOf(prefab.root),
    prefab: { id: prefabId, overrides },
  };
  const out = [root];
  const addChildren = (template, templateId, parentId) => {
    for (const [index, child] of (template.children ?? []).entries()) {
      if (hasOwn(child, 'prefab')) {
        const target = scene.prefabs[child.prefab];
        const nested = {
          id: freshId(),
          name: target.name,
          tags: cloneJson(target.root?.tags ?? []),
          parent: parentId,
          transform: transformOf(child.transform),
          components: componentsOf(target.root),
          prefab: { id: child.prefab, overrides: [] },
        };
        out.push(nested);
        addChildren(target, child.prefab, nested.id);
      } else {
        out.push({
          id: freshId(),
          name: child.name ?? DEFAULTS.entityName,
          tags: cloneJson(child.tags ?? []),
          parent: parentId,
          transform: transformOf(child.transform),
          components: componentsOf(child),
          prefab: { id: templateId, child: index, overrides: [] },
        });
      }
    }
  };
  addChildren(prefab, prefabId, id);
  return out;
}

/** True for an instance root: an entity linked to a whole prefab, not to one of its child slots. */
export function isInstanceRoot(entity) {
  return Boolean(entity.prefab) && (entity.prefab.child ?? null) === null;
}

/** The parts of the scene a prefab command can change: the prefabs and the entities. */
export function captureState(scene, prefabIds, entityIds) {
  const prefabs = {};
  for (const pid of prefabIds) prefabs[pid] = hasOwn(scene.prefabs, pid) ? cloneJson(scene.prefabs[pid]) : null;
  const entities = {};
  for (const id of entityIds) entities[id] = scene.has(id) ? cloneJson(scene.get(id)) : null;
  return { prefabs, entities };
}

/** Puts a captured state back. Entities are replaced in place; inserts and removals are the commands' job. */
export function restoreState(scene, state) {
  for (const [pid, value] of Object.entries(state.prefabs)) {
    if (value === null) delete scene.prefabs[pid];
    else scene.prefabs[pid] = cloneJson(value);
  }
  for (const [id, value] of Object.entries(state.entities)) {
    if (value === null || !scene.has(id)) continue;
    const index = scene.entities.indexOf(scene.get(id));
    const copy = cloneJson(value);
    scene.entities[index] = copy;
    scene._index.set(id, copy);
  }
}

/** Stored form of a prefab after one value changed, for validation before it is written. */
export function withTemplateValue(prefab, key, value, child = null) {
  const next = cloneJson(prefab);
  setTemplateValue(next, key, value, child);
  return next;
}

/** A component value for a leaf edit ("components.<name>.<field>"), or null when the component is absent. */
export function componentWithLeaf(prefab, comp, field, value, child = null) {
  const { root, holder } = partOf(prefab, child);
  const next = cloneJson((root ? prefab.root : holder)?.components?.[comp] ?? {});
  if (value === null) delete next[field];
  else next[field] = cloneJson(value);
  return next;
}
