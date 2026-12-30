// The sound parts a game has to carry (release 1.3, docs/design/audio-dsp.md, section 4).
// Plain ES module, no DOM.

import { isPlainObject, AUDIO_EFFECT_DEFAULTS } from './schema.js';
import { AUDIO_WORDS } from './script-words.js';
import { scriptsUse } from './script-text.js';

const NAME = `(?:${AUDIO_WORDS.join('|')})`;
const OPTION = '(?:filter|echo|reverb)';
const KEY_START = String.raw`(?:(?<!\$)\{|,)\s*`; // "{" or ",", but not the "${" of a template

// A call of setSoundEffect, or one of its option keys written as an object key. The word must be in the
// script at all (scriptsUse checks the names first), so an unrelated `filter:` or `array.filter` is no use.
const EFFECT_IN_SCRIPT = new RegExp([
  String.raw`(?<!\.\.)\.\s*${NAME}\s*\(`, // .setSoundEffect(
  String.raw`${KEY_START}${OPTION}\s*[:,]`, // { filter: f }, { a, echo: 0.3 }
].join('|'), 'u');

/** Whether this sound component has an effect that is on: a filter, or an echo or reverb with mix > 0. */
function effectOn(audio) {
  if (!isPlainObject(audio) || !isPlainObject(audio.effects)) return false;
  const { filter, echo, reverb } = audio.effects;
  const on = (effect, name) => isPlainObject(effect) && (effect.mix ?? AUDIO_EFFECT_DEFAULTS[name].mix) > 0;
  return isPlainObject(filter) || on(echo, 'echo') || on(reverb, 'reverb');
}

const RAYS_IN_SCRIPT = /(?<!\.\.)\.\s*setAudioRays\s*\(/u;

/** Whether tracing can happen: the scene has it on (or a script may turn it on) and a sound that takes part. */
function raysUsed(sceneData, entities) {
  const takesPart = entities.some((entity) => isPlainObject(entity?.components?.audio) && entity.components.audio.rays !== false);
  return takesPart && (sceneData?.settings?.audio?.rays === true || scriptsUse(sceneData, ['setAudioRays'], RAYS_IN_SCRIPT));
}

/**
 * The sound parts a scene needs: 'effects' when a sound has an effect that is on, the scene limiter is on,
 * or a script may set one; 'rays' for ray-traced sound, which brings 'effects' too (it drives the filter
 * and the reverb).
 * @param {object} sceneData a Scene or plain scene data
 * @returns {Array<'effects'|'rays'>}
 */
export function audioParts(sceneData) {
  const entities = Array.isArray(sceneData?.entities) ? sceneData.entities : [];
  if (raysUsed(sceneData, entities)) return ['effects', 'rays'];
  if (entities.some((entity) => effectOn(entity?.components?.audio))) return ['effects'];
  if (sceneData?.settings?.audio?.limiter === true) return ['effects'];
  // The bass-mono stage lives in the effects part, so it comes only when the scene turns it on by name.
  if (sceneData?.settings?.audio?.bassMono?.enabled === true) return ['effects'];
  if (scriptsUse(sceneData, AUDIO_WORDS, EFFECT_IN_SCRIPT)) return ['effects'];
  return [];
}
