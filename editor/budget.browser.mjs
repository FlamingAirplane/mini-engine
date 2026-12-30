// Performance budget and Optimize in the editor (release 1.4): the chip, the bar, one click, and Undo.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { withEditor, PHONE } from '../tests/editor/helpers.mjs';

// A big picture, a wall that uses it, and four point lights that all cast shadows (the phone limit is two).
const SETUP = () => {
  const canvas = document.createElement('canvas');
  canvas.width = 2048;
  canvas.height = 2048;
  const context = canvas.getContext('2d');
  context.fillStyle = '#884422';
  context.fillRect(0, 0, 2048, 2048);
  const commands = [
    { type: 'asset.add', kind: 'textures', id: 'brick', uri: canvas.toDataURL('image/png'), name: 'Brick' },
    { type: 'entity.add', kind: 'cube', id: 'wall', name: 'Wall' },
    { type: 'entity.set', id: 'wall', path: 'components.material', value: { texture: 'brick' } },
  ];
  for (let i = 0; i < 4; i += 1) {
    commands.push({ type: 'entity.add', kind: 'empty', id: `lamp-${i}`, name: `Lamp ${i}` });
    commands.push({ type: 'entity.set', id: `lamp-${i}`, path: 'components.light', value: { type: 'point', castShadow: true } });
  }
  window.miniEngine.execute(commands);
};

const shadowLights = (page) => page.evaluate(() => window.miniEngine.scene.toJSON().entities
  .filter((e) => e.components.light?.castShadow === true).length);
const bigPictureNames = (page) => page.evaluate(() => Object.keys(window.miniEngine.scene.assets.textures));
const chipShown = (page) => page.waitFor(() => !document.getElementById('btn-budget').hidden, { timeout: 15000 });

test('Optimize fixes the picture and shadows in one step, shows before and after, and Undo brings them back', async () => {
  await withEditor({}, async (page) => {
    await page.evaluate(SETUP);
    await chipShown(page);
    assert.match(await page.evaluate(() => document.getElementById('btn-budget').textContent), /Over the phone limit: \d+/);

    await page.click('#btn-budget');
    await page.waitFor(() => !document.getElementById('budget-bar').hidden);
    const rows = await page.evaluate(() => document.querySelectorAll('#budget-rows tr').length);
    assert.equal(rows, 5, 'the table has the five measures');
    assert.equal(await shadowLights(page), 4);

    await page.click('#budget-optimize');
    await page.waitFor(() => document.getElementById('budget-head').textContent.includes('After Optimize'), { timeout: 15000 });
    assert.equal(await shadowLights(page), 2, 'two shadow lights are left');
    assert.ok((await bigPictureNames(page)).includes('brick-small'), 'the smaller copy replaced the picture');

    await page.click('#btn-undo');
    await page.waitFor(() => !document.getElementById('budget-head').textContent.includes('After Optimize'), { timeout: 15000 });
    assert.equal(await shadowLights(page), 4, 'Undo gives the shadows back');
    assert.ok((await bigPictureNames(page)).includes('brick'), 'Undo gives the picture back');
  });
});

test('the budget bar fits a 390 px phone screen', async () => {
  await withEditor(PHONE, async (page) => {
    await page.evaluate(SETUP);
    await chipShown(page);
    await page.click('#btn-budget');
    await page.waitFor(() => !document.getElementById('budget-bar').hidden);
    const fits = await page.evaluate(() => {
      const box = document.getElementById('budget-bar').getBoundingClientRect();
      return box.left >= 0 && box.right <= window.innerWidth;
    });
    assert.equal(fits, true, 'the bar stays on the screen');
  });
});

test('the bar closes with its X, with Escape, and from the top Optimize result, and the chip opens it again (390 px, touch)', async () => {
  await withEditor(PHONE, async (page) => {
    await page.evaluate(SETUP);
    await chipShown(page);
    const open = () => page.evaluate(() => !document.getElementById('budget-bar').hidden);
    // The wait runs in the page, so each condition is written out in full.
    const barShown = (want) => (want
      ? page.waitFor(() => !document.getElementById('budget-bar').hidden, { timeout: 5000 })
      : page.waitFor(() => document.getElementById('budget-bar').hidden, { timeout: 5000 }));

    // The X is at least 44 px, sits inside the bar, and is on screen without scrolling the page.
    await page.tap('#btn-budget');
    await barShown(true);
    const x = await page.evaluate(() => {
      const close = document.getElementById('budget-close').getBoundingClientRect();
      const bar = document.getElementById('budget-bar').getBoundingClientRect();
      return { w: close.width, h: close.height, inBar: close.left >= bar.left && close.right <= bar.right && close.top >= bar.top && close.bottom <= bar.bottom,
        onScreen: close.left >= 0 && close.top >= 0 && close.right <= window.innerWidth && close.bottom <= window.innerHeight,
        pageWide: document.scrollingElement.scrollWidth <= window.innerWidth };
    });
    assert.ok(x.w >= 44 && x.h >= 44, `X is ${x.w}x${x.h}, needs 44 px`);
    assert.equal(x.inBar, true, 'the X is inside the bar');
    assert.equal(x.onScreen, true, 'the X is on a 390 px screen without scrolling');
    assert.equal(x.pageWide, true, 'the page does not scroll sideways');
    await page.screenshot('budget/phone-open-with-x.png');

    // Scroll the table to the bottom: the X stays pinned on screen and still closes the bar.
    const scrolls = await page.evaluate(() => {
      const bar = document.getElementById('budget-bar');
      bar.scrollTop = bar.scrollHeight;
      return { scrollable: bar.scrollHeight > bar.clientHeight, top: bar.scrollTop };
    });
    assert.equal(scrolls.scrollable, true, 'the bar scrolls at 390 px');
    assert.ok(scrolls.top > 0, 'the bar scrolled down');
    await page.frames(3);
    const pinned = await page.evaluate(() => {
      const close = document.getElementById('budget-close').getBoundingClientRect();
      const bar = document.getElementById('budget-bar').getBoundingClientRect();
      return { onScreen: close.top >= bar.top && close.bottom <= bar.bottom && close.right <= window.innerWidth, w: close.width, h: close.height };
    });
    assert.equal(pinned.onScreen, true, 'the X is still on screen after scrolling to the bottom');
    assert.ok(pinned.w >= 44 && pinned.h >= 44, 'the X is still 44 px');
    await page.screenshot('budget/phone-scrolled-with-x.png');
    await page.tap('#budget-close');
    await barShown(false);
    await page.tap('#btn-budget');
    await barShown(true);

    // Tap the X: the bar closes, and the chip opens it again.
    await page.tap('#budget-close');
    await barShown(false);
    await page.tap('#btn-budget');
    await barShown(true);

    // Escape closes it too.
    await page.key('Escape');
    await barShown(false);

    // The top Optimize button shows its result in this bar; the X closes that result as well.
    await page.tap('#btn-optimize');
    await page.waitFor(() => document.getElementById('budget-head').textContent.includes('After Optimize'), { timeout: 15000 });
    assert.equal(await open(), true, 'Optimize opens the bar with its result');
    await page.tap('#budget-close');
    await barShown(false);

    // With the keyboard: focus on the X, Escape closes. Optimize has fixed the scene, so the chip is hidden
    // and focus goes to the top Optimize button instead.
    assert.equal(await page.evaluate(() => document.getElementById('btn-budget').hidden), true, 'the chip hides once Optimize has fixed the scene');
    await page.tap('#btn-optimize');
    await barShown(true);
    await page.evaluate(() => document.getElementById('budget-close').focus());
    await page.key('Escape');
    await barShown(false);
    assert.equal(await page.evaluate(() => document.activeElement?.id), 'btn-optimize', 'focus goes to Optimize when the chip is hidden');
  });
});
