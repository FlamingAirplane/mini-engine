// The performance budget (editor/lib/budget.js): the counts, the findings, and the one-step fix with its undo.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Scene, History } from '../../core/index.js';
import { BUDGETS, castsShadow, measureScene, measureTriangles, findings, optimizePlan, budgetRows, usedPictureIds, namedElsewhere } from './budget.js';

const PIXEL = 'data:image/png;base64,iVBORw0KGgo=';

function lit(count) {
  const scene = new Scene();
  const history = new History(scene);
  history.execute([
    { type: 'asset.add', kind: 'textures', id: 'brick', uri: PIXEL, name: 'Brick' },
    { type: 'entity.add', kind: 'cube', id: 'wall', name: 'Wall' },
    { type: 'entity.set', id: 'wall', path: 'components.material', value: { texture: 'brick', normalMap: 'brick' } },
    ...Array.from({ length: count }, (_, i) => ({
      type: 'entity.add', kind: 'empty', id: `lamp-${i}`, name: `Lamp ${i}`,
    })),
    ...Array.from({ length: count }, (_, i) => ({
      type: 'entity.set', id: `lamp-${i}`, path: 'components.light', value: { type: 'point', castShadow: true },
    })),
  ]);
  return { scene, history };
}

test('ambient and hemisphere lights never count as casting shadows', () => {
  assert.equal(castsShadow({ type: 'ambient', castShadow: true }), false);
  assert.equal(castsShadow({ type: 'hemisphere', castShadow: true }), false);
  assert.equal(castsShadow({ type: 'point', castShadow: true }), true);
  assert.equal(castsShadow({ type: 'spot' }), false);
  assert.equal(castsShadow(undefined), false);
});

test('measureScene counts lights, shadow lights and the pictures a scene uses', () => {
  const { scene } = lit(3);
  const m = measureScene(scene, { pictures: new Map([['brick', { width: 2048, height: 1024 }]]) });
  assert.equal(m.lights, 3);
  assert.equal(m.shadowLights, 3);
  assert.deepEqual([...usedPictureIds(scene)].sort(), ['brick']);
  assert.equal(m.largestPicture, 2048, 'a picture counts by its longest side');
});

test('findings compare with the phone and laptop limits', () => {
  const { scene } = lit(3);
  const m = measureScene(scene, { pictures: new Map([['brick', { width: 2048, height: 2048 }]]) });
  const phone = findings(m, BUDGETS.phone).map((f) => f.kind);
  assert.ok(phone.includes('picture'), 'a 2048 px picture is over the phone limit');
  assert.ok(phone.includes('shadows'), 'three shadow lights are over the phone limit of two');
  assert.deepEqual(findings(m, BUDGETS.laptop).map((f) => f.kind), [], 'the same scene passes the laptop limit');
  assert.equal(findings(m, BUDGETS.phone).find((f) => f.kind === 'picture').fixable, true);
});

test('the phone budget table lists five rows with the limits', () => {
  const rows = budgetRows(measureScene(new Scene()));
  assert.equal(rows.length, 5);
  assert.equal(rows[0].phone, BUDGETS.phone.triangles);
  assert.equal(rows[2].laptop, BUDGETS.laptop.pictureSide);
});

test('measureTriangles counts loaded meshes per entity and does not count a child twice', () => {
  const { scene } = lit(1);
  const tri = (count) => ({ isMesh: true, geometry: { index: { count: count * 3 } }, children: [] });
  const child = tri(40);
  const root = { isMesh: false, children: [tri(10), child] };
  const lampRoot = { isMesh: false, children: [] };
  const view = { objectForEntity: (id) => (id === 'wall' ? root : id === 'lamp-0' ? lampRoot : null) };
  const counts = measureTriangles(scene, view);
  assert.equal(counts.get('wall'), 50);
  assert.equal(counts.get('lamp-0'), 0);
});

test('Optimize turns shadows off on extra lights, as one undo step, and undo restores them', () => {
  const { scene, history } = lit(4);
  const m = measureScene(scene);
  const plan = optimizePlan(scene, m, BUDGETS.phone);
  assert.equal(plan.commands.length, 2, 'two lights over the limit of two');
  const before = JSON.stringify(scene.toJSON());
  history.execute(plan.commands);
  const after = measureScene(scene);
  assert.equal(after.shadowLights, 2);
  assert.deepEqual(findings(after, BUDGETS.phone).filter((f) => f.kind === 'shadows'), []);
  history.undo();
  assert.equal(JSON.stringify(scene.toJSON()), before, 'undo gives back the scene exactly');
});

test('Optimize swaps an oversized picture for a smaller copy on every user, and removes the big one', () => {
  const { scene, history } = lit(0);
  history.execute([
    { type: 'entity.add', kind: 'cube', id: 'floor', name: 'Floor' },
    { type: 'entity.set', id: 'floor', path: 'components.material', value: { texture: 'brick' } },
  ]);
  const m = measureScene(scene, { pictures: new Map([['brick', { width: 2048, height: 2048 }]]) });
  const smaller = new Map([['brick', { uri: 'data:image/png;base64,SMALL', width: 1024, height: 1024 }]]);
  const plan = optimizePlan(scene, m, BUDGETS.phone, smaller);
  assert.deepEqual(plan.skipped, []);
  assert.equal(plan.fixed.length, 1);
  const before = JSON.stringify(scene.toJSON());
  history.execute(plan.commands);
  assert.equal(scene.assets.textures.brick, undefined, 'the big picture is gone');
  assert.equal(scene.entities.find((e) => e.id === 'wall').components.material.texture, 'brick-small');
  assert.equal(scene.entities.find((e) => e.id === 'floor').components.material.texture, 'brick-small');
  assert.equal(scene.assets.textures['brick-small'].uri, 'data:image/png;base64,SMALL');
  history.undo();
  assert.equal(JSON.stringify(scene.toJSON()), before, 'undo restores the big picture and its users');
});

test('a picture with no smaller copy is skipped with the reason, not half changed', () => {
  const { scene } = lit(0);
  const m = measureScene(scene, { pictures: new Map([['brick', { width: 2048, height: 2048 }]]) });
  const plan = optimizePlan(scene, m, BUDGETS.phone, new Map());
  assert.deepEqual(plan.commands, []);
  assert.equal(plan.skipped.length, 1);
  assert.match(plan.skipped[0], /no smaller copy/);
});

test('a picture a prefab uses is left alone, with the reason said', () => {
  const { scene, history } = lit(0);
  history.execute([
    { type: 'entity.add', kind: 'cube', id: 'crate', name: 'Crate' },
    { type: 'entity.set', id: 'crate', path: 'components.material', value: { texture: 'brick' } },
    { type: 'prefab.create', id: 'crate-kit', from: 'crate', name: 'Crate' },
  ]);
  const m = measureScene(scene, { pictures: new Map([['brick', { width: 2048, height: 2048 }]]) });
  const plan = optimizePlan(scene, m, BUDGETS.phone, new Map([['brick', { uri: PIXEL, width: 1024, height: 1024 }]]));
  assert.deepEqual(plan.commands, []);
  assert.match(plan.skipped[0], /by hand/);
});

test('a picture a script names by id is left alone, because the id is text Optimize cannot rename', () => {
  const { scene, history } = lit(0);
  history.execute([
    { type: 'entity.add', kind: 'cube', id: 'floor', name: 'Floor' },
    { type: 'entity.set', id: 'floor', path: 'components.material', value: { texture: 'brick' } },
    { type: 'script.attach', id: 'floor', src: 'paint', source: 'const picture = "brick";', name: 'Paint' },
  ]);
  assert.equal(namedElsewhere(scene, 'brick'), true);
  const m = measureScene(scene, { pictures: new Map([['brick', { width: 2048, height: 2048 }]]) });
  const plan = optimizePlan(scene, m, BUDGETS.phone, new Map([['brick', { uri: PIXEL, width: 1024, height: 1024 }]]));
  assert.deepEqual(plan.commands, []);
  assert.match(plan.skipped[0], /names it; change that by hand/);
});

test('a picture only its materials use is not named elsewhere', () => {
  const { scene } = lit(0);
  assert.equal(namedElsewhere(scene, 'brick'), false);
});

test('a picture that cannot be read is a finding, not a pass', () => {
  const { scene } = lit(0);
  const m = measureScene(scene, { pictures: new Map([['brick', { width: 0, height: 0 }]]) });
  assert.equal(m.pictures[0].readable, false);
  const found = findings(m, BUDGETS.phone);
  assert.ok(found.some((f) => f.kind === 'unread' && f.fixable === false));
});
