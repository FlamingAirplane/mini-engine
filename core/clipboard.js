// Mini Engine core: copy and paste between scenes. A clip is plain JSON that carries
// everything the copied objects need: their entities (with children), and the asset, script
// and prefab entries they use. The commands in commands.js paste it into another scene as
// one undo step. Clips are not scenes: they hold no settings, views, moods or lights of
// the scene they came from.
//
// Clip version 1:
// {
//   "format": "mini-engine-clip", "version": 1,
//   "entities": [ ...entities, roots with "parent": null ],
//   "assets": { "models": { id: entry }, "textures": {...}, ... },   (only the kinds used)
//   "scripts": { src: { name, source, graph? } },
//   "prefabs": { id: template }
// }

import { SCREEN_ASSET_KINDS, cloneJson } from './schema.js';
import { MATERIAL_MAP_KEYS } from './schema-look.js';

export const CLIP_FORMAT = 'mini-engine-clip';
export const CLIP_VERSION = 1;

/** Assets one component uses, as [kind, id] pairs. */
function componentAssets(scene, components) {
  const out = [];
  if (components.mesh && typeof components.mesh.model === 'string') out.push(['models', components.mesh.model]);
  if (components.material) {
    for (const slot of MATERIAL_MAP_KEYS) {
      if (typeof components.material[slot] === 'string') out.push(['textures', components.material[slot]]);
    }
  }
  if (components.audio && typeof components.audio.sound === 'string') out.push(['audio', components.audio.sound]);
  const screen = components.screen;
  if (screen && typeof screen.asset === 'string') {
    const kind = SCREEN_ASSET_KINDS[screen.show] ?? Object.values(SCREEN_ASSET_KINDS).find((k) => Object.hasOwn(scene.assets[k] ?? {}, screen.asset));
    if (kind) out.push([kind, screen.asset]);
  }
  return out;
}

/** Script library ids one component uses. */
function componentScripts(components) {
  if (!components.script) return [];
  return [components.script, ...(components.script.more ?? [])].map((s) => s.src);
}

/**
 * The clip for the given entities (already resolved: no entity is inside another one). Each
 * entity's children come with it. Scene order is kept.
 */
export function buildClip(scene, roots) {
  const chosen = new Set();
  for (const root of roots) {
    chosen.add(root.id);
    for (const child of scene.descendants(root.id)) chosen.add(child.id);
  }
  const entities = scene.entities.filter((e) => chosen.has(e.id)).map((e) => {
    const copy = cloneJson(e);
    copy.parent = e.parent && chosen.has(e.parent) ? e.parent : null;
    return copy;
  });

  const assets = {};
  const scripts = {};
  const prefabs = {};
  const useAsset = (kind, id) => {
    const entry = scene.assets[kind]?.[id];
    if (entry === undefined) return;
    assets[kind] ??= {};
    assets[kind][id] = cloneJson(entry);
  };
  const useScript = (src) => {
    if (src === undefined || src === null || scene.scripts[src] === undefined || scripts[src]) return;
    scripts[src] = cloneJson(scene.scripts[src]);
  };
  const usePrefab = (id) => {
    if (prefabs[id] || !scene.prefabs?.[id]) return;
    prefabs[id] = cloneJson(scene.prefabs[id]);
    const template = prefabs[id];
    const parts = [template.root, ...(template.children ?? [])].filter(Boolean);
    for (const part of parts) {
      for (const [kind, assetId] of componentAssets(scene, part.components ?? {})) useAsset(kind, assetId);
      for (const src of componentScripts(part.components ?? {})) useScript(src);
    }
  };

  for (const entity of entities) {
    for (const [kind, id] of componentAssets(scene, entity.components)) useAsset(kind, id);
    for (const src of componentScripts(entity.components)) useScript(src);
    if (entity.prefab) usePrefab(entity.prefab.id);
  }
  return { format: CLIP_FORMAT, version: CLIP_VERSION, entities, assets, scripts, prefabs };
}
