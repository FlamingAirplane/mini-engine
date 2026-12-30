// Mini Engine core: whether a scene needs the optional particle bundle (`mini-engine.particles.js`).
// Plain ES module, no DOM.

import { isPlainObject } from './schema.js';
import { PARTICLE_WORDS } from './script-words.js';
import { scriptsUse } from './script-text.js';

// A script can only bring an effect of its own with a spawned object: { particles: { effect: 'fire' } }.
const PARTICLES_IN_SCRIPT = /(?:(?<!\$)\{|,)\s*particles\s*[:,}]/u;

const has = (entity) => isPlainObject(entity?.components?.particles);

/**
 * True when any entity or prefab has a `particles` component, or a script spawns an object with one.
 * @param {object} sceneData a Scene or plain scene data
 * @returns {boolean}
 */
export function needsParticles(sceneData) {
  const entities = Array.isArray(sceneData?.entities) ? sceneData.entities : [];
  if (entities.some(has)) return true;
  const prefabs = isPlainObject(sceneData?.prefabs) ? Object.values(sceneData.prefabs) : [];
  if (prefabs.some((prefab) => JSON.stringify(prefab).includes('"particles":{'))) return true;
  return scriptsUse(sceneData, PARTICLE_WORDS, PARTICLES_IN_SCRIPT);
}

/** A new effect object, as the editor's Add menu and `add effect` make it. Rain stands high: it falls about 6 m. */
export const NEW_EFFECTS = Object.freeze({
  fire: { name: 'Fire', pos: [0, 0.1, 0] },
  smoke: { name: 'Smoke', pos: [0, 0.3, 0] },
  sparks: { name: 'Sparks', pos: [0, 1, 0] },
  rain: { name: 'Rain', pos: [0, 5, 0] },
  dust: { name: 'Dust', pos: [0, 1.2, 0] },
  steam: { name: 'Steam', pos: [0, 0.8, 0] },
  burst: { name: 'Burst', pos: [0, 1, 0] },
});
