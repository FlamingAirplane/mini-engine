// Scene statistics (release 1.2, row 7): plain counts for the Console and scene stats panel, and `mini-engine stats`.
// Pure: it reads the scene data and changes nothing. It counts what is in the file; it does not measure
// triangles or memory (those need the models loaded), and it sets no budget limits (none are defined in the docs).
import { COMPONENT_NAMES, ASSET_KINDS } from './schema.js';

/** Counts for one scene. Every component and asset kind is listed, even at 0, so a panel can show them all. */
export function sceneStats(scene) {
  const components = Object.fromEntries(COMPONENT_NAMES.map((name) => [name, 0]));
  let prefabLinked = 0;
  for (const entity of scene.entities) {
    for (const name of Object.keys(entity.components)) components[name] = (components[name] ?? 0) + 1;
    if (entity.prefab !== undefined && entity.prefab !== null) prefabLinked += 1;
  }
  const assets = Object.fromEntries(ASSET_KINDS.map((kind) => [kind, Object.keys(scene.assets[kind] ?? {}).length]));
  assets.total = ASSET_KINDS.reduce((sum, kind) => sum + assets[kind], 0);
  const scripts = Object.values(scene.scripts);
  return {
    entities: { total: scene.size, roots: scene.roots().length, prefabLinked },
    components,
    scripts: {
      library: scripts.length,
      attached: components.script,
      settingsDefined: scripts.reduce((sum, def) => sum + Object.keys(def.settings ?? {}).length, 0),
    },
    assets,
    prefabs: Object.keys(scene.prefabs ?? {}).length,
    moods: Object.keys(scene.moods).length,
    views: scene.bookmarks.length,
  };
}
