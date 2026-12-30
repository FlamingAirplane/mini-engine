// Mini Engine core: a scene as it looks in one of its moods. Plain ES module, no DOM.

import { EngineError } from './errors.js';
import { cloneJson, isPlainObject, DEFAULTS } from './schema.js';

const has = (value, key) => isPlainObject(value) && Object.prototype.hasOwnProperty.call(value, key);

function moodsOf(data, id) {
  if (!has(data?.moods, id)) throw new EngineError('NOT_FOUND', `There is no mood "${id}".`);
  const mood = data.moods[id];
  return has(data.moods, mood.like) ? [data.moods[mood.like], mood] : [mood];
}

/** What the mood changes per object: the mood it is like first, then the mood itself. */
function changesOf(layers) {
  const changes = new Map();
  for (const layer of layers) {
    for (const [entityId, change] of Object.entries(layer.entities ?? {})) {
      const known = changes.get(entityId) ?? {};
      const light = change.light ? { light: { ...known.light, ...change.light } } : {};
      const screen = change.screen ? { screen: { ...known.screen, ...change.screen } } : {};
      changes.set(entityId, { ...known, ...change, ...light, ...screen });
    }
  }
  return changes;
}

/**
 * Fog must end behind where it starts, also when a mood names only one of the two and the other one
 * comes from the scene, which may have changed since. The named value stays; the other one moves so
 * that the fog is as deep as the scene's.
 */
function keepFogApart(settings, change, depth) {
  const { near, far } = { ...DEFAULTS.settings.fog, ...settings.fog };
  if (far > near) return;
  if (change.near !== undefined) settings.fog.far = Math.max(near + depth, near * 1.000001);
  else settings.fog.near = Math.max(0, Math.min(far - depth, far * 0.999999));
}

/** A mood's look: each effect it names replaces the scene's, retro changes field by field or goes. */
function layLook(settings, change) {
  const { retro, pleria, ...effects } = change;
  const look = { ...settings.look, ...effects };
  if (retro === null) delete look.retro;
  else if (retro) look.retro = { ...look.retro, ...cloneJson(retro) };
  if (pleria === null) delete look.pleria;
  else if (pleria) look.pleria = { ...look.pleria, ...cloneJson(pleria) };
  if (Object.keys(look).length > 0) settings.look = look;
  else delete settings.look;
}

/**
 * A new copy of the scene data with a mood applied: first the mood it is like, then the mood itself.
 * Nothing passed in is changed. The result is a valid scene, for drawing and not for saving:
 * - settings: sky, fog, ambient, environment and look are changed field by field, so what a mood does
 *   not name stays the scene's. `retro: null` turns only the retro look off, `environment: null`
 *   takes the surroundings away. settings.mood is left out, so that no start mood comes on top. When
 *   a new fog near or far would cross the other one, the other one moves along;
 * - an object may get another position, light colour, strength and ground colour, and a material colour and
 *   emissive colour. An object without a material gets one with only those. A screen with effects may get
 *   its own `glass` in this mood (`screen: { glass }`), so its glass is set for this mood only.
 * Hiding is not part of the copy, because a scene has no such field: see moodHidden().
 * @param {object} scene a Scene or plain scene data
 * @param {string|null} [id] a mood id; null or nothing gives a plain copy
 * @returns {object} plain scene data
 */
export function withMood(scene, id) {
  const data = cloneJson(typeof scene?.toJSON === 'function' ? scene.toJSON() : scene);
  if (id === undefined || id === null) return data;
  const layers = moodsOf(data, id);

  const settings = (data.settings ??= {});
  delete settings.mood;
  const surroundings = settings.environment; // the scene's, also after a mood took them away
  const clear = { ...DEFAULTS.settings.fog, ...settings.fog };
  const depth = clear.far - clear.near;
  for (const layer of layers) {
    for (const key of ['sky', 'fog', 'ambient']) {
      if (layer.settings?.[key]) settings[key] = { ...settings[key], ...cloneJson(layer.settings[key]) };
    }
    if (layer.settings?.fog) keepFogApart(settings, layer.settings.fog, depth);
    const environment = layer.settings?.environment;
    if (environment === null) delete settings.environment;
    else if (environment) settings.environment = { ...(settings.environment ?? surroundings), ...cloneJson(environment) };
    if (layer.settings?.look) layLook(settings, layer.settings.look);
  }

  const changes = changesOf(layers);
  for (const entity of data.entities ?? []) {
    const change = changes.get(entity.id);
    if (!change) continue;
    if (change.position) entity.transform = { ...entity.transform, position: [...change.position] };
    for (const key of ['color', 'emissive']) {
      if (change[key] !== undefined) entity.components.material = { ...entity.components.material, [key]: change[key] };
    }
    if (change.light && entity.components.light) Object.assign(entity.components.light, change.light);
    if (change.screen && entity.components.screen?.effects) {
      entity.components.screen.effects = { ...entity.components.screen.effects, ...change.screen };
    }
  }
  return data;
}

/**
 * The objects a mood hides, as ids. What is under a hidden object is hidden with it and not listed.
 * @param {object} scene a Scene or plain scene data
 * @param {string|null} [id] a mood id; null or nothing hides nothing
 * @returns {string[]}
 */
export function moodHidden(scene, id) {
  if (id === undefined || id === null) return [];
  return [...changesOf(moodsOf(scene, id))].filter(([, change]) => change.visible === false).map(([entityId]) => entityId);
}
