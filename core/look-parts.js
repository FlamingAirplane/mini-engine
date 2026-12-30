// Mini Engine core: which parts of the look a game has to carry (docs/STATUS.md, D26).
// Plain ES module, no DOM.

import { isPlainObject } from './schema.js';
import { LOOK_WORDS } from './script-words.js';
import { scriptsMention, scriptsUse } from './script-text.js';

// setMood alone needs no part: what a mood can change is read from the moods themselves.
const SCREEN_NAMES = LOOK_WORDS.filter((word) => word !== 'setMood');
const NAME = `(?:${SCREEN_NAMES.join('|')})`;
const KEY_START = String.raw`(?:(?<!\$)\{|,)\s*`; // "{" or ",", but not the "${" of a template

// The use of a member, not the word in a text ("Tap the screen") or in another name (screenWidth).
const SCREEN_IN_SCRIPT = new RegExp([
  String.raw`(?<!\.\.)\.\s*${NAME}(?![\p{ID_Continue}$])`, // .screen, but not ...screen
  String.raw`${KEY_START}${NAME}\s*[,}:]`, // { screen }, { a, screen: s }
  String.raw`${KEY_START}${NAME}\s*=[^;{}]*\}\s*=`, // { screen = null } = …
  String.raw`(["'\x60])${NAME}\1`, // ['screen']
].join('|'), 'u');

// A full address of a YouTube video, as a script would write it.
const YOUTUBE_LINK = /(?:youtu\.be\/|youtube(?:-nocookie)?\.com\/(?:watch\?|embed\/|shorts\/|live\/))/;

/**
 * The look parts a scene needs, any of 'light', 'picture', 'pleria', 'screens' and 'youtube', in that order.
 * 'picture': the retro look is on, or any other look setting (except pleria) is named, in the settings or in a mood.
 * 'pleria': pleria is on, in the settings or in a mood.
 * 'light': the surroundings are shown or give light, or an object has a reflection point.
 * 'screens': an object has a screen, or a script uses something called screen (when in doubt it says yes).
 * 'youtube': a scene with screens whose scripts name a YouTube video's address.
 * @param {object} sceneData a Scene or plain scene data
 * @returns {Array<'light'|'picture'|'pleria'|'screens'|'youtube'>}
 */
export function lookParts(sceneData) {
  const parts = [];
  const obj = isPlainObject;
  const moods = obj(sceneData?.moods) ? Object.values(sceneData.moods) : [];
  const settingsList = [sceneData?.settings, ...moods.map((m) => m?.settings)];
  const entities = Array.isArray(sceneData?.entities) ? sceneData.entities : [];

  if (settingsList.some((s) => {
    const e = s?.environment;
    return obj(e) && (e.show === true || (typeof e.light === 'number' && e.light > 0));
  }) || entities.some((e) => obj(e?.components?.reflection))) parts.push('light');

  if (settingsList.some((s) => obj(s?.look?.retro)
    || (obj(s?.look) && Object.keys(s.look).some((k) => k !== 'retro' && k !== 'pleria')))) parts.push('picture');

  if (settingsList.some((s) => obj(s?.look?.pleria))) parts.push('pleria');

  if (entities.some((e) => obj(e?.components?.screen)) || scriptsUse(sceneData, SCREEN_NAMES, SCREEN_IN_SCRIPT)) parts.push('screens');
  if (parts.includes('screens') && scriptsMention(sceneData, YOUTUBE_LINK)) parts.push('youtube');
  return parts;
}
