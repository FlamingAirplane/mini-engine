// Builds core commands for edits that need more than one step, so each is one undo step.
import * as THREE from '../../vendor/three/three.module.js';
import { scriptRefs, SCREEN_ASSET_KINDS } from '../../core/index.js';
import { MATERIAL_MAP_KEYS } from '../../core/schema-look.js';
import { tidy } from './dom.js';

const RAD2DEG = 180 / Math.PI;
const COMPONENT_ORDER = ['mesh', 'material', 'light', 'script', 'rigidbody', 'collider', 'audio', 'animator', 'screen', 'reflection', 'panel'];
const ENV_KEYS = ['uri', 'light', 'sky', 'ground', 'strength', 'credit'];
const SCREEN_KINDS = Object.values(SCREEN_ASSET_KINDS);
const sameAsset = (kind, a, b) => (kind === 'environments' ? ENV_KEYS.every((k) => a[k] === b[k]) : a.uri === b.uri);

/** Local transform of a three.js object as scene values. */
export function readTransform(object) {
  const euler = new THREE.Euler().setFromQuaternion(object.quaternion, 'XYZ');
  return {
    position: object.position.toArray().map((n) => tidy(n)),
    rotation: [euler.x, euler.y, euler.z].map((n) => tidy(n * RAD2DEG, 3)),
    scale: object.scale.toArray().map((n) => tidy(n)),
  };
}

const same = (a, b) => a.every((n, i) => Math.abs(n - b[i]) < 1e-4);

export function transformCommands(entity, next) {
  const now = entity.transform;
  const commands = [];
  if (next.position && !same(next.position, now.position)) commands.push({ type: 'entity.move', id: entity.id, to: next.position });
  if (next.rotation && !same(next.rotation, now.rotation)) commands.push({ type: 'entity.rotate', id: entity.id, to: next.rotation });
  if (next.scale && !same(next.scale, now.scale)) commands.push({ type: 'entity.scale', id: entity.id, to: next.scale });
  return commands;
}

/** Copy of an entity and everything inside it, as plain data (root first). */
export function copySubtree(scene, id) {
  return structuredClone([scene.require(id), ...scene.descendants(id)]);
}

/** The scripts and files a copied subtree uses, so that it can be pasted into another scene. */
export function copyBelongings(scene, subtree) {
  const scripts = {};
  const assets = { models: {}, textures: {}, audio: {}, videos: {}, environments: {} };
  const keep = (kind, id) => { if (id && Object.hasOwn(scene.assets[kind] ?? {}, id)) assets[kind][id] = structuredClone(scene.assets[kind][id]); };
  for (const entity of subtree) {
    const { mesh, material, audio, screen } = entity.components;
    for (const { src } of scriptRefs(entity)) scripts[src] = structuredClone(scene.scripts[src]);
    keep('models', mesh?.model);
    for (const slot of MATERIAL_MAP_KEYS) keep('textures', material?.[slot]);
    keep('audio', audio?.sound);
    if (screen?.asset) {
      const kind = SCREEN_ASSET_KINDS[screen.show];
      if (kind) keep(kind, screen.asset);
      else for (const k of SCREEN_KINDS) keep(k, screen.asset);
    }
  }
  return { scripts, assets };
}

function freeId(wanted, taken) {
  if (!taken(wanted)) return wanted;
  let n = 2;
  while (taken(`${wanted.slice(0, 58)}-${n}`)) n++;
  return `${wanted.slice(0, 58)}-${n}`;
}

/**
 * What a paste must bring along: a file or script this scene lacks, or has under the same id
 * with other content. -> { ids: { scripts, models, textures, audio, videos, environments } (Map old id -> new id), files, sources }
 */
function planBelongings(scene, { scripts, assets }, sameScene) {
  const ids = { scripts: new Map(), models: new Map(), textures: new Map(), audio: new Map(), videos: new Map(), environments: new Map() };
  const plan = (map, now, wanted, same) => {
    const fresh = [];
    for (const [id, item] of Object.entries(wanted)) {
      // In the scene it came from, an id still means the same thing, also after an edit.
      const here = Object.hasOwn(now, id) && (sameScene || same(now[id], item)) ? id : Object.keys(now).find((other) => !sameScene && same(now[other], item));
      const next = here ?? freeId(id, (candidate) => Object.hasOwn(now, candidate) || fresh.some((f) => f.id === candidate));
      map.set(id, next);
      if (here === undefined) fresh.push({ id: next, item });
    }
    return fresh;
  };
  // Blocks count too: a visual script and a text script with the same code are not the same script.
  const sources = plan(ids.scripts, scene.scripts, scripts, (a, b) => a.source === b.source && JSON.stringify(a.graph) === JSON.stringify(b.graph));
  const files = Object.entries(assets).flatMap(([kind, wanted]) => plan(ids[kind], scene.assets[kind] ?? {}, wanted, (a, b) => sameAsset(kind, a, b))
    .map(({ id, item }) => ({ type: 'asset.add', kind, id, ...structuredClone(item) })));
  return { ids, files, sources };
}

/**
 * Commands that add a copied subtree with fresh ids. -> { rootId, commands }
 * belongings: from copyBelongings(), needed when the paste may go to another scene.
 */
export function pasteCommands(scene, subtree, { offset = [0, 0, 0], parent, name, belongings = null, sameScene = true } = {}) {
  const ids = new Map(subtree.map((entity) => [entity.id, scene.nextId()]));
  const bring = planBelongings(scene, belongings ?? { scripts: {}, assets: {} }, sameScene);
  const renamed = (kind, id) => bring.ids[kind].get(id) ?? id;
  const commands = [...bring.files];
  subtree.forEach((entity, index) => {
    const isRoot = index === 0;
    const id = ids.get(entity.id);
    const { position, rotation, scale } = entity.transform;
    commands.push({
      type: 'entity.add',
      kind: 'empty',
      id,
      name: isRoot && name ? name : entity.name,
      pos: isRoot ? position.map((n, i) => tidy(n + offset[i])) : [...position],
      rot: [...rotation],
      scale: [...scale],
      tags: [...entity.tags],
      parent: isRoot ? (parent === undefined ? entity.parent : parent) : ids.get(entity.parent),
    });
    // The core takes a new script only together with an object; the component set below puts all of them in order.
    if (isRoot) for (const { id: src, item } of bring.sources) commands.push({ type: 'script.attach', id, src, source: item.source, name: item.name, ...(item.graph ? { graph: structuredClone(item.graph) } : {}) });
    if (isRoot && bring.sources.length && !entity.components.script) commands.push({ type: 'entity.set', id, path: 'components.script', value: null });
    for (const component of COMPONENT_ORDER) {
      if (!entity.components[component]) continue;
      const value = structuredClone(entity.components[component]);
      if (component === 'mesh' && value.model) value.model = renamed('models', value.model);
      if (component === 'material') for (const slot of MATERIAL_MAP_KEYS) if (value[slot]) value[slot] = renamed('textures', value[slot]);
      if (component === 'audio' && value.sound) value.sound = renamed('audio', value.sound);
      if (component === 'screen' && value.asset) {
        const kind = SCREEN_ASSET_KINDS[value.show] ?? SCREEN_KINDS.find((k) => bring.ids[k].has(value.asset));
        if (kind) value.asset = renamed(kind, value.asset);
      }
      if (component === 'script') for (const ref of [value, ...(value.more ?? [])]) ref.src = renamed('scripts', ref.src);
      commands.push({ type: 'entity.set', id, path: `components.${component}`, value });
    }
  });
  return { rootId: ids.get(subtree[0].id), commands };
}

/** Put an entity inside another one (or at the top level) without moving it on screen. */
export function reparentCommands(sceneView, entity, parentId) {
  const commands = [{ type: 'entity.parent', id: entity.id, parent: parentId }];
  const object = sceneView?.objectForEntity(entity.id);
  if (!object) return commands;
  object.updateWorldMatrix(true, false);
  const local = object.matrixWorld.clone();
  const parent = parentId ? sceneView.objectForEntity(parentId) : null;
  if (parent) {
    parent.updateWorldMatrix(true, false);
    if (Math.abs(parent.matrixWorld.determinant()) < 1e-9) return commands;
    local.premultiply(parent.matrixWorld.clone().invert());
  }
  const holder = new THREE.Object3D();
  local.decompose(holder.position, holder.quaternion, holder.scale);
  return [...commands, ...transformCommands(entity, readTransform(holder))];
}

/** Offset from `position` along `step` (repeatedly) so a copy does not land right on a sibling. */
export function freePasteOffset(scene, position, parent, step = [0.5, 0, 0]) {
  const length = Math.hypot(...step);
  if (length < 1e-6) return [...step];
  const taken = scene.entities
    .filter((entity) => entity.parent === (parent ?? null))
    .map((entity) => entity.transform.position);
  const gap = Math.max(0.01, length * 0.25);
  for (let n = 1; n <= 1000; n++) {
    const offset = step.map((d) => tidy(d * n));
    const at = position.map((v, i) => tidy(v + offset[i]));
    if (!taken.some((p) => Math.hypot(p[0] - at[0], p[1] - at[1], p[2] - at[2]) < gap)) return offset;
  }
  return [...step];
}

export const uniqueName = (scene, wanted) => freeName(scene.entities, wanted);

/** `wanted`, or "wanted 2" and so on when one of the items has that name already. */
export function freeName(items, wanted) {
  const used = new Set(items.map((item) => item.name));
  if (!used.has(wanted)) return wanted;
  const base = wanted.replace(/ \d{1,6}$/, '') || wanted; // a copy of "Box 2" is "Box 3", not "Box 2 2"
  let n = 2;
  while (used.has(`${base} ${n}`)) n++;
  return `${base} ${n}`;
}
