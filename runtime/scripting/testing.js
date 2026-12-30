// Tests one script, or a whole scene, without a page and without graphics. Works in Node.
//
//   import { createScriptTest } from '../runtime/scripting/testing.js';
//
//   const t = await createScriptTest(source, { entity: { name: 'Door', position: [0, 0, 0] } });
//   t.script.toggle();
//   t.advance(3);
//   assert.ok(Math.abs(t.entity.position.y - 2) < 0.001);
//   assert.deepEqual(t.errors, []);
//
// This is the real player with the real compiler, runner, world, physics, animation and input.
// Only the picture, the loudspeaker and the page are stand-ins. Time moves in steps of 1/60 and
// game.random() always starts the same, so a test gives the same result every time.
// Not part of an exported game. It RUNS the script: use it only with scenes you trust.

import * as THREE from '../../vendor/three/three.module.js';
import { createPlayer } from '../player.js';
import { createInput } from '../input.js';
import { HANDLERS } from './compile.js';
import { ScriptRunner } from './runner.js';

const STEP = 1 / 60;
const WIDTH = 800;
const HEIGHT = 600;
const TESTED = 'tested';
const NOTHING = () => {};

/** Just enough of a page element for runtime/input.js. */
class StandInElement extends EventTarget {
  style = {};
  getBoundingClientRect() { return { left: 0, top: 0, width: WIDTH, height: HEIGHT, right: WIDTH, bottom: HEIGHT }; }
  getAttribute() { return null; }
  setAttribute() {}
  removeAttribute() {}
}

function sendEvent(element, type, fields) {
  element.dispatchEvent(Object.assign(new Event(type, { cancelable: true }), fields));
}

const ARROWS = { up: 'ArrowUp', down: 'ArrowDown', left: 'ArrowLeft', right: 'ArrowRight' };

/** 'space', 'w', '1', 'up', 'enter' as the browser would send it. */
function keyEvent(name) {
  if (name === 'space') return { code: 'Space', key: ' ' };
  if (/^[a-z]$/i.test(name)) return { code: `Key${name.toUpperCase()}`, key: name.toLowerCase() };
  if (/^\d$/.test(name)) return { code: `Digit${name}`, key: name };
  const key = ARROWS[name] ?? name;
  return { code: key, key };
}

/** Writes down the screen calls of the scripts, one by one; the world passes them on together. */
function recordScreens(world, calls) {
  const change = world.changeScreen;
  world.changeScreen = (record, name, value) => {
    change.call(world, record, name, value);
    if (record.alive) calls.push({ entity: record.data.name, [name]: value });
  };
}

/** Shows nothing. Gives a model the clips that the object's animator lists. */
class StandInView {
  constructor(colors, heights, opacities) {
    this.colors = colors;
    this.heights = heights;
    this.opacities = opacities;
    this.models = new Map();
    this.groups = new Map(); // what objectForEntity gives back, and where a screen hangs
    for (const name of ['setMode', 'setLocalTransform', 'setVisible', 'removeEntity', 'pick', 'geometryFor']) this[name] = () => null;
  }
  sync(scene) { for (const entity of scene.entities) this.upsertEntity(entity); }
  objectForEntity(id) { return this.groups.get(id) ?? null; }
  upsertEntity({ id, components = {} }) {
    const { mesh, animator, material, screen } = components;
    if (material?.color) this.colors.set(id, material.color);
    if (material?.opacity !== undefined) this.opacities.set(id, material.opacity);
    let group = this.groups.get(id);
    if (!group) this.groups.set(id, group = { userData: {} });
    if (screen) group.userData.screen = { show: screen.show ?? 'off', asset: screen.asset ?? null, paused: false, youtube: null, draw() {} };
    if (!mesh?.model) return;
    const animations = (animator?.clips ?? []).map((clip) => new THREE.AnimationClip(clip.name, clip.duration || 1, []));
    const model = { id, object: new THREE.Group(), animations };
    this.models.set(id, model);
    this.listener?.(model);
  }
  onModelReady(listener) {
    this.listener = listener;
    for (const model of this.models.values()) listener(model);
    return () => { this.listener = null; };
  }
  setColor(id, color) { this.colors.set(id, color); }
  setOpacity(id, opacity) { this.opacities.set(id, opacity); }
  setHeight(id, height) { this.heights.set(id, height); }
  clearHeights() { this.heights.clear(); }
  setLook(id, { material }) { if (material?.color) this.colors.set(id, material.color); }
}

/** The real runner, which also writes down what is sent. */
class RecordingRunner extends ScriptRunner {
  messages = [];
  #toAll = false;

  send(record, name, data) {
    if (!this.#toAll) this.messages.push({ to: record.data.name, name, data });
    super.send(record, name, data);
  }

  broadcast(name, data) {
    this.messages.push({ to: null, name, data });
    this.#toAll = true;
    super.broadcast(name, data);
    this.#toAll = false;
  }
}

/** One running game without a page. */
class GameTest {
  logs = []; // texts of game.log
  warnings = []; // what the engine itself says
  errors = []; // { entityId, scriptId, line, message }
  sounds = []; // every playSound: { entity, sound } and the options it asked for
  soundEffects = []; // every setSoundEffect: { entity, sound } and the effects it gave
  audioRays = []; // every setAudioRays: true or false
  screens = []; // every screen change: { entity, show } or { entity, asset }, and every draw: { entity, draw }
  colors = new Map(); // object id -> its colour now
  opacities = new Map(); // object id -> its opacity now (0 to 1)
  heights = new Map(); // object id -> its height picture now: { mode, strength, map }
  #window = new StandInElement();
  #canvas = new StandInElement();
  #frames = []; // the player's, and a profiler's when one records
  #isDown = false;
  #player;
  #runner;

  constructor({ seed = 1, watch = null, debug = false, profiler = null } = {}) {
    const nameOf = (id) => this.#runner.world.records.get(id).data.name;
    const audio = {
      unlock: async () => true,
      play: (id, { sound, volume, loop, rate, detune, pan }) => {
        const given = Object.entries({ volume, loop, rate, detune, pan }).filter(([, value]) => value !== undefined);
        this.sounds.push({ entity: nameOf(id), sound, ...Object.fromEntries(given) });
        return true;
      },
      setEffects: (id, sound, effects) => { this.soundEffects.push({ entity: nameOf(id), sound, ...effects }); },
      setRays: (on) => { this.audioRays.push(on); },
    };
    for (const name of ['start', 'stop', 'setListener', 'setSourcePosition', 'addEntity', 'removeEntity', 'setPaused', 'dispose']) audio[name] = NOTHING;
    this.#player = createPlayer({
      canvas: this.#canvas,
      viewport: {
        addFrameCallback: (fn) => {
          this.#frames.push(fn);
          return () => { this.#frames = this.#frames.filter((other) => other !== fn); };
        },
        setCamera: NOTHING, setControlsEnabled: NOTHING, setContinuous: NOTHING, requestRender: NOTHING,
      },
      sceneView: new StandInView(this.colors, this.heights, this.opacities),
      loader: { setScene: NOTHING, loadModel: async () => null, release: NOTHING },
      seed,
      debug,
      parts: {
        createInput: (options) => createInput({ ...options, win: this.#window, doc: new StandInElement() }),
        createAudioSystem: () => audio,
        createLook: () => ({ load: async () => {}, start: async () => {}, dispose: NOTHING }),
        createRunner: (options) => {
          this.#runner = new RecordingRunner(options);
          recordScreens(options.world, this.screens);
          return watch ? watch.wrap(this.#runner) : this.#runner;
        },
      },
    });
    if (profiler) this.#player.setProfiler(profiler);
    this.#player.on('log', ({ level, message }) => (level === 'log' ? this.logs : this.warnings).push(message));
    this.#player.on('script-error', (error) => this.errors.push(error));
  }

  async start(scene) {
    await this.#player.start(scene);
    return this;
  }

  /** `game`, as scripts see it. */
  get game() { return this.#runner.game; }
  /** Every message so far: { to, name, data }. `to` is an object's name, or null for a broadcast. */
  get messages() { return this.#runner.messages; }

  /**
   * Every object in the game now, in scene order, spawned ones last. A new list each time.
   * As with find(), an object that the test itself destroys is there until the next frame.
   * After stop() it is the list from the moment of Stop, so a test can look at how the game ended.
   */
  get objects() { return this.#runner.world.live.map((record) => record.api); }

  /** An object by name or id, or null. */
  find(nameOrId) { return this.game.find(nameOrId); }

  /** The script object on an object, also when an error has stopped it. Name the class if there are several. */
  scriptOn(nameOrId, className) {
    const scripts = this.#runner.world.records.get(this.find(nameOrId)?.id)?.scripts ?? [];
    return (className ? scripts.find(({ compiled }) => compiled.className === className) : scripts[0])?.script ?? null;
  }

  /** Lets the game run for this many seconds, in steps of 1/60. */
  advance(seconds) {
    for (let i = Math.round(seconds / STEP); i > 0 && this.#frames.length > 0; i--) {
      for (const frame of this.#frames) frame(STEP, 0);
    }
  }

  /** Calls an event function on an object at once, for example fire('Door', 'onClick'). */
  fire(nameOrId, event, ...values) {
    if (!HANDLERS.includes(event)) throw new Error(`"${event}" is not an event function. Use one of: ${HANDLERS.join(', ')}`);
    const { records } = this.#runner.world;
    const record = records.get(this.find(nameOrId)?.id);
    if (!record) throw new Error(`There is no object "${nameOrId}"`);
    if (event === 'onUpdate' && values.length === 0) values.push(STEP);
    if (event === 'onClick' && values.length === 0) values.push({ point: { x: 0, y: 0, z: 0 }, normal: null, distance: 1 });
    this.#runner.callRecord(record, event, ...values);
  }

  /** A short press of a key: it is down in the next frame only. */
  press(key) {
    this.hold(key);
    this.release(key);
  }
  /** Keeps a key down until release(key). */
  hold(key) { sendEvent(this.#window, 'keydown', keyEvent(key)); }
  release(key) { sendEvent(this.#window, 'keyup', keyEvent(key)); }

  /** Puts the mouse at a place in the picture, from -1 to 1 each way, with the button up or down. */
  point(nx, ny, down = false) {
    const place = { clientX: ((nx + 1) / 2) * WIDTH, clientY: ((1 - ny) / 2) * HEIGHT, button: 0, pointerId: 1, pointerType: 'mouse' };
    // Mouse moves count only above the picture, and the window hears them.
    const move = new Event('pointermove');
    Object.defineProperty(move, 'target', { value: this.#canvas });
    this.#window.dispatchEvent(Object.assign(move, place));
    if (down !== this.#isDown) sendEvent(down ? this.#canvas : this.#window, down ? 'pointerdown' : 'pointerup', place);
    this.#isDown = down;
  }

  /** Pauses the game as the Pause button does: advance() then moves nothing. pause(false) runs it again. */
  pause(on = true) { this.#player.pause(on); }

  /** Ends the game. Needed only when a test wants to see what Stop does. */
  stop() { this.#player.stop(); }
}

/**
 * Plays a whole scene. The scene itself does not change.
 * @param {object} scene scene data, as in a saved file
 * @param {{ seed?: number, watch?: object, debug?: boolean, profiler?: object }} [options] `watch` is what createWatch() (graph/watch.js) gave; `debug` adds code-line hooks for it
 */
export function createGameTest(scene, options) {
  return new GameTest(options).start(scene);
}

/** One script on one object: `entity` is the object, `script` the object made from the class. */
class ScriptTest extends GameTest {
  async start(scene) {
    await super.start(scene);
    this.entity = this.find(TESTED);
    this.script = this.scriptOn(TESTED);
    if (!this.script) {
      const { line, message } = this.errors.find((error) => error.scriptId === TESTED);
      throw new Error(`The script did not start${line ? `, line ${line}` : ''}: ${message}`);
    }
    return this;
  }

  /** Calls an event function on the object at once, for example fire('onClick'). */
  fire(event, ...values) { super.fire(TESTED, event, ...values); }
}

/**
 * Puts one script on one object and starts the game. Its onStart has run when this is ready.
 * An object is `{ name, position, rotation, scale, tags, parent, components }`, all optional; it is
 * a cube unless `components.mesh` says otherwise. `components` are as in the scene file.
 * @param {string} source the script
 * @param {object} [options]
 * @param {object} [options.entity] the object that gets the script
 * @param {string} [options.scriptName] what warnings and errors call the script; the object's name if left out
 * @param {object[]} [options.entities] other objects; each may have `id` and `script` (source text)
 * @param {object} [options.assets] as in the scene file, for scripts that play sounds or use models
 * @param {object} [options.moods] as in the scene file, for scripts that change the mood; the object's id is "tested"
 * @param {number} [options.seed] where game.random() starts
 * @param {boolean} [options.debug] adds code-line hooks for `watch`
 * @param {object} [options.graph] the blocks that the text was built from, for `watch`
 * @param {object} [options.watch] what createWatch() (graph/watch.js) gave
 * @returns {Promise<ScriptTest>} rejects when the script cannot start, with the line
 */
export function createScriptTest(source, { entity = {}, scriptName, entities = [], assets = {}, moods = {}, seed, graph, watch, debug = false } = {}) {
  const scripts = {};
  const objects = [{ ...entity, id: TESTED, script: source, graph }, ...entities].map((object, i) => {
    const { id = `object-${i}`, name = 'Object', position, rotation, scale, tags = [], parent = null, components, script, graph: blocks } = object;
    const place = Object.entries({ position, rotation, scale }).filter(([, value]) => value);
    const data = { id, name, tags, parent, transform: Object.fromEntries(place), components: { mesh: { primitive: 'cube' }, ...components } };
    if (script !== undefined) {
      scripts[id] = { name, source: script, ...(blocks ? { graph: blocks } : {}) };
      data.components.script = { src: id };
    }
    return data;
  });
  if (scriptName) scripts[TESTED].name = scriptName;
  return new ScriptTest({ seed, watch, debug }).start({
    version: 1, name: 'Script test', assets: { models: {}, textures: {}, audio: {}, ...assets }, scripts, moods, entities: objects,
  });
}
