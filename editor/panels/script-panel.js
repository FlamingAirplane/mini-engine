// Script panel: give the selected object a script, edit it, switch it on or off, remove it.
//
//   mountPanel({ root, editor }) -> { update(), dispose(), flush(), showError(error) }
//
// - A script is one class that extends Script. An object can hold several; the panel
//   edits one at a time.
// - A script made of blocks (it has a `graph`) has no text box: its code is shown read-only, and
//   "Convert to code" makes it a normal script. The blocks are the truth, so its text is never typed over.
// - Every change goes through editor.execute(). Typing becomes one undo step when the
//   edit session ends (leaving the box, changing selection, pressing a button).
// - Script text comes from scene files, so it is only ever shown with textContent or
//   as the value of a text box. Nothing here runs a script.
// - flush() stores text that is still being typed. Call it before Play or Save if
//   they can be started without a click or a focus change (for example by a shortcut).
// - showError() takes the player's script-error payload. The panel also listens for
//   editor.on('script-error', ...).

import { SCRIPT_TEMPLATES } from '../templates/index.js';
import { scriptRefs } from '../../core/index.js';
import { behaviourCommands, behaviourOf, nameOfBehaviour } from '../lib/inspector.js';
import { plainError } from '../lib/plain-errors.js';
import { buildGraph } from '../../runtime/scripting/graph/build.js';
import { convertToCode } from '../../runtime/scripting/graph/convert.js';
import { graphCommand } from '../../runtime/scripting/graph/sync.js';
import { mountBreakpointBox } from '../lib/breakpoint-box.js';
import { suggestionsFor, insertCompletion, findAll, nextMatch, findLabel } from '../lib/script-tools.js';

export const EMPTY_SCRIPT = `// Your own script. It runs only after you press Play.
// A class is the plan for what an object does. "this.entity" is the object itself.

class MyScript extends Script {
  onStart() {
  }

  onUpdate(dt) {
  }
}
`;

// ---------------------------------------------------------------------------
// Helpers without a DOM (also used by the tests)
// ---------------------------------------------------------------------------

const normalize = (text) => String(text ?? '').replace(/\r\n?/g, '\n');

export function countLines(text) {
  return normalize(text).split('\n').length;
}

/** Character positions of a line (counted from 1), for selecting it in a text box. */
export function lineRange(text, line) {
  const lines = normalize(text).split('\n');
  const index = Math.min(Math.max(1, Math.floor(line) || 1), lines.length) - 1;
  let start = 0;
  for (let i = 0; i < index; i++) start += lines[i].length + 1;
  return { start, end: start + lines[index].length };
}

export const kindOfScript = (script) => (script?.graph ? 'blocks' : 'code');

export function usersOfScript(scene, scriptId) {
  return scene.entities.filter((entity) => scriptRefs(entity).some((ref) => ref.src === scriptId));
}

export function nextScriptId(scripts, base) {
  if (!Object.hasOwn(scripts, base)) return base;
  let n = 2;
  while (Object.hasOwn(scripts, `${base}-${n}`)) n++;
  return `${base}-${n}`;
}

/** Command that gives an entity a further script made from a template (null = empty). */
export function addScriptCommand(scene, entityId, template) {
  const source = template ? template.source : EMPTY_SCRIPT;
  const base = template ? template.id : 'script';
  const label = template ? template.name : 'My script';
  // A template copy that was removed earlier and never changed is used again.
  const spare = template && Object.keys(scene.scripts).find(
    (id) => normalize(scene.scripts[id].source) === source && usersOfScript(scene, id).length === 0,
  );
  if (spare) return { type: 'script.attach', id: entityId, src: spare, add: true };
  const src = nextScriptId(scene.scripts, base);
  const name = src === base ? label : `${label} ${src.slice(base.length + 1)}`;
  return { type: 'script.attach', id: entityId, src, source, name, add: true };
}

/** Command that gives an entity a new visual script, with one "Clicked" block to begin from. */
export function addVisualScriptCommand(scene, entityId) {
  const src = nextScriptId(scene.scripts, 'visual');
  const name = src === 'visual' ? 'Visual script' : `Visual script ${src.slice('visual-'.length)}`;
  const graph = { version: 1, blocks: [{ id: 'clicked', type: 'when.click' }] };
  return graphCommand(src, graph, name, { id: entityId, add: true });
}

/** Command that makes a visual script a normal one, for every object that uses it. Throws on broken blocks. */
export function convertCommand(scene, scriptId) {
  const { graph, name } = scene.scripts[scriptId];
  return { type: 'script.update', src: scriptId, source: convertToCode(graph, name), graph: null };
}

/** What is wrong with the blocks of a script, in words; '' when they can be built. */
export function blockProblem(graph) {
  try {
    buildGraph(graph);
    return '';
  } catch (error) {
    return String(error?.problems?.[0]?.message ?? error?.message ?? error).split('\n')[0];
  }
}

const refOf = (scene, entityId, scriptId) => scriptRefs(scene.get(entityId)).find((ref) => ref.src === scriptId);

/** Commands that store new text. script.attach switches a script on, so "off" is restored. */
export function saveSourceCommands(scene, entityId, scriptId, source) {
  const script = scene.scripts[scriptId];
  // The blocks of a visual script are the truth: other text is not stored over them.
  if (script?.graph && normalize(source) !== normalize(script.source)) return [];
  const commands = [{
    type: 'script.attach', id: entityId, src: scriptId, name: script?.name,
    ...(script?.graph ? { source: script.source, graph: structuredClone(script.graph) } : { source }),
  }];
  if (refOf(scene, entityId, scriptId)?.enabled === false) {
    commands.push({ type: 'script.enable', id: entityId, src: scriptId, enabled: false });
  }
  return commands;
}

/** Commands that give one entity its own copy of a shared script, in the same place in its list. */
export function ownCopyCommands(scene, entityId, scriptId) {
  const refs = scriptRefs(scene.get(entityId));
  const original = scene.scripts[scriptId];
  const src = nextScriptId(scene.scripts, scriptId.slice(0, 56));
  const [first, ...more] = refs.map((ref) => (ref.src === scriptId ? { src, enabled: ref.enabled } : ref));
  return [
    // Out first, so that an object holding the most scripts still has room for the copy.
    { type: 'script.detach', id: entityId, src: scriptId },
    {
      type: 'script.attach', id: entityId, src, source: original.source, name: `${original.name} (copy)`, add: true,
      ...(original.graph ? { graph: structuredClone(original.graph) } : {}),
    },
    { type: 'entity.set', id: entityId, path: 'components.script', value: more.length ? { ...first, more } : first },
  ];
}

// ---------------------------------------------------------------------------
// Panel
// ---------------------------------------------------------------------------

const STYLE_ID = 'script-panel-style';
const CSS = `
.script-panel { display: flex; flex-direction: column; gap: 10px; padding: 12px; min-width: 0; }
.script-panel [hidden] { display: none !important; }
.script-panel h3 { margin: 0; font-size: 10px; letter-spacing: .1em; text-transform: uppercase; color: var(--faint, #8893a6); }
.script-panel p { margin: 0; overflow-wrap: anywhere; }
.script-panel .sp-group { display: flex; flex-direction: column; gap: 8px; min-width: 0; }
.script-panel label { display: flex; flex-direction: column; gap: 4px; color: var(--muted, #93a0b5); }
.script-panel select, .script-panel button, .script-panel summary { min-height: 44px; }
.script-panel select, .script-panel button {
  width: 100%; padding: 0 10px; border: 1px solid var(--line, #273041); border-radius: 6px;
  background: var(--panel-2, #181e2a); color: var(--text, #e8edf5);
}
.script-panel button { cursor: pointer; font-weight: 600; }
.script-panel button:disabled { cursor: not-allowed; opacity: .45; }
.script-panel .sp-primary { background: var(--accent, #ffb454); border-color: transparent; color: var(--accent-ink, #1a1204); }
.script-panel .sp-note { color: var(--muted, #93a0b5); font-size: 12px; }
.script-panel .sp-toggle { flex-direction: row; align-items: center; gap: 10px; min-height: 44px; color: var(--text, #e8edf5); }
.script-panel .sp-toggle input { width: 24px; height: 24px; margin: 0; }
.script-panel .sp-box { padding: 8px 10px; border: 1px solid var(--accent, #ffb454); border-radius: 6px; display: flex; flex-direction: column; gap: 6px; }
.script-panel .sp-error { border-color: var(--danger, #ff7b72); }
.script-panel .sp-editor {
  --numbers: calc(var(--digits, 2) * 1ch + 9px);
  position: relative; display: flex; border: 1px solid var(--line, #273041); border-radius: 6px; background: #0d1118; min-width: 0;
  font: 13px/20px var(--mono, ui-monospace, Menlo, Consolas, monospace);
}
/* Behind the text box lies an invisible copy of the text, broken into rows in the same way.
   Each line of the copy carries its number, so numbers stay beside their lines. */
.script-panel .sp-gutter { position: absolute; inset: 0; overflow: hidden; pointer-events: none; user-select: none; }
.script-panel .sp-numbers { position: absolute; left: calc(var(--numbers) + 7px); top: 8px; }
.script-panel .sp-numbers div { position: relative; }
.script-panel .sp-numbers span { position: absolute; top: 0; bottom: 0; right: calc(100% + 7px); width: var(--numbers); padding-right: 4px; color: var(--faint, #8893a6); text-align: right; }
.script-panel .sp-numbers p { visibility: hidden; }
.script-panel .sp-numbers p, .script-panel textarea { white-space: pre-wrap; overflow-wrap: break-word; tab-size: 2; }
.script-panel .sp-numbers .sp-bad { background: var(--danger, #ff7b72); color: #16090a; font-weight: 700; }
.script-panel textarea {
  position: relative; flex: 1; min-width: 0; height: 320px; max-height: 70vh; margin: 0 0 0 var(--numbers); padding: 8px 4px 8px 6px; resize: vertical;
  border: 0; border-left: 1px solid var(--line, #273041); border-radius: 0;
  background: transparent; color: var(--text, #e8edf5); font: inherit; overflow: hidden auto;
}
.script-panel .sp-lines { max-height: 50vh; overflow: auto; padding: 8px 6px; border: 1px solid var(--line, #273041); border-radius: 6px; background: #0d1118; }
.script-panel .sp-line { display: flex; gap: 8px; }
.script-panel .sp-line span { flex: none; width: calc(var(--digits, 2) * 1ch); color: var(--faint, #8893a6); text-align: right; user-select: none; font: 12px/1.6 var(--mono, ui-monospace, monospace); }
.script-panel .sp-line code { min-width: 0; color: var(--text, #e8edf5); tab-size: 2; }
.script-panel .sp-line.sp-bad { background: var(--danger, #ff7b72); }
.script-panel .sp-line.sp-bad span, .script-panel .sp-line.sp-bad code { color: #16090a; font-weight: 700; }
.script-panel summary { display: flex; align-items: center; cursor: pointer; color: var(--muted, #93a0b5); }
.script-panel .sp-more > summary { font-weight: 600; color: var(--text, #e8edf5); }
.script-panel .sp-more > .sp-group + .sp-group { margin-top: 10px; }
.script-panel code { font: 12px/1.6 var(--mono, ui-monospace, monospace); white-space: pre-wrap; overflow-wrap: anywhere; }
@media (pointer: coarse), (max-width: 520px) {
  .script-panel .sp-editor { font-size: 16px; line-height: 22px; }
  .script-panel select { font-size: 16px; }
}
`;

// Suggestions and find: every target is at least 44 px, and the text is 16 px on a phone so it does not zoom.
const TOOLS_CSS = `
.script-panel .sp-find-open, .script-panel .sp-find-btn, .script-panel .sp-suggest-item { min-height: 44px; min-width: 44px; }
.script-panel .sp-find { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; margin: 6px 0; }
.script-panel .sp-find[hidden] { display: none; }
.script-panel .sp-find input { flex: 1 1 160px; min-width: 0; min-height: 44px; padding: 6px 8px; font-size: 16px; }
.script-panel .sp-find-count { min-width: 7em; color: var(--muted, #93a0b5); font-size: 13px; }
.script-panel .sp-suggest { display: flex; flex-direction: column; gap: 2px; margin-top: 4px; max-height: 30vh; overflow: auto; border: 1px solid var(--line, #273041); border-radius: 6px; background: #0d1118; }
.script-panel .sp-suggest[hidden] { display: none; }
.script-panel .sp-suggest-item { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 4px 10px; padding: 6px 8px; border: 0; border-radius: 4px; background: transparent; color: var(--text, #e8edf5); font: inherit; text-align: left; cursor: pointer; }
.script-panel .sp-suggest-item[aria-selected="true"] { background: var(--line, #273041); }
.script-panel .sp-suggest-item code { white-space: nowrap; }
.script-panel .sp-suggest-item span { color: var(--muted, #93a0b5); font-size: 12px; }
.script-panel .sp-suggest-more { margin: 0; padding: 4px 8px; color: var(--muted, #93a0b5); font-size: 12px; }
@media (pointer: coarse), (max-width: 520px) {
  .script-panel .sp-find input, .script-panel .sp-suggest-item code { font-size: 16px; }
}
`;

const CHEATS = [
  ['class Name extends Script { }', 'the plan for what an object does; all the lines below go inside it'],
  ['onUpdate(dt) { }', 'runs all the time'],
  ['onClick() { }', 'runs on a click or tap'],
  ['this.entity', 'the object this script is on'],
  ['this.entity.position.x += 1 * dt', 'slide sideways'],
  ['this.entity.rotation.y += 90 * dt', 'turn'],
  ["this.entity.setColor('gold')", 'change colour'],
  ['this.entity.visible = false', 'hide'],
  ["this.game.find('Player')", 'get another object by name'],
  ["this.game.log('hello')", 'write a message'],
];

export function mountPanel({ root, editor, checkScript = null }) {
  const doc = root.ownerDocument;
  const win = doc.defaultView;
  const cleanups = [];

  if (!doc.getElementById(STYLE_ID)) {
    const style = doc.createElement('style');
    style.id = STYLE_ID;
    style.textContent = CSS + TOOLS_CSS;
    doc.head.append(style);
  }

  // ----- building blocks -----

  function el(tag, className, text) {
    const node = doc.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function button(text, action, className) {
    const node = el('button', className, text);
    node.type = 'button';
    node.addEventListener('click', action);
    return node;
  }

  function labelled(text, control) {
    const label = el('label');
    label.append(el('span', null, text), control);
    return label;
  }

  function option(value, text) {
    const node = el('option', null, text);
    node.value = value;
    return node;
  }

  // The page is built once and then only updated, so a button never disappears
  // between pressing it and letting go.
  const panel = el('section', 'script-panel');
  panel.setAttribute('aria-label', 'Script');
  const title = el('h3', null, 'Script');
  const note = el('p', 'sp-note');
  note.setAttribute('role', 'status');

  const problems = el('div', 'sp-group sp-problems');

  const templateSelect = el('select', 'sp-template');
  for (const template of SCRIPT_TEMPLATES) templateSelect.append(option(template.id, template.name));
  const templateNote = el('p', 'sp-note');
  const addTemplateButton = button('Add this script', () => addScript(chosenTemplate()), 'sp-primary sp-add');
  const addEmptyButton = button('Start with an empty script', () => addScript(null), 'sp-add-empty');
  const addGroup = el('div', 'sp-group');
  addGroup.append(labelled('Start from a ready-made script', templateSelect), templateNote, addTemplateButton, addEmptyButton);

  const whichSelect = el('select', 'sp-which');
  const whichLabel = labelled('Script shown (they run in this order)', whichSelect);
  const heading = el('p', 'sp-heading');
  const toggle = el('input', 'sp-enabled');
  toggle.type = 'checkbox';
  const toggleLabel = el('label', 'sp-toggle');
  toggleLabel.append(toggle, el('span', null, 'Script is on'));

  const sharedText = el('p');
  const ownCopyButton = button('Give this object its own copy', makeOwnCopy, 'sp-own-copy');
  const shared = el('div', 'sp-box sp-shared');
  shared.append(sharedText, ownCopyButton);

  const errorText = el('p');
  const errorButton = button('', () => jumpTo(Number(errorButton.dataset.line)), 'sp-jump');
  const errorBox = el('div', 'sp-box sp-error');
  errorBox.setAttribute('role', 'alert');
  errorBox.append(errorText, errorButton);

  const gutter = el('div', 'sp-gutter');
  gutter.setAttribute('aria-hidden', 'true');
  const numbers = el('div', 'sp-numbers');
  gutter.append(numbers);
  const textarea = el('textarea', 'sp-source');
  textarea.setAttribute('wrap', 'soft');
  textarea.setAttribute('spellcheck', 'false');
  textarea.setAttribute('autocapitalize', 'off');
  textarea.setAttribute('autocorrect', 'off');
  textarea.setAttribute('autocomplete', 'off');
  textarea.setAttribute('aria-label', 'Script text');
  const editorBox = el('div', 'sp-editor');
  editorBox.append(gutter, textarea);

  // Find in the script: a box with Previous, Next and Close, opened by its button or Ctrl+F.
  const findOpen = button('Find in script', () => openFind(), 'sp-find-open');
  const findInput = el('input');
  findInput.type = 'search';
  findInput.placeholder = 'Find in this script';
  findInput.setAttribute('aria-label', 'Find in this script');
  findInput.setAttribute('autocomplete', 'off');
  const findCount = el('span', 'sp-find-count');
  findCount.setAttribute('role', 'status');
  const findPrevious = button('Previous', () => stepFind(-1), 'sp-find-btn');
  const findNext = button('Next', () => stepFind(1), 'sp-find-btn');
  const findClose = button('Close', () => closeFind(), 'sp-find-btn');
  const findBar = el('div', 'sp-find');
  findBar.hidden = true;
  findBar.append(findInput, findCount, findPrevious, findNext, findClose);

  // Suggestions for the engine API, listed under the text (no pop-up, so it works on a phone).
  const suggestBox = el('div', 'sp-suggest');
  suggestBox.setAttribute('role', 'listbox');
  suggestBox.setAttribute('aria-label', 'Suggestions');
  suggestBox.hidden = true;

  // A visual script: no text box. Its code is only read here.
  const openBlocksButton = button('Open the blocks', openBlocks, 'sp-primary sp-open-blocks');
  const canvasNote = el('p', 'sp-note sp-canvas-note', 'This script is made of blocks. Open the blocks to see and change them.');
  const brokenText = el('p');
  const brokenBox = el('div', 'sp-box sp-error sp-broken');
  brokenBox.append(brokenText);
  const codeLines = el('div', 'sp-lines');
  codeLines.setAttribute('role', 'group');
  codeLines.setAttribute('aria-label', 'Code of this script, read only');
  codeLines.tabIndex = 0;
  const codeFold = el('details', 'sp-code');
  codeFold.append(el('summary', null, 'Show code'), codeLines);
  const convertButton = button('Convert to code', () => askConvert(true), 'sp-convert');
  const convertYes = button('Yes, convert it', convert, 'sp-convert-yes');
  const convertNo = button('Keep the blocks', () => askConvert(false), 'sp-convert-no');
  const convertQuestion = el('div', 'sp-box sp-question');
  convertQuestion.setAttribute('role', 'group');
  convertQuestion.setAttribute('aria-label', 'Convert to code?');
  convertQuestion.append(
    el('p', null, 'This makes a normal script. It cannot be turned back into blocks later. Undo still works until you close the page.'),
    convertYes, convertNo,
  );
  const visualGroup = el('div', 'sp-group sp-visual');
  visualGroup.append(openBlocksButton, canvasNote, brokenBox, codeFold, convertButton, convertQuestion);

  const help = el('p', 'sp-note', 'Tab moves to the next button. Your typing counts as one Undo step once you leave the box.');
  const removeButton = button('Remove script from this object', removeScript, 'sp-remove');

  const cheats = el('details');
  cheats.append(el('summary', null, 'What can a script do?'));
  for (const [code, meaning] of CHEATS) {
    const line = el('p', 'sp-note');
    line.append(el('code', null, code), el('span', null, ` : ${meaning}`));
    cheats.append(line);
  }

  const editGroup = el('div', 'sp-group');
  editGroup.append(whichLabel, heading, toggleLabel, shared, errorBox, findOpen, findBar, suggestBox, editorBox, visualGroup, help, cheats, removeButton);

  const existingSelect = el('select', 'sp-existing');
  const existingCaption = el('span');
  const existingLabel = el('label');
  existingLabel.append(existingCaption, existingSelect);
  const useButton = button('Use this script', useExisting, 'sp-use');
  const existingGroup = el('div', 'sp-group');
  existingGroup.append(existingLabel, useButton);

  // With no script these stand open; with one or more they fold under "Add another script".
  const more = el('details', 'sp-more');
  const moreSummary = el('summary', null, 'Add another script');
  const visualButton = button('Visual script', addVisual, 'sp-primary sp-add-visual');
  const visualStart = el('div', 'sp-group');
  visualStart.append(visualButton, el('p', 'sp-note', 'Made of blocks instead of text. It starts with a “Clicked” block.'));
  more.append(moreSummary, visualStart, addGroup, existingGroup);

  const breakpoints = mountBreakpointBox({ doc, editor }); // where the game stops, and the stop on screen
  panel.append(title, note, problems, editGroup, more, breakpoints.element);
  root.append(panel);

  // ----- state -----

  let session = null; // { scene, entityId, scriptId, base }: what the text box is editing
  const chosen = new Map(); // object id -> the script shown for it
  let moreFor = null; // which object the "Add another script" fold was set up for
  let playing = false;
  let disposed = false;
  let rendering = false;
  let renderAgain = false;
  let syntax = null; // { line, message } from the last check
  let checkTimer = 0;
  let checkRun = 0;
  let commitTimer = 0;
  let pointerDown = false;
  let lastPointer = -Infinity;
  let existingSignature = '';
  let whichSignature = '';
  let problemsSignature = null;
  let codeSignature = null;
  let confirming = null; // "object script" whose "Convert to code" question is open
  let brokenFor = null; // the graph the broken-blocks line was worked out for
  const runtimeErrors = new Map(); // one per object and script
  let compiler = checkScript ? Promise.resolve(checkScript) : null;

  const now = () => win.performance.now();
  const status = (message) => editor.setStatus?.(message);
  const selected = () => (editor.selectedId ? editor.scene?.get(editor.selectedId) : undefined);
  const shownRef = (entity) => {
    const refs = scriptRefs(entity);
    return refs.find((ref) => ref.src === chosen.get(entity.id)) ?? refs[0];
  };
  const chosenTemplate = () => SCRIPT_TEMPLATES.find((t) => t.id === templateSelect.value) ?? SCRIPT_TEMPLATES[0];
  const nameOf = (entity) => entity?.name || entity?.id || 'object';

  function run(commands, message) {
    try {
      editor.execute(commands);
      if (message) status(message);
      return true;
    } catch (error) {
      status(String(error?.message ?? error).split('\n')[0]);
      return false;
    } finally {
      update();
    }
  }

  // ----- storing typed text -----

  function commit() {
    win.clearTimeout(commitTimer);
    commitTimer = 0;
    const current = session;
    if (!current || current.visual || playing || editor.scene !== current.scene) return false;
    const text = textarea.value;
    if (text === current.base) return false;
    const scene = current.scene;
    const own = scriptRefs(scene.get(current.entityId)).some((ref) => ref.src === current.scriptId);
    const holder = own ? current.entityId : usersOfScript(scene, current.scriptId)[0]?.id;
    if (!holder) {
      current.base = text; // the script is gone, there is nowhere to store it
      return false;
    }
    const before = current.base;
    const commands = saveSourceCommands(scene, holder, current.scriptId, text);
    current.base = text; // set first: execute() calls back into update()
    if (commands.length === 0) return false; // it became a visual script meanwhile
    if (run(commands)) return true;
    current.base = before;
    return false;
  }

  /** Commit after the click that took the focus away has reached its button. */
  function commitSoon() {
    win.clearTimeout(commitTimer);
    commitTimer = win.setTimeout(() => (pointerDown ? commitSoon() : commit()), 120);
  }

  // ----- suggestions and find -----

  let shownSuggestions = null;
  let suggestIndex = 0;
  let findMatches = [];
  let findIndex = -1;

  function hideSuggestions() {
    shownSuggestions = null;
    suggestBox.hidden = true;
    suggestBox.replaceChildren();
  }

  /** Lists the API names that match the word before the caret, when the text can be changed. */
  function updateSuggestions() {
    const caret = textarea.selectionEnd;
    const found = !textarea.readOnly && session && !session.visual && textarea.selectionStart === caret
      ? suggestionsFor(textarea.value, caret, { selectionStart: textarea.selectionStart, selectionEnd: caret })
      : null;
    if (!found) return hideSuggestions();
    shownSuggestions = found;
    suggestIndex = Math.min(suggestIndex, found.items.length - 1);
    suggestBox.replaceChildren(...found.items.map((item, i) => {
      const row = el('button', 'sp-suggest-item');
      row.type = 'button';
      row.setAttribute('role', 'option');
      row.setAttribute('aria-selected', String(i === suggestIndex));
      row.append(el('code', null, item.name), el('span', null, item.params));
      // The press keeps the focus in the text, so the list does not close before the choice counts.
      row.addEventListener('mousedown', (event) => event.preventDefault());
      row.addEventListener('click', () => acceptSuggestion(item.name));
      return row;
    }));
    if (found.more) suggestBox.append(el('p', 'sp-suggest-more', `${found.more} more: keep typing to narrow the list.`));
    suggestBox.hidden = false;
    // The text box is tall on a phone and the list sits above it: bring the list into view while typing.
    suggestBox.scrollIntoView?.({ block: 'nearest' });
  }

  /** Puts the chosen name in place of the word being typed, then stores the text as typing does. */
  function acceptSuggestion(name) {
    const caret = textarea.selectionEnd;
    const fresh = suggestionsFor(textarea.value, caret, { selectionStart: textarea.selectionStart, selectionEnd: caret });
    hideSuggestions();
    if (!fresh || textarea.readOnly || !fresh.items.some((item) => item.name === name)) return;
    const next = insertCompletion(textarea.value, fresh, name);
    textarea.value = next.text;
    textarea.setSelectionRange(next.caret, next.caret);
    textarea.dispatchEvent(new Event('input'));
    textarea.focus();
  }

  function moveSuggestion(step) {
    const count = shownSuggestions?.items.length ?? 0;
    if (!count) return;
    suggestIndex = (suggestIndex + step + count) % count;
    updateSuggestions();
  }

  function refreshFind() {
    findMatches = findAll(textarea.value, findInput.value);
    findIndex = -1;
    findCount.textContent = findLabel(findIndex, findMatches.length, findInput.value);
  }

  function openFind() {
    hideSuggestions();
    const picked = textarea.value.slice(textarea.selectionStart, textarea.selectionEnd);
    if (picked && !picked.includes('\n')) findInput.value = picked;
    findBar.hidden = false;
    findInput.focus();
    findInput.select();
    refreshFind();
  }

  function closeFind() {
    findBar.hidden = true;
    findMatches = [];
    findCount.textContent = '';
    textarea.focus();
  }

  /** Selects the next (dir 1) or previous (dir -1) match and moves the focus to the text, where it shows. */
  function stepFind(dir) {
    findMatches = findAll(textarea.value, findInput.value); // the text may have changed since the last look
    const selection = { start: textarea.selectionStart, end: textarea.selectionEnd };
    const index = nextMatch(findMatches, selection, dir);
    findIndex = index;
    findCount.textContent = findLabel(index, findMatches.length, findInput.value);
    if (index < 0) return;
    const { start, end } = findMatches[index];
    textarea.focus();
    textarea.setSelectionRange(start, end);
  }

  // ----- actions -----

  /** The selected object and the script shown for it, when changes are allowed. */
  function target() {
    const entity = selected();
    const ref = entity && shownRef(entity);
    return ref && !playing ? { entity, ref } : null;
  }

  function attach(entity, command, message, others = []) {
    commit();
    chosen.set(entity.id, command.src);
    more.open = false;
    run([command, ...others], message);
  }

  function addScript(template) {
    const entity = selected();
    if (!entity || playing) return;
    const what = template ? `“${template.name}”` : 'an empty script';
    let message = `Added ${what} to “${nameOf(entity)}”.`;
    let others = [];
    const needed = template?.behaviour;
    const has = behaviourOf(entity.components);
    if (needed && has === 'none') { // nothing chosen yet, so nothing of the user's is lost
      others = behaviourCommands(entity, needed, editor.sizeOf?.(entity.id));
      message += ` It is now a “${nameOfBehaviour(needed)}” (Details tab, Physics).`;
    } else if (needed && has !== needed) {
      message += ` To make it work, open Physics in the Details tab and choose “${nameOfBehaviour(needed)}”.`;
    }
    attach(entity, addScriptCommand(editor.scene, entity.id, template), message, others);
  }

  function addVisual() {
    const entity = selected();
    if (!entity || playing) return;
    const command = addVisualScriptCommand(editor.scene, entity.id);
    attach(entity, command, `Added a visual script to “${nameOf(entity)}”, with a “Clicked” block.`);
    if (Object.hasOwn(editor.scene.scripts, command.src)) editor.openBlocks(entity.id, command.src);
  }

  function openBlocks() {
    const found = target();
    if (!found) return;
    editor.openBlocks(found.entity.id, found.ref.src);
  }

  function askConvert(open) {
    const found = target();
    if (!found) return;
    confirming = open ? `${found.entity.id} ${found.ref.src}` : null;
    update();
    (open ? convertNo : convertButton).focus();
  }

  function convert() {
    const found = target();
    if (!found || !editor.scene.scripts[found.ref.src].graph) return;
    confirming = null;
    let command;
    try {
      command = convertCommand(editor.scene, found.ref.src);
    } catch (error) {
      status(`It could not be converted: ${blockProblem(editor.scene.scripts[found.ref.src].graph)}`);
      update();
      return;
    }
    run(command, 'It is a normal script now. Undo brings the blocks back.');
  }

  function useExisting() {
    const entity = selected();
    const src = existingSelect.value;
    if (!entity || !src || playing) return;
    attach(entity, { type: 'script.attach', id: entity.id, src, add: true }, `“${nameOf(entity)}” now uses that script too.`);
  }

  function removeScript() {
    const found = target();
    if (!found) return;
    commit();
    chosen.delete(found.entity.id);
    run(
      { type: 'script.detach', id: found.entity.id, src: found.ref.src },
      'Script removed from this object. It stays in the scene, so you can add it again.',
    );
  }

  function makeOwnCopy() {
    const found = target();
    if (!found) return;
    commit();
    const commands = ownCopyCommands(editor.scene, found.entity.id, found.ref.src);
    chosen.set(found.entity.id, commands[1].src);
    run(commands, 'This object now has its own copy.');
  }

  function toggleEnabled() {
    const found = target();
    if (!found) return;
    // Not from the box: storing typed text redraws the panel and puts the tick back.
    const value = found.ref.enabled === false;
    commit();
    run(
      { type: 'script.enable', id: found.entity.id, src: found.ref.src, enabled: value },
      value ? 'Script switched on.' : 'Script switched off.',
    );
  }

  // ----- line numbers, checking, errors -----

  /** The copy behind the box gets the width of the text, without the scroll bar. */
  function fitNumbers() {
    const { paddingLeft, paddingRight } = win.getComputedStyle(textarea);
    const bars = textarea.offsetWidth - textarea.clientWidth; // the scroll bar and the line on the left
    const width = textarea.getBoundingClientRect().width - bars - Number.parseFloat(paddingLeft) - Number.parseFloat(paddingRight);
    numbers.style.width = `${Math.max(0, width)}px`;
  }

  function drawNumbers(badLine) {
    const lines = normalize(textarea.value).split('\n');
    while (numbers.children.length > lines.length) numbers.lastChild.remove();
    lines.forEach((line, i) => {
      let row = numbers.children[i];
      if (!row) {
        row = el('div');
        row.append(el('span', null, String(i + 1)), el('p'));
        numbers.append(row);
      }
      const text = line || '\u200b'; // an empty line is one row high too
      if (row.lastChild.textContent !== text) row.lastChild.textContent = text;
      row.firstChild.classList.toggle('sp-bad', i + 1 === badLine);
    });
    editorBox.style.setProperty('--digits', Math.max(2, String(lines.length).length));
    fitNumbers();
  }

  function scrollGutter() {
    numbers.style.transform = `translateY(${-textarea.scrollTop}px)`;
  }

  function runtimeErrorFor(current) {
    if (!current) return null;
    let first = null;
    for (const error of runtimeErrors.values()) {
      if (error.scriptId !== current.scriptId || error.source !== (current.visual ? current.base : textarea.value)) continue;
      if (error.entityId === current.entityId) return error;
      first ??= error;
    }
    return first;
  }

  function showErrors() {
    const runtime = runtimeErrorFor(session);
    const problem = syntax ?? runtime;
    const badLine = problem?.line ?? null;
    if (session?.visual) drawCode(badLine);
    else {
      drawNumbers(badLine);
      scrollGutter();
    }

    errorBox.hidden = !problem;
    textarea.setAttribute('aria-invalid', problem ? 'true' : 'false');
    if (!problem) return;
    const kind = syntax ? 'Typing mistake' : 'Stopped during Play';
    const where = badLine ? ` on line ${badLine}` : '';
    const message = `${kind}${where}: ${plainError(problem.message)}`;
    if (errorText.textContent !== message) errorText.textContent = message;
    errorButton.hidden = !badLine;
    errorButton.dataset.line = String(badLine ?? '');
    errorButton.textContent = `Go to line ${badLine}`;
  }

  /** The read-only code of a visual script. Drawn only while its fold is open. */
  function drawCode(badLine) {
    if (!codeFold.open || !session?.visual) return;
    const signature = `${badLine} ${session.base}`;
    if (signature === codeSignature) return;
    codeSignature = signature;
    const lines = session.base.split('\n');
    codeLines.style.setProperty('--digits', Math.max(2, String(lines.length).length));
    codeLines.replaceChildren(...lines.map((line, i) => {
      const row = el('div', i + 1 === badLine ? 'sp-line sp-bad' : 'sp-line');
      row.append(el('span', null, String(i + 1)), el('code', null, line));
      return row;
    }));
  }

  function jumpTo(line) {
    if (!session || !line) return;
    if (session.visual) {
      codeFold.open = true;
      drawCode(line);
      codeLines.children[line - 1]?.scrollIntoView({ block: 'nearest' });
      return;
    }
    const { start, end } = lineRange(textarea.value, line);
    textarea.focus();
    textarea.setSelectionRange(start, end);
    textarea.scrollTop = Math.max(0, (numbers.children[line - 1]?.offsetTop ?? 0) - textarea.clientHeight / 3);
    textarea.scrollLeft = 0;
    scrollGutter();
    textarea.scrollIntoView({ block: 'nearest' });
  }

  function scheduleCheck(delay = 400) {
    win.clearTimeout(checkTimer);
    const mine = ++checkRun;
    checkTimer = win.setTimeout(async () => {
      // Compiles only. The script is never run here.
      compiler ??= import('../../runtime/scripting/compile.js').then((m) => m.checkScript, () => null);
      const check = await compiler;
      if (!check || disposed || mine !== checkRun) return;
      let result = null;
      try {
        result = await check(textarea.value);
      } catch {
        return;
      }
      if (disposed || mine !== checkRun) return;
      syntax = result.ok ? null : { line: result.line, message: result.message };
      showErrors();
    }, delay);
  }

  function showError(error) {
    if (disposed || !error?.scriptId) return;
    runtimeErrors.set(`${error.entityId} ${error.scriptId}`, {
      entityId: error.entityId,
      scriptId: error.scriptId,
      line: error.line ?? null,
      message: String(error.message ?? 'Something went wrong'),
      source: normalize(editor.scene?.scripts?.[error.scriptId]?.source),
      at: now(),
    });
    update();
  }

  /** Errors on objects other than the one in the text box, each with a way to get there. */
  function renderProblems(current) {
    const list = [];
    for (const error of runtimeErrors.values()) {
      const scene = editor.scene;
      if (current && error.scriptId === current.scriptId) continue;
      if (!scene?.has(error.entityId) || !Object.hasOwn(scene.scripts, error.scriptId)) continue;
      if (normalize(scene.scripts[error.scriptId].source) !== error.source) continue;
      list.push({ error, name: nameOf(scene.get(error.entityId)) });
    }
    const signature = JSON.stringify(list.map(({ error, name }) => [error.entityId, error.line, error.message, name]));
    if (signature === problemsSignature) return;
    problemsSignature = signature;
    problems.hidden = list.length === 0;
    problems.replaceChildren(...list.slice(0, 5).map(({ error, name }) => {
      const box = el('div', 'sp-box sp-error');
      const where = error.line ? `, line ${error.line}` : '';
      box.append(
        el('p', null, `“${name}” stopped during Play${where}: ${error.message}`),
        button(`Show “${name}”`, () => {
          chosen.set(error.entityId, error.scriptId);
          editor.select(error.entityId);
          update();
          jumpTo(error.line);
        }, 'sp-show'),
      );
      return box;
    }));
  }

  // ----- drawing the panel -----

  function renderExisting(entity) {
    const scene = editor.scene;
    const own = scriptRefs(entity).map((ref) => ref.src);
    const ids = entity ? Object.keys(scene.scripts).filter((id) => !own.includes(id)) : [];
    const rows = ids.map((id) => {
      const count = usersOfScript(scene, id).length;
      return [id, `${scene.scripts[id].name} (${kindOfScript(scene.scripts[id])}, used by ${count})`];
    });
    existingGroup.hidden = rows.length === 0;
    existingCaption.textContent = 'Or use a script already in this scene';
    const signature = JSON.stringify(rows);
    if (signature === existingSignature) return;
    existingSignature = signature;
    const keep = existingSelect.value;
    existingSelect.replaceChildren(...rows.map(([id, text]) => option(id, text)));
    if (ids.includes(keep)) existingSelect.value = keep;
  }

  function renderWhich(entity, refs, shown) {
    const rows = refs.map((ref, index) => {
      const off = ref.enabled ? '' : ' (off)';
      const script = editor.scene.scripts[ref.src];
      return [ref.src, `${index + 1} of ${refs.length}: ${script.name} (${kindOfScript(script)})${off}`];
    });
    whichLabel.hidden = rows.length < 2;
    const signature = JSON.stringify(rows);
    if (signature !== whichSignature) {
      whichSignature = signature;
      whichSelect.replaceChildren(...rows.map(([id, text]) => option(id, text)));
    }
    if (shown) whichSelect.value = shown.src;
  }

  function render() {
    const scene = editor.scene;
    const entity = selected();
    const refs = scriptRefs(entity);
    const shown = entity ? shownRef(entity) : undefined;

    if (session && (session.scene !== scene || session.entityId !== entity?.id || session.scriptId !== shown?.src
      || session.visual !== Boolean(scene.scripts[shown.src].graph))) {
      commit(); // the selection or script changed: keep what was typed
      session = null;
      syntax = null;
    }

    if (shown) {
      chosen.set(entity.id, shown.src);
      const script = scene.scripts[shown.src];
      const stored = normalize(script.source);
      const visual = Boolean(script.graph);
      if (!session) {
        session = { scene, entityId: entity.id, scriptId: shown.src, base: stored, visual };
        textarea.value = visual ? '' : stored;
        textarea.scrollTop = 0;
        textarea.scrollLeft = 0;
        codeFold.open = false;
        codeSignature = null;
        hideSuggestions();
        if (!findBar.hidden) refreshFind();
        codeLines.replaceChildren();
        if (visual) win.clearTimeout(checkTimer);
        else scheduleCheck(0);
      } else if (visual) {
        session.base = stored;
      } else if (stored !== session.base && textarea.value === session.base) {
        session.base = stored; // undo, redo or another tool changed it
        textarea.value = stored;
        syntax = null;
        scheduleCheck(0);
      }
      heading.textContent = `${script.name} (${kindOfScript(script)}) on “${nameOf(entity)}”`;
      editorBox.hidden = help.hidden = cheats.hidden = visual;
      // Find searches text, and a visual script has none to show: the bar goes away with it.
      findOpen.hidden = visual;
      if (visual && !findBar.hidden) {
        findBar.hidden = true;
        findMatches = [];
        findCount.textContent = '';
      }
      visualGroup.hidden = !visual;
      if (confirming !== `${entity.id} ${shown.src}` || !visual || playing) confirming = null;
      convertQuestion.hidden = !confirming;
      convertButton.hidden = Boolean(confirming);
      if (visual && brokenFor !== script.graph) {
        brokenFor = script.graph;
        const problem = blockProblem(script.graph);
        brokenBox.hidden = !problem;
        brokenText.textContent = problem ? `These blocks have a mistake, so the script does nothing: ${problem}` : '';
      }
      toggle.checked = shown.enabled;
      const others = usersOfScript(scene, shown.src).length - 1;
      shared.hidden = others < 1;
      if (others > 0) {
        const objects = others === 1 ? '1 other object uses' : `${others} other objects use`;
        sharedText.textContent = `${objects} this script too. ${visual ? 'Converting it' : 'Changing the text'} changes all of them.`;
      }
    }

    renderWhich(entity, refs, shown);
    editGroup.hidden = !shown;
    more.hidden = !entity;
    moreSummary.hidden = !shown;
    visualStart.hidden = Boolean(shown);
    const foldKey = entity ? `${entity.id} ${Boolean(shown)}` : null;
    if (foldKey !== moreFor) {
      moreFor = foldKey;
      more.open = !shown;
    }
    templateNote.textContent = chosenTemplate().description;
    renderExisting(entity);
    breakpoints.update(shown?.src ?? null);

    note.textContent = playing
      ? 'The game is running. Press Stop to change scripts.'
      : entity ? '' : 'Select an object to give it a script.';
    note.hidden = !note.textContent;
    textarea.readOnly = playing;
    if (playing) hideSuggestions();
    for (const control of [visualButton, openBlocksButton, convertButton, templateSelect, addTemplateButton, addEmptyButton, toggle, ownCopyButton, existingSelect, useButton, removeButton]) {
      control.disabled = playing;
    }

    if (shown) showErrors();
    renderProblems(shown ? session : null);
  }

  function update() {
    if (disposed) return;
    if (rendering) {
      renderAgain = true;
      return;
    }
    rendering = true;
    try {
      do {
        renderAgain = false;
        render();
      } while (renderAgain && !disposed);
    } finally {
      rendering = false;
    }
  }

  // ----- wiring -----

  function listen(target, type, handler, options) {
    target.addEventListener(type, handler, options);
    cleanups.push(() => target.removeEventListener(type, handler, options));
  }

  function onEditor(type, handler) {
    const off = editor.on?.(type, handler);
    if (typeof off === 'function') cleanups.push(off);
  }

  templateSelect.addEventListener('change', () => {
    templateNote.textContent = chosenTemplate().description;
  });
  toggle.addEventListener('change', toggleEnabled);
  whichSelect.addEventListener('change', () => {
    const entity = selected();
    if (!entity) return;
    const src = whichSelect.value; // read first: storing typed text redraws the list
    commit();
    chosen.set(entity.id, src);
    update();
  });
  textarea.addEventListener('input', () => {
    syntax = null;
    suggestIndex = 0;
    showErrors();
    scheduleCheck();
    updateSuggestions();
    if (!findBar.hidden) refreshFind();
  });
  textarea.addEventListener('click', () => hideSuggestions());
  findInput.addEventListener('input', () => refreshFind());
  findInput.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') { event.preventDefault(); stepFind(event.shiftKey ? -1 : 1); }
    else if (event.key === 'Escape') { event.preventDefault(); closeFind(); }
  });
  textarea.addEventListener('scroll', scrollGutter);
  codeFold.addEventListener('toggle', () => { if (codeFold.open) showErrors(); });
  // Also when the panel is shown, or its scroll bar comes or goes.
  const sizes = new win.ResizeObserver(fitNumbers);
  sizes.observe(textarea);
  cleanups.push(() => sizes.disconnect());
  textarea.addEventListener('blur', () => {
    hideSuggestions();
    if (now() - lastPointer < 1000 || pointerDown) commitSoon();
    else commit(); // keyboard: store at once
  });
  textarea.addEventListener('keydown', (event) => {
    // While suggestions are listed, the arrows choose and Enter or Tab takes one; Escape closes them.
    // Otherwise Tab and Escape are left alone so keyboard users can always move on.
    if (shownSuggestions && !suggestBox.hidden) {
      if (event.key === 'ArrowDown') { event.preventDefault(); moveSuggestion(1); return; }
      if (event.key === 'ArrowUp') { event.preventDefault(); moveSuggestion(-1); return; }
      if (event.key === 'Enter' || event.key === 'Tab') {
        event.preventDefault();
        acceptSuggestion(shownSuggestions.items[suggestIndex].name);
        return;
      }
      if (event.key === 'Escape') { event.preventDefault(); hideSuggestions(); return; }
    }
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'f') {
      event.preventDefault();
      openFind();
      return;
    }
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
      event.preventDefault();
      commit();
      status('Script stored in the scene. Use Save to keep a file.');
    }
  });

  listen(doc, 'pointerdown', () => { pointerDown = true; lastPointer = now(); }, true);
  const pointerEnd = () => { pointerDown = false; lastPointer = now(); };
  listen(doc, 'pointerup', pointerEnd, true);
  listen(doc, 'pointercancel', pointerEnd, true);
  // Capture runs before the button's own action, so Play, Save and Undo see the new text.
  listen(doc, 'click', (event) => {
    if (event.target !== textarea) commit();
  }, true);
  listen(doc, 'visibilitychange', () => { if (doc.visibilityState === 'hidden') commit(); });
  listen(win, 'pagehide', () => commit());

  onEditor('change', () => update());
  onEditor('select', () => update());
  onEditor('play', () => {
    commit(); // Play started by a shortcut: store the text before the box locks
    playing = true;
    // Forget the last run's errors, but keep ones this run has already reported.
    for (const [key, error] of runtimeErrors) if (now() - error.at > 1000) runtimeErrors.delete(key);
    update();
  });
  onEditor('stop', () => {
    playing = false;
    commit();
    update();
  });
  onEditor('script-error', showError);

  update();

  return {
    update,
    flush: commit,
    showError,
    dispose() {
      if (disposed) return;
      commit();
      disposed = true;
      win.clearTimeout(checkTimer);
      win.clearTimeout(commitTimer);
      for (const off of cleanups.splice(0)) off();
      breakpoints.dispose();
      panel.remove();
    },
  };
}
