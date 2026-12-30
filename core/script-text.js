// Mini Engine core: a light reading of script text, to tell which parts of the engine a game needs.
// Plain ES module, no dependencies, no DOM.

// Words after which "/" starts a regular expression and is not a division.
const BEFORE_VALUE = new Set(['await', 'break', 'case', 'continue', 'debugger', 'default', 'delete', 'do', 'else', 'extends',
  'in', 'instanceof', 'new', 'of', 'return', 'throw', 'typeof', 'void', 'yield']);
// Words whose "( … )" is a condition, so a "/" right after ")" may start a regular expression.
const CONDITIONS = new Set(['await', 'for', 'if', 'while', 'with']);
const WORD = /[\p{ID_Continue}$\u200c\u200d]+/uy;
const LINE_END = /[\n\r\u2028\u2029]/g;
// What a regular expression could hide on its line and so confuse this reader, or the end of the line.
const HIDDEN_OR_LINE_END = /["'`{}\n\r\u2028\u2029]|\/[/*]/g;

function search(pattern, text, from) {
  pattern.lastIndex = from;
  return pattern.exec(text)?.index ?? text.length;
}

/** Index after the closing quote, or -1. */
function endOfString(text, from) {
  const quote = text[from];
  for (let i = from + 1; i < text.length; i++) {
    const c = text[i];
    if (c === '\\') i += text[i + 1] === '\r' && text[i + 2] === '\n' ? 2 : 1;
    else if (c === quote) return i + 1;
    else if (c === '\n' || c === '\r') return -1;
  }
  return -1;
}

/** Index after the closing backtick or after the next "${", or -1. */
function endOfTemplate(text, from) {
  for (let i = from; i < text.length; i++) {
    const c = text[i];
    if (c === '\\') i++;
    else if (c === '`') return i + 1;
    else if (c === '$' && text[i + 1] === '{') return i + 2;
  }
  return -1;
}

/**
 * The script without its comments, or null when that cannot be told for sure without a real parser.
 * A small reader, so that exported games do not need the script checker.
 * @param {string} text
 * @param {string[]} [names] when given, the text inside strings is emptied, except a string that is
 *   exactly one of these names; without it strings stay as they are
 */
function withoutComments(text, names) {
  // Old HTML-style comments. A pattern, so that the bundle never contains the marks themselves.
  if (/<!-{2}|-{2}>/.test(text)) return null;
  let kept = '';
  let copied = 0;
  let divides = false; // the last token is surely a value, so "/" divides it
  let hidden = -1;
  const braces = []; // one per open "{": true for the "${" of a template
  const parens = []; // one per open "(": true for a condition
  let previous = ''; // the word just read, if the last token was a word
  let i = 0;
  while (i < text.length) {
    const c = text[i];
    const next = text[i + 1];
    if (c === '/' && (next === '/' || next === '*')) {
      let end;
      if (next === '/') end = search(LINE_END, text, i + 2);
      else {
        end = text.indexOf('*/', i + 2);
        if (end < 0) return null;
        end += 2;
      }
      kept += `${text.slice(copied, i)} `;
      copied = i = end;
    } else if (c === '"' || c === "'") {
      const end = endOfString(text, i);
      if (end < 0) return null;
      if (names && !names.includes(text.slice(i + 1, end - 1))) {
        kept += `${text.slice(copied, i)}""`;
        copied = end;
      }
      i = end;
      divides = true;
      previous = '';
    } else if (c === '`' || (c === '}' && braces.at(-1) === true)) {
      if (c === '}') braces.pop();
      const end = endOfTemplate(text, i + 1);
      if (end < 0) return null;
      const closes = text[end - 1] === '`';
      if (names && !(c === '`' && closes && names.includes(text.slice(i + 1, end - 1)))) {
        kept += `${text.slice(copied, i)}${c}${closes ? '`' : '${'}`;
        copied = end;
      }
      i = end;
      divides = text[i - 1] === '`';
      if (!divides) braces.push(true);
      previous = '';
    } else if (c === '/') {
      // Perhaps a regular expression. That matters only when it could hide a quote or a comment mark.
      if (!divides) {
        if (hidden <= i) hidden = search(HIDDEN_OR_LINE_END, text, i + 1);
        if (hidden < text.length && !'\n\r\u2028\u2029'.includes(text[hidden])) return null;
      }
      divides = false;
      previous = '';
      i++;
    } else {
      WORD.lastIndex = i;
      const word = WORD.exec(text)?.[0];
      if (word) {
        divides = !BEFORE_VALUE.has(word);
        previous = word;
        i += word.length;
      } else {
        if (!/\s/.test(c)) {
          divides = c === ']';
          if (c === '{') braces.push(false);
          else if (c === '}') braces.pop();
          else if (c === '(') parens.push(CONDITIONS.has(previous));
          else if (c === ')') divides = parens.pop() === false;
          previous = '';
        }
        i++;
      }
    }
  }
  return kept + text.slice(copied);
}

function someScript(sceneData, test) {
  const scripts = sceneData?.scripts;
  if (scripts === null || typeof scripts !== 'object') return false;
  return Object.values(scripts).some((script) => typeof script?.source === 'string' && test(script.source));
}

/**
 * Does one of the scene's scripts name one of these words? Comments do not count, when they can be
 * told apart; a word inside a string does.
 * @param {object} sceneData
 * @param {RegExp} pattern without the g and y flags
 */
export function scriptsMention(sceneData, pattern) {
  return someScript(sceneData, (source) => pattern.test(source) && pattern.test(withoutComments(source) ?? source));
}

/**
 * Does one of the scene's scripts use something of one of these names? Unlike scriptsMention, the word
 * inside a longer string does not count: only a string that is exactly the name. Comments do not count.
 * When the text cannot be read for sure, the pattern is tried on all of it.
 * @param {object} sceneData
 * @param {string[]} names
 * @param {RegExp} pattern what a use looks like, without the g and y flags
 */
export function scriptsUse(sceneData, names, pattern) {
  return someScript(sceneData, (source) => names.some((name) => source.includes(name))
    && pattern.test(withoutComments(source, names) ?? source));
}
