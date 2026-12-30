// The panel's commands, run through the real core history. No browser needed.
// Run: node --test "editor/templates/*.test.mjs"
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Scene, History, scriptRefs } from '../../core/index.js';
import { SCRIPT_TEMPLATES } from './index.js';
import {
  EMPTY_SCRIPT, addScriptCommand, countLines, lineRange, nextScriptId,
  ownCopyCommands, saveSourceCommands, usersOfScript,
} from '../panels/script-panel.js';

const spin = SCRIPT_TEMPLATES.find((t) => t.id === 'spin');

function setup() {
  const scene = new Scene();
  const history = new History(scene);
  const a = history.execute({ type: 'entity.add', kind: 'cube', name: 'A' }).id;
  const b = history.execute({ type: 'entity.add', kind: 'cube', name: 'B' }).id;
  return { scene, history, a, b };
}

test('each added template gets its own copy, so editing one object leaves the other', () => {
  const { scene, history, a, b } = setup();
  history.execute(addScriptCommand(scene, a, spin));
  history.execute(addScriptCommand(scene, b, spin));
  assert.equal(scene.get(a).components.script.src, 'spin');
  assert.equal(scene.get(b).components.script.src, 'spin-2');
  assert.equal(scene.scripts['spin-2'].name, 'Spin 2');
  assert.equal(scene.scripts.spin.source, spin.source);
});

test('adding again after removing reuses the unchanged copy', () => {
  const { scene, history, a } = setup();
  history.execute(addScriptCommand(scene, a, spin));
  history.execute({ type: 'script.detach', id: a });
  history.execute(addScriptCommand(scene, a, spin));
  assert.deepEqual(Object.keys(scene.scripts), ['spin']);
});

test('the empty starter is added', () => {
  const { scene, history, a } = setup();
  history.execute(addScriptCommand(scene, a, null));
  assert.equal(scene.scripts.script.source, EMPTY_SCRIPT);
});

const srcs = (scene, id) => scriptRefs(scene.get(id)).map((ref) => `${ref.src}${ref.enabled ? '' : ' off'}`);
const newText = 'class Spin extends Script { }';

test('a second script is added after the first, not instead of it', () => {
  const { scene, history, a } = setup();
  history.execute(addScriptCommand(scene, a, spin));
  history.execute(addScriptCommand(scene, a, null));
  assert.deepEqual(srcs(scene, a), ['spin', 'script']);
});

test('saving text is one undo step, keeps the order and keeps a switched-off script off', () => {
  const { scene, history, a } = setup();
  history.execute(addScriptCommand(scene, a, null));
  history.execute(addScriptCommand(scene, a, spin));
  history.execute({ type: 'script.enable', id: a, src: 'spin', enabled: false });
  const depth = history.undoDepth;
  history.execute(saveSourceCommands(scene, a, 'spin', newText));
  assert.equal(history.undoDepth, depth + 1);
  assert.equal(scene.scripts.spin.source, newText);
  assert.equal(scene.scripts.spin.name, 'Spin');
  assert.deepEqual(srcs(scene, a), ['script', 'spin off']);
  history.undo();
  assert.equal(scene.scripts.spin.source, spin.source);
  assert.deepEqual(srcs(scene, a), ['script', 'spin off']);
});

for (const place of [0, 1]) {
  test(`an own copy stops the sharing and stays in place ${place + 1}`, () => {
    const { scene, history, a, b } = setup();
    history.execute(addScriptCommand(scene, a, spin));
    history.execute(addScriptCommand(scene, b, place === 0 ? spin : null));
    history.execute({ type: 'script.attach', id: b, src: 'spin', add: place === 1 });
    if (place === 0) history.execute({ type: 'script.attach', id: b, src: 'spin-2', add: true });
    history.execute({ type: 'script.enable', id: b, src: 'spin', enabled: false });
    const before = srcs(scene, b);
    const depth = history.undoDepth;
    history.execute(ownCopyCommands(scene, b, 'spin'));
    assert.equal(history.undoDepth, depth + 1);
    assert.equal(usersOfScript(scene, 'spin').length, 1);
    const copy = scriptRefs(scene.get(b))[place];
    assert.equal(copy.enabled, false);
    assert.equal(scene.scripts[copy.src].source, spin.source);
    assert.equal(scriptRefs(scene.get(b)).length, before.length);
    history.undo();
    assert.deepEqual(srcs(scene, b), before);
  });
}

test('ids that look like built-in object names are not mistaken for taken ones', () => {
  assert.equal(nextScriptId({}, 'constructor'), 'constructor');
  assert.equal(nextScriptId({ spin: {}, 'spin-2': {} }, 'spin'), 'spin-3');
});

test('line numbers and line positions', () => {
  assert.equal(countLines(''), 1);
  assert.equal(countLines('a\r\nb\n'), 3);
  assert.deepEqual(lineRange('one\ntwo\nthree', 2), { start: 4, end: 7 });
  assert.deepEqual(lineRange('one\ntwo', 99), { start: 4, end: 7 });
});
