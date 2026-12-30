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
