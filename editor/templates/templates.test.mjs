// Run: node --test "editor/templates/*.test.mjs"
// Each template runs alone, on the real engine, without a page (createScriptTest).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SCRIPT_TEMPLATES } from './index.js';
import { BEHAVIOURS } from '../lib/inspector.js';
import { EMPTY_SCRIPT } from '../panels/script-panel.js';
import { checkScript, HANDLERS } from '../../runtime/scripting/compile.js';
import { createScriptTest } from '../../runtime/scripting/testing.js';

// The script API of SWARM_PLAN.md section 4.
const ENTITY = ['id', 'name', 'tags', 'position', 'rotation', 'scale', 'visible', 'setColor', 'lookAt',
  'playAnimation', 'stopAnimation', 'isPlaying', 'playSound', 'stopSound', 'applyForce', 'applyImpulse',
  'velocity', 'moveCharacter', 'send', 'destroy', 'state', 'getScript', 'distanceTo', 'moveToward'];
const GAME = ['find', 'findByTag', 'spawn', 'raycast', 'input', 'camera', 'time', 'random', 'log', 'broadcast'];
const INPUT = ['key', 'pointer', 'axis'];

const sourceOf = (id) => SCRIPT_TEMPLATES.find((t) => t.id === id).source;
const start = (id, options) => createScriptTest(sourceOf(id), options);
const near = (actual, expected, slack = 1e-3) => assert.ok(Math.abs(actual - expected) <= slack, `${actual} is not ${expected}`);
const clean = (t) => assert.deepEqual(t.errors, []);
const player = (position) => ({ name: 'Player', position });

test('the list has the shape of decision D15, with unique ids', () => {
  assert.equal(SCRIPT_TEMPLATES.length, 10);
  for (const t of SCRIPT_TEMPLATES) {
    assert.deepEqual(Object.keys(t).filter((key) => key !== 'behaviour').sort(), ['description', 'id', 'name', 'source']);
    if ('behaviour' in t) assert.ok(BEHAVIOURS.some(([id]) => id === t.behaviour), `${t.id} asks for a choice the Object tab has`);
    for (const value of Object.values(t)) assert.ok(typeof value === 'string' && value.length > 0);
    assert.match(t.id, /^[a-z][a-z-]*$/);
  }
  assert.equal(new Set(SCRIPT_TEMPLATES.map((t) => t.id)).size, SCRIPT_TEMPLATES.length);
});

test('every template and the empty starter is one short class that the engine accepts', async () => {
  for (const t of [...SCRIPT_TEMPLATES, { id: 'empty', source: EMPTY_SCRIPT }]) {
    const result = await checkScript(t.source);
    assert.equal(result.ok, true, `${t.id}: line ${result.line}: ${result.message}`);
    assert.ok(result.handlers.length > 0, t.id);
    assert.ok(result.handlers.every((name) => HANDLERS.includes(name)), t.id);
    const lines = t.source.trimEnd().split('\n').length;
    assert.ok(lines <= 30, `${t.id} is ${lines} lines`);
  }
});

test('templates use only the script API', () => {
  for (const t of SCRIPT_TEMPLATES) {
    assert.doesNotMatch(t.source, /\b(document|window|fetch|import|export|eval)\b\s*[.(]/, t.id);
    for (const [, name] of t.source.matchAll(/\bentity\.(\w+)/g)) assert.ok(ENTITY.includes(name), `${t.id}: entity.${name}`);
    for (const [, name] of t.source.matchAll(/\bgame\.(\w+)/g)) assert.ok(GAME.includes(name), `${t.id}: game.${name}`);
    for (const [, name] of t.source.matchAll(/\bgame\.input\.(\w+)/g)) assert.ok(INPUT.includes(name), `${t.id}: game.input.${name}`);
  }
});

test('the empty starter runs', async () => {
  const t = await createScriptTest(EMPTY_SCRIPT);
  t.advance(0.5);
  clean(t);
});

test('spin turns 90 degrees in one second', async () => {
  const t = await start('spin');
  t.advance(1);
  near(t.entity.rotation.y, 90);
  clean(t);
});

test('bob goes up, down and comes back to where it started', async () => {
  const t = await start('bob', { entity: { position: [0, 2, 0] } });
  t.advance(0.5);
  near(t.entity.position.y, 2.3);
  t.advance(1);
  near(t.entity.position.y, 1.7);
  t.advance(0.5);
  near(t.entity.position.y, 2);
  clean(t);
});

test('move follows the keys, with up meaning away', async () => {
  const t = await start('move');
  t.hold('right');
  t.hold('up');
  t.advance(1);
  near(t.entity.position.x, 3 * Math.SQRT1_2, 1); // some games cap the diagonal
  assert.ok(t.entity.position.x > 1.5 && t.entity.position.z < -1.5);
  clean(t);
});

test('walk stands on the floor, walks, turns and jumps', async () => {
  const t = await start('walk', {
    entity: {
      position: [0, 1, 0],
      components: { collider: { shape: 'capsule', radius: 0.3, height: 1.6 }, rigidbody: { type: 'kinematic', character: true } },
    },
    entities: [{
      name: 'Floor', position: [0, -0.5, 0], scale: [30, 1, 30],
      components: { collider: { shape: 'box' }, rigidbody: { type: 'static' } },
    }],
  });
  t.advance(1);
  const standing = t.entity.position.y;
  t.hold('right');
  t.advance(1);
  near(t.entity.position.x, 4, 0.2);
  near(t.entity.position.y, standing, 0.05);
  near(t.entity.rotation.y, 90, 0.5);
  t.release('right');
  t.hold('space');
  t.advance(0.3);
  assert.ok(t.entity.position.y > standing + 0.5, `jumped to ${t.entity.position.y}`);
  clean(t);
});

test('follow approaches and stops 1.5 m away', async () => {
  const t = await start('follow', { entities: [player([10, 0, 0])] });
  t.advance(10);
  near(t.entity.position.x, 8.5);
  clean(t);
});

test('follow and collect wait quietly when there is no Player', async () => {
  for (const id of ['follow', 'collect', 'touch-sound']) {
    const t = await start(id);
    t.advance(0.5);
    assert.ok(t.find('Object'), id);
    clean(t);
  }
});

test('collect disappears only when the player is close', async () => {
  const far = await start('collect', { entities: [player([5, 0, 0])] });
  far.advance(1);
  assert.ok(far.find('Object'));
  const close = await start('collect', { entities: [player([0.5, 0, 0])] });
  close.advance(0.1);
  assert.equal(close.find('Object'), null);
  assert.match(close.logs.join(' '), /Collected/);
  clean(close);
});

test('door opens on a click and closes on the next, or when another script calls toggle', async () => {
  const t = await start('door', { entity: { name: 'Door', rotation: [0, 10, 0] } });
  t.fire('onClick');
  t.advance(2);
  near(t.entity.rotation.y, 100);
  t.script.toggle();
  t.advance(2);
  near(t.entity.rotation.y, 10);
  clean(t);
});

test('spawner makes ten balls and stops', async () => {
  const t = await start('spawner');
  t.advance(30);
  assert.equal([...t.colors.values()].filter((color) => color === '#ff8844').length, 10);
  clean(t);
});

test('click-animate plays the clip once, then the one named in "afterwards"', async () => {
  const t = await start('click-animate', {
    entity: { components: { mesh: { model: 'hero' }, animator: { clips: [{ name: 'Idle', duration: 1 }, { name: 'Jump', duration: 0.5 }] } } },
    assets: { models: { hero: { uri: 'data:model/gltf-binary;base64,' } } },
  });
  t.fire('onClick');
  t.advance(0.1);
  assert.equal(t.entity.isPlaying('Jump'), true);
  t.script.afterwards = 'Idle';
  t.advance(1);
  assert.equal(t.entity.isPlaying('Idle'), true);
  clean(t);
});

test('touch-sound plays once per visit', async () => {
  const t = await start('touch-sound', {
    entity: { components: { audio: { sound: 'ding' } } },
    entities: [player([0.5, 0, 0])],
    assets: { audio: { ding: { uri: 'data:audio/wav;base64,' } } },
  });
  t.advance(1);
  assert.equal(t.sounds.length, 1);
  t.find('Player').position.x = 5;
  t.advance(0.5);
  t.find('Player').position.x = 0.5;
  t.advance(0.5);
  assert.equal(t.sounds.length, 2);
  clean(t);
});
