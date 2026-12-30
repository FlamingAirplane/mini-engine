// Mini Engine core: whether a scene needs the optional hidden-object culling bundle (`mini-engine.occlusion.js`).
// Plain ES module, no DOM. Culling only does something with closed boxes such as walls, so only those scenes carry it.

import { isPlainObject } from './schema.js';

const isBox = (entity) => entity?.components?.mesh?.primitive === 'cube';

/**
 * True when any entity of the scene is a box made from the cube primitive (a wall, a floor slab, a crate).
 * @param {object} sceneData a Scene or plain scene data
 * @returns {boolean}
 */
export function needsOcclusion(sceneData) {
  const entities = Array.isArray(sceneData?.entities) ? sceneData.entities : [];
  if (entities.some(isBox)) return true;
  const prefabs = isPlainObject(sceneData?.prefabs) ? Object.values(sceneData.prefabs) : [];
  return prefabs.some((prefab) => JSON.stringify(prefab).includes('"primitive":"cube"'));
}
