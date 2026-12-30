// The scenes of one project as the game sees them: a start scene and the other scenes by id.
// Pure data, no DOM. The player and the standalone page use it for game.loadScene(id).
// The project file itself is read by core/project.js; this only takes its result.

/**
 * @param {object} options
 * @param {string} options.start id of the start scene
 * @param {Record<string, object>} options.scenes scene data by id; must include the start scene
 */
export function createSceneSet({ start, scenes }) {
  if (typeof start !== 'string' || !Object.hasOwn(scenes ?? {}, start)) {
    throw new TypeError(`The start scene "${start}" is not one of the project's scenes.`);
  }
  const map = new Map(Object.entries(scenes));
  return Object.freeze({
    startId: start,
    has: (id) => map.has(id),
    get: (id) => map.get(id),
    ids: () => [...map.keys()],
  });
}

/** The script ids an object refers to (first script and "more") that the scene does not have. Pure data. */
export function missingScripts(entity, scripts = {}) {
  const spec = entity?.components?.script;
  if (!spec) return [];
  return [spec, ...(spec.more ?? [])].map((ref) => ref?.src).filter((src) => !Object.hasOwn(scripts ?? {}, src));
}

/**
 * The object without the scripts the scene does not have, so the game never runs a missing one. The first script
 * that is left becomes the object's first script. Changes the entity it is given and returns it.
 */
export function withoutMissingScripts(entity, scripts = {}) {
  const spec = entity?.components?.script;
  if (!spec || missingScripts(entity, scripts).length === 0) return entity;
  const kept = [spec, ...(spec.more ?? [])].filter((ref) => Object.hasOwn(scripts ?? {}, ref?.src));
  if (kept.length === 0) {
    delete entity.components.script;
    return entity;
  }
  const [first, ...more] = kept;
  entity.components.script = more.length > 0 ? { ...first, more } : { ...first };
  return entity;
}

/**
 * Adds the kept objects of the scene being left to the scene being started. Pure data.
 * A kept object replaces the object of the same id in the new scene, with that object's children, so going back
 * to a scene never gives two copies. The kept object's scripts come along too; a script the new scene already has
 * with the same id is the one that runs.
 * @param {object} scene the new scene (already normalized)
 * @param {Array<{data: object, parentId: string|null, position: number[], rotation: number[], scale: number[], replace?: boolean}>} kept
 *   parents first; `data` is the object's scene data, and the three vectors are where it is now.
 *   `replace: false` marks a parent carried only for its place: it replaces nothing (default true)
 * @param {object} oldAssets the asset tables of the scene being left
 * @param {object} oldScripts the script table of the scene being left
 * @returns {object} a new scene
 */
export function withKeptObjects(scene, kept, oldAssets = {}, oldScripts = {}) {
  if (!kept?.length) return scene;
  // The ids being replaced, and everything under them in the new scene. A parent carried only for its place (replace: false)
  // replaces nothing: the new scene keeps it and its other children.
  const gone = new Set(kept.filter(({ replace }) => replace !== false).map(({ data }) => data.id));
  for (let grew = true; grew;) {
    grew = false;
    for (const entity of scene.entities) {
      if (!gone.has(entity.id) && entity.parent != null && gone.has(entity.parent)) {
        gone.add(entity.id);
        grew = true;
      }
    }
  }
  const remaining = scene.entities.filter((entity) => !gone.has(entity.id));
  // The kept objects' scripts: copied in from the scene being left unless the new scene has the same id.
  const scripts = { ...(scene.scripts ?? {}) };
  for (const { data } of kept) {
    const spec = data.components?.script;
    for (const ref of [spec, ...(spec?.more ?? [])]) {
      const src = ref?.src;
      if (src && !Object.hasOwn(scripts, src) && Object.hasOwn(oldScripts ?? {}, src)) {
        scripts[src] = structuredClone(oldScripts[src]);
      }
    }
  }
  const entities = kept.map(({ data, parentId, position, rotation, scale }) => ({
    ...withoutMissingScripts(structuredClone(data), scripts),
    parent: parentId ?? null,
    transform: { ...structuredClone(data.transform), position, rotation, scale },
  }));
  const assets = {};
  const kinds = new Set([...Object.keys(oldAssets), ...Object.keys(scene.assets ?? {})]);
  for (const kind of kinds) assets[kind] = { ...(oldAssets[kind] ?? {}), ...(scene.assets?.[kind] ?? {}) };
  return { ...scene, entities: [...remaining, ...entities], scripts, assets: { ...scene.assets, ...assets } };
}

/**
 * The clips and pictures of the scene a story is leaving stay reachable in the new scene, so the story's lines
 * still play there without the author copying the files into each scene. The new scene's own asset with the
 * same id wins. Only audio and textures (pictures and portraits) come along.
 * @param {object} scene the new scene (already normalized)
 * @param {object} carried the asset tables of the scene being left
 * @returns {object} a new scene
 */
export function withCarriedAssets(scene, carried = {}) {
  const assets = { ...(scene.assets ?? {}) };
  for (const kind of ['audio', 'textures']) {
    assets[kind] = { ...(carried?.[kind] ?? {}), ...(scene.assets?.[kind] ?? {}) };
  }
  return { ...scene, assets };
}

const MENU_MAX_ITEMS = 8;
const MENU_MAX_TEXT = 80;

/**
 * Checks what a script gives game.showMenu. Throws a TypeError with a plain message for anything wrong.
 * Each item is { label, scene } (switch to that scene) or { label, resume: true } (close the menu).
 */
export function normalizeMenu(options) {
  if (options === null || typeof options !== 'object') throw new TypeError('showMenu needs { title, items: [...] }');
  const title = String(options.title ?? '');
  if (title.length > MENU_MAX_TEXT) throw new TypeError(`The menu title is longer than ${MENU_MAX_TEXT} characters.`);
  const items = options.items;
  if (!Array.isArray(items) || items.length === 0 || items.length > MENU_MAX_ITEMS) {
    throw new TypeError(`A menu needs 1 to ${MENU_MAX_ITEMS} items.`);
  }
  return Object.freeze({
    title,
    items: Object.freeze(items.map((item, index) => {
      const label = String(item?.label ?? '');
      if (label.length === 0 || label.length > MENU_MAX_TEXT) throw new TypeError(`Menu item ${index + 1} needs a label of 1 to ${MENU_MAX_TEXT} characters.`);
      if (item.resume === true) return Object.freeze({ label, resume: true });
      if (typeof item.scene === 'string' && item.scene.length > 0) return Object.freeze({ label, scene: item.scene });
      throw new TypeError(`Menu item "${label}" needs a scene id, or resume: true.`);
    })),
  });
}
