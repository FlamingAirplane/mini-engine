// Mini Engine core: the command registry and every built-in command.
// Every edit (editor, CLI, script or test) goes through these handlers.
//
// Handler contract (internal):
//   do(scene, args)              -> { result, undoData }
//   undo(scene, args, undoData)  -> { result, redoData }
//   redo(scene, args, redoData)  -> { result, undoData }
// All results and undo/redo data are plain JSON.

import { EngineError, ValidationError } from './errors.js';
import {
  PRIMITIVES,
  ASSET_KINDS,
  LIGHT_TYPES,
  COLLIDER_SHAPES,
  RIGIDBODY_TYPES,
  LOOP_MODES,
  DEFAULTS,
  ENTITY_ID_RE,
  SLUG_RE,
  COLOR_RE,
  LIMITS,
  scriptRefs,
  SETTINGS_MAX,
  SETTING_NAME_RE,
  settingProblem,
  validateSettingDef,
  isPlainObject,
  isFiniteNumber,
  isVec3,
  cloneJson,
  validateScene,
  validateEntityInScene,
  validateBlocks,
  validateBookmarks,
  normalizeBookmark,
  normalizeEntity,
  normalizeComponent,
  SCREEN_ASSET_KINDS,
  validateAssetEntry,
  validateMoods,
  normalizeMoods,
  normalizeRetro,
  COMPONENT_NAMES,
  validatePrefabTable,
  normalizePrefabs,
  validateScripts,
} from './schema.js';
import { validateStoryConfig, normalizeStoryConfig, STORY_COMPONENT_KEYS } from './story-schema.js';
import {
  overrideKeyForPath,
  templateValue,
  setTemplateValue,
  entityValue,
  setEntityValue,
  propagate,
  buildPrefabInstance,
  captureState,
  restoreState,
  withTemplateValue,
  componentWithLeaf,
  isTransformKey,
  isInstanceRoot,
} from './prefab.js';
import { PANEL_KEYS } from './panel-schema.js';
import {
  ARRANGE_EPS, ARRANGE_AXES, ALIGN_EDGES, ALIGN_REFERENCES, DISTRIBUTE_SPACINGS,
  planAlign, planDistribute, snapDistance, moveChange, resolveSelection,
} from './geometry.js';
import { CLIP_FORMAT, CLIP_VERSION, buildClip } from './clipboard.js';
import { BEHAVIOURS, behaviourById } from './behaviours.js';
import { MATERIAL_LOOK_KEYS, MATERIAL_MAP_KEYS, LOOK_KEYS, PLERIA_KEYS, REFLECTION_KEYS, REFLECTION_MAX, normalizeEnvironment, normalizeLookEffects, normalizePleria } from './schema-look.js';

const registry = new Map();
/** Set of built-in command names. */
export const COMMAND_TYPES = new Set();

export function defineCommand(type, handler) {
  if (typeof type !== 'string' || type.length === 0) throw new EngineError('INVALID_ARGUMENT', 'Command type must be a non-empty string.');
  if (!isPlainObject(handler) || typeof handler.do !== 'function' || typeof handler.undo !== 'function' || typeof handler.redo !== 'function') {
    throw new EngineError('INVALID_ARGUMENT', `Command "${type}" needs do, undo and redo functions.`);
  }
  registry.set(type, { type, do: handler.do, undo: handler.undo, redo: handler.redo });
  COMMAND_TYPES.add(type);
}

export function getCommand(type) {
  return registry.get(type);
}

// ---------------------------------------------------------------------------
// Argument helpers

function bad(message) {
  return new EngineError('INVALID_ARGUMENT', message);
}

function show(value) {
  if (value === undefined) return 'undefined';
  let text;
  try {
    text = JSON.stringify(value);
  } catch {
    text = String(value);
  }
  if (text === undefined) text = String(value);
  return text.length > 60 ? `${text.slice(0, 57)}...` : text;
}

function checkArgs(args, allowed, type) {
  if (!isPlainObject(args)) throw bad(`Command "${type}" needs an arguments object, got ${show(args)}.`);
  for (const key of Object.keys(args)) {
    if (key === 'type') continue; // the command envelope, shared with History entries
    if (!allowed.includes(key)) throw bad(`Unknown argument "${key}" for ${type}. Allowed: ${allowed.join(', ')}.`);
  }
  return args;
}

function requireEntity(scene, id) {
  if (typeof id !== 'string' || id.length === 0) throw bad(`"id" must be an entity id, got ${show(id)}.`);
  return scene.require(id);
}

function readVec(value, name) {
  if (!isVec3(value)) throw bad(`"${name}" must be an array of 3 finite numbers [x, y, z], got ${show(value)}.`);
  return [value[0], value[1], value[2]];
}

function readColor(value, name) {
  if (typeof value !== 'string' || !COLOR_RE.test(value)) throw bad(`"${name}" must be a #rrggbb colour, got ${show(value)}.`);
  return value.toLowerCase();
}

function readSlug(value, name) {
  if (typeof value !== 'string' || !SLUG_RE.test(value)) throw bad(`"${name}" must match ${SLUG_RE} (letters, digits, _, . and -), got ${show(value)}.`);
  return value;
}

function readAssetKind(value) {
  if (!ASSET_KINDS.includes(value)) throw bad(`"kind" must be one of ${ASSET_KINDS.join(', ')}, got ${show(value)}.`);
  return value;
}

function checkIdUnique(scene, id) {
  if (scene.has(id)) throw new EngineError('CONFLICT', `Entity "${id}" already exists.`);
}

/** Refuses reflection points above the limit: a scene file with more of them does not open. */
function checkReflectionRoom(scene, added = 0) {
  const count = added + scene.entities.filter((entity) => entity.components.reflection).length;
  if (count <= REFLECTION_MAX) return [];
  return [{ path: 'components.reflection', message: `at most ${REFLECTION_MAX} reflection points in one scene, found ${count}` }];
}

function assetLabel(kind) {
  return { models: 'model', textures: 'texture', audio: 'audio', references: 'reference picture', videos: 'video', environments: 'surroundings', stories: 'story' }[kind];
}

function deriveAssetId(src) {
  const base = String(src).split(/[\\/]/).pop() || 'model';
  const cleaned = base
    .replace(/\.(glb|gltf)$/i, '')
    .replace(/[^A-Za-z0-9_.-]+/g, '_')
    .replace(/^[^A-Za-z0-9]+/, '')
    .slice(0, 60);
  return cleaned || 'model';
}

// ---------------------------------------------------------------------------
// entity.add / remove / duplicate

defineCommand('entity.add', {
  do(scene, args) {
    checkArgs(args, ['kind', 'name', 'pos', 'rot', 'scale', 'color', 'parent', 'tags', 'id', 'src', 'asset', 'assetName', 'animations'], 'entity.add');
    const kind = args.kind;
    if (!(kind === 'empty' || kind === 'glb' || PRIMITIVES.includes(kind))) {
      throw bad(`"kind" must be one of empty, glb, ${PRIMITIVES.join(', ')}, got ${show(kind)}.`);
    }
    const id = args.id === undefined ? scene.nextId('ent') : args.id;
    if (typeof id !== 'string' || !ENTITY_ID_RE.test(id)) throw bad(`"id" must match ${ENTITY_ID_RE}, got ${show(args.id)}.`);
    checkIdUnique(scene, id);

    const pos = args.pos === undefined ? [0, 0, 0] : readVec(args.pos, 'pos');
    const rot = args.rot === undefined ? [0, 0, 0] : readVec(args.rot, 'rot');
    const scale = args.scale === undefined ? [1, 1, 1] : readVec(args.scale, 'scale');
    let parent = args.parent === undefined ? null : args.parent;
    if (parent !== null) {
      if (typeof parent !== 'string' || !ENTITY_ID_RE.test(parent)) throw bad(`"parent" must be an entity id or null, got ${show(parent)}.`);
      if (!scene.has(parent)) throw new EngineError('NOT_FOUND', `Parent entity "${parent}" not found.`);
    }
    const tags = args.tags === undefined ? [] : args.tags;
    if (!Array.isArray(tags)) throw bad(`"tags" must be an array of strings, got ${show(tags)}.`);
    let color;
    if (args.color !== undefined && args.color !== null) color = readColor(args.color, 'color');

    const components = {};
    let addedAsset = null;
    let defaultName;
    let assetId = null;

    if (kind === 'empty') {
      defaultName = 'Empty';
      if (args.src !== undefined) throw bad('"src" is only valid for kind "glb".');
      if (args.asset !== undefined || args.assetName !== undefined) throw bad('"asset" and "assetName" are only valid for kind "glb".');
      if (args.animations !== undefined) throw bad('"animations" is only valid for kind "glb".');
    } else if (kind === 'glb') {
      if (typeof args.src !== 'string' || args.src.trim().length === 0) throw bad(`"src" is required for kind "glb" (a .glb or .gltf path or URI), got ${show(args.src)}.`);
      const src = args.src;
      if (args.asset !== undefined) assetId = readSlug(args.asset, 'asset');
      else assetId = deriveAssetId(src);
      if (args.assetName !== undefined && (typeof args.assetName !== 'string' || args.assetName.length < 1 || args.assetName.length > 120)) {
        throw bad(`"assetName" must be a string of 1 to 120 characters, got ${show(args.assetName)}.`);
      }
      const existing = hasOwn(scene.assets.models, assetId) ? scene.assets.models[assetId] : undefined;
      if (existing) {
        if (existing.uri !== src) {
          throw new EngineError('CONFLICT', `Model asset "${assetId}" already exists. Use another "asset" id, or the same "src".`);
        }
      } else {
        const entry = { uri: src };
        if (args.assetName !== undefined) entry.name = args.assetName;
        addedAsset = { kind: 'models', id: assetId, entry };
      }
      components.mesh = normalizeComponent('mesh', { model: assetId });
      if (color !== undefined) components.material = normalizeComponent('material', { color });
      if (args.animations !== undefined) {
        if (!Array.isArray(args.animations)) throw bad(`"animations" must be an array of clips {name, duration, tracks}, got ${show(args.animations)}.`);
        const clips = [];
        for (let i = 0; i < args.animations.length; i++) {
          const clip = args.animations[i];
          if (!isPlainObject(clip) || typeof clip.name !== 'string' || clip.name.length === 0) throw bad(`"animations[${i}].name" must be a non-empty string.`);
          clips.push({ name: clip.name, duration: clip.duration ?? 0, tracks: clip.tracks ?? 0 });
        }
        if (clips.length > 0) {
          components.animator = normalizeComponent('animator', { clips, defaultClip: clips[0].name, loop: 'repeat', speed: 1, autoplay: true });
        }
      }
      defaultName = args.assetName ?? (existing && existing.name) ?? assetId;
    } else {
      defaultName = kind[0].toUpperCase() + kind.slice(1);
      if (args.src !== undefined) throw bad('"src" is only valid for kind "glb".');
      if (args.asset !== undefined || args.assetName !== undefined) throw bad('"asset" and "assetName" are only valid for kind "glb".');
      if (args.animations !== undefined) throw bad('"animations" is only valid for kind "glb".');
      components.mesh = { primitive: kind };
      components.material = normalizeComponent('material', color !== undefined ? { color } : {});
    }

    const raw = {
      id,
      name: args.name === undefined ? defaultName : args.name,
      tags,
      parent,
      transform: { position: pos, rotation: rot, scale },
      components,
    };
    const entity = normalizeEntity(raw);
    // The new model asset must exist before the entity that uses it can be checked.
    if (addedAsset) scene.assets.models[addedAsset.id] = cloneJson(addedAsset.entry);
    try {
      const errors = validateEntityInScene(scene, entity);
      if (errors.length) throw new ValidationError(errors, 'Invalid new entity');
      scene._insert(entity);
    } catch (err) {
      if (addedAsset) delete scene.assets.models[addedAsset.id];
      throw err;
    }
    const index = scene.entities.length - 1; // appended above; avoid an O(n) search
    return {
      result: entity,
      undoData: { id: entity.id, index, addedAsset: addedAsset ? cloneJson(addedAsset) : null },
    };
  },

  undo(scene, args, data) {
    if (!scene.has(data.id)) throw new EngineError('CONFLICT', `Cannot undo add: entity "${data.id}" no longer exists.`);
    const entries = scene._removeMany([data.id]);
    if (data.addedAsset) delete scene.assets.models[data.addedAsset.id];
    return {
      result: { removed: data.id },
      redoData: {
        entity: cloneJson(entries[0].entity),
        index: entries[0].index,
        addedAsset: data.addedAsset ? cloneJson(data.addedAsset) : null,
      },
    };
  },

  redo(scene, args, data) {
    if (scene.has(data.entity.id)) throw new EngineError('CONFLICT', `Cannot redo add: entity "${data.entity.id}" already exists.`);
    if (data.addedAsset) scene.assets.models[data.addedAsset.id] = cloneJson(data.addedAsset.entry);
    const entity = cloneJson(data.entity);
    scene._insert(entity, data.index);
    return {
      result: entity,
      undoData: { id: entity.id, index: data.index, addedAsset: data.addedAsset ? cloneJson(data.addedAsset) : null },
    };
  },
});

defineCommand('entity.remove', {
  do(scene, args) {
    checkArgs(args, ['id'], 'entity.remove');
    const entity = requireEntity(scene, args.id);
    const ids = [entity.id, ...scene.descendants(entity.id).map((e) => e.id)];
    const removed = scene._removeMany(ids);
    const entries = removed.map(({ index, entity: e }) => ({ index, entity: cloneJson(e) }));
    return { result: { id: entity.id, removed: ids }, undoData: { entries, moods: dropFromMoods(scene, ids) } };
  },

  undo(scene, args, data) {
    scene._insertMany(data.entries.map(({ index, entity }) => ({ index, entity: cloneJson(entity) })));
    for (const [id, mood] of Object.entries(data.moods ?? {})) scene.moods[id] = cloneJson(mood);
    const ids = data.entries.map((e) => e.entity.id);
    return { result: { restored: ids }, redoData: { ids } };
  },

  redo(scene, args, data) {
    const removed = scene._removeMany(data.ids);
    if (removed.length !== data.ids.length) throw new EngineError('CONFLICT', 'Cannot redo remove: some entities are already missing.');
    const entries = removed.map(({ index, entity }) => ({ index, entity: cloneJson(entity) }));
    return { result: { removed: data.ids }, undoData: { entries, moods: dropFromMoods(scene, data.ids) } };
  },
});

/** Takes removed objects out of the moods. Returns the changed moods as they were, for undo. */
function dropFromMoods(scene, ids) {
  const gone = new Set(ids);
  const before = {};
  for (const [moodId, mood] of Object.entries(scene.moods)) {
    const named = Object.keys(mood.entities ?? {}).filter((id) => gone.has(id));
    if (named.length === 0) continue;
    before[moodId] = cloneJson(mood);
    for (const id of named) delete mood.entities[id];
    if (Object.keys(mood.entities).length === 0) delete mood.entities;
  }
  return before;
}

defineCommand('entity.duplicate', {
  do(scene, args) {
    checkArgs(args, ['id', 'deep'], 'entity.duplicate');
    const original = requireEntity(scene, args.id);
    const deep = args.deep === undefined ? true : args.deep;
    if (typeof deep !== 'boolean') throw bad(`"deep" must be a boolean, got ${show(deep)}.`);

    const sources = [original, ...(deep ? scene.descendants(original.id) : [])];
    const idMap = new Map();
    const taken = new Set();
    for (const src of sources) {
      let fresh = scene.nextId('ent');
      for (let n = 2; taken.has(fresh); n++) fresh = `${scene.nextId('ent')}_${n}`;
      taken.add(fresh);
      idMap.set(src.id, fresh);
    }
    const reflections = sources.filter((e) => e.components.reflection).length;
    const errors = reflections > 0 ? checkReflectionRoom(scene, reflections) : [];
    if (errors.length) throw new ValidationError(errors, `Cannot duplicate entity "${original.id}"`);
    const sourceIds = new Set(sources.map((e) => e.id));
    let at = 0;
    for (let i = 0; i < scene.entities.length; i++) if (sourceIds.has(scene.entities[i].id)) at = i + 1;

    const copies = [];
    for (const src of sources) {
      const copy = cloneJson(src);
      copy.id = idMap.get(src.id);
      if (src.id === original.id) {
        copy.parent = src.parent;
        copy.name = `${src.name} copy`.slice(0, 200);
        // The copy's name is its own, so it stays when the template is renamed.
        if (copy.prefab && !copy.prefab.overrides.includes('name')) copy.prefab.overrides.push('name');
      } else {
        copy.parent = idMap.get(src.parent);
      }
      scene._insert(copy, at++);
      copies.push(copy);
    }
    return {
      result: copies[0],
      undoData: { ids: copies.map((c) => c.id) },
    };
  },

  undo(scene, args, data) {
    const removed = scene._removeMany(data.ids);
    const entries = removed.map(({ index, entity }) => ({ index, entity: cloneJson(entity) }));
    return { result: { removed: data.ids }, redoData: { entries } };
  },

  redo(scene, args, data) {
    const entries = [...data.entries].sort((a, b) => a.index - b.index);
    scene._insertMany(entries.map(({ index, entity }) => ({ index, entity: cloneJson(entity) })));
    const ids = entries.map((e) => e.entity.id);
    return { result: scene.get(ids[0]), undoData: { ids } };
  },
});

// ---------------------------------------------------------------------------
// Transforms: entity.move / entity.rotate / entity.scale

function defineVectorCommand(type, field, mode) {
  defineCommand(type, {
    do(scene, args) {
      checkArgs(args, ['id', 'to', 'by'], type);
      const entity = requireEntity(scene, args.id);
      const hasTo = args.to !== undefined;
      const hasBy = args.by !== undefined;
      if (hasTo && hasBy) throw bad(`Provide either "to" or "by" for ${type}, not both.`);
      if (!hasTo && !hasBy) throw bad(`Provide "to" (absolute) or "by" (relative) for ${type}.`);
      const old = entity.transform[field].slice();
      let next;
      if (hasTo) {
        next = readVec(args.to, 'to');
      } else {
        const delta = readVec(args.by, 'by');
        if (mode === 'set') next = delta;
        else if (mode === 'mul') next = [old[0] * delta[0], old[1] * delta[1], old[2] * delta[2]];
        else next = [old[0] + delta[0], old[1] + delta[1], old[2] + delta[2]];
        if (!isVec3(next)) throw bad(`"by" makes the ${field} too large a number, from ${show(old)} by ${show(delta)}.`);
      }
      entity.transform[field] = next;
      return { result: next.slice(), undoData: { old } };
    },

    undo(scene, args, data) {
      const entity = requireEntity(scene, args.id);
      const current = entity.transform[field].slice();
      entity.transform[field] = data.old.slice();
      return { result: data.old.slice(), redoData: { next: current } };
    },

    redo(scene, args, data) {
      const entity = requireEntity(scene, args.id);
      const current = entity.transform[field].slice();
      entity.transform[field] = data.next.slice();
      return { result: data.next.slice(), undoData: { old: current } };
    },
  });
}

defineVectorCommand('entity.move', 'position', 'add');
defineVectorCommand('entity.rotate', 'rotation', 'add');
defineVectorCommand('entity.scale', 'scale', 'mul');

// ---------------------------------------------------------------------------
// Arranging: entity.align, entity.distribute, entity.snap, entity.paste (planners in geometry.js,
// clips in clipboard.js). Each one is a single undo step.

function readFinite(value, name) {
  if (typeof value !== 'number' || !Number.isFinite(value)) throw bad(`"${name}" must be a finite number, got ${show(value)}.`);
  return value;
}

function readChoice(value, options, name) {
  if (!options.includes(value)) throw bad(`"${name}" must be one of ${options.join(', ')}, got ${show(value)}.`);
  return value;
}

/** Picked objects that move: at least `min` of them, none inside another picked one. */
function selectedRoots(scene, ids, min, type) {
  if (!Array.isArray(ids) || ids.length === 0) throw bad(`"ids" must be a list of entity ids for ${type}.`);
  for (const id of ids) if (typeof id !== 'string' || id.length === 0) throw bad(`"ids" must hold entity ids, got ${show(id)}.`);
  const roots = resolveSelection(scene, ids);
  if (roots.length < min) throw bad(`${type} needs at least ${min} objects that are not inside one another, got ${roots.length}.`);
  return roots;
}

function setPositions(scene, changes, which) {
  for (const change of changes) scene.require(change.id).transform.position = change[which].slice();
}

function defineArrangeCommand(type, plan, resultOf) {
  defineCommand(type, {
    do(scene, args) {
      const { planned, result } = plan(scene, args);
      setPositions(scene, planned.changes, 'to');
      return { result: resultOf(planned, result), undoData: { changes: planned.changes } };
    },
    undo(scene, args, data) {
      setPositions(scene, data.changes, 'from');
      return { result: { moved: data.changes.map((c) => c.id) }, redoData: data };
    },
    redo(scene, args, data) {
      setPositions(scene, data.changes, 'to');
      return { result: { moved: data.changes.map((c) => c.id) }, undoData: data };
    },
  });
}

defineArrangeCommand('entity.align', (scene, args) => {
  checkArgs(args, ['ids', 'axis', 'edge', 'reference'], 'entity.align');
  const roots = selectedRoots(scene, args.ids, 2, 'entity.align');
  const axis = readChoice(args.axis, ARRANGE_AXES, 'axis');
  const edge = readChoice(args.edge === undefined ? 'centre' : args.edge, ALIGN_EDGES, 'edge');
  const reference = readChoice(args.reference === undefined ? 'selection' : args.reference, ALIGN_REFERENCES, 'reference');
  return { planned: planAlign(scene, roots, { axis, edge, reference }), result: { axis, edge, reference } };
}, (planned, info) => ({ ...info, target: planned.target, moved: planned.changes.map((c) => c.id) }));

defineArrangeCommand('entity.distribute', (scene, args) => {
  checkArgs(args, ['ids', 'axis', 'spacing'], 'entity.distribute');
  const roots = selectedRoots(scene, args.ids, 3, 'entity.distribute');
  const axis = readChoice(args.axis, ARRANGE_AXES, 'axis');
  const spacing = readChoice(args.spacing === undefined ? 'centres' : args.spacing, DISTRIBUTE_SPACINGS, 'spacing');
  return { planned: planDistribute(scene, roots, { axis, spacing }), result: { axis, spacing } };
}, (planned, info) => ({ ...info, order: planned.order, moved: planned.changes.map((c) => c.id) }));

defineCommand('entity.snap', {
  do(scene, args) {
    checkArgs(args, ['ids', 'floorY'], 'entity.snap');
    const roots = selectedRoots(scene, args.ids, 1, 'entity.snap');
    const floorY = args.floorY === undefined ? 0 : readFinite(args.floorY, 'floorY');
    const changes = [];
    try {
      // Each object lands on what is below it after the ones before it have moved.
      for (const root of roots) {
        const entity = scene.require(root.id);
        const drop = snapDistance(scene, entity, { floorY });
        if (Math.abs(drop) <= ARRANGE_EPS) continue;
        const change = moveChange(scene, entity, [0, drop, 0]);
        entity.transform.position = change.to.slice();
        changes.push(change);
      }
    } catch (err) {
      setPositions(scene, changes, 'from');
      throw err;
    }
    return { result: { floorY, moved: changes.map((c) => c.id) }, undoData: { changes } };
  },
  undo(scene, args, data) {
    setPositions(scene, data.changes, 'from');
    return { result: { moved: data.changes.map((c) => c.id) }, redoData: data };
  },
  redo(scene, args, data) {
    setPositions(scene, data.changes, 'to');
    return { result: { moved: data.changes.map((c) => c.id) }, undoData: data };
  },
});

function sameJson(a, b) {
  return JSON.stringify(a) === JSON.stringify(b);
}

function readClip(value) {
  if (!isPlainObject(value) || value.format !== CLIP_FORMAT) {
    throw bad(`"clip" must be a clip made by "copy" (format "${CLIP_FORMAT}"), got ${show(value?.format)}.`);
  }
  if (value.version !== CLIP_VERSION) throw bad(`Unsupported clip version ${show(value.version)}. This build reads version ${CLIP_VERSION} only.`);
  if (!Array.isArray(value.entities) || value.entities.length === 0) throw bad('"clip" holds no entities.');
  const seen = new Set();
  for (const entity of value.entities) {
    if (!isPlainObject(entity) || typeof entity.id !== 'string') throw bad('every entity in a clip needs an "id".');
    if (seen.has(entity.id)) throw bad(`The clip lists entity "${entity.id}" twice.`);
    seen.add(entity.id);
  }
  for (const key of ['assets', 'scripts', 'prefabs']) {
    if (value[key] !== undefined && !isPlainObject(value[key])) throw bad(`"${key}" in a clip must be an object.`);
  }
  return cloneJson(value);
}

function applyAdditions(scene, added) {
  for (const a of added.assets) {
    scene.assets[a.kind] ??= {};
    scene.assets[a.kind][a.id] = cloneJson(a.entry);
  }
  for (const s of added.scripts) scene.scripts[s.src] = cloneJson(s.entry);
  for (const p of added.prefabs) scene.prefabs[p.id] = cloneJson(p.entry);
}

function removeAdditions(scene, added) {
  for (const a of added.assets) delete scene.assets[a.kind][a.id];
  for (const s of added.scripts) delete scene.scripts[s.src];
  for (const p of added.prefabs) delete scene.prefabs[p.id];
}

defineCommand('entity.paste', {
  do(scene, args) {
    checkArgs(args, ['clip', 'parent', 'offset'], 'entity.paste');
    const clip = readClip(args.clip);
    const parent = args.parent === undefined || args.parent === null ? null : requireEntity(scene, args.parent).id;
    const offset = args.offset === undefined ? [0, 0, 0] : readVec(args.offset, 'offset');
    // Check everything on a copy first: a refused paste changes nothing.
    const data = scene.toJSON();
    const added = { assets: [], scripts: [], prefabs: [] };

    for (const kind of Object.keys(clip.assets ?? {})) {
      for (const [id, entry] of Object.entries(clip.assets[kind])) {
        const current = data.assets[kind]?.[id];
        if (current !== undefined) {
          if (!sameJson(current, entry)) throw new EngineError('CONFLICT', `Cannot paste: ${assetLabel(kind)} asset "${id}" already exists in this scene with other contents.`);
          continue;
        }
        data.assets[kind] ??= {};
        data.assets[kind][id] = cloneJson(entry);
        added.assets.push({ kind, id, entry: cloneJson(entry) });
      }
    }
    for (const [src, entry] of Object.entries(clip.scripts ?? {})) {
      const current = data.scripts[src];
      if (current !== undefined) {
        if (!sameJson(current, entry)) throw new EngineError('CONFLICT', `Cannot paste: script "${src}" already exists in this scene with other contents.`);
        continue;
      }
      data.scripts[src] = cloneJson(entry);
      added.scripts.push({ src, entry: cloneJson(entry) });
    }
    for (const [id, entry] of Object.entries(clip.prefabs ?? {})) {
      const current = data.prefabs?.[id];
      if (current !== undefined) {
        if (!sameJson(current, entry)) throw new EngineError('CONFLICT', `Cannot paste: prefab "${id}" already exists in this scene with other contents.`);
        continue;
      }
      data.prefabs ??= {};
      data.prefabs[id] = cloneJson(entry);
      added.prefabs.push({ id, entry: cloneJson(entry) });
    }

    // Fresh ids, as duplicate makes them. A clip entity whose parent is not in the clip is a root.
    const taken = new Set(scene.entities.map((e) => e.id));
    const idMap = new Map();
    for (const entity of clip.entities) {
      let fresh = scene.nextId('ent');
      for (let n = 2; taken.has(fresh); n++) fresh = `${scene.nextId('ent')}_${n}`;
      taken.add(fresh);
      idMap.set(entity.id, fresh);
    }
    const created = [];
    const roots = [];
    for (const src of clip.entities) {
      const copy = cloneJson(src);
      copy.id = idMap.get(src.id);
      const inside = typeof src.parent === 'string' && idMap.has(src.parent);
      copy.parent = inside ? idMap.get(src.parent) : parent;
      if (!inside) {
        roots.push(copy.id);
        if (copy.transform && Array.isArray(copy.transform.position)) {
          copy.transform.position = copy.transform.position.map((v, i) => v + offset[i]);
        }
      }
      created.push(copy);
    }

    const reflections = created.filter((e) => e.components?.reflection).length;
    const reflectionErrors = reflections > 0 ? checkReflectionRoom(scene, reflections) : [];
    if (reflectionErrors.length) throw new ValidationError(reflectionErrors, 'Cannot paste these objects');
    data.entities = [...data.entities, ...created];
    const check = validateScene(data);
    if (!check.ok) throw new ValidationError(check.errors, 'Cannot paste these objects');

    applyAdditions(scene, added);
    const at = scene.entities.length;
    created.forEach((copy, i) => scene._insert(cloneJson(copy), at + i));
    const ids = created.map((e) => e.id);
    return {
      result: { ids, roots },
      undoData: { ids, entities: created.map((e) => cloneJson(e)), added },
    };
  },

  undo(scene, args, data) {
    scene._removeMany(data.ids);
    removeAdditions(scene, data.added);
    return { result: { removed: data.ids }, redoData: data };
  },

  redo(scene, args, data) {
    applyAdditions(scene, data.added);
    const at = scene.entities.length;
    data.entities.forEach((entity, i) => scene._insert(cloneJson(entity), at + i));
    return { result: { ids: data.ids }, undoData: data };
  },
});

// ---------------------------------------------------------------------------
// entity.set (generic property setter with precise undo)

const LEAF_KEYS = Object.freeze({
  mesh: ['primitive', 'model', 'castShadow', 'receiveShadow'],
  material: ['color', 'roughness', 'metalness', 'texture', 'opacity', 'emissive', 'absorb', 'transmit', 'scatter', 'acoustic', ...MATERIAL_LOOK_KEYS],
  light: ['type', 'color', 'intensity', 'distance', 'angle', 'penumbra', 'castShadow', 'ground', 'decay'],
  script: ['src', 'enabled', 'more'],
  collider: ['shape', 'size', 'radius', 'height', 'offset', 'isTrigger'],
  rigidbody: ['type', 'mass', 'friction', 'restitution', 'linearDamping', 'angularDamping', 'gravityScale', 'layer', 'mask', 'character'],
  audio: ['sound', 'volume', 'loop', 'playOnStart'],
  animator: ['clips', 'defaultClip', 'loop', 'speed', 'autoplay'],
  screen: ['show', 'asset', 'size', 'rate', 'pixelated', 'glow', 'face', 'loop', 'muted', 'sharp', 'effects', 'sheet'],
  reflection: [...REFLECTION_KEYS],
  blockout: ['width', 'height', 'depth', 'holes', 'repeat'],
  panel: [...PANEL_KEYS],
  particles: ['effect', 'amount', 'size', 'speed', 'color', 'playOnStart'],
  story: [...STORY_COMPONENT_KEYS],
});

// Fields that a component holds only when they differ from the default: null takes them out again.
const OPTIONAL_LEAVES = Object.freeze({
  light: ['ground', 'decay'],
  screen: ['asset', 'size', 'rate', 'pixelated', 'glow', 'face', 'loop', 'muted', 'sharp', 'effects', 'sheet'],
  material: ['absorb', 'transmit', 'scatter', 'acoustic', ...MATERIAL_LOOK_KEYS],
  reflection: [...REFLECTION_KEYS],
  panel: [...PANEL_KEYS],
  particles: ['color'],
});

const LEAF_KEYS_SET = Object.freeze(Object.fromEntries(Object.entries(LEAF_KEYS).map(([k, v]) => [k, new Set(v)])));
const OPTIONAL_LEAVES_SET = Object.freeze(Object.fromEntries(Object.entries(OPTIONAL_LEAVES).map(([k, v]) => [k, new Set(v)])));

const COMPONENT_LIST = Object.keys(LEAF_KEYS);
const SCENE_SET_PATHS = [
  'name',
  'settings.sky.color',
  'settings.fog.enabled',
  'settings.fog.color',
  'settings.fog.near',
  'settings.fog.far',
  'settings.gravity',
  'settings.ambient.color',
  'settings.ambient.intensity',
  'settings.camera.position',
  'settings.camera.target',
  'settings.camera.fov',
  'settings.fog.density',
  'settings.look.retro',
  'settings.look.retro.lines',
  'settings.look.retro.palette',
  'settings.look.retro.dither',
  'settings.look.retro.swaps',
  'settings.look.pleria',
  ...PLERIA_KEYS.map((key) => `settings.look.pleria.${key}`),
  ...LOOK_KEYS.map((key) => `settings.look.${key}`),
  'settings.mood',
  'settings.environment',
  'settings.environment.show',
  'settings.environment.light',
  'settings.environment.turn',
  'settings.environment.blur',
  'settings.environment.tint',
  'settings.quality',
  'settings.audio.limiter',
  // Ray-traced sound: off unless rays is true; no raysQuality means the player picks by device.
  'settings.audio.rays',
  'settings.audio.raysQuality',
  'settings.audio.bassMono.enabled',
  'settings.audio.bassMono.crossover',
  // Screen fit (settings.screen): optional, so null takes one out. Stored only when not the default.
  'settings.screen.fit',
  'settings.screen.aspect',
  'settings.screen.fullscreen',
  'settings.screen.turnNotice',
  // First-person walking (settings.walk): optional, so null takes one out. Off unless enabled is true.
  'settings.walk.enabled',
  'settings.walk.speed',
  'settings.walk.eye',
];
// Settings that a scene holds only when they differ from the default. They read as null when absent.
const OPTIONAL_SCENE_PATHS = new Set(SCENE_SET_PATHS.slice(SCENE_SET_PATHS.indexOf('settings.fog.density')));

function hasOwn(obj, key) {
  return Object.prototype.hasOwnProperty.call(obj, key);
}

function parseSetPath(path) {
  if (typeof path !== 'string' || path.length === 0) throw bad('"path" must be a non-empty string.');
  if (path === 'name' || path === 'tags') return { kind: 'root', key: path };
  if (path === 'id') throw bad('Property "id" cannot be changed.');
  if (path === 'parent') throw bad('Use the entity.parent command to change a parent (CLI: parent <id> <parentId|none>).');
  if (path === 'transform' || path === 'components') throw bad(`Setting the whole "${path}" object is not supported; set one of its fields instead.`);
  if (path.startsWith('transform.')) {
    const key = path.slice('transform.'.length);
    if (!['position', 'rotation', 'scale'].includes(key)) throw bad(`Unknown property path "${path}". Transform paths: transform.position, transform.rotation, transform.scale.`);
    return { kind: 'transform', key };
  }
  if (path.startsWith('components.')) {
    const parts = path.split('.');
    const comp = parts[1];
    if (!hasOwn(LEAF_KEYS_SET, comp)) throw bad(`Unknown component "${comp}" in path "${path}". Components: ${COMPONENT_LIST.join(', ')}.`);
    if (parts.length === 2) return { kind: 'component', comp };
    if (parts.length === 3) {
      if (!LEAF_KEYS_SET[comp].has(parts[2])) throw bad(`Unknown property "${parts[2]}" for component "${comp}". Allowed: ${LEAF_KEYS[comp].join(', ')}.`);
      return { kind: 'leaf', comp, key: parts[2] };
    }
    throw bad(`Unknown property path "${path}".`);
  }
  throw bad(`Unknown property path "${path}". Valid roots: name, tags, transform.*, components.*.`);
}

function locate(entity, path) {
  if (path === 'name' || path === 'tags') return { parent: entity, key: path };
  if (path.startsWith('transform.')) return { parent: entity.transform, key: path.slice('transform.'.length) };
  const parts = path.split('.');
  if (parts[0] === 'components') {
    if (parts.length === 2) return { parent: entity.components, key: parts[1] };
    if (parts.length === 3) {
      const comp = entity.components[parts[1]];
      if (!comp) {
        throw bad(`Entity "${entity.id}" has no "${parts[1]}" component. Add it first, for example: set ${entity.id} components.${parts[1]} "{}".`);
      }
      return { parent: comp, key: parts[2] };
    }
  }
  throw bad(`Unknown property path "${path}".`);
}

function snapshotProp(parent, key) {
  const exists = hasOwn(parent, key);
  return { exists, value: exists ? cloneJson(parent[key]) : undefined };
}

function restoreProp(parent, key, snap) {
  if (snap.exists) parent[key] = cloneJson(snap.value);
  else delete parent[key];
}

function readValueAt(entity, path) {
  const loc = locate(entity, path);
  const snap = snapshotProp(loc.parent, loc.key);
  return snap.exists ? snap.value : null;
}

function restoreOps(entity, ops) {
  for (let i = ops.length - 1; i >= 0; i--) {
    const op = ops[i];
    const loc = locate(entity, op.path);
    restoreProp(loc.parent, loc.key, op.before);
  }
}

/**
 * Apply one property set to an entity. Returns { ops, value }. Ops record
 * before/after snapshots for exact undo. On any error the entity is restored.
 */
function applyEntitySet(scene, entity, path, value) {
  const info = parseSetPath(path);
  /** @type {Array<{path: string, before: {exists: boolean, value: any}, after: {exists: boolean, value: any}}>} */
  const ops = [];

  const record = (p, mutate) => {
    const loc = locate(entity, p);
    const before = snapshotProp(loc.parent, loc.key);
    mutate(loc);
    const after = snapshotProp(loc.parent, loc.key);
    ops.push({ path: p, before, after });
    return loc;
  };
  const syncAfter = (index) => {
    const op = ops[index];
    const loc = locate(entity, op.path);
    op.after = snapshotProp(loc.parent, loc.key);
  };
  const fail = (errors, prefix) => {
    restoreOps(entity, ops);
    throw new ValidationError(errors, prefix);
  };
  const validateEntityNow = () => {
    const errors = validateEntityInScene(scene, entity);
    if (errors.length) fail(errors, `Invalid value for "${path}" on entity "${entity.id}"`);
  };

  if (info.kind === 'root') {
    const key = info.key;
    if (key === 'name') {
      if (typeof value !== 'string') fail([{ path: 'name', message: `must be a non-empty string, got ${show(value)}` }], `Invalid value for "name"`);
    }
    record(path, (loc) => { loc.parent[loc.key] = cloneJson(value); });
    validateEntityNow();
    return { ops, value: readValueAt(entity, path) };
  }

  if (info.kind === 'transform') {
    if (!isVec3(value)) throw bad(`"value" for ${path} must be an array of 3 finite numbers [x, y, z], got ${show(value)}.`);
    record(path, (loc) => { loc.parent[loc.key] = [value[0], value[1], value[2]]; });
    return { ops, value: readValueAt(entity, path) };
  }

  // Components: whole component
  if (info.kind === 'component') {
    const name = info.comp;
    if (value === null) {
      if (name === 'mesh') throw bad('components.mesh cannot be removed. Replace it with a new mesh object instead.');
      if (!hasOwn(entity.components, name)) {
        return { ops, value: null };
      }
      record(path, (loc) => { delete loc.parent[loc.key]; });
      validateEntityNow();
      return { ops, value: null };
    }
    if (!isPlainObject(value)) fail([{ path, message: `must be an object or null, got ${show(value)}` }], `Invalid value for "${path}" on entity "${entity.id}"`);
    if (name === 'story' && !isPlainObject(scene.story)) {
      throw new EngineError('CONFLICT', 'Scene has no top-level "story" configuration. Set scene.story first.');
    }
    // Mesh must name a source before normalization can work.
    if (name === 'mesh' && !hasOwn(value, 'primitive') && !hasOwn(value, 'model')) {
      fail([{ path, message: 'needs "primitive" or "model"' }], `Invalid value for "${path}" on entity "${entity.id}"`);
    }
    const index = ops.length;
    record(path, (loc) => { loc.parent[loc.key] = cloneJson(value); });
    validateEntityNow();
    if (name === 'reflection') {
      const errors = checkReflectionRoom(scene);
      if (errors.length) fail(errors, `Invalid value for "${path}" on entity "${entity.id}"`);
    }
    // Store the normalized component so redo produces the canonical form.
    entity.components[name] = normalizeComponent(name, entity.components[name]);
    syncAfter(index);
    return { ops, value: readValueAt(entity, path) };
  }

  // Components: one field
  const compName = info.comp;
  const key = info.key;
  const comp = entity.components[compName];
  if (!comp) {
    throw bad(`Entity "${entity.id}" has no "${compName}" component. Add it first, for example: set ${entity.id} components.${compName} "{}".`);
  }
  const componentPath = `components.${compName}`;
  const leafPath = `${componentPath}.${key}`;

  if (compName === 'mesh' && (key === 'primitive' || key === 'model')) {
    const other = key === 'primitive' ? 'model' : 'primitive';
    if (value === null) throw bad(`${leafPath} cannot be null. Set "${other}" instead to switch the mesh source.`);
    if (key === 'primitive') {
      if (!PRIMITIVES.includes(value)) throw bad(`${leafPath} must be one of ${PRIMITIVES.join(', ')}, got ${show(value)}.`);
    } else {
      if (typeof value !== 'string' || !SLUG_RE.test(value)) throw bad(`${leafPath} must be a model asset id, got ${show(value)}.`);
      if (!hasOwn(scene.assets.models, value)) throw new EngineError('NOT_FOUND', `Model asset "${value}" not found. Add it first with: asset add models ${value} <uri>.`);
    }
    if (hasOwn(comp, other)) {
      record(`${componentPath}.${other}`, (loc) => { delete loc.parent[loc.key]; });
    }
    record(leafPath, (loc) => { loc.parent[loc.key] = value; });
    validateEntityNow();
    return { ops, value: readValueAt(entity, path) };
  }

  if (compName === 'light' && key === 'type') {
    if (!LIGHT_TYPES.includes(value)) throw bad(`${leafPath} must be one of ${LIGHT_TYPES.join(', ')}, got ${show(value)}.`);
    const oldType = comp.type;
    // A mood that sets a ground colour would name one on a light that has none: say so plainly.
    const holds = value === 'hemisphere' ? undefined : Object.entries(scene.moods).find(([, mood]) => mood.entities?.[entity.id]?.light?.ground !== undefined);
    if (holds) throw bad(`The mood "${holds[1].name}" sets a ground colour for "${entity.name}", and only a hemisphere light has one. Take it out of the mood first: untick Ground colour in Moods, or run: mood set ${holds[0]} --entity ${entity.id} --ground-color none`);
    record(leafPath, (loc) => { loc.parent[loc.key] = value; });
    // Fields that only some light types have: add the defaults, drop the rest.
    const wanted = value === 'spot' ? ['distance', 'angle', 'penumbra'] : value === 'point' && oldType !== 'point' ? ['distance'] : [];
    const allowed = value === 'spot' ? ['distance', 'angle', 'penumbra'] : value === 'point' ? ['distance'] : [];
    for (const field of wanted) {
      if (!hasOwn(comp, field)) record(`components.light.${field}`, (loc) => { loc.parent[loc.key] = DEFAULTS.light[field]; });
    }
    for (const field of ['distance', 'angle', 'penumbra']) {
      if (hasOwn(comp, field) && !allowed.includes(field)) record(`components.light.${field}`, (loc) => { delete loc.parent[loc.key]; });
    }
    if (value !== 'hemisphere' && hasOwn(comp, 'ground')) record('components.light.ground', (loc) => { delete loc.parent[loc.key]; });
    if (value !== 'point' && value !== 'spot' && hasOwn(comp, 'decay')) record('components.light.decay', (loc) => { delete loc.parent[loc.key]; });
    if ((value === 'hemisphere' || value === 'ambient') && comp.castShadow === true) record('components.light.castShadow', (loc) => { loc.parent[loc.key] = false; });
    validateEntityNow();
    return { ops, value: readValueAt(entity, path) };
  }

  // Only kinematic bodies can be characters, so leaving "kinematic" clears the flag.
  if (compName === 'rigidbody' && key === 'type' && comp.character === true && value !== 'kinematic') {
    record('components.rigidbody.character', (loc) => { loc.parent[loc.key] = false; });
  }

  if (compName === 'collider' && key === 'shape') {
    if (!COLLIDER_SHAPES.includes(value)) throw bad(`${leafPath} must be one of ${COLLIDER_SHAPES.join(', ')}, got ${show(value)}.`);
    const next = normalizeComponent('collider', {
      shape: value,
      offset: comp.offset ?? DEFAULTS.collider.offset,
      isTrigger: comp.isTrigger ?? DEFAULTS.collider.isTrigger,
    });
    record(componentPath, (loc) => { loc.parent[loc.key] = next; });
    validateEntityNow();
    return { ops, value: readValueAt(entity, path) };
  }

  if (compName === 'animator' && key === 'clips') {
    const index = ops.length;
    record(leafPath, (loc) => { loc.parent[loc.key] = cloneJson(value); });
    if (Array.isArray(comp.clips) && comp.defaultClip !== null && !comp.clips.some((c) => c && c.name === comp.defaultClip)) {
      record('components.animator.defaultClip', (loc) => { loc.parent[loc.key] = null; });
    }
    validateEntityNow();
    comp.clips = comp.clips.map((c) => ({ name: c.name, duration: c.duration ?? 0, tracks: c.tracks ?? 0 }));
    syncAfter(index);
    return { ops, value: readValueAt(entity, path) };
  }

  // The list of further scripts: null or [] removes it, entries get their defaults.
  if (compName === 'script' && key === 'more') {
    const index = ops.length;
    record(leafPath, (loc) => {
      if (value === null) delete loc.parent[loc.key];
      else loc.parent[loc.key] = cloneJson(value);
    });
    validateEntityNow();
    const { more } = normalizeComponent('script', entity.components.script);
    if (more) entity.components.script.more = more;
    else delete entity.components.script.more;
    syncAfter(index);
    return { ops, value: readValueAt(entity, path) };
  }

  if (hasOwn(OPTIONAL_LEAVES_SET, compName) && OPTIONAL_LEAVES_SET[compName].has(key)) {
    const index = ops.length;
    record(leafPath, (loc) => {
      if (value === null) delete loc.parent[loc.key];
      else loc.parent[loc.key] = cloneJson(value);
    });
    validateEntityNow();
    // Stored as it is saved: small letters, and nothing that only repeats the default.
    const clean = normalizeComponent(compName, comp);
    if (hasOwn(clean, key)) comp[key] = clean[key];
    else delete comp[key];
    syncAfter(index);
    return { ops, value: readValueAt(entity, path) };
  }

  // Generic leaf: set the raw value, validate, normalize colours to lowercase.
  let next = cloneJson(value);
  const isColorLeaf = (compName === 'material' && (key === 'color' || key === 'emissive')) || (compName === 'light' && key === 'color');
  if (isColorLeaf && typeof next === 'string') next = next.toLowerCase();
  const index = ops.length;
  record(leafPath, (loc) => { loc.parent[loc.key] = next; });
  validateEntityNow();
  entity.components[compName][key] = normalizeLeaf(compName, key, entity.components[compName][key]);
  syncAfter(index);
  return { ops, value: readValueAt(entity, path) };
}

function normalizeLeaf(compName, key, value) {
  if ((compName === 'material' && (key === 'color' || key === 'emissive')) || (compName === 'light' && key === 'color')) {
    return typeof value === 'string' ? value.toLowerCase() : value;
  }
  return value;
}

defineCommand('entity.set', {
  do(scene, args) {
    checkArgs(args, ['id', 'path', 'value'], 'entity.set');
    const entity = requireEntity(scene, args.id);
    if (!hasOwn(args, 'value')) throw bad('"value" is required. Use null to remove an optional component.');
    const linkBefore = prefabLinkOf(entity);
    const { ops, value } = applyEntitySet(scene, entity, args.path, args.value);
    // On a prefab instance, a change to a name, tag or component is an override.
    const key = overrideKeyForPath(args.path);
    const overridable = key && entity.prefab && (!isTransformKey(key) || entity.prefab.child != null);
    if (overridable && !entity.prefab.overrides.includes(key)) entity.prefab.overrides.push(key);
    const link = { before: linkBefore, after: prefabLinkOf(entity) };
    return { result: value, undoData: { id: entity.id, path: args.path, ops, link } };
  },

  undo(scene, args, data) {
    const entity = requireEntity(scene, data.id);
    for (const op of data.ops) {
      const loc = locate(entity, op.path);
      restoreProp(loc.parent, loc.key, op.before);
    }
    setPrefabLink(entity, data.link?.before ?? null);
    return { result: readValueAt(entity, data.path), redoData: { id: data.id, path: data.path, ops: data.ops, link: data.link } };
  },

  redo(scene, args, data) {
    const entity = requireEntity(scene, data.id);
    for (const op of data.ops) {
      const loc = locate(entity, op.path);
      restoreProp(loc.parent, loc.key, op.after);
    }
    setPrefabLink(entity, data.link?.after ?? null);
    return { result: readValueAt(entity, data.path), undoData: { id: data.id, path: data.path, ops: data.ops, link: data.link } };
  },
});

// ---------------------------------------------------------------------------
// Prefabs: templates in "prefabs"; an instance is an entity with a "prefab" link.
// The rules are in core/schema.js (prefab section) and core/prefab.js.

function prefabLinkOf(entity) {
  return entity.prefab ? cloneJson(entity.prefab) : null;
}

function setPrefabLink(entity, link) {
  if (link === null || link === undefined) delete entity.prefab;
  else entity.prefab = cloneJson(link);
}

function readPrefabId(value) {
  if (typeof value !== 'string' || !SLUG_RE.test(value)) throw bad(`"id" must match ${SLUG_RE} (letters, digits, _, . and -), got ${show(value)}.`);
  return value;
}

function requirePrefab(scene, id) {
  if (typeof id !== 'string' || !hasOwn(scene.prefabs, id)) throw new EngineError('NOT_FOUND', `Prefab "${id}" not found.`);
  return scene.prefabs[id];
}

/** Every entity linked to the prefab: instance roots and their plain children. */
function linksOf(scene, prefabId) {
  return scene.entities.filter((e) => e.prefab && e.prefab.id === prefabId);
}

/** Instance roots only: what a person counts as "an instance" (a lamp with a bulb is one). */
function instancesOf(scene, prefabId) {
  return linksOf(scene, prefabId).filter(isInstanceRoot);
}

function checkPrefabTable(scene, table, message) {
  const errors = validatePrefabTable(table, scene);
  if (errors.length) throw new ValidationError(errors, message);
}

function checkInstances(scene, ids, message) {
  const errors = [];
  for (const id of ids) errors.push(...validateEntityInScene(scene, scene.get(id)));
  if (errors.length) throw new ValidationError(errors, message);
}

/** Runs `check` and puts the captured state back when it throws. */
function guarded(scene, before, check) {
  try {
    check();
  } catch (err) {
    restoreState(scene, before);
    throw err;
  }
}

defineCommand('prefab.create', {
  do(scene, args) {
    checkArgs(args, ['id', 'from', 'name'], 'prefab.create');
    const id = readPrefabId(args.id);
    if (hasOwn(scene.prefabs, id)) throw new EngineError('CONFLICT', `Prefab "${id}" already exists.`);
    const source = requireEntity(scene, args.from);
    if (source.prefab) throw new EngineError('CONFLICT', `Entity "${source.id}" is already an instance of prefab "${source.prefab.id}".`);
    const kids = scene.entities.filter((e) => e.parent === source.id);
    const children = kids.map((kid) => {
      // A child that is itself an instance root brings its prefab's children; a plain child (a link with a child index) is copied as a leaf.
      if (kid.prefab && isInstanceRoot(kid)) return { prefab: kid.prefab.id, transform: cloneJson(kid.transform) };
      if (scene.entities.some((e) => e.parent === kid.id)) {
        throw new EngineError('CONFLICT', `Child "${kid.id}" has children of its own. A prefab nests one level deep.`);
      }
      return { name: kid.name, tags: [...kid.tags], transform: cloneJson(kid.transform), components: cloneJson(kid.components) };
    });
    const template = { name: args.name ?? source.name, root: { tags: [...source.tags], components: cloneJson(source.components) } };
    if (children.length > 0) template.children = children;
    const stored = normalizePrefabs({ [id]: template })[id];
    checkPrefabTable(scene, { ...scene.prefabs, [id]: stored }, `Invalid prefab "${id}"`);
    // Plain children become the template's children, so each one links to its own slot.
    const links = kids.flatMap((kid, index) => (kid.prefab && isInstanceRoot(kid) ? [] : [{ kid: kid.id, child: index }]));
    const touched = [source.id, ...links.map((link) => link.kid)];
    const before = captureState(scene, [id], touched);
    scene.prefabs[id] = stored;
    source.prefab = { id, overrides: [] };
    for (const link of links) scene.get(link.kid).prefab = { id, child: link.child, overrides: [] };
    const after = captureState(scene, [id], touched);
    return { result: { id, name: stored.name, entity: source.id, children: children.length }, undoData: { before, after } };
  },

  undo(scene, args, data) {
    restoreState(scene, data.before);
    return { result: { restored: Object.keys(data.before.entities) }, redoData: data };
  },

  redo(scene, args, data) {
    restoreState(scene, data.after);
    return { result: { id: Object.keys(data.after.prefabs)[0] }, undoData: data };
  },
});

defineCommand('prefab.instantiate', {
  do(scene, args) {
    checkArgs(args, ['prefab', 'id', 'name', 'parent', 'pos', 'rot', 'scale'], 'prefab.instantiate');
    requirePrefab(scene, args.prefab);
    const id = args.id === undefined ? scene.nextId('ent') : args.id;
    if (typeof id !== 'string' || !ENTITY_ID_RE.test(id)) throw bad(`"id" must match ${ENTITY_ID_RE}, got ${show(args.id)}.`);
    checkIdUnique(scene, id);
    const parent = args.parent === undefined ? null : args.parent;
    if (parent !== null) {
      if (typeof parent !== 'string' || !ENTITY_ID_RE.test(parent)) throw bad(`"parent" must be an entity id or null, got ${show(parent)}.`);
      if (!scene.has(parent)) throw new EngineError('NOT_FOUND', `Parent entity "${parent}" not found.`);
    }
    if (args.name !== undefined && (typeof args.name !== 'string' || args.name.length < 1 || args.name.length > LIMITS.nameMax)) {
      throw bad(`"name" must be a string of 1 to ${LIMITS.nameMax} characters, got ${show(args.name)}.`);
    }
    const transform = {
      position: args.pos === undefined ? [0, 0, 0] : readVec(args.pos, 'pos'),
      rotation: args.rot === undefined ? [0, 0, 0] : readVec(args.rot, 'rot'),
      scale: args.scale === undefined ? [1, 1, 1] : readVec(args.scale, 'scale'),
    };
    const taken = new Set([id]);
    const freshId = () => {
      let fresh = scene.nextId('ent');
      while (taken.has(fresh) || scene.has(fresh)) fresh = scene.nextId('ent');
      taken.add(fresh);
      return fresh;
    };
    const built = buildPrefabInstance(scene, args.prefab, { id, name: args.name, parent, transform, freshId });
    const reflections = built.filter((e) => e.components.reflection).length;
    const room = reflections > 0 ? checkReflectionRoom(scene, reflections) : [];
    if (room.length) throw new ValidationError(room, `Cannot add prefab "${args.prefab}"`);
    const at = scene.entities.length;
    const entries = built.map((entity, i) => ({ index: at + i, entity: cloneJson(entity) }));
    scene._insertMany(built.map((entity, i) => ({ index: at + i, entity })));
    const problems = built.flatMap((entity) => validateEntityInScene(scene, entity));
    if (problems.length) {
      scene._removeMany(built.map((e) => e.id));
      throw new ValidationError(problems, `Invalid prefab "${args.prefab}"`);
    }
    return { result: cloneJson(scene.get(id)), undoData: { ids: built.map((e) => e.id), entries } };
  },

  undo(scene, args, data) {
    const removed = scene._removeMany(data.ids);
    if (removed.length !== data.ids.length) throw new EngineError('CONFLICT', 'Cannot undo prefab add: some entities are already missing.');
    return { result: { removed: data.ids }, redoData: data };
  },

  redo(scene, args, data) {
    if (data.ids.some((id) => scene.has(id))) throw new EngineError('CONFLICT', 'Cannot redo prefab add: some entities already exist.');
    scene._insertMany(data.entries.map((e) => ({ index: e.index, entity: cloneJson(e.entity) })));
    return { result: cloneJson(scene.get(data.ids[0])), undoData: data };
  },
});

/**
 * "children.<i>.<rest>" names one plain child of the template; any other path is the root.
 * A nested prefab child is refused: it is edited in its own prefab. A plain child's transform
 * ("children.<i>.transform.<field>") is part of the child's shape and is shared by its instances.
 * The root's transform is placement and is set per instance, so it is refused here.
 */
function splitChildPath(id, prefab, path) {
  const m = typeof path === 'string' ? /^children\.(0|[1-9]\d*)\.(.+)$/.exec(path) : null;
  if (!m) return { child: null, rest: path };
  const index = Number(m[1]);
  const list = prefab.children ?? [];
  if (index >= list.length) throw new EngineError('NOT_FOUND', `Prefab "${id}" has no child ${index}. It has ${list.length}.`);
  if (hasOwn(list[index], 'prefab')) throw bad(`Child ${index} of prefab "${id}" is a nested prefab. Change prefab "${list[index].prefab}" instead.`);
  return { child: index, rest: m[2] };
}

defineCommand('prefab.set', {
  do(scene, args) {
    checkArgs(args, ['id', 'path', 'value'], 'prefab.set');
    const prefab = requirePrefab(scene, args.id);
    if (!hasOwn(args, 'value')) throw bad('"value" is required. Use null to remove a component.');
    const path = args.path;
    const { child, rest } = splitChildPath(args.id, prefab, path);
    let key;
    let value;
    if (rest === 'name' || rest === 'tags') {
      key = rest;
      value = args.value;
    } else if (typeof rest === 'string' && rest.startsWith('transform.')) {
      if (child === null) throw bad(`"${path}": the root's transform is placement. Set it on each instance, or set "children.<i>.transform.<field>" on a plain child.`);
      if (!isTransformKey(rest)) throw bad(`Unknown transform path "${path}". Use transform.position, transform.rotation or transform.scale.`);
      key = rest;
      value = args.value;
    } else if (typeof rest === 'string' && rest.startsWith('components.')) {
      const parts = rest.split('.');
      if (parts.length > 3) throw bad(`Unknown property path "${path}".`);
      const comp = parts[1];
      if (!COMPONENT_NAMES.includes(comp)) throw bad(`Unknown component "${comp}" in path "${path}". Components: ${COMPONENT_NAMES.join(', ')}.`);
      key = `components.${comp}`;
      value = parts.length === 2 ? args.value : componentWithLeaf(prefab, comp, parts[2], args.value, child);
    } else {
      throw bad(`prefab.set paths: "name", "tags", "components.<name>" or "components.<name>.<field>", each optionally after "children.<i>."; a child also takes "transform.<field>". Got ${show(path)}.`);
    }
    // Validate the raw template first: normalizing would quietly coerce bad values.
    const next = withTemplateValue(prefab, key, value, child);
    const message = `Invalid value for "${path}" on prefab "${args.id}"`;
    checkPrefabTable(scene, { ...scene.prefabs, [args.id]: next }, message);
    const stored = normalizePrefabs({ [args.id]: next })[args.id];
    const ids = linksOf(scene, args.id).map((e) => e.id);
    const before = captureState(scene, [args.id], ids);
    scene.prefabs[args.id] = stored;
    propagate(scene, args.id, [key], child);
    guarded(scene, before, () => checkInstances(scene, ids, message));
    const after = captureState(scene, [args.id], ids);
    return { result: { id: args.id, path, instances: instancesOf(scene, args.id).length }, undoData: { before, after } };
  },

  undo(scene, args, data) {
    restoreState(scene, data.before);
    return { result: { restored: Object.keys(data.before.prefabs) }, redoData: data };
  },

  redo(scene, args, data) {
    restoreState(scene, data.after);
    return { result: { restored: Object.keys(data.after.prefabs) }, undoData: data };
  },
});

defineCommand('prefab.apply', {
  do(scene, args) {
    checkArgs(args, ['id'], 'prefab.apply');
    const entity = requireEntity(scene, args.id);
    if (!entity.prefab) throw new EngineError('CONFLICT', `Entity "${entity.id}" is not a prefab instance.`);
    const prefabId = entity.prefab.id;
    const child = entity.prefab.child ?? null;
    const keys = [...entity.prefab.overrides];
    const next = cloneJson(requirePrefab(scene, prefabId));
    for (const key of keys) setTemplateValue(next, key, entityValue(entity, key), child);
    const message = `Cannot apply "${entity.id}" to prefab "${prefabId}"`;
    checkPrefabTable(scene, { ...scene.prefabs, [prefabId]: next }, message);
    const stored = normalizePrefabs({ [prefabId]: next })[prefabId];
    const ids = linksOf(scene, prefabId).map((e) => e.id);
    const before = captureState(scene, [prefabId], ids);
    scene.prefabs[prefabId] = stored;
    entity.prefab.overrides = [];
    propagate(scene, prefabId, keys, child);
    guarded(scene, before, () => checkInstances(scene, ids, message));
    const after = captureState(scene, [prefabId], ids);
    return { result: { id: entity.id, prefab: prefabId, applied: keys }, undoData: { before, after } };
  },

  undo(scene, args, data) {
    restoreState(scene, data.before);
    return { result: { restored: Object.keys(data.before.prefabs) }, redoData: data };
  },

  redo(scene, args, data) {
    restoreState(scene, data.after);
    return { result: { restored: Object.keys(data.after.prefabs) }, undoData: data };
  },
});

defineCommand('prefab.revert', {
  do(scene, args) {
    checkArgs(args, ['id'], 'prefab.revert');
    const entity = requireEntity(scene, args.id);
    if (!entity.prefab) throw new EngineError('CONFLICT', `Entity "${entity.id}" is not a prefab instance.`);
    const prefab = requirePrefab(scene, entity.prefab.id);
    const child = entity.prefab.child ?? null;
    const keys = [...entity.prefab.overrides];
    const before = captureState(scene, [], [entity.id]);
    for (const key of keys) setEntityValue(entity, key, templateValue(prefab, key, child));
    entity.prefab.overrides = [];
    guarded(scene, before, () => checkInstances(scene, [entity.id], `Cannot revert "${entity.id}"`));
    const after = captureState(scene, [], [entity.id]);
    return { result: { id: entity.id, prefab: entity.prefab.id, reverted: keys }, undoData: { before, after } };
  },

  undo(scene, args, data) {
    restoreState(scene, data.before);
    return { result: { restored: Object.keys(data.before.entities) }, redoData: data };
  },

  redo(scene, args, data) {
    restoreState(scene, data.after);
    return { result: { restored: Object.keys(data.after.entities) }, undoData: data };
  },
});

defineCommand('prefab.remove', {
  do(scene, args) {
    checkArgs(args, ['id'], 'prefab.remove');
    requirePrefab(scene, args.id);
    const linked = linksOf(scene, args.id);
    if (linked.length > 0) {
      const users = instancesOf(scene, args.id).length;
      // A part left behind after its instance went (moved out, or its root removed) still links here: name it.
      const leftover = linked.filter((e) => !isInstanceRoot(e)).map((e) => e.id);
      const parts = leftover.length > 0 ? `, and these parts still link to it: ${leftover.join(', ')}` : '';
      throw new EngineError('CONFLICT', `Prefab "${args.id}" still has ${users} instance(s)${parts}. Revert or remove them first.`);
    }
    const parent = Object.keys(scene.prefabs).find((pid) => pid !== args.id && (scene.prefabs[pid].children ?? []).some((c) => c.prefab === args.id));
    if (parent) throw new EngineError('CONFLICT', `Prefab "${args.id}" is used inside prefab "${parent}".`);
    const before = captureState(scene, [args.id], []);
    delete scene.prefabs[args.id];
    const after = captureState(scene, [args.id], []);
    return { result: { removed: args.id }, undoData: { before, after } };
  },

  undo(scene, args, data) {
    restoreState(scene, data.before);
    return { result: { restored: Object.keys(data.before.prefabs) }, redoData: data };
  },

  redo(scene, args, data) {
    restoreState(scene, data.after);
    return { result: { removed: Object.keys(data.before.prefabs) }, undoData: data };
  },
});

// ---------------------------------------------------------------------------
// entity.parent

defineCommand('entity.parent', {
  do(scene, args) {
    checkArgs(args, ['id', 'parent'], 'entity.parent');
    const entity = requireEntity(scene, args.id);
    if (!hasOwn(args, 'parent')) throw bad('"parent" is required (an entity id or null).');
    const parent = args.parent;
    if (parent !== null && (typeof parent !== 'string' || !ENTITY_ID_RE.test(parent))) throw bad(`"parent" must be an entity id or null, got ${show(parent)}.`);
    if (parent !== null) {
      if (parent === entity.id) throw new EngineError('CONFLICT', `Entity "${entity.id}" cannot be its own parent.`);
      if (!scene.has(parent)) throw new EngineError('NOT_FOUND', `Parent entity "${parent}" not found.`);
      if (scene.descendants(entity.id).some((d) => d.id === parent)) {
        throw new EngineError('CONFLICT', `Cannot parent "${entity.id}" to its own descendant "${parent}"; that would create a cycle.`);
      }
    }
    const old = entity.parent;
    entity.parent = parent;
    return { result: { id: entity.id, parent }, undoData: { old } };
  },

  undo(scene, args, data) {
    const entity = requireEntity(scene, args.id);
    const current = entity.parent;
    entity.parent = data.old;
    return { result: { id: entity.id, parent: data.old }, redoData: { next: current } };
  },

  redo(scene, args, data) {
    const entity = requireEntity(scene, args.id);
    const current = entity.parent;
    entity.parent = data.next;
    return { result: { id: entity.id, parent: data.next }, undoData: { old: current } };
  },
});

// ---------------------------------------------------------------------------
// script.attach / script.detach / script.enable

/**
 * A definition with new text. Blocks (`graph`) come together with the text built from them,
 * `graph: null` removes them, and new text alone is refused: the blocks are the truth.
 * @param {string} src
 * @param {string} name
 * @param {object|undefined} prev the definition so far
 * @param {{source?: string, graph?: object|null}} args
 */
function scriptDefinition(src, name, prev, args) {
  const next = scriptDefinitionText(src, name, prev, args);
  // The fields a script defines survive a change of its text or blocks.
  if (prev?.settings !== undefined) next.settings = cloneJson(prev.settings);
  return next;
}

function scriptDefinitionText(src, name, prev, args) {
  const source = args.source ?? prev.source;
  if (args.graph === undefined) {
    if (prev?.graph === undefined) return { name, source };
    if (source !== prev.source) {
      throw new EngineError('CONFLICT', `Script "${src}" is made of blocks, so its text cannot be changed on its own. Change the blocks, or convert the script to code first.`);
    }
    return { name, source, graph: cloneJson(prev.graph) };
  }
  if (args.source === undefined) throw bad('"graph" needs "source", the text that goes with it.');
  if (args.graph === null) return { name, source };
  const errors = [];
  validateBlocks(source, args.graph, `scripts.${src}`, errors);
  if (errors.length) throw new ValidationError(errors, `Invalid blocks of script "${src}"`);
  return { name, source, graph: cloneJson(args.graph) };
}

/** A script component built from refs in run order, or null when there are none. */
function scriptComponent(refs) {
  if (refs.length === 0) return null;
  const [first, ...more] = refs;
  return { ...first, ...(more.length > 0 ? { more } : {}) };
}

function putScriptComponent(entity, component) {
  if (component === null) delete entity.components.script;
  else entity.components.script = cloneJson(component);
}

/** A script change on a prefab instance overrides the whole script component. */
function overrideScript(entity) {
  if (entity.prefab && !entity.prefab.overrides.includes('components.script')) entity.prefab.overrides.push('components.script');
}

defineCommand('script.attach', {
  do(scene, args) {
    checkArgs(args, ['id', 'src', 'source', 'graph', 'name', 'add'], 'script.attach');
    if (args.add !== undefined && typeof args.add !== 'boolean') throw bad(`"add" must be true or false, got ${show(args.add)}.`);
    const entity = requireEntity(scene, args.id);
    const src = readSlug(args.src, 'src');
    if (args.source !== undefined && typeof args.source !== 'string') throw bad(`"source" must be a JavaScript source string, got ${show(args.source)}.`);
    if (args.name !== undefined && (typeof args.name !== 'string' || args.name.length < 1 || args.name.length > 120)) {
      throw bad(`"name" must be a string of 1 to 120 characters, got ${show(args.name)}.`);
    }
    const existingDef = hasOwn(scene.scripts, src) ? scene.scripts[src] : undefined;
    if (args.source === undefined && !existingDef) {
      throw new EngineError('NOT_FOUND', `Script "${src}" is not defined. Pass "source" (CLI: --source or --source-file) to create it.`);
    }
    // Without new text the definition stays, name included.
    const name = args.source !== undefined ? args.name ?? existingDef?.name ?? src : existingDef.name;
    const newDef = scriptDefinition(src, name, existingDef, args);
    const prevComponent = entity.components.script ? cloneJson(entity.components.script) : null;
    const prevDef = existingDef ? cloneJson(existingDef) : null;
    const linkBefore = prefabLinkOf(entity);
    // Already on the object: switched on where it is. Otherwise added last, or put in the first place.
    const refs = scriptRefs(entity);
    const at = refs.findIndex((ref) => ref.src === src);
    if (at >= 0) refs[at].enabled = true;
    else if (!args.add || refs.length === 0) refs.splice(0, 1, { src, enabled: true });
    else if (refs.length > LIMITS.moreScriptsMax) throw new EngineError('CONFLICT', `Entity "${entity.id}" already has ${refs.length} scripts, the most one object can hold.`);
    else refs.push({ src, enabled: true });

    scene.scripts[src] = cloneJson(newDef);
    putScriptComponent(entity, scriptComponent(refs));
    overrideScript(entity);
    const link = { before: linkBefore, after: prefabLinkOf(entity) };
    return {
      result: { id: entity.id, src },
      undoData: { id: entity.id, src, prevComponent, prevDef, link },
    };
  },

  undo(scene, args, data) {
    const entity = requireEntity(scene, data.id);
    const currentDef = hasOwn(scene.scripts, data.src) ? cloneJson(scene.scripts[data.src]) : null;
    const currentComponent = entity.components.script ? cloneJson(entity.components.script) : null;
    if (data.prevDef === null) delete scene.scripts[data.src];
    else scene.scripts[data.src] = cloneJson(data.prevDef);
    if (data.prevComponent === null) delete entity.components.script;
    else entity.components.script = cloneJson(data.prevComponent);
    if (data.link) setPrefabLink(entity, data.link.before);
    return { result: { id: data.id, src: data.src }, redoData: { id: data.id, src: data.src, def: currentDef, component: currentComponent, link: data.link } };
  },

  redo(scene, args, data) {
    const entity = requireEntity(scene, data.id);
    const prevDef = hasOwn(scene.scripts, data.src) ? cloneJson(scene.scripts[data.src]) : null;
    const prevComponent = entity.components.script ? cloneJson(entity.components.script) : null;
    if (data.def === null) delete scene.scripts[data.src];
    else scene.scripts[data.src] = cloneJson(data.def);
    if (data.component === null) delete entity.components.script;
    else entity.components.script = cloneJson(data.component);
    if (data.link) setPrefabLink(entity, data.link.after);
    return { result: { id: data.id, src: data.src }, undoData: { id: data.id, src: data.src, prevComponent, prevDef, link: data.link } };
  },
});

/** Removes one script (the first when src is not given). The next one moves up. */
function detachScript(entity, src) {
  const refs = scriptRefs(entity);
  if (refs.length === 0) throw bad(`Entity "${entity.id}" has no script component.`);
  const at = src === undefined ? 0 : refs.findIndex((ref) => ref.src === src);
  if (at < 0) throw new EngineError('NOT_FOUND', `Script "${src}" is not on entity "${entity.id}". It has: ${refs.map((ref) => ref.src).join(', ')}.`);
  const saved = cloneJson(entity.components.script);
  const [removed] = refs.splice(at, 1);
  putScriptComponent(entity, scriptComponent(refs));
  return { saved, removed: removed.src };
}

defineCommand('script.detach', {
  do(scene, args) {
    checkArgs(args, ['id', 'src'], 'script.detach');
    const entity = requireEntity(scene, args.id);
    const src = args.src === undefined ? undefined : readSlug(args.src, 'src');
    const linkBefore = prefabLinkOf(entity);
    const { saved, removed } = detachScript(entity, src);
    overrideScript(entity);
    const link = { before: linkBefore, after: prefabLinkOf(entity) };
    return { result: { id: entity.id, src: removed }, undoData: { id: entity.id, src: removed, component: saved, link } };
  },

  undo(scene, args, data) {
    const entity = requireEntity(scene, data.id);
    putScriptComponent(entity, data.component);
    if (data.link) setPrefabLink(entity, data.link.before);
    const src = data.src ?? data.component.src;
    return { result: { id: data.id, src }, redoData: { id: data.id, src, link: data.link } };
  },

  redo(scene, args, data) {
    const entity = requireEntity(scene, data.id);
    if (!entity.components.script) throw new EngineError('CONFLICT', `Entity "${entity.id}" has no script component to detach.`);
    const { saved, removed } = detachScript(entity, data.src);
    if (data.link) setPrefabLink(entity, data.link.after);
    return { result: { id: entity.id, src: removed }, undoData: { id: entity.id, src: removed, component: saved, link: data.link } };
  },
});

defineCommand('script.enable', {
  do(scene, args) {
    checkArgs(args, ['id', 'src', 'enabled'], 'script.enable');
    const entity = requireEntity(scene, args.id);
    const src = readSlug(args.src, 'src');
    if (typeof args.enabled !== 'boolean') throw bad(`"enabled" must be true or false, got ${show(args.enabled)}.`);
    const refs = scriptRefs(entity);
    const ref = refs.find((item) => item.src === src);
    if (!ref) throw new EngineError('NOT_FOUND', `Script "${src}" is not on entity "${entity.id}".`);
    const before = cloneJson(entity.components.script);
    const linkBefore = prefabLinkOf(entity);
    ref.enabled = args.enabled;
    putScriptComponent(entity, scriptComponent(refs));
    overrideScript(entity);
    const link = { before: linkBefore, after: prefabLinkOf(entity) };
    return { result: { id: entity.id, src, enabled: args.enabled }, undoData: { id: entity.id, component: before, link } };
  },

  undo(scene, args, data) {
    const entity = requireEntity(scene, data.id);
    const current = cloneJson(entity.components.script);
    putScriptComponent(entity, data.component);
    if (data.link) setPrefabLink(entity, data.link.before);
    return { result: { id: data.id }, redoData: { id: data.id, component: current, link: data.link } };
  },

  redo(scene, args, data) {
    const entity = requireEntity(scene, data.id);
    const current = cloneJson(entity.components.script);
    putScriptComponent(entity, data.component);
    if (data.link) setPrefabLink(entity, data.link.after);
    return { result: { id: data.id }, undoData: { id: data.id, component: current, link: data.link } };
  },
});
// ---------------------------------------------------------------------------
// script.update / script.remove: the library itself, whoever uses the script

function requireScript(scene, value) {
  const src = readSlug(value, 'src');
  if (!hasOwn(scene.scripts, src)) throw new EngineError('NOT_FOUND', `Script "${src}" is not defined.`);
  return src;
}

/** Puts the library back in its earlier order after a removal is undone. */
function restoreScript(scene, src, def, at) {
  const entries = Object.entries(scene.scripts);
  entries.splice(at, 0, [src, cloneJson(def)]);
  for (const [id] of entries) delete scene.scripts[id];
  for (const [id, value] of entries) scene.scripts[id] = value;
}

defineCommand('script.update', {
  do(scene, args) {
    checkArgs(args, ['src', 'source', 'graph', 'name'], 'script.update');
    const src = requireScript(scene, args.src);
    if (args.source === undefined && args.name === undefined && args.graph === undefined) throw bad('script.update needs "source", "name" or both.');
    if (args.source !== undefined && typeof args.source !== 'string') throw bad(`"source" must be a JavaScript source string, got ${show(args.source)}.`);
    if (args.name !== undefined && (typeof args.name !== 'string' || args.name.length < 1 || args.name.length > 120)) {
      throw bad(`"name" must be a string of 1 to 120 characters, got ${show(args.name)}.`);
    }
    const prev = cloneJson(scene.scripts[src]);
    const next = scriptDefinition(src, args.name ?? prev.name, prev, args);
    scene.scripts[src] = next;
    return { result: { src, name: next.name }, undoData: { src, prev } };
  },
  undo(scene, args, data) {
    const def = cloneJson(scene.scripts[data.src]);
    scene.scripts[data.src] = cloneJson(data.prev);
    return { result: { src: data.src }, redoData: { src: data.src, def } };
  },
  redo(scene, args, data) {
    const prev = cloneJson(scene.scripts[data.src]);
    scene.scripts[data.src] = cloneJson(data.def);
    return { result: { src: data.src }, undoData: { src: data.src, prev } };
  },
});

function removeScript(scene, src) {
  const at = Object.keys(scene.scripts).indexOf(src);
  const def = cloneJson(scene.scripts[src]);
  delete scene.scripts[src];
  return { src, def, at };
}

defineCommand('script.remove', {
  do(scene, args) {
    checkArgs(args, ['src'], 'script.remove');
    const src = requireScript(scene, args.src);
    const user = scene.entities.find((entity) => scriptRefs(entity).some((ref) => ref.src === src));
    if (user) throw new EngineError('CONFLICT', `Script "${src}" is used by entity "${user.id}". Detach it first.`);
    const part = templateHolders(scene).find((holder) => scriptRefs({ components: holder.components }).some((ref) => ref.src === src));
    if (part) throw new EngineError('CONFLICT', `Script "${src}" is used by ${part.part}. Take it off that part first.`);
    return { result: { src }, undoData: removeScript(scene, src) };
  },
  undo(scene, args, data) {
    restoreScript(scene, data.src, data.def, data.at);
    return { result: { src: data.src }, redoData: { src: data.src } };
  },
  redo(scene, args, data) {
    return { result: { src: data.src }, undoData: removeScript(scene, data.src) };
  },
});

// ---------------------------------------------------------------------------
// script.setting.* (Release 1.2): fields a script exposes, and the values an
// object gives them. Only overrides are stored; the rest are the defaults.

function readSettingName(value) {
  if (typeof value !== 'string' || !SETTING_NAME_RE.test(value)) {
    throw bad(`"name" must be a setting name (letters, digits or _, not starting with a digit, up to 40 characters), got ${show(value)}.`);
  }
  return value;
}

/** Every place a script component can sit: the scene's objects and the parts of prefabs. */
function scriptHolders(scene) {
  const out = (scene.entities ?? []).map((entity) => ({ key: `entity:${entity.id}`, where: `object "${entity.id}"`, components: entity.components ?? {} }));
  for (const [pid, prefab] of Object.entries(scene.prefabs ?? {})) {
    if (prefab.root?.components) out.push({ key: `prefab:${pid}:root`, where: `the root of prefab "${pid}"`, components: prefab.root.components });
    (prefab.children ?? []).forEach((child, i) => {
      if (child.components) out.push({ key: `prefab:${pid}:${i}`, where: `child ${i} of prefab "${pid}"`, components: child.components });
    });
  }
  return out;
}

/** The attachments (the first script and the "more" ones) of one component that use src. Returns the real objects. */
function attachmentsOf(component, src) {
  if (!component) return [];
  return [component, ...(component.more ?? [])].filter((ref) => ref.src === src);
}

function attachmentFor(entity, src) {
  const [ref] = attachmentsOf(entity.components.script, src);
  if (!ref) throw new EngineError('NOT_FOUND', `Script "${src}" is not on entity "${entity.id}".`);
  return ref;
}

function valuesOf(ref) {
  return ref.values === undefined ? null : cloneJson(ref.values);
}

function setValues(ref, values) {
  if (values === null || Object.keys(values).length === 0) delete ref.values;
  else ref.values = cloneJson(values);
}

/** The field definitions of a script, and the overrides in the holders that use it. Undo and redo swap these whole. */
function settingsState(scene, src, keys) {
  const def = scene.scripts[src];
  return {
    settings: def.settings === undefined ? null : cloneJson(def.settings),
    components: scriptHolders(scene).filter((h) => keys.includes(h.key)).map((h) => ({
      key: h.key,
      component: h.components.script ? cloneJson(h.components.script) : null,
    })),
  };
}

function restoreSettingsState(scene, src, state) {
  const def = scene.scripts[src];
  if (state.settings === null) delete def.settings;
  else def.settings = cloneJson(state.settings);
  const holders = scriptHolders(scene);
  for (const { key, component } of state.components) {
    const holder = holders.find((h) => h.key === key);
    if (!holder) continue;
    if (component === null) delete holder.components.script;
    else holder.components.script = cloneJson(component);
  }
}

// Release 1.2: a ready-made behaviour (core/behaviours.js) becomes a library script with its settings.
defineCommand('script.behaviour.add', {
  do(scene, args) {
    checkArgs(args, ['src', 'behaviour'], 'script.behaviour.add');
    const src = readSlug(args.src, 'src');
    const behaviour = behaviourById(args.behaviour);
    if (!behaviour) throw bad(`"behaviour" must be one of ${BEHAVIOURS.map((b) => b.id).join(', ')}, got ${show(args.behaviour)}.`);
    if (hasOwn(scene.scripts, src)) throw new EngineError('CONFLICT', `Script "${src}" is already defined.`);
    scene.scripts[src] = { name: behaviour.name, source: behaviour.source, settings: cloneJson(behaviour.settings) };
    return { result: { src, behaviour: behaviour.id }, undoData: { src } };
  },
  undo(scene, args, data) {
    const removed = removeScript(scene, data.src);
    return { result: { src: data.src }, redoData: { src: data.src, removed } };
  },
  redo(scene, args, data) {
    scene.scripts[data.src] = cloneJson(data.removed.def);
    return { result: { src: data.src }, undoData: { src: data.src } };
  },
});

defineCommand('script.setting.define', {
  do(scene, args) {
    // "valueType" is the field's type. "type" is the command name, so it cannot be used here.
    checkArgs(args, ['src', 'name', 'valueType', 'default', 'label', 'min', 'max'], 'script.setting.define');
    const src = requireScript(scene, args.src);
    const name = readSettingName(args.name);
    const def = {};
    if (args.valueType !== undefined) def.type = args.valueType;
    for (const key of ['default', 'label', 'min', 'max']) if (args[key] !== undefined) def[key] = cloneJson(args[key]);
    const errors = [];
    validateSettingDef(name, def, `scripts.${src}.settings.${name}`, errors);
    if (errors.length) throw new ValidationError(errors, `Invalid setting "${name}"`);
    const current = scene.scripts[src].settings ?? {};
    if (!hasOwn(current, name) && Object.keys(current).length >= SETTINGS_MAX) {
      throw new EngineError('CONFLICT', `Script "${src}" already has ${SETTINGS_MAX} fields, the most one script can define.`);
    }
    for (const holder of scriptHolders(scene)) {
      for (const ref of attachmentsOf(holder.components.script, src)) {
        if (!ref.values || !hasOwn(ref.values, name)) continue;
        const problem = settingProblem(def, ref.values[name]);
        if (problem) throw new EngineError('CONFLICT', `${holder.where} sets "${name}" to ${show(ref.values[name])}, which does not fit the new definition (${problem}). Reset it first.`);
      }
    }
    const state = settingsState(scene, src, []);
    scene.scripts[src].settings = { ...current, [name]: def };
    return { result: { src, name, type: def.type }, undoData: { src, name, keys: [], state } };
  },

  undo(scene, args, data) {
    const after = settingsState(scene, data.src, data.keys);
    restoreSettingsState(scene, data.src, data.state);
    return { result: { src: data.src, name: data.name }, redoData: { src: data.src, name: data.name, keys: data.keys, state: after } };
  },

  redo(scene, args, data) {
    const before = settingsState(scene, data.src, data.keys);
    restoreSettingsState(scene, data.src, data.state);
    return { result: { src: data.src, name: data.name }, undoData: { src: data.src, name: data.name, keys: data.keys, state: before } };
  },
});

defineCommand('script.setting.remove', {
  do(scene, args) {
    checkArgs(args, ['src', 'name'], 'script.setting.remove');
    const src = requireScript(scene, args.src);
    const name = readSettingName(args.name);
    const settings = scene.scripts[src].settings ?? {};
    if (!hasOwn(settings, name)) throw new EngineError('NOT_FOUND', `Script "${src}" has no setting "${name}".`);
    // Every object that overrides this field loses its override too.
    const keys = scriptHolders(scene)
      .filter((h) => attachmentsOf(h.components.script, src).some((ref) => ref.values && hasOwn(ref.values, name)))
      .map((h) => h.key);
    const state = settingsState(scene, src, keys);
    const next = { ...settings };
    delete next[name];
    if (Object.keys(next).length === 0) delete scene.scripts[src].settings;
    else scene.scripts[src].settings = next;
    for (const holder of scriptHolders(scene)) {
      for (const ref of attachmentsOf(holder.components.script, src)) {
        if (!ref.values || !hasOwn(ref.values, name)) continue;
        delete ref.values[name];
        if (Object.keys(ref.values).length === 0) delete ref.values;
      }
    }
    return { result: { src, name, cleared: keys.length }, undoData: { src, name, keys, state } };
  },

  undo(scene, args, data) {
    const after = settingsState(scene, data.src, data.keys);
    restoreSettingsState(scene, data.src, data.state);
    return { result: { src: data.src, name: data.name }, redoData: { src: data.src, name: data.name, keys: data.keys, state: after } };
  },

  redo(scene, args, data) {
    const before = settingsState(scene, data.src, data.keys);
    restoreSettingsState(scene, data.src, data.state);
    return { result: { src: data.src, name: data.name }, undoData: { src: data.src, name: data.name, keys: data.keys, state: before } };
  },
});

// Set and reset share one undo and redo: each swaps an object's whole override map.
const settingValuesHistory = {
  undo(scene, args, data) {
    const entity = requireEntity(scene, data.id);
    const ref = attachmentFor(entity, data.src);
    const after = valuesOf(ref);
    setValues(ref, data.before);
    if (data.link) setPrefabLink(entity, data.link.before);
    return { result: { id: data.id, src: data.src, name: data.name }, redoData: { id: data.id, src: data.src, name: data.name, values: after, link: data.link } };
  },

  redo(scene, args, data) {
    const entity = requireEntity(scene, data.id);
    const ref = attachmentFor(entity, data.src);
    const before = valuesOf(ref);
    setValues(ref, data.values);
    if (data.link) setPrefabLink(entity, data.link.after);
    return { result: { id: data.id, src: data.src, name: data.name }, undoData: { id: data.id, src: data.src, name: data.name, before, link: data.link } };
  },
};

defineCommand('script.setting.set', {
  do(scene, args) {
    checkArgs(args, ['id', 'src', 'name', 'value'], 'script.setting.set');
    const entity = requireEntity(scene, args.id);
    const src = readSlug(args.src, 'src');
    const name = readSettingName(args.name);
    const settings = scene.scripts[src]?.settings;
    if (!settings || !hasOwn(settings, name)) throw new EngineError('NOT_FOUND', `Script "${src}" has no setting "${name}". Define it first.`);
    const ref = attachmentFor(entity, src);
    const problem = settingProblem(settings[name], args.value);
    if (problem) throw new ValidationError([{ path: name, message: problem }], `Invalid value for "${name}"`);
    const before = valuesOf(ref);
    const linkBefore = prefabLinkOf(entity);
    setValues(ref, { ...(before ?? {}), [name]: cloneJson(args.value) });
    overrideScript(entity);
    const link = { before: linkBefore, after: prefabLinkOf(entity) };
    return { result: { id: entity.id, src, name, value: cloneJson(args.value) }, undoData: { id: entity.id, src, name, before, link } };
  },
  ...settingValuesHistory,
});

defineCommand('script.setting.reset', {
  do(scene, args) {
    checkArgs(args, ['id', 'src', 'name'], 'script.setting.reset');
    const entity = requireEntity(scene, args.id);
    const src = readSlug(args.src, 'src');
    const name = readSettingName(args.name);
    const ref = attachmentFor(entity, src);
    const before = valuesOf(ref);
    const linkBefore = prefabLinkOf(entity);
    const changed = before !== null && hasOwn(before, name);
    if (changed) {
      const after = { ...before };
      delete after[name];
      setValues(ref, after);
      overrideScript(entity);
    }
    const link = { before: linkBefore, after: prefabLinkOf(entity) };
    return { result: { id: entity.id, src, name, reset: changed }, undoData: { id: entity.id, src, name, before, link } };
  },
  ...settingValuesHistory,
});

// ---------------------------------------------------------------------------
// asset.add / asset.remove

// What a surroundings entry can hold besides uri and name, and the order it is written in.
const ENVIRONMENT_KEYS = ['uri', 'light', 'sky', 'ground', 'strength', 'name', 'credit'];
const STORY_ADD_KEYS = ['uri', 'format', 'sourceUri', 'name', 'folder'];

defineCommand('asset.add', {
  do(scene, args) {
    const surroundings = args?.kind === 'environments';
    const story = args?.kind === 'stories';
    const allowed = surroundings ? ['kind', 'id', ...ENVIRONMENT_KEYS] : story ? ['kind', 'id', ...STORY_ADD_KEYS] : ['kind', 'id', 'uri', 'name'];
    checkArgs(args, allowed, 'asset.add');
    const kind = readAssetKind(args.kind);
    const id = readSlug(args.id, 'id');
    if (typeof args.uri !== 'string' || args.uri.length === 0) throw bad(`"uri" must be a non-empty string, got ${show(args.uri)}.`);
    if (args.name !== undefined && (typeof args.name !== 'string' || args.name.length < 1 || args.name.length > 120)) {
      throw bad(`"name" must be a string of 1 to 120 characters, got ${show(args.name)}.`);
    }
    const map = scene.assets[kind];
    if (hasOwn(map, id)) throw new EngineError('CONFLICT', `Asset "${id}" already exists in assets.${kind}.`);
    const entry = {};
    const copyKeys = surroundings ? ENVIRONMENT_KEYS : story ? STORY_ADD_KEYS : ['uri', 'name'];
    for (const key of copyKeys) if (args[key] !== undefined) entry[key] = args[key];
    const errors = [];
    validateAssetEntry(kind, entry, `assets.${kind}.${id}`, errors);
    if (errors.length) throw new ValidationError(errors, `Invalid ${assetLabel(kind)} asset`);
    for (const key of ['sky', 'ground']) if (entry[key] !== undefined) entry[key] = entry[key].toLowerCase();
    map[id] = cloneJson(entry);
    return { result: { kind, id, ...cloneJson(entry) }, undoData: { kind, id, entry: cloneJson(entry) } };
  },

  undo(scene, args, data) {
    delete scene.assets[data.kind][data.id];
    return { result: { kind: data.kind, id: data.id, removed: true }, redoData: { kind: data.kind, id: data.id, entry: cloneJson(data.entry) } };
  },

  redo(scene, args, data) {
    scene.assets[data.kind][data.id] = cloneJson(data.entry);
    return { result: { kind: data.kind, id: data.id, ...cloneJson(data.entry) }, undoData: { kind: data.kind, id: data.id, entry: cloneJson(data.entry) } };
  },
});

// ---------------------------------------------------------------------------
// asset.set and script.set: the name and the own folder of one entry (folders are a
// presentation grouping; the id and the file address never change)

/** The entry after a set: "name" and "folder" changed, null clears one. Nothing else moves. */
function withNameAndFolder(entry, args, command) {
  if (args.name === undefined && args.folder === undefined) throw bad(`${command} needs "name", "folder" or both.`);
  const next = cloneJson(entry);
  if (args.name !== undefined) {
    if (args.name === null) delete next.name;
    else next.name = args.name;
  }
  if (args.folder !== undefined) {
    if (args.folder === null) delete next.folder;
    else next.folder = args.folder;
  }
  return next;
}

defineCommand('asset.set', {
  do(scene, args) {
    checkArgs(args, ['kind', 'id', 'name', 'folder'], 'asset.set');
    const kind = readAssetKind(args.kind);
    const id = readSlug(args.id, 'id');
    const map = scene.assets[kind];
    if (!hasOwn(map, id)) throw new EngineError('NOT_FOUND', `Asset "${id}" not found in assets.${kind}.`);
    const before = cloneJson(map[id]);
    const after = withNameAndFolder(before, args, 'asset.set');
    const errors = [];
    validateAssetEntry(kind, after, `assets.${kind}.${id}`, errors);
    if (errors.length) throw new ValidationError(errors, `Invalid ${assetLabel(kind)} asset`);
    map[id] = cloneJson(after);
    const undoData = { kind, id, before, after: cloneJson(after) };
    return { result: { kind, id, ...cloneJson(after) }, undoData };
  },

  undo(scene, args, data) {
    scene.assets[data.kind][data.id] = cloneJson(data.before);
    return { result: { kind: data.kind, id: data.id, ...cloneJson(data.before) }, redoData: data };
  },

  redo(scene, args, data) {
    scene.assets[data.kind][data.id] = cloneJson(data.after);
    return { result: { kind: data.kind, id: data.id, ...cloneJson(data.after) }, undoData: data };
  },
});

defineCommand('script.set', {
  do(scene, args) {
    checkArgs(args, ['src', 'name', 'folder'], 'script.set');
    const src = readSlug(args.src, 'src');
    if (!hasOwn(scene.scripts, src)) throw new EngineError('NOT_FOUND', `Script "${src}" is not defined.`);
    const before = cloneJson(scene.scripts[src]);
    const after = withNameAndFolder(before, args, 'script.set');
    const errors = [];
    validateScripts({ [src]: after }, errors);
    if (errors.length) throw new ValidationError(errors, `Invalid script "${src}"`);
    scene.scripts[src] = cloneJson(after);
    const undoData = { src, before, after: cloneJson(after) };
    return { result: { src, name: after.name, folder: after.folder }, undoData };
  },

  undo(scene, args, data) {
    scene.scripts[data.src] = cloneJson(data.before);
    return { result: { src: data.src, name: data.before.name, folder: data.before.folder }, redoData: data };
  },

  redo(scene, args, data) {
    scene.scripts[data.src] = cloneJson(data.after);
    return { result: { src: data.src, name: data.after.name, folder: data.after.folder }, undoData: data };
  },
});

function screenUses(scene, screen, kind, id) {
  if (!screen || screen.asset !== id) return false;
  const shown = SCREEN_ASSET_KINDS[screen.show];
  if (shown) return shown === kind;
  // A drawing or a screen that is off keeps its file for later: it holds the only list that has the id.
  const kinds = Object.values(SCREEN_ASSET_KINDS);
  return kinds.includes(kind) && !kinds.some((other) => other !== kind && hasOwn(scene.assets[other], id));
}

/** Places in prefab templates that hold components: each prefab's root and each plain child. */
function templateHolders(scene) {
  const out = [];
  for (const [pid, prefab] of Object.entries(scene.prefabs ?? {})) {
    if (prefab.root?.components) out.push({ prefab: pid, part: `prefab "${pid}"`, components: prefab.root.components });
    (prefab.children ?? []).forEach((child, i) => {
      if (child.components) out.push({ prefab: pid, part: `child ${i} of prefab "${pid}"`, components: child.components });
    });
  }
  return out;
}

/** Which components of one holder use an asset. */
function componentUses(scene, components, kind, id) {
  const out = [];
  if (kind === 'models' && components.mesh && components.mesh.model === id) out.push('mesh');
  if (kind === 'textures' && components.material && MATERIAL_MAP_KEYS.some((slot) => components.material[slot] === id)) out.push('material');
  if (kind === 'audio' && components.audio && components.audio.sound === id) out.push('audio');
  if (screenUses(scene, components.screen, kind, id)) out.push('screen');
  return out;
}

/**
 * Everything that uses an asset: objects as { id, name, component }, prefab templates as
 * { prefab, part, component }, saved camera views as { view }, the scene's own setting as
 * { setting } and moods as { mood }. An asset with a user cannot be removed.
 */
export function assetUsers(scene, kind, id) {
  const users = [];
  for (const entity of scene.entities) {
    for (const component of componentUses(scene, entity.components, kind, id)) users.push({ id: entity.id, name: entity.name, component });
  }
  for (const holder of templateHolders(scene)) {
    for (const component of componentUses(scene, holder.components, kind, id)) users.push({ prefab: holder.prefab, part: holder.part, component });
  }
  if (kind === 'references') {
    for (const view of scene.bookmarks) if (view.reference === id) users.push({ view: view.name });
  }
  if (kind === 'environments') {
    if (scene.settings.environment?.asset === id) users.push({ setting: 'settings.environment' });
    for (const [moodId, mood] of Object.entries(scene.moods)) {
      if (mood.settings?.environment?.asset === id) users.push({ mood: moodId });
    }
  }
  if (kind === 'stories' && scene.story?.asset === id) {
    users.push({ story: 'story.asset' });
  }
  if (kind === 'textures' && isPlainObject(scene.story?.characters)) {
    for (const [charId, char] of Object.entries(scene.story.characters)) {
      if (char?.portrait === id) users.push({ story: `story.characters.${charId}.portrait` });
    }
  }
  return users;
}

defineCommand('asset.remove', {
  do(scene, args) {
    checkArgs(args, ['kind', 'id'], 'asset.remove');
    const kind = readAssetKind(args.kind);
    const id = readSlug(args.id, 'id');
    const map = scene.assets[kind];
    if (!hasOwn(map, id)) throw new EngineError('NOT_FOUND', `Asset "${id}" not found in assets.${kind}.`);
    const users = assetUsers(scene, kind, id);
    if (users.length > 0) {
      const first = users[0];
      let who = `entity "${first.id}" ("${first.name}")`;
      if (first.part !== undefined) who = first.part;
      if (first.view !== undefined) who = `the view "${first.view}"`;
      if (first.mood !== undefined) who = `the mood "${first.mood}"`;
      if (first.setting !== undefined) who = first.setting;
      if (first.story !== undefined) who = first.story;
      throw new EngineError('CONFLICT', `Cannot remove ${assetLabel(kind)} asset "${id}": used by ${who}${users.length > 1 ? ` and ${users.length - 1} more` : ''}.`);
    }
    const entry = cloneJson(map[id]);
    const at = Object.keys(map).indexOf(id);
    delete map[id];
    return { result: { kind, id }, undoData: { kind, id, entry, at } };
  },

  undo(scene, args, data) {
    // Back in its earlier place, so that the file comes out as it was. Steps of older sessions have no "at".
    const map = scene.assets[data.kind];
    const later = data.at === undefined ? [] : Object.entries(map).slice(data.at);
    for (const [id] of later) delete map[id];
    map[data.id] = cloneJson(data.entry);
    for (const [id, entry] of later) map[id] = entry;
    return { result: { kind: data.kind, id: data.id, ...cloneJson(data.entry) }, redoData: { kind: data.kind, id: data.id, entry: cloneJson(data.entry), at: data.at } };
  },

  redo(scene, args, data) {
    delete scene.assets[data.kind][data.id];
    return { result: { kind: data.kind, id: data.id }, undoData: { kind: data.kind, id: data.id, entry: cloneJson(data.entry), at: data.at } };
  },
});

// ---------------------------------------------------------------------------
// view.add / view.update / view.remove (saved camera views, scene.bookmarks)

function viewIndex(scene, name) {
  if (typeof name !== 'string' || name.length === 0) throw bad(`"name" must be the name of a saved view, got ${show(name)}.`);
  const index = scene.bookmarks.findIndex((view) => view.name === name);
  if (index < 0) throw new EngineError('NOT_FOUND', `There is no view called "${name}".`);
  return index;
}

function readPlace(value, max) {
  if (!Number.isInteger(value) || value < 0 || value > max) throw bad(`"index" must be a whole number from 0 to ${max}, got ${show(value)}.`);
  return value;
}

/** Refuses a list of views that the scene could not be saved with. */
function checkViews(scene, list) {
  const errors = [];
  validateBookmarks(list, new Set(Object.keys(scene.assets.references)), errors);
  if (errors.length) throw new ValidationError(errors, 'Invalid view');
}

function checkViewName(scene, name) {
  if (scene.bookmarks.some((view) => view.name === name)) throw new EngineError('CONFLICT', `A view called "${name}" already exists.`);
}

defineCommand('view.add', {
  do(scene, args) {
    checkArgs(args, ['name', 'position', 'target', 'fov', 'reference', 'index'], 'view.add');
    checkViewName(scene, args.name);
    const index = args.index === undefined ? scene.bookmarks.length : readPlace(args.index, scene.bookmarks.length);
    const raw = { name: args.name, position: args.position, target: args.target, fov: args.fov };
    if (args.reference !== undefined && args.reference !== null) raw.reference = args.reference;
    const list = [...scene.bookmarks];
    list.splice(index, 0, raw);
    checkViews(scene, list);
    const view = normalizeBookmark(raw);
    scene.bookmarks.splice(index, 0, view);
    return { result: { ...cloneJson(view), index }, undoData: { index, view: cloneJson(view) } };
  },

  undo(scene, args, data) {
    scene.bookmarks.splice(viewIndex(scene, data.view.name), 1);
    return { result: { name: data.view.name, removed: true }, redoData: { index: data.index, view: cloneJson(data.view) } };
  },

  redo(scene, args, data) {
    scene.bookmarks.splice(data.index, 0, cloneJson(data.view));
    return { result: { ...cloneJson(data.view), index: data.index }, undoData: { index: data.index, view: cloneJson(data.view) } };
  },
});

/** Put `view` where the view called `name` is now, moved to `index`. */
function replaceView(scene, name, view, index) {
  scene.bookmarks.splice(viewIndex(scene, name), 1);
  scene.bookmarks.splice(index, 0, cloneJson(view));
  return { ...cloneJson(view), index };
}

defineCommand('view.update', {
  do(scene, args) {
    checkArgs(args, ['name', 'rename', 'position', 'target', 'fov', 'reference', 'index'], 'view.update');
    const from = viewIndex(scene, args.name);
    const before = cloneJson(scene.bookmarks[from]);
    const raw = cloneJson(before);
    if (args.rename !== undefined) {
      if (args.rename !== before.name) checkViewName(scene, args.rename);
      raw.name = args.rename;
    }
    for (const key of ['position', 'target', 'fov']) if (args[key] !== undefined) raw[key] = args[key];
    if (args.reference === null) delete raw.reference;
    else if (args.reference !== undefined) raw.reference = args.reference;
    const to = args.index === undefined ? from : readPlace(args.index, scene.bookmarks.length - 1);
    const list = [...scene.bookmarks];
    list.splice(from, 1);
    list.splice(to, 0, raw);
    checkViews(scene, list);
    const after = normalizeBookmark(raw);
    return { result: replaceView(scene, before.name, after, to), undoData: { from, to, before, after: cloneJson(after) } };
  },

  undo(scene, args, data) {
    return { result: replaceView(scene, data.after.name, data.before, data.from), redoData: data };
  },

  redo(scene, args, data) {
    return { result: replaceView(scene, data.before.name, data.after, data.to), undoData: data };
  },
});

defineCommand('view.remove', {
  do(scene, args) {
    checkArgs(args, ['name'], 'view.remove');
    const index = viewIndex(scene, args.name);
    const [view] = scene.bookmarks.splice(index, 1);
    return { result: { name: view.name, removed: true }, undoData: { index, view: cloneJson(view) } };
  },

  undo(scene, args, data) {
    scene.bookmarks.splice(data.index, 0, cloneJson(data.view));
    return { result: { ...cloneJson(data.view), index: data.index }, redoData: { index: data.index, view: cloneJson(data.view) } };
  },

  redo(scene, args, data) {
    scene.bookmarks.splice(viewIndex(scene, data.view.name), 1);
    return { result: { name: data.view.name, removed: true }, undoData: { index: data.index, view: cloneJson(data.view) } };
  },
});

// ---------------------------------------------------------------------------
// scene.set

/** The value at a path, or null when an optional setting is not there. */
function sceneGet(scene, path) {
  let current = scene;
  for (const key of path.split('.')) current = current?.[key];
  return current === undefined ? null : cloneJson(current);
}

/** null takes an optional setting out; settings.look goes with its last part. */
function sceneWrite(scene, path, value) {
  const parts = path.split('.');
  const leaf = parts.pop();
  const remove = value === null && OPTIONAL_SCENE_PATHS.has(path);
  let target = scene;
  for (const key of parts) {
    if (target[key] === undefined) {
      if (remove) return;
      target[key] = {};
    }
    target = target[key];
  }
  if (remove) delete target[leaf];
  else target[leaf] = cloneJson(value);
  const bass = scene.settings.audio?.bassMono;
  if (bass && Object.keys(bass).length === 0) delete scene.settings.audio.bassMono;
  if (scene.settings.look && Object.keys(scene.settings.look).length === 0) delete scene.settings.look;
  if (scene.settings.audio && Object.keys(scene.settings.audio).length === 0) delete scene.settings.audio;
  if (scene.settings.screen && Object.keys(scene.settings.screen).length === 0) delete scene.settings.screen;
  if (scene.settings.walk && Object.keys(scene.settings.walk).length === 0) delete scene.settings.walk;
  if (scene.settings.quality === 'auto') delete scene.settings.quality;
}

/** Refuses a value that the scene could not be saved with. */
function checkSettings(scene, path) {
  const settings = cloneJson(scene.settings);
  const mood = settings.mood;
  delete settings.mood; // it names a mood of the whole scene, so it is looked up here
  const result = validateScene({ version: 1, name: scene.name, settings, assets: { environments: scene.assets.environments }, entities: [] });
  const errors = result.ok ? [] : [...result.errors];
  if (mood !== undefined && !(typeof mood === 'string' && hasOwn(scene.moods, mood))) {
    errors.push({ path: 'settings.mood', message: `unknown mood ${show(mood)}` });
  }
  if (errors.length) throw new ValidationError(errors, `Invalid value for "${path}"`);
}

// ---------------------------------------------------------------------------
// scene.screen.set: how the exported game fits the window (settings.screen, release 1.2 row D4)

const SCREEN_SETTING_KEYS = ['fit', 'aspect', 'fullscreen', 'turnNotice'];

/** Stores only the keys that differ from the defaults (fill, no aspect, no full-screen button, turn notice on); nothing when none do. */
function tidyScreen(scene) {
  const screen = scene.settings.screen;
  if (!screen) return;
  if (screen.fit === 'fill') delete screen.fit;
  if (screen.aspect === null || screen.aspect === undefined) delete screen.aspect;
  if (screen.fullscreen === false) delete screen.fullscreen;
  if (screen.turnNotice === true) delete screen.turnNotice;
  if (Object.keys(screen).length === 0) delete scene.settings.screen;
}

function screenNow(scene) {
  return cloneJson(scene.settings.screen ?? null);
}

function restoreScreen(scene, value) {
  if (value === null) delete scene.settings.screen;
  else scene.settings.screen = cloneJson(value);
}

defineCommand('scene.screen.set', {
  do(scene, args) {
    checkArgs(args, ['value'], 'scene.screen.set');
    if (!hasOwn(args, 'value')) throw bad('"value" is required.');
    const value = args.value;
    if (value !== null) {
      if (!isPlainObject(value)) throw bad(`"value" must be an object of screen settings, or null, got ${show(value)}.`);
      // Checked before cloning: JSON turns NaN and Infinity into null, which would silently drop the aspect.
      if (hasOwn(value, 'aspect') && value.aspect !== null && !Number.isFinite(value.aspect)) {
        throw bad(`"aspect" must be a finite number or null, got ${show(value.aspect)}.`);
      }
      for (const key of Object.keys(value)) {
        if (!SCREEN_SETTING_KEYS.includes(key)) throw bad(`Unknown screen setting "${key}". Allowed: ${SCREEN_SETTING_KEYS.join(', ')}.`);
      }
    }
    const old = screenNow(scene);
    restoreScreen(scene, value === null ? null : cloneJson(value));
    tidyScreen(scene);
    try {
      checkSettings(scene, 'settings.screen');
    } catch (err) {
      restoreScreen(scene, old);
      throw err;
    }
    return { result: screenNow(scene), undoData: { old } };
  },

  undo(scene, args, data) {
    const current = screenNow(scene);
    restoreScreen(scene, data.old);
    return { result: screenNow(scene), redoData: { next: current } };
  },

  redo(scene, args, data) {
    const current = screenNow(scene);
    restoreScreen(scene, data.next);
    return { result: screenNow(scene), undoData: { old: current } };
  },
});

defineCommand('scene.set', {
  do(scene, args) {
    checkArgs(args, ['path', 'value'], 'scene.set');
    const path = args.path;
    if (!SCENE_SET_PATHS.includes(path)) throw bad(`Unknown scene path "${path}". Allowed: ${SCENE_SET_PATHS.join(', ')}.`);
    if (!hasOwn(args, 'value')) throw bad('"value" is required.');
    if (path.startsWith('settings.look.retro.') && !scene.settings.look?.retro) {
      throw new EngineError('CONFLICT', `The retro look is off. Turn it on first: scene.set settings.look.retro {}.`);
    }
    if (path.startsWith('settings.look.pleria.') && !scene.settings.look?.pleria) {
      throw new EngineError('CONFLICT', `Pleria is off. Turn it on first: scene.set settings.look.pleria {}.`);
    }
    if (path === 'settings.screen.aspect' && typeof args.value === 'number' && !Number.isFinite(args.value)) {
      throw bad(`"value" for ${path} must be a finite number or null, got ${show(args.value)}.`);
    }
    const old = sceneGet(scene, path);
    let next = cloneJson(args.value);
    if (typeof next === 'string' && /color$/.test(path)) next = next.toLowerCase();
    sceneWrite(scene, path, next);
    try {
      checkSettings(scene, path);
    } catch (err) {
      sceneWrite(scene, path, old);
      // A field of surroundings that the scene does not have: the empty holder goes too, or the scene cannot be saved.
      if (scene.settings.environment && Object.keys(scene.settings.environment).length === 0) delete scene.settings.environment;
      throw err;
    }
    // Stored as it is saved: nothing that only repeats the default.
    if (scene.settings.audio) {
      for (const key of ['limiter', 'rays']) if (!scene.settings.audio[key]) delete scene.settings.audio[key];
      if (Object.keys(scene.settings.audio).length === 0) delete scene.settings.audio;
    }
    if (scene.settings.fog.density === DEFAULTS.fogDensity) delete scene.settings.fog.density;
    if (path.startsWith('settings.look.') && scene.settings.look?.retro) scene.settings.look.retro = normalizeRetro(scene.settings.look.retro);
    if (path.startsWith('settings.look.') && scene.settings.look?.pleria) scene.settings.look.pleria = normalizePleria(scene.settings.look.pleria);
    if (path.startsWith('settings.look.') && scene.settings.look) {
      const effects = normalizeLookEffects(scene.settings.look);
      for (const key of LOOK_KEYS) delete scene.settings.look[key];
      Object.assign(scene.settings.look, effects);
      if (Object.keys(scene.settings.look).length === 0) delete scene.settings.look;
    }
    if (path.startsWith('settings.environment')) {
      const environment = normalizeEnvironment(scene.settings.environment);
      if (environment) scene.settings.environment = environment;
      else delete scene.settings.environment;
    }
    if (path === 'settings.quality' && scene.settings.quality === 'auto') delete scene.settings.quality;
    if (path.startsWith('settings.screen.')) tidyScreen(scene);
    return { result: sceneGet(scene, path), undoData: { path, old } };
  },

  undo(scene, args, data) {
    const current = sceneGet(scene, data.path);
    sceneWrite(scene, data.path, data.old);
    return { result: sceneGet(scene, data.path), redoData: { path: data.path, next: current } };
  },

  redo(scene, args, data) {
    const current = sceneGet(scene, data.path);
    sceneWrite(scene, data.path, data.next);
    return { result: sceneGet(scene, data.path), undoData: { path: data.path, old: current } };
  },
});

// ---------------------------------------------------------------------------
// mood.add / mood.set / mood.remove (scene.moods; the start mood is scene.set settings.mood)

const MOOD_KEYS = ['name', 'like', 'seconds', 'settings', 'entities'];

function requireMood(scene, value) {
  const id = readSlug(value, 'id');
  if (!hasOwn(scene.moods, id)) throw new EngineError('NOT_FOUND', `There is no mood "${id}".`);
  return id;
}

/** The mood as it will be stored, or a refusal. The other moods are checked with it. */
function checkedMood(scene, id, raw) {
  const errors = [];
  validateMoods({ ...scene.moods, [id]: raw }, (entityId) => scene.get(entityId), errors, (asset) => hasOwn(scene.assets.environments, asset));
  if (errors.length) throw new ValidationError(errors, `Invalid mood "${id}"`);
  return normalizeMoods({ [id]: raw })[id];
}

defineCommand('mood.add', {
  do(scene, args) {
    checkArgs(args, ['id', ...MOOD_KEYS], 'mood.add');
    const id = readSlug(args.id, 'id');
    if (hasOwn(scene.moods, id)) throw new EngineError('CONFLICT', `A mood "${id}" already exists.`);
    const raw = { name: id };
    for (const key of MOOD_KEYS) if (args[key] !== undefined && args[key] !== null) raw[key] = args[key];
    const mood = checkedMood(scene, id, raw);
    scene.moods[id] = mood;
    return { result: { id, ...cloneJson(mood) }, undoData: { id, mood: cloneJson(mood) } };
  },

  undo(scene, args, data) {
    delete scene.moods[data.id];
    return { result: { id: data.id, removed: true }, redoData: { id: data.id, mood: cloneJson(data.mood) } };
  },

  redo(scene, args, data) {
    scene.moods[data.id] = cloneJson(data.mood);
    return { result: { id: data.id, ...cloneJson(data.mood) }, undoData: { id: data.id, mood: cloneJson(data.mood) } };
  },
});

function putMood(scene, id, mood) {
  scene.moods[id] = cloneJson(mood);
  return { id, ...cloneJson(mood) };
}

defineCommand('mood.set', {
  do(scene, args) {
    checkArgs(args, ['id', ...MOOD_KEYS], 'mood.set');
    const id = requireMood(scene, args.id);
    const before = cloneJson(scene.moods[id]);
    const raw = cloneJson(before);
    // A given field replaces the old one as a whole; null takes it out.
    for (const key of MOOD_KEYS) {
      if (args[key] === null) delete raw[key];
      else if (args[key] !== undefined) raw[key] = args[key];
    }
    const after = checkedMood(scene, id, raw);
    return { result: putMood(scene, id, after), undoData: { id, before, after: cloneJson(after) } };
  },

  undo(scene, args, data) {
    return { result: putMood(scene, data.id, data.before), redoData: data };
  },

  redo(scene, args, data) {
    return { result: putMood(scene, data.id, data.after), undoData: data };
  },
});

function removeMood(scene, id) {
  const at = Object.keys(scene.moods).indexOf(id);
  const mood = cloneJson(scene.moods[id]);
  const wasStart = scene.settings.mood === id;
  delete scene.moods[id];
  if (wasStart) delete scene.settings.mood;
  return { id, mood, at, wasStart };
}

/** Puts the moods back in their earlier order after a removal is undone. */
function restoreMood(scene, data) {
  const entries = Object.entries(scene.moods);
  entries.splice(data.at, 0, [data.id, cloneJson(data.mood)]);
  for (const [id] of entries) delete scene.moods[id];
  for (const [id, mood] of entries) scene.moods[id] = mood;
  if (data.wasStart) scene.settings.mood = data.id;
}

defineCommand('mood.remove', {
  do(scene, args) {
    checkArgs(args, ['id'], 'mood.remove');
    const id = requireMood(scene, args.id);
    const users = Object.keys(scene.moods).filter((other) => scene.moods[other].like === id);
    if (users.length > 0) throw new EngineError('CONFLICT', `Cannot remove mood "${id}": "${users[0]}" is like it${users.length > 1 ? ` and ${users.length - 1} more` : ''}.`);
    const data = removeMood(scene, id);
    return { result: { id, removed: true, wasStartMood: data.wasStart }, undoData: data };
  },

  undo(scene, args, data) {
    restoreMood(scene, data);
    return { result: { id: data.id, ...cloneJson(data.mood) }, redoData: { id: data.id } };
  },

  redo(scene, args, data) {
    const removed = removeMood(scene, data.id);
    return { result: { id: data.id, removed: true, wasStartMood: removed.wasStart }, undoData: removed };
  },
});

// ---------------------------------------------------------------------------
// story.set / story.clear (scene.story)

function storyRefContext(scene) {
  return {
    stories: new Set(Object.keys(scene.assets.stories ?? {})),
    textures: new Set(Object.keys(scene.assets.textures ?? {})),
    entityIds: new Set(scene.entities.map((e) => e.id)),
  };
}

function writeStoryPath(draft, path, value) {
  const parts = path.split('.');
  if (parts.some((p) => p.length === 0 || p === '__proto__' || p === 'constructor' || p === 'prototype')) {
    throw bad(`Invalid story path "${path}".`);
  }
  if (parts.length === 1) {
    const key = parts[0];
    if (value === null && key !== 'startKnot') delete draft[key];
    else draft[key] = cloneJson(value);
    return;
  }
  if (parts[0] !== 'characters' || parts.length > 3) {
    throw bad(`Unknown story path "${path}". Use asset, startKnot, autoStart, hud, characters, or characters.<id>[.<field>].`);
  }
  if (!isPlainObject(draft.characters)) draft.characters = {};
  const charId = parts[1];
  if (parts.length === 2) {
    if (value === null) delete draft.characters[charId];
    else draft.characters[charId] = cloneJson(value);
    return;
  }
  if (!isPlainObject(draft.characters[charId])) {
    throw new EngineError('NOT_FOUND', `Story character "${charId}" not found.`);
  }
  const field = parts[2];
  if (value === null) delete draft.characters[charId][field];
  else draft.characters[charId][field] = cloneJson(value);
}

defineCommand('story.set', {
  do(scene, args) {
    checkArgs(args, ['story', 'path', 'value'], 'story.set');
    const before = scene.story ? cloneJson(scene.story) : null;
    let draft;
    if (hasOwn(args, 'story')) {
      if (!isPlainObject(args.story)) throw bad('"story" must be an object.');
      draft = cloneJson(args.story);
    } else if (hasOwn(args, 'path') && hasOwn(args, 'value')) {
      if (typeof args.path !== 'string' || args.path.length === 0) throw bad('"path" must be a non-empty string.');
      if (!before) throw new EngineError('CONFLICT', 'Scene has no top-level "story" configuration yet. Initialize it first.');
      draft = cloneJson(before);
      writeStoryPath(draft, args.path, args.value);
    } else {
      throw bad('story.set requires either "story" or both "path" and "value".');
    }
    const errors = [];
    validateStoryConfig(draft, 'story', errors, storyRefContext(scene));
    if (errors.length) throw new ValidationError(errors, 'Invalid story configuration');
    const after = normalizeStoryConfig(draft);
    scene.story = cloneJson(after);
    return { result: cloneJson(after), undoData: { before, after: cloneJson(after) } };
  },

  undo(scene, args, data) {
    if (data.before === null) delete scene.story;
    else scene.story = cloneJson(data.before);
    return { result: data.before ? cloneJson(data.before) : null, redoData: data };
  },

  redo(scene, args, data) {
    scene.story = cloneJson(data.after);
    return { result: cloneJson(data.after), undoData: data };
  },
});

defineCommand('story.clear', {
  do(scene, args) {
    checkArgs(args, [], 'story.clear');
    const user = scene.entities.find((e) => isPlainObject(e.components?.story));
    if (user) {
      throw new EngineError('CONFLICT', `Cannot clear story: entity "${user.id}" ("${user.name}") has a "story" component.`);
    }
    const before = scene.story ? cloneJson(scene.story) : null;
    if (!before) return { result: { cleared: false }, undoData: { before: null } };
    delete scene.story;
    return { result: { cleared: true }, undoData: { before } };
  },

  undo(scene, args, data) {
    if (data.before !== null) scene.story = cloneJson(data.before);
    return { result: { restored: data.before !== null }, redoData: data };
  },

  redo(scene, args, data) {
    delete scene.story;
    return { result: { cleared: data.before !== null }, undoData: data };
  },
});

// ---------------------------------------------------------------------------
// batch

defineCommand('batch', {
  do(scene, args) {
    checkArgs(args, ['commands'], 'batch');
    if (!Array.isArray(args.commands)) throw bad(`"commands" must be an array of commands, got ${show(args.commands)}.`);
    // Every item is looked at before the first one runs, so a refusal changes nothing.
    for (let i = 0; i < args.commands.length; i++) {
      const cmd = args.commands[i];
      if (!isPlainObject(cmd) || typeof cmd.type !== 'string') throw bad(`"commands[${i}]" must be a command object with a string "type".`);
      if (cmd.type === 'batch') throw bad(`"commands[${i}]" is a nested batch; nested batches are not supported.`);
    }
    const items = [];
    const results = [];
    for (let i = 0; i < args.commands.length; i++) {
      const cmd = args.commands[i];
      const handler = getCommand(cmd.type);
      if (!handler) {
        rollbackItems(scene, items);
        const err = new EngineError('UNKNOWN_COMMAND', `Unknown command "${cmd.type}" at commands[${i}].`);
        err.details = { index: i };
        throw err;
      }
      try {
        const out = handler.do(scene, cmd);
        // Not a copy: History hands a batch its own copy of the commands, which handlers only read.
        items.push({ command: cmd, undoData: out.undoData });
        results.push(out.result);
      } catch (err) {
        rollbackItems(scene, items);
        if (err && typeof err === 'object' && err.details === undefined) err.details = { index: i };
        throw err;
      }
    }
    return { result: results, undoData: { items } };
  },

  undo(scene, args, data) {
    const items = data.items;
    const redoItems = new Array(items.length);
    const results = new Array(items.length);
    for (let i = items.length - 1; i >= 0; i--) {
      const item = items[i];
      const handler = getCommand(item.command.type);
      if (!handler) throw new EngineError('UNKNOWN_COMMAND', `Unknown command "${item.command.type}" in batch history.`);
      const out = handler.undo(scene, item.command, item.undoData);
      redoItems[i] = { command: item.command, redoData: out.redoData };
      results[i] = out.result;
    }
    return { result: results, redoData: { items: redoItems } };
  },

  redo(scene, args, data) {
    const items = data.items;
    const undoItems = new Array(items.length);
    const results = new Array(items.length);
    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      const handler = getCommand(item.command.type);
      if (!handler) throw new EngineError('UNKNOWN_COMMAND', `Unknown command "${item.command.type}" in batch history.`);
      const out = handler.redo(scene, item.command, item.redoData);
      undoItems[i] = { command: item.command, undoData: out.undoData };
      results[i] = out.result;
    }
    return { result: results, undoData: { items: undoItems } };
  },
});

function rollbackItems(scene, items) {
  for (let i = items.length - 1; i >= 0; i--) {
    const item = items[i];
    const handler = getCommand(item.command.type);
    if (handler) handler.undo(scene, item.command, item.undoData);
  }
}
