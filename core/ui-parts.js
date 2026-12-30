// Mini Engine core: whether a scene needs the optional UI panel bundle (`mini-engine.ui.js`).
// Plain ES module, no DOM.

import { isPlainObject } from './schema.js';
import { UI_WORDS } from './script-words.js';
import { scriptsUse } from './script-text.js';

const NAME = `(?:${UI_WORDS.join('|')})`;
const KEY_START = String.raw`(?:(?<!\$)\{|,)\s*`;

// Matches `.openPanel(`, `.closePanel(`, `.announce(`, `.arriveAt(`, destructured `{ openPanel }`,
// or bracket access `['openPanel']`, while ignoring plain typed strings and comments.
const UI_IN_SCRIPT = new RegExp([
  String.raw`(?<!\.\.)\.\s*${NAME}\s*\(`,
  String.raw`${KEY_START}${NAME}\s*[,}:]`,
  String.raw`${KEY_START}${NAME}\s*=[^;{}]*\}\s*=`,
  String.raw`\[\s*(["'\x60])${NAME}\1\s*\]`,
].join('|'), 'u');

/**
 * True when any entity has a `panel` component or any script calls `openPanel`, `closePanel`,
 * `announce` or `arriveAt`.
 * @param {object} sceneData a Scene or plain scene data
 * @returns {boolean}
 */
export function needsUi(sceneData) {
  const entities = Array.isArray(sceneData?.entities) ? sceneData.entities : [];
  return entities.some((entity) => isPlainObject(entity?.components?.panel))
    || scriptsUse(sceneData, UI_WORDS, UI_IN_SCRIPT);
}
