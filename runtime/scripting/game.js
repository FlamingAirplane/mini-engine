// The object scripts know as `game`, and its camera.

import * as THREE from '../../vendor/three/three.module.js';
import { LiveVector, readVector } from './vectors.js';
import { ScriptEntity } from './entity.js';

const origin = new THREE.Vector3();
const direction = new THREE.Vector3();
const place = new THREE.Vector3();
const goal = new THREE.Vector3();

/** What one log value looks like as text. */
function toText(value) {
  if (typeof value === 'string') return value;
  if (value instanceof ScriptEntity || value instanceof LiveVector || value instanceof Error) return String(value);
  if (value && typeof value === 'object') {
    try {
      return JSON.stringify(value);
    } catch {
      return Object.prototype.toString.call(value);
    }
  }
  return String(value);
}

// A small, fast generator (mulberry32). The same start always gives the same numbers.
function nextRandom(state) {
  let t = (state + 0x6d2b79f5) | 0;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

function hashText(text) {
  let hash = 2166136261;
  for (let i = 0; i < text.length; i++) hash = Math.imul(hash ^ text.charCodeAt(i), 16777619);
  return hash | 0;
}

/** Moves the game camera. Scripts see it as game.camera. */
export class GameCamera {
  #camera;
  #world;
  #position;
  #following = null;
  #offset = new THREE.Vector3();
  #softness = 0;
  #jump = false;

  constructor(camera, world) {
    this.#camera = camera;
    this.#world = world;
    const p = camera.position;
    this.#position = new LiveVector(this, 'position', 'camera.position', p.x, p.y, p.z);
  }

  /** Before a read: the camera moves on its own (walking, follow), so copy its live position in. */
  refreshVector(kind, vector) {
    const { position } = this.#camera;
    LiveVector.load(vector, position.x, position.y, position.z);
  }

  vectorChanged() {
    LiveVector.peek(this.#position, this.#camera.position);
  }

  get position() { return this.#position; }
  set position(value) { this.#position.set(value); }

  /** Where the camera looks and where the top of its picture is: a new { x, y, z } of length 1 each time. */
  get forward() { return xyz(this.#camera.getWorldDirection(direction)); }

  get up() {
    this.#camera.updateMatrixWorld();
    return xyz(goal.setFromMatrixColumn(this.#camera.matrixWorld, 1).normalize());
  }

  get fov() { return this.#camera.fov; }
  set fov(value) {
    if (!(value > 0 && value < 180)) throw new RangeError('camera.fov must be between 0 and 180 degrees');
    this.#camera.fov = value;
    this.#camera.updateProjectionMatrix();
  }

  lookAt(target, y, z) {
    this.#world.pointOf(typeof target === 'number' ? [target, y, z] : target, place, 'camera.lookAt');
    this.#camera.lookAt(place);
  }

  follow(entity, offset = [0, 4, 8], softness = 0) {
    if (entity == null) {
      this.#following = null;
      return;
    }
    if (!(entity instanceof ScriptEntity)) throw new TypeError('camera.follow needs an entity, for example camera.follow(entity)');
    readVector(this.#offset, offset, undefined, undefined, 'camera.follow offset');
    this.#following = ScriptEntity.recordOf(entity);
    this.#softness = Number.isFinite(softness) && softness > 0 ? softness : 0;
    this.#jump = true; // start in place instead of flying in
  }

  /** Once per frame, after everything has moved. */
  static update(self, dt) {
    const record = self.#following;
    if (record) {
      if (!record.alive) self.#following = null;
      else {
        self.#world.worldPosition(record, place);
        goal.copy(place).add(self.#offset);
        const { position } = self.#camera;
        if (self.#softness > 0 && !self.#jump) position.lerp(goal, 1 - Math.exp(-self.#softness * dt));
        else position.copy(goal);
        self.#jump = false;
        LiveVector.load(self.#position, position.x, position.y, position.z);
        self.#camera.lookAt(place);
      }
    }
    self.#camera.updateMatrixWorld();
  }
}

const noop = () => {};
const hi = () => 'high';
const yes = () => true;

/** Builds the `game` object. */
export function createGame({ world, runner, input, camera, onLog, seed, getQuality = hi, setQuality = hi, getRetroLook = yes, setRetroLook = yes, variables = Object.create(null), onLoadScene = () => false, onKeep = noop, onShowMenu = noop, onCloseMenu = noop, story = { active: false } }) {
  let state = seed | 0;

  return Object.freeze({
    find: (key) => world.find(String(key)),
    findByTag: (tag) => world.findByTag(String(tag)),
    spawn: (what, options) => (world.running ? world.spawn(what, options) : null),

    raycast(from, towards, maxDistance = 1000, mask = 0xffff) {
      world.pointOf(from, origin, 'raycast origin');
      readVector(direction, towards, undefined, undefined, 'raycast direction');
      if (direction.lengthSq() === 0) throw new Error('raycast direction must not be zero');
      if (!world.running || !world.physics) return null;
      world.flushPhysics();
      // flushPhysics uses its own scratch vectors, so origin and direction are still ours.
      const hit = world.physics.raycast(origin, direction.normalize(), maxDistance, mask);
      const record = hit && world.records.get(hit.id);
      if (!record) return null;
      return { entity: record.api, point: xyz(hit.point), normal: xyz(hit.normal), distance: hit.distance };
    },

    input,
    camera,
    get time() { return runner.time; },
    // For the scripts to keep what they share. A Play starts empty; a scene switch keeps it (see game.loadScene).
    state: variables,

    random(value) {
      if (value === undefined) {
        const number = nextRandom(state);
        state = (state + 0x6d2b79f5) | 0;
        return number;
      }
      return nextRandom(hashText(String(value)));
    },

    log(...values) {
      const instance = runner.current;
      onLog({
        level: 'log',
        message: values.map(toText).join(' ').slice(0, 1000),
        entityId: instance?.record.id ?? null,
        scriptId: instance?.scriptId ?? null,
      });
    },

    broadcast: (name, data) => runner.broadcast(name, data),

    /** The id of the mood now, or null. */
    get mood() { return world.mood; },
    setMood: (id) => world.setMood(id),

    /** Switches ray-traced sound (walls muffle, rooms echo) for the whole scene. */
    setAudioRays: (on) => world.setAudioRays(on),

    /** The active graphics quality level ('high', 'medium' or 'low'). */
    get quality() { return getQuality(); },
    setQuality: (level) => setQuality(level),

    /** Whether the retro look (the bit-crushed, scanline picture) is on. */
    get retroLook() { return getRetroLook(); },
    /** Turns the retro look on (true) or off (false). Throws a TypeError for anything else. */
    setRetroLook: (on) => setRetroLook(on),

    /** Opens the side panel of an object (an entity, its id or its name). An override changes it for this time. */
    openPanel: (entityOrId, override) => world.panelAction('openPanel', panelId(world, entityOrId), override),
    /** Closes the open side panel. A pause that the panel made ends with it. */
    closePanel: () => world.panelAction('closePanel'),
    /** A short message for screen readers, such as "Lights on.". Also shown as the status line. */
    announce: (text) => world.panelAction('announce', String(text)),
    /**
     * Switches to another scene of the project at the end of this frame. The game variables in game.state stay;
     * objects of the scene being left do not. An unknown id is reported and the game stays where it is.
     */
    loadScene: (id) => onLoadScene(String(id)),
    /**
     * Marks an object (with its parents and children) to go to the next scene when the scene switches, where it
     * keeps its place. Its scripts start again there; game.state keeps the values. Made-during-Play objects do not go.
     */
    keep: (entityOrId) => onKeep(panelId(world, entityOrId)),
    /**
     * Lays a menu or pause screen over the game: { title, items: [{ label, scene }, { label, resume: true }] }.
     * The game pauses until an item is chosen. A scene item switches to that scene; a resume item closes the menu.
     */
    showMenu: (options) => onShowMenu(options),
    /** Closes the menu, and runs the game again if the menu paused it. */
    closeMenu: () => onCloseMenu(),
    /** Treats an object as reached, as first-person walking does: opens its panel if it opens on click. */
    arriveAt: (entityOrId) => world.panelAction('arriveAt', panelId(world, entityOrId)),
    story,
  });
}

/** The id of an entity given as an object, an id or a name. An unknown name stays as it is, and the panel call says so. */
function panelId(world, entityOrId) {
  if (entityOrId instanceof ScriptEntity) return ScriptEntity.recordOf(entityOrId).id;
  const found = world.find(String(entityOrId));
  return found ? ScriptEntity.recordOf(found).id : String(entityOrId);
}

/** Plain copy of a vector, safe for a script to keep. */
export function xyz(v) {
  return Array.isArray(v) ? { x: v[0], y: v[1], z: v[2] } : { x: v.x, y: v.y, z: v.z };
}
