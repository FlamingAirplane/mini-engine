// The script panel in a real browser, on a stand-in editor (panel-harness.html).
// Run: flock -w 1800 .locks/browser.lock node --test editor/templates/script-panel.browser.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { withBrowser } from '../../tests/browser/harness.mjs';

const PAGE = '/editor/templates/panel-harness.html';
const ready = () => Boolean(window.harness);

const state = (page) => page.evaluate(() => {
  const { scene, history, editor } = window.harness;
  const script = editor.selectedId ? scene.get(editor.selectedId).components.script : undefined;
  return {
    selected: editor.selectedId,
    script: script ?? null,
    all: script ? [script, ...(script.more ?? [])].map((ref) => ref.src) : [],
    source: script ? scene.scripts[script.src].source : null,
    library: Object.keys(scene.scripts),
    undo: history.undoDepth,
  };
});

/** Put text at the end of the script box, the way typing does. */
async function typeAtEnd(page, text) {
  await page.evaluate(() => {
    const box = document.querySelector('.sp-source');
    box.focus();
    box.setSelectionRange(box.value.length, box.value.length);
  });
  await page.type(null, text);
}

const layout = (page) => page.evaluate(() => {
  const small = [...document.querySelectorAll('.script-panel button, .script-panel select, .script-panel summary, .script-panel .sp-toggle')]
    .filter((node) => node.offsetParent !== null)
    .map((node) => [node.textContent.slice(0, 30), Math.round(node.getBoundingClientRect().height)])
    .filter(([, height]) => height < 44);
  return { small, sideways: document.documentElement.scrollWidth - window.innerWidth };
});

test('phone, 390 px: add, type, switch objects with one tap, undo once', async () => {
  await withBrowser({ width: 390, height: 844, touch: true }, async (page) => {
    await page.goto(PAGE);
    await page.waitFor(ready);
    await page.tap('#pick-a');
    assert.deepEqual(await layout(page), { small: [], sideways: 0 });
    await page.tap('.sp-add');
    let s = await state(page);
    assert.equal(s.script.src, 'spin');
    assert.equal(s.undo, 1);

    await page.tap('.sp-source');
    await typeAtEnd(page, '// hello');
    assert.equal((await state(page)).undo, 1, 'typing must not add undo steps letter by letter');

    await page.tap('#pick-b');
    await page.waitFor(() => window.harness.history.undoDepth === 2);
    s = await state(page);
    assert.equal(s.selected, 'b', 'one tap selects the other object');
    assert.equal(await page.evaluate(() => window.harness.scene.scripts.spin.source.endsWith('// hello')), true);

    await page.tap('#undo');
    assert.equal(await page.evaluate(() => window.harness.scene.scripts.spin.source.includes('// hello')), false);

    await page.tap('#pick-a');
    assert.deepEqual(await layout(page), { small: [], sideways: 0 });
    await page.screenshot('script-panel/phone.png');
    assert.equal(await page.evaluate(() => window.injected ?? null), null, 'names are shown as text');
    assert.deepEqual(page.errors, []);
  });
});

test('desktop: save before Play and Undo, errors, sharing, on/off, remove, keyboard', async () => {
  await withBrowser({ width: 1280, height: 900 }, async (page) => {
    await page.goto(PAGE);
    await page.waitFor(ready);
    await page.click('#pick-a');
    await page.click('.sp-add');

    // Undo pressed straight from the text box takes back the typing, not the script.
    await typeAtEnd(page, '// one');
    await page.click('#undo');
    let s = await state(page);
    assert.equal(s.script.src, 'spin');
    assert.ok(!s.source.includes('// one'));
    assert.equal(await page.evaluate(() => document.querySelector('.sp-source').value.includes('// one')), false);

    // Play sees the text that was being typed; the box is read only until Stop.
    await typeAtEnd(page, '// two');
    await page.click('#play');
    assert.ok((await page.evaluate(() => window.harness.played[0])).includes('// two'));
    assert.equal(await page.evaluate(() => document.querySelector('.sp-source').readOnly && document.querySelector('.sp-remove').disabled), true);

    // A script error from the game is shown with its line, and leads there.
    await page.evaluate(() => window.harness.emit('script-error', { entityId: 'a', scriptId: 'spin', line: 2, message: 'boom' }));
    await page.click('#stop');
    assert.equal(await page.evaluate(() => document.querySelector('.sp-error p').textContent), 'Stopped during Play on line 2: boom');
    await page.click('.sp-jump');
    const picked = await page.evaluate(() => {
      const box = document.querySelector('.sp-source');
      return { line: box.value.slice(0, box.selectionStart).split('\n').length, red: document.querySelector('.sp-numbers .sp-bad')?.textContent };
    });
    assert.deepEqual(picked, { line: 2, red: '2' });

    // It is also listed while another object is selected.
    await page.click('#pick-b');
    await page.click('.sp-show');
    assert.equal((await state(page)).selected, 'a');

    // A typing mistake is found without running anything.
    await page.evaluate(() => { window.ran = false; });
    await typeAtEnd(page, '\nwindow.ran = true;\nfunction (');
    await page.waitFor(() => document.querySelector('.sp-error:not([hidden]) p')?.textContent.startsWith('Typing mistake'));
    assert.equal(await page.evaluate(() => window.ran), false);
    await page.screenshot('script-panel/desktop-error.png');

    // Tab leaves the box (and stores the text); Escape is not swallowed.
    await page.evaluate(() => document.querySelector('.sp-source').focus());
    await page.key('Escape');
    await page.key('Tab');
    assert.equal(await page.evaluate(() => document.activeElement?.classList.contains('sp-source')), false);
    // The store waits a moment after a recent click, so give it that moment.
    await page.waitFor(() => window.harness.scene.scripts.spin.source.endsWith('function ('));
    await page.click('#undo');

    // Play started without a click (a shortcut) still stores the text first.
    await typeAtEnd(page, '// key');
    await page.evaluate(() => window.harness.emit('play'));
    assert.ok((await state(page)).source.endsWith('// key'));
    await page.evaluate(() => window.harness.emit('stop'));
    await page.click('#undo');

    // Switched off stays off when its text is edited.
    await page.click('.sp-enabled');
    await typeAtEnd(page, '// three');
    await page.click('#pick-b');
    await page.click('#pick-a');
    s = await state(page);
    assert.equal(s.script.enabled, false);
    assert.ok(s.source.endsWith('// three'));

    // The switch also works while typed text is not stored yet.
    await typeAtEnd(page, '// four');
    await page.click('.sp-enabled');
    s = await state(page);
    assert.equal(s.script.enabled, true);
    assert.ok(s.source.endsWith('// four'));
    assert.equal(await page.evaluate(() => document.querySelector('.sp-enabled').checked), true);
    await page.click('.sp-enabled');
    assert.equal((await state(page)).script.enabled, false);

    // Sharing is announced and can be ended.
    await page.click('#pick-b');
    await page.click('.sp-use');
    assert.match(await page.evaluate(() => document.querySelector('.sp-shared p').textContent), /^1 other object uses/);
    await page.click('.sp-own-copy');
    s = await state(page);
    assert.equal(s.script.src, 'spin-2');
    assert.equal(await page.evaluate(() => document.querySelector('.sp-shared').hidden), true);

    await page.click('.sp-remove');
    assert.equal((await state(page)).script, null);
    await page.click('.sp-add-empty');
    assert.equal((await state(page)).script.src, 'script');

    // A second script on the same object: pick which one is shown, edit it, remove only it.
    await page.click('.sp-more summary');
    await page.evaluate(() => { document.querySelector('.sp-template').value = 'bob'; });
    await page.click('.sp-add');
    s = await state(page);
    assert.deepEqual(s.all, ['script', 'bob']);
    assert.equal(await page.evaluate(() => document.querySelector('.sp-which').value), 'bob');
    await typeAtEnd(page, '// second');
    await page.evaluate(() => {
      const which = document.querySelector('.sp-which');
      which.focus();
      which.value = 'script';
      which.dispatchEvent(new Event('change'));
    });
    assert.ok((await page.evaluate(() => window.harness.scene.scripts.bob.source)).endsWith('// second'));
    assert.match(await page.evaluate(() => document.querySelector('.sp-source').value), /class MyScript/);
    await page.evaluate(() => window.harness.emit('script-error', { entityId: 'b', scriptId: 'bob', line: 3, message: 'bang' }));
    await page.click('.sp-show');
    assert.equal(await page.evaluate(() => document.querySelector('.sp-which').value), 'bob');
    await page.click('.sp-remove');
    assert.deepEqual((await state(page)).all, ['script']);

    await page.evaluate(() => window.harness.panel.dispose());
    assert.equal(await page.evaluate(() => document.querySelector('.script-panel')), null);
    assert.deepEqual(page.errors, []);
  });
});
