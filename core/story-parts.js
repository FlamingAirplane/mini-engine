// Mini Engine core: whether a scene needs the optional story runtime bundle (`mini-engine.story.js`).
// Plain ES module, no DOM.

import { isPlainObject } from './schema.js';
import { STORY_WORDS } from './story-words.js';
import { scriptsUse } from './script-text.js';

const NAME = `(?:${STORY_WORDS.join('|')})`;
const KEY_START = String.raw`(?:(?<!\$)\{|,)\s*`;

// Matches `.story` member access (since `game.story` is a property object with methods),
// destructured `{ story }`, or bracket access `['story']`, while ignoring plain typed strings and comments.
const STORY_IN_SCRIPT = new RegExp([
  String.raw`(?<!\.\.)\.\s*${NAME}\b`,
  String.raw`${KEY_START}${NAME}\s*[,}:]`,
  String.raw`${KEY_START}${NAME}\s*=[^;{}]*\}\s*=`,
  String.raw`\[\s*(["'\x60])${NAME}\1\s*\]`,
].join('|'), 'u');

/**
 * True when the scene has a top-level `story` config, any entity has a `story` component,
 * or any script references story runtime APIs.
 * @param {object} sceneData a Scene or plain scene data
 * @returns {boolean}
 */
export function needsStory(sceneData) {
  if (isPlainObject(sceneData?.story)) return true;
  const entities = Array.isArray(sceneData?.entities) ? sceneData.entities : [];
  return entities.some((entity) => isPlainObject(entity?.components?.story))
    || scriptsUse(sceneData, STORY_WORDS, STORY_IN_SCRIPT);
}
