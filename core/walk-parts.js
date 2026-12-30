// Mini Engine core: whether a scene needs the optional first-person walking bundle (`mini-engine.walk.js`).
// Plain ES module, no DOM.

import { isPlainObject } from './schema.js';

/**
 * True when the scene turns first-person walking on: `settings.walk.enabled === true`.
 * A scene without `settings.walk`, or with `enabled` false or absent, needs no walk part.
 * @param {object} sceneData a Scene or plain scene data
 * @returns {boolean}
 */
export function needsWalk(sceneData) {
  const walk = sceneData?.settings?.walk;
  return isPlainObject(walk) && walk.enabled === true;
}
