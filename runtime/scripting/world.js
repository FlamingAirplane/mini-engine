// The running game's own copy of every object: hierarchy, transforms, and the
// links to physics, animation, sound and the picture. Script code sees only
// ScriptEntity (entity.js); the player drives the update methods in frame order.

import * as THREE from '../../vendor/three/three.module.js';
import { validateEntityInScene, normalizeEntity, SCREEN_SHOWS } from '../../core/index.js';
import { LiveVector, readVector } from './vectors.js';
import { ScriptEntity, ScriptScreen } from './entity.js';
import { errorMessage } from './compile.js';
import { EASES, TWEEN_FIELDS, progressAt, lerpVector, lerpColour, lerpNumber } from './tween.js';

// The height modes of a material. The same list as HEIGHT_MODES in core/schema-look.js (a test checks it).
// Kept here, not imported: an exported page's build leaves core/schema-look.js out (tools/build-runtime.mjs).
const HEIGHT_MODES = ['parallax', 'displacement'];

const DEG2RAD = Math.PI / 180;
const RAD2DEG = 180 / Math.PI;
const MAX_SPAWNED = 5000;
const MAX_DEPTH = 1000;
// Frames that the screen of an object made during play may take to appear; the screens part needs a quarter of a second.
const SCREEN_WAIT = 120;
const ONE = new THREE.Vector3(1, 1, 1);

// Scratch objects: nothing is allocated per frame.
const eulerA = new THREE.Euler();
const matrixA = new THREE.Matrix4();
const matrixB = new THREE.Matrix4();
const vectorA = new THREE.Vector3();
const vectorB = new THREE.Vector3();
const vectorC = new THREE.Vector3();
const here = new THREE.Vector3(); // distanceTo and moveToward: two places in the world
const there = new THREE.Vector3();
const quaternionA = new THREE.Quaternion();
const quaternionB = new THREE.Quaternion();
const colorA = new THREE.Color();
const UP = new THREE.Vector3(0, 1, 0);
const SIDE = new THREE.Vector3(0, 0, 1);

// Closer than this, in metres, is there.
const ARRIVED = 1e-6;

// Physics rounds what it is given; a smaller difference than this (0.0001 degrees) is not a turn.
const SAME_TURN = 1e-12;

const isSpawned = (id) => id.startsWith('spawn_');

/** The same rotation, apart from rounding? q and -q are one rotation. */
function sameRotation(a, b) {
  const sign = a.x * b.x + a.y * b.y + a.z * b.z + a.w * b.w < 0 ? -1 : 1;
  const x = a.x - sign * b.x;
  const y = a.y - sign * b.y;
  const z = a.z - sign * b.z;
  const w = a.w - sign * b.w;
  return x * x + y * y + z * z + w * w < SAME_TURN;
}

/** The angle plus the whole turns that bring it closest to `last`. */
function nearestTurn(angle, last) {
  return angle + 360 * Math.round((last - angle) / 360);
}

/**
 * Write a quaternion as degrees into a rotation vector. Many angles mean the same rotation
 * ([180, 88, 180] is [0, 92, 0]); this takes the ones closest to what the vector had, so
 * `rotation.y += 1` keeps turning the same way.
 */
function loadDegrees(vector, quaternion) {
  const last = LiveVector.peek(vector, vectorC);
  eulerA.setFromQuaternion(quaternion, 'XYZ');
  let x = eulerA.x * RAD2DEG;
  let z = eulerA.z * RAD2DEG;
  const angle = eulerA.y * RAD2DEG;
  if (Math.abs(angle) > 89.97 && z === 0) {
    // Facing straight along x, turning around x and around z are the same: keep the last z.
    z = last.z;
    x -= Math.sign(angle) * z;
  }
  const x1 = nearestTurn(x, last.x);
  const y1 = nearestTurn(angle, last.y);
  const z1 = nearestTurn(z, last.z);
  const x2 = nearestTurn(x + 180, last.x);
  const y2 = nearestTurn(180 - angle, last.y);
  const z2 = nearestTurn(z + 180, last.z);
  const first = Math.abs(x1 - last.x) + Math.abs(y1 - last.y) + Math.abs(z1 - last.z);
  const second = Math.abs(x2 - last.x) + Math.abs(y2 - last.y) + Math.abs(z2 - last.z);
  if (second < first) LiveVector.load(vector, x2, y2, z2);
  else LiveVector.load(vector, x1, y1, z1);
}

/** '#rgb', '#rrggbb' or a colour name to '#rrggbb'. */
export function toHexColor(value) {
  if (typeof value === 'string') {
    const text = value.trim().toLowerCase();
    if (/^#[0-9a-f]{6}$/.test(text)) return text;
    if (/^#[0-9a-f]{3}$/.test(text)) return `#${text[1]}${text[1]}${text[2]}${text[2]}${text[3]}${text[3]}`;
    if (Object.hasOwn(THREE.Color.NAMES, text)) return `#${colorA.setHex(THREE.Color.NAMES[text]).getHexString()}`;
  }
  throw new TypeError(`"${String(value)}" is not a colour. Use '#rrggbb' or a name such as 'red'`);
}

/** One object of the running game. Internal: scripts get record.api. */
class EntityRecord {
  constructor(world, data, template) {
    const { position, rotation, scale } = data.transform;
    const components = data.components;
    this.world = world;
    this.id = data.id;
    this.data = data;
    this.template = template;
    this.parent = null;
    this.children = [];
    this.depth = 0;
    this.alive = true;
    this.doomed = false;
    this.visible = true;
    this.scripts = []; // running scripts, in their order on the object
    this.step = { grounded: false }; // what moveCharacter gives back

    this.position = new LiveVector(this, 'position', 'position', position[0], position[1], position[2]);
    this.rotation = new LiveVector(this, 'rotation', 'rotation', rotation[0], rotation[1], rotation[2]);
    this.scale = new LiveVector(this, 'scale', 'scale', scale[0], scale[1], scale[2]);
    this.velocity = null; // made on first use
    this.quaternion = new THREE.Quaternion().setFromEuler(
      eulerA.set(rotation[0] * DEG2RAD, rotation[1] * DEG2RAD, rotation[2] * DEG2RAD, 'XYZ'),
    );
    this.eulerStale = false; // quaternion came from physics; degrees are worked out when read

    // A block-out alone is a static body: its solid boxes are its only collision.
    this.body = components.rigidbody?.type ?? (components.collider || components.blockout ? 'static' : null);
    this.character = components.rigidbody?.character === true;
    this.hasBody = false;
    this.bodiesBelow = false; // some descendant has a body
    this.scriptMoves = false; // kinematic body placed by a script: physics does not write it back
    this.bodyPosition = this.body ? new THREE.Vector3() : null; // world, as physics last said
    this.bodyQuaternion = this.body ? new THREE.Quaternion() : null;
    this.movedByBody = false;
    this.bodyTurned = false; // the rotation must be worked out again from the body
    this.positionDirty = false; // to physics
    this.rotationDirty = false;
    this.physicsQueued = false;
    this.viewQueued = false;
    this.pendingVelocity = null;

    this.clipNames = null;
    this.pendingClip = null;
    this.audible = Boolean(components.audio);
    this.api = new ScriptEntity(this);
    this.screen = new ScriptScreen(this);
    this.screenChange = null; // { show, asset, draw, paused, youtube }: what scripts asked, until the end of the frame
    this.screenWait = 0; // frames that a new object has waited for its screen
    this.screenTold = false; // the warning that the screen is not shown
  }

  refreshVector(kind, vector) {
    if (kind === 'rotation') {
      if (!this.eulerStale) return;
      this.eulerStale = false;
      loadDegrees(vector, this.quaternion);
    } else if (kind === 'velocity') {
      this.world.readVelocity(this, vector);
    }
  }

  vectorChanged(kind, vector) {
    if (kind === 'velocity') {
      this.world.writeVelocity(this, vector);
      return;
    }
    // Any other write (a script's, or a direct LiveVector write) ends that field's tween; a tween's own write does not.
    if (!this.world.applyingTween && (kind === 'position' || kind === 'rotation' || kind === 'scale')) this.world.dropTween(this, kind);
    if (kind === 'rotation') {
      this.eulerStale = false;
      LiveVector.peek(vector, vectorC);
      this.quaternion.setFromEuler(eulerA.set(vectorC.x * DEG2RAD, vectorC.y * DEG2RAD, vectorC.z * DEG2RAD, 'XYZ'));
    }
    this.world.transformWritten(this, kind);
  }
}

export class World {
  constructor({ scene, sceneView, physics, warn }) {
    this.scene = scene; // the player's own copy
    this.sceneView = sceneView;
    this.physics = physics;
    this.animation = null;
    this.audio = null;
    this.warn = warn;
    this.moods = null; // moods.js sets both, when the scene has moods
    this.mood = null; // id
  this.panels = null; // the panel controller's calls for scripts, set by player.js when a game starts
    this.running = true;
    this.dt = 1 / 60;
    this.onCreated = null; // (record) => void, set by the script runner
    this.onDestroying = null;
    this.send = null; // (record, name, data) and the next one: the script runner sets both
    this.getScript = null; // (record, className) => script object or null
    this.getTime = () => 0; // game.time: the script runner sets it

    this.records = new Map();
    this.live = []; // scene order, spawned objects last
    this.names = new Map();
    this.tags = new Map();
    this.templates = new Map();
    this.tweens = []; // running tweens, one entry per object and field: see tween()
    this.applyingTween = false; // true only while a tween writes its own value
    this.audible = [];
    this.doomed = [];
    this.physicsQueue = [];
    this.viewQueue = [];
    this.withScreen = []; // the data of every object that has a screen, also of those made during play
    this.screenQueue = [];
    this.moved = [];
    this.waitingBodies = []; // hull or trimesh whose model is not loaded yet
    this.maxDepth = 0;
    this.spawnCount = 0;
    this.spawnedLive = 0;
    this.playOptions = { fade: 0.2, loop: undefined, speed: undefined };
    this.stopOptions = { fade: 0 };
    this.sceneLookup = { assets: scene.assets, scripts: scene.scripts, has: (id) => this.records.has(id) };

    // One function for the whole game, so the physics step makes no closures.
    this.takeMoved = (id, position, quaternion) => {
      const record = this.records.get(id);
      // Physics never moves a static body itself: it only reports the place it was given.
      if (!record || record.scriptMoves || record.body === 'static') return;
      record.bodyPosition.set(position.x ?? position[0], position.y ?? position[1], position.z ?? position[2]);
      quaternionA.set(
        quaternion.x ?? quaternion[0], quaternion.y ?? quaternion[1],
        quaternion.z ?? quaternion[2], quaternion.w ?? quaternion[3],
      );
      // A script's own turn comes back too. Then the degrees the script wrote stay as they are.
      if (!sameRotation(quaternionA, record.bodyQuaternion)) {
        record.bodyQuaternion.copy(quaternionA);
        record.bodyTurned = true;
      }
      if (!record.movedByBody) {
        record.movedByBody = true;
        this.moved.push(record);
      }
    };

    this.build();
  }

  // --- building ------------------------------------------------------------

  build() {
    for (const data of this.scene.entities) this.templates.set(data.id, { data, children: [] });
    for (const data of this.scene.entities) {
      if (data.parent !== null) this.templates.get(data.parent)?.children.push(this.templates.get(data.id));
    }
    for (const data of this.scene.entities) this.register(new EntityRecord(this, data, this.templates.get(data.id)));
    // Parents may come later in the list, so link in a second pass.
    for (const record of this.live) this.link(record, this.records.get(record.data.parent) ?? null);
    for (const record of this.live) this.measureDepth(record);
  }

  register(record) {
    this.records.set(record.id, record);
    this.live.push(record);
    if (record.audible) this.audible.push(record);
    if (record.data.components.screen) this.withScreen.push(record.data);
  }

  /** A panel call from a script (game.openPanel, entity.openPanel, ...). */
  panelAction(action, ...args) {
    if (!this.panels) throw new Error(`${action} needs a started game`);
    return this.panels[action](...args);
  }

  link(record, parent) {
    record.parent = parent;
    if (parent) parent.children.push(record);
  }

  measureDepth(record) {
    let depth = 0;
    for (let p = record.parent; p && depth < MAX_DEPTH; p = p.parent) {
      depth += 1;
      if (record.body) p.bodiesBelow = true;
    }
    record.depth = depth;
    if (depth > this.maxDepth) this.maxDepth = depth;
  }

  /** Give every object its physics body. Call after the models are loaded. */
  addBodies() {
    for (const record of this.live) this.addBody(record);
  }

  addBody(record) {
    if (!this.physics || !record.body || record.hasBody) return;
    const shape = record.data.components.collider?.shape;
    if ((shape === 'hull' || shape === 'trimesh') && record.data.components.mesh?.model
      && !this.sceneView.geometryFor(record.id)) {
      if (!this.waitingBodies.includes(record)) this.waitingBodies.push(record);
      return;
    }
    this.worldTransform(record, record.bodyPosition, record.bodyQuaternion, vectorA);
    try {
      this.physics.addBody(record.data, record.bodyPosition, record.bodyQuaternion, vectorA);
    } catch (error) {
      // A collider that cannot be built must not stop the game.
      this.warn(`"${record.data.name}" has no physics: ${errorMessage(error)}`, record);
      record.body = null;
      return;
    }
    record.hasBody = true;
    if (record.pendingVelocity) {
      this.physics.setVelocity(record.id, record.pendingVelocity);
      record.pendingVelocity = null;
    }
  }

  /** A model arrived in the picture: its clips can play and its shape can collide. */
  modelReady(id, object, clips) {
    const record = this.records.get(id);
    if (!record?.alive) return;
    if (this.animation && clips?.length) {
      this.animation.add(id, object, clips, record.data.components.animator ?? null);
      record.clipNames = new Set(clips.map((clip) => clip.name));
      if (record.pendingClip) {
        const { clip, options } = record.pendingClip;
        record.pendingClip = null;
        if (record.clipNames.has(clip)) this.animation.play(id, clip, options);
        else this.warn(this.noClipMessage(record, clip), record);
      }
    } else {
      record.clipNames = new Set();
    }
    const waiting = this.waitingBodies.indexOf(record);
    if (waiting >= 0) {
      this.waitingBodies.splice(waiting, 1);
      this.addBody(record);
    }
  }

  // --- transforms ----------------------------------------------------------

  localMatrix(record, out) {
    return out.compose(LiveVector.peek(record.position, vectorB), record.quaternion, LiveVector.peek(record.scale, vectorC));
  }

  worldMatrix(record, out) {
    this.localMatrix(record, out);
    let depth = 0;
    for (let p = record.parent; p && depth < MAX_DEPTH; p = p.parent, depth++) out.premultiply(this.localMatrix(p, matrixB));
    return out;
  }

  worldTransform(record, position, quaternion, scale) {
    if (!record.parent) {
      LiveVector.peek(record.position, position);
      quaternion.copy(record.quaternion);
      LiveVector.peek(record.scale, scale);
      return;
    }
    this.worldMatrix(record, matrixA).decompose(position, quaternion, scale);
    quaternion.normalize(); // a turned and stretched parent gives another length
  }

  worldPosition(record, out) {
    if (!record.parent) return LiveVector.peek(record.position, out);
    return out.setFromMatrixPosition(this.worldMatrix(record, matrixA));
  }

  /** Work out the local values that put the object at its body's place in the world. */
  localFromBody(record) {
    if (!record.parent) {
      const p = record.bodyPosition;
      LiveVector.load(record.position, p.x, p.y, p.z);
      if (record.bodyTurned) record.quaternion.copy(record.bodyQuaternion);
    } else {
      this.worldMatrix(record.parent, matrixA).invert();
      matrixA.multiply(matrixB.compose(record.bodyPosition, record.bodyQuaternion, ONE));
      matrixA.decompose(vectorA, quaternionA, vectorB);
      LiveVector.load(record.position, vectorA.x, vectorA.y, vectorA.z);
      if (record.bodyTurned) record.quaternion.copy(quaternionA).normalize();
    }
    if (record.bodyTurned) record.eulerStale = true;
    record.bodyTurned = false;
    this.queueView(record);
  }

  queueView(record) {
    if (record.viewQueued) return;
    record.viewQueued = true;
    this.viewQueue.push(record);
  }

  queuePhysics(record, position, rotation) {
    // A game without physics never empties the queue, and it would keep destroyed objects.
    if (!this.physics || !record.body) return;
    if (position) record.positionDirty = true;
    if (rotation) record.rotationDirty = true;
    if (record.body === 'kinematic' && !record.character) record.scriptMoves = true;
    if (record.physicsQueued) return;
    record.physicsQueued = true;
    this.physicsQueue.push(record);
  }

  /** A script changed position, rotation or scale. */
  transformWritten(record, kind) {
    if (!record.alive || !this.running) return;
    this.queueView(record);
    if (kind !== 'scale') this.queuePhysics(record, kind === 'position', kind === 'rotation');
    if (record.bodiesBelow) this.moveBodiesBelow(record, true);
  }

  // Bodies under a moved parent go with it. A dynamic body follows only a script's
  // move; when physics moves the parent, the dynamic child keeps its own place.
  moveBodiesBelow(record, byScript) {
    for (const child of record.children) {
      if (child.hasBody) {
        if (byScript || child.body !== 'dynamic') this.queuePhysics(child, true, true);
        else {
          child.bodyTurned = true; // compared with its parent
          if (!child.movedByBody) this.localFromBody(child);
        }
      }
      if (child.bodiesBelow) this.moveBodiesBelow(child, byScript);
    }
  }

  lookAt(record, target) {
    this.worldTransform(record, vectorA, quaternionB, vectorB);
    this.pointOf(target, vectorB, 'lookAt');
    if (vectorA.distanceToSquared(vectorB) < 1e-12) return;
    // Straight up or down has no sideways direction of its own; use another "up".
    const vertical = Math.abs(vectorA.x - vectorB.x) + Math.abs(vectorA.z - vectorB.z) < 1e-6;
    quaternionB.setFromRotationMatrix(matrixA.lookAt(vectorB, vectorA, vertical ? SIDE : UP));
    if (record.parent) {
      this.worldTransform(record.parent, vectorA, quaternionA, vectorB);
      quaternionB.premultiply(quaternionA.invert());
    }
    record.quaternion.copy(quaternionB);
    record.eulerStale = true;
    this.transformWritten(record, 'rotation');
  }

  /** Metres in the world, from an object to an object or a place. */
  distanceTo(record, other) {
    this.pointOf(other, there, 'distanceTo');
    return this.worldPosition(record, here).distanceTo(there);
  }

  /**
   * Moves an object at most `step` metres toward an object or a place in the world, and stops
   * `stopAt` metres before it. True when it is there. Makes no objects: it runs every frame.
   */
  moveToward(record, goal, step, stopAt) {
    if (!Number.isFinite(step) || !Number.isFinite(stopAt)) throw new TypeError('moveToward needs a number of metres for the step and for the distance to stop at');
    this.pointOf(goal, there, 'moveToward');
    this.worldPosition(record, here);
    const distance = here.distanceTo(there);
    const left = distance - Math.max(0, stopAt);
    if (left <= ARRIVED) return true;
    if (step <= 0) return false;
    here.lerp(there, Math.min(step, left) / distance);
    if (record.parent) {
      this.worldMatrix(record.parent, matrixA);
      // In a group of size 0 no place in the group leads anywhere else in the world.
      if (matrixA.determinant() === 0) return false;
      here.applyMatrix4(matrixA.invert());
    }
    record.position.set(here);
    return left - step <= ARRIVED;
  }

  /** An entity's place in the world, or a point the script gave. */
  pointOf(target, out, what) {
    if (target instanceof ScriptEntity) return this.worldPosition(ScriptEntity.recordOf(target), out);
    return readVector(out, target, undefined, undefined, what);
  }

  // --- the frame -----------------------------------------------------------

  /** Script changes go to physics, before it steps. */
  flushPhysics() {
    const queue = this.physicsQueue;
    if (queue.length === 0) return;
    for (let i = 0; i < queue.length; i++) {
      const record = queue[i];
      record.physicsQueued = false;
      if (record.alive && record.hasBody) {
        this.worldTransform(record, vectorA, quaternionA, vectorB);
        const position = record.positionDirty ? vectorA : null;
        const quaternion = record.rotationDirty ? quaternionA : null;
        if (position) record.bodyPosition.copy(position);
        if (quaternion) record.bodyQuaternion.copy(quaternion);
        if (record.scriptMoves) this.physics.setKinematicTarget(record.id, position, quaternion);
        else this.physics.setTransform(record.id, position, quaternion);
      }
      record.positionDirty = false;
      record.rotationDirty = false;
    }
    queue.length = 0;
  }

  /** Physics results come back into the objects, parents before children. */
  readPhysics() {
    this.physics.forEachMoved(this.takeMoved);
    const moved = this.moved;
    if (moved.length === 0) return;
    for (let depth = 0; depth <= this.maxDepth; depth++) {
      for (let i = 0; i < moved.length; i++) {
        const record = moved[i];
        if (record.depth !== depth || !record.alive) continue;
        this.localFromBody(record);
        if (record.bodiesBelow) this.moveBodiesBelow(record, false);
      }
    }
    for (let i = 0; i < moved.length; i++) moved[i].movedByBody = false;
    moved.length = 0;
  }

  flushView() {
    const queue = this.viewQueue;
    for (let i = 0; i < queue.length; i++) {
      const record = queue[i];
      record.viewQueued = false;
      if (!record.alive) continue;
      this.sceneView.setLocalTransform(
        record.id,
        LiveVector.peek(record.position, vectorA),
        record.quaternion,
        LiveVector.peek(record.scale, vectorB),
      );
    }
    queue.length = 0;
    if (this.screenQueue.length > 0) this.flushScreens();
  }

  updateSounds() {
    for (let i = 0; i < this.audible.length; i++) {
      const record = this.audible[i];
      this.audio.setSourcePosition(record.id, this.worldPosition(record, vectorA));
    }
  }

  // --- finding, making, removing -------------------------------------------

  find(key) {
    const byId = this.records.get(key);
    if (byId) return byId.api;
    let found = this.names.get(key);
    if (found === undefined) {
      found = this.live.find((record) => record.data.name === key) ?? null;
      this.names.set(key, found);
    }
    return found ? found.api : null;
  }

  findByTag(tag) {
    let list = this.tags.get(tag);
    if (!list) {
      list = this.live.filter((record) => record.data.tags.includes(tag)).map((record) => record.api);
      this.tags.set(tag, list);
    }
    return list;
  }

  forgetLookups() {
    this.names.clear();
    this.tags.clear(); // lists already handed out stay as they are
  }

  spawn(what, options = {}) {
    if (options === null || typeof options !== 'object') throw new TypeError('spawn options must look like { position: [0, 1, 0] }');
    if (this.spawnedLive >= MAX_SPAWNED) throw new Error(`Too many spawned objects (${MAX_SPAWNED}). Destroy some first`);
    let template;
    let changes = options;
    if (what instanceof ScriptEntity) template = ScriptEntity.recordOf(what).template;
    else if (typeof what === 'string') {
      template = this.templates.get(what);
      if (!template) for (const t of this.templates.values()) if (t.data.name === what) { template = t; break; }
      if (!template) throw new Error(`There is no object called "${what}" to copy`);
    } else if (what !== null && typeof what === 'object') {
      template = this.templateFrom(what);
      changes = { ...what, ...options };
    } else throw new TypeError('spawn needs the name of an object, or a description like { primitive: \'cube\' }');

    let parent = this.records.get(template.data.parent) ?? null;
    if (changes.parent !== undefined) parent = this.parentFrom(changes.parent);
    const root = this.instantiate(template, parent, changes);
    this.forgetLookups();
    return root.api;
  }

  parentFrom(value) {
    if (value === null) return null;
    const record = value instanceof ScriptEntity ? ScriptEntity.recordOf(value) : this.records.get(value);
    if (!record?.alive) throw new Error('spawn: parent must be an object that is in the game');
    return record;
  }

  templateFrom(what) {
    const components = { ...what.components };
    if (what.primitive !== undefined) components.mesh = { primitive: what.primitive, ...components.mesh };
    else if (what.model !== undefined) components.mesh = { model: what.model, ...components.mesh };
    const data = { id: 'spawned', name: what.name ?? 'Spawned', tags: what.tags ?? [], parent: null, components };
    this.check('spawn', data);
    return { data: normalizeEntity(data), children: [] };
  }

  /** Throws the first thing that the scene format refuses in an object. */
  check(what, data) {
    const [problem] = validateEntityInScene(this.sceneLookup, data);
    if (problem) throw new Error(`${what}: ${problem.path.replace('components.audio.effects.', '')} ${problem.message}`);
  }

  instantiate(template, parent, changes) {
    const source = template.data;
    let id;
    do id = `spawn_${++this.spawnCount}`; while (this.records.has(id));
    const { position, rotation, scale } = source.transform;
    const list = (value, fallback, what) => {
      if (value === undefined) return [...fallback];
      const v = readVector(vectorA, value, undefined, undefined, `spawn: ${what}`);
      return [v.x, v.y, v.z];
    };
    let components = source.components;
    if (changes?.color !== undefined && components.mesh) {
      const color = toHexColor(changes.color);
      const material = components.material ?? normalizeEntity({ components: { material: {} } }).components.material;
      components = { ...components, material: { ...material, color } };
    }
    const data = {
      id,
      name: changes?.name !== undefined ? String(changes.name) : source.name,
      tags: Array.isArray(changes?.tags) ? changes.tags.map(String) : [...source.tags],
      parent: parent ? parent.id : null,
      transform: {
        position: list(changes?.position, position, 'position'),
        rotation: list(changes?.rotation, rotation, 'rotation'),
        scale: list(changes?.scale, scale, 'scale'),
      },
      components,
    };
    // Spawning a copy of this one later copies what it is now called and coloured.
    const record = new EntityRecord(this, data, { data, children: template.children });
    this.register(record);
    this.link(record, parent);
    this.measureDepth(record);
    this.spawnedLive += 1;
    this.sceneView.upsertEntity(data);
    this.addBody(record);
    if (this.audio && record.audible) this.audio.addEntity?.(data, this.worldPosition(record, vectorA));
    this.onCreated?.(record);
    for (const child of template.children) this.instantiate(child, record, null);
    return record;
  }

  /** Marks an object; it goes at the end of the current step. */
  destroy(record) {
    if (!this.running || record.doomed) return;
    record.doomed = true;
    this.cancelTweensOf(record);
    this.doomed.push(record);
  }

  flushDestroyed() {
    const doomed = this.doomed;
    if (doomed.length === 0) return;
    // onDestroy may destroy more: the list can grow while we walk it.
    for (let i = 0; i < doomed.length; i++) if (doomed[i].alive) this.remove(doomed[i]);
    doomed.length = 0;
    this.live = this.live.filter((record) => record.alive);
    this.audible = this.audible.filter((record) => record.alive);
    this.withScreen = this.withScreen.filter(({ id }) => this.records.has(id));
    this.waitingBodies = this.waitingBodies.filter((record) => record.alive);
    this.forgetLookups();
  }

  remove(record) {
    record.doomed = true;
    this.cancelTweensOf(record);
    this.onDestroying?.(record);
    while (record.children.length > 0) this.remove(record.children[record.children.length - 1]);
    const { id } = record;
    record.alive = false;
    const siblings = record.parent?.children;
    if (siblings) siblings.splice(siblings.indexOf(record), 1);
    if (record.hasBody) this.physics.removeBody(id);
    if (record.clipNames?.size) this.animation?.remove(id);
    if (record.audible && this.audio) {
      if (this.audio.removeEntity) this.audio.removeEntity(id, { letFinish: true });
      else this.audio.stop(id);
    }
    this.sceneView.removeEntity(id);
    this.records.delete(id);
    if (isSpawned(id)) this.spawnedLive -= 1;
  }

  // --- what entity methods do ----------------------------------------------

  usable(record) {
    return this.running && record.alive;
  }

  // --- tweens: a change over time, paused with the game (see tween.js, docs/design/tween.md) ---

  /**
   * Starts a change: { position?, rotation?, scale?, color? } go to these goals over options.seconds.
   * Returns { done, cancel, frames }: `done` is a promise of true at the goal, false when stopped or cancelled.
   */
  tween(record, fields, options) {
    const { goals, seconds, delay, ease } = this.checkTween(fields, options);
    let resolve;
    const done = new Promise((done) => { resolve = done; });
    const group = { left: 0, ok: true, resolve, items: [] };
    // frames() is for a generator that waits: it gives 0 ("next frame") until the change is over.
    const handle = { done, cancel: () => this.cancelGroup(group), *frames() { do yield 0; while (group.left > 0); } };
    if (!this.usable(record)) {
      resolve(false);
      return handle;
    }
    for (const [field, goal] of goals) {
      this.dropTween(record, field); // a newer tween on the same field takes over from the value now
      if (seconds === 0 && delay === 0) {
        this.applyTween(record, field, goal);
        continue;
      }
      const item = {
        record, field, from: this.tweenStart(record, field), to: goal, seconds, delay, ease: EASES[ease], elapsed: 0, group, dead: false,
      };
      group.items.push(item);
      group.left += 1;
      this.tweens.push(item);
    }
    if (group.left === 0) resolve(true);
    return handle;
  }

  /** Checks a tween request. Throws a TypeError with a plain message before anything changes. */
  checkTween(fields, options) {
    if (fields === null || typeof fields !== 'object' || Array.isArray(fields)) {
      throw new TypeError('tween needs an object, such as { position: [2, 0, 0] }');
    }
    const goals = [];
    for (const field of Object.keys(fields)) {
      if (!TWEEN_FIELDS.includes(field)) throw new TypeError(`tween does not know "${field}": use position, rotation, scale, color or opacity`);
      const value = fields[field];
      if (field === 'color') goals.push([field, toHexColor(value)]);
      else if (field === 'opacity') {
        if (!Number.isFinite(value) || value < 0 || value > 1) throw new TypeError('opacity must be a number from 0 to 1, such as 0.5');
        goals.push([field, value]);
      }
      else if (!Array.isArray(value) || value.length !== 3 || !value.every(Number.isFinite)) {
        throw new TypeError(`${field} must be three numbers, such as [1, 0, 0]`);
      } else goals.push([field, [value[0], value[1], value[2]]]);
    }
    const given = options ?? {};
    if (typeof given !== 'object' || Array.isArray(given)) throw new TypeError('tween options must be an object, such as { seconds: 1 }');
    for (const key of Object.keys(given)) {
      if (!['seconds', 'delay', 'ease'].includes(key)) throw new TypeError(`tween does not know the option "${key}": use seconds, delay or ease`);
    }
    const seconds = given.seconds ?? 1;
    const delay = given.delay ?? 0;
    for (const [name, value] of [['seconds', seconds], ['delay', delay]]) {
      if (!Number.isFinite(value) || value < 0) throw new TypeError(`tween "${name}" must be 0 or more, such as 0.5`);
    }
    const ease = given.ease ?? 'in out';
    if (!Object.hasOwn(EASES, ease)) throw new TypeError(`tween "ease" must be one of ${Object.keys(EASES).map((name) => `'${name}'`).join(', ')}`);
    return { goals, seconds, delay, ease };
  }

  /** Where a field is now, before a tween moves it. */
  tweenStart(record, field) {
    if (field === 'color') return toHexColor(record.colourNow ?? record.data.components.material?.color ?? '#ffffff');
    if (field === 'opacity') return record.opacityNow ?? record.data.components.material?.opacity ?? 1;
    const vector = field === 'position' ? record.position : field === 'rotation' ? record.rotation : record.scale;
    return [vector.x, vector.y, vector.z];
  }

  /** Writes a value through the same paths a script's own write uses. */
  applyTween(record, field, value) {
    this.applyingTween = true;
    try {
      if (field === 'color') this.setColor(record, value);
      else if (field === 'opacity') this.setOpacity(record, value);
      else if (field === 'position') record.position.set(value[0], value[1], value[2]);
      else if (field === 'rotation') record.rotation.set(value[0], value[1], value[2]);
      else record.scale.set(value[0], value[1], value[2]);
    } finally {
      this.applyingTween = false;
    }
  }

  /** Moves every running tween one frame. Called by the player before scripts run; Pause runs no frame. */
  updateTweens(dt) {
    const list = this.tweens;
    if (list.length === 0) return;
    let kept = 0;
    for (let i = 0; i < list.length; i++) {
      const tween = list[i];
      if (tween.dead) continue;
      if (!this.usable(tween.record)) {
        this.endTween(tween, false);
        continue;
      }
      tween.elapsed += dt;
      const progress = progressAt(tween.elapsed, tween.delay, tween.seconds);
      if (progress >= 1) {
        this.applyTween(tween.record, tween.field, tween.to); // the exact goal, last
        this.endTween(tween, true);
        continue;
      }
      if (progress > 0) {
        const k = tween.ease(progress);
        const value = tween.field === 'color'
          ? lerpColour(tween.from, tween.to, k)
          : tween.field === 'opacity'
            ? lerpNumber(tween.from, tween.to, k)
            : lerpVector(tween.from, tween.to, k);
        this.applyTween(tween.record, tween.field, value);
      }
      list[kept++] = tween;
    }
    list.length = kept;
  }

  /** A tween ends: it reached its goal (ok) or was cancelled. Its handle resolves once every field is done. */
  endTween(tween, ok) {
    if (tween.dead) return;
    tween.dead = true;
    const { group } = tween;
    if (!ok) group.ok = false;
    group.left -= 1;
    if (group.left === 0) group.resolve(group.ok);
  }

  cancelGroup(group) {
    for (const item of group.items) this.endTween(item, false);
  }

  /** A script wrote this field itself, so its own tween for it stops. */
  dropTween(record, field) {
    if (this.tweens.length === 0) return;
    for (const tween of this.tweens) {
      if (tween.record === record && tween.field === field) this.endTween(tween, false);
    }
  }

  cancelTweensOf(record) {
    if (this.tweens.length === 0) return;
    for (const tween of this.tweens) {
      if (tween.record === record) this.endTween(tween, false);
    }
  }

  /** Stop and scene change: every open tween ends where it is, and its handle says so. */
  cancelTweens() {
    for (const tween of this.tweens) this.endTween(tween, false);
    this.tweens.length = 0;
  }

  needBody(record, what) {
    if (record.body !== 'dynamic') {
      throw new Error(`"${record.data.name}" needs a dynamic rigidbody for ${what}`);
    }
    return this.physics !== null && record.hasBody;
  }

  readVelocity(record, vector) {
    if (!this.usable(record) || !record.hasBody || !this.physics) return;
    const v = this.physics.getVelocity(record.id, vectorA) ?? vectorA;
    LiveVector.load(vector, v.x, v.y, v.z);
  }

  writeVelocity(record, vector) {
    if (!this.usable(record)) return;
    if (record.hasBody && this.physics) this.physics.setVelocity(record.id, LiveVector.peek(vector, vectorA));
    else record.pendingVelocity = LiveVector.peek(vector, new THREE.Vector3());
  }

  velocityOf(record) {
    this.needBody(record, 'velocity');
    record.velocity ??= new LiveVector(record, 'velocity', 'velocity');
    return record.velocity;
  }

  push(record, method, x, y, z) {
    if (!this.usable(record)) return;
    const ready = this.needBody(record, method);
    readVector(vectorA, x, y, z, method);
    if (ready) this.physics[method](record.id, vectorA);
  }

  moveCharacter(record, x, y, z) {
    if (record.body !== 'kinematic') throw new Error(`"${record.data.name}" needs a kinematic rigidbody with Character on for moveCharacter`);
    readVector(vectorA, x, y, z, 'moveCharacter');
    const { step } = record;
    step.grounded = false;
    if (!this.usable(record) || !this.physics || !record.hasBody) return step;
    // A new place set by the script comes first, then the step.
    if (record.physicsQueued) this.flushPhysics();
    record.scriptMoves = false;
    readVector(vectorA, x, y, z, 'moveCharacter');
    step.grounded = this.physics.moveCharacter(record.id, vectorA, this.dt).grounded;
    return step;
  }

  noClipMessage(record, clip) {
    const names = [...record.clipNames];
    return names.length > 0
      ? `"${record.data.name}" has no animation called "${clip}". It has: ${names.join(', ')}`
      : `"${record.data.name}" has no animations`;
  }

  playAnimation(record, clip, options) {
    if (!this.usable(record)) return;
    const o = this.playOptions;
    o.fade = options?.fade ?? 0.2;
    o.loop = options?.loop === true ? 'repeat' : options?.loop === false ? 'once' : options?.loop;
    o.speed = options?.speed;
    if (record.clipNames === null) {
      if (!record.data.components.mesh?.model) throw new Error(`"${record.data.name}" has no animations`);
      record.pendingClip = { clip, options: { ...o } }; // the model is still loading
      return;
    }
    if (clip !== undefined && !record.clipNames.has(clip)) throw new Error(this.noClipMessage(record, clip));
    this.animation?.play(record.id, clip, o);
  }

  stopAnimation(record, options) {
    record.pendingClip = null;
    if (!this.usable(record) || !record.clipNames?.size) return;
    this.stopOptions.fade = options?.fade ?? 0;
    this.animation?.stop(record.id, this.stopOptions);
  }

  isPlaying(record, clip) {
    return this.usable(record) && Boolean(record.clipNames?.size && this.animation?.isPlaying(record.id, clip));
  }

  /** The options with the name of the sound in them, once that sound can be used; else nothing. */
  soundCall(record, sound, options) {
    if (!this.usable(record)) return;
    if (sound !== undefined && sound !== null && typeof sound === 'object') {
      options = sound;
      sound = options.sound;
    }
    if (sound && !Object.hasOwn(this.scene.assets.audio, sound)) throw new Error(`The scene has no sound called "${sound}"`);
    sound ||= record.data.components.audio?.sound;
    if (!sound) throw new Error(`"${record.data.name}" has no sound of its own. Name one: playSound('coin')`);
    if (!this.audio) return;
    if (!record.audible) {
      record.audible = true;
      this.audible.push(record);
      if (record.id.startsWith('spawn_')) this.audio.addEntity?.(record.data, this.worldPosition(record, vectorA));
    }
    // The first sound of a frame must already come from the right place.
    this.audio.setSourcePosition(record.id, this.worldPosition(record, vectorA));
    return { ...options, sound };
  }

  playSound(record, sound, options) {
    const call = this.soundCall(record, sound, options);
    if (call) this.audio.play(record.id, call);
  }

  setSoundEffect(record, sound, options) {
    const call = this.soundCall(record, sound, options);
    if (!call) return;
    const { sound: name, ...given } = call;
    // null turns an effect off; the scene format has no such value.
    const effects = Object.fromEntries(Object.entries(given).filter(([, value]) => value !== null));
    this.check('setSoundEffect', { id: record.id, components: { audio: { effects } } });
    this.audio.setEffects(record.id, name, given);
  }

  setAudioRays(on) {
    if (this.running) this.audio?.setRays(Boolean(on));
  }

  stopSound(record, sound) {
    if (!this.running || !this.audio) return;
    if (sound) this.audio.stop(record.id, { sound });
    else this.audio.stop(record.id);
  }

  effect(record, action) {
    if (!this.usable(record)) return;
    if (!record.data.components.particles) throw new Error(`"${record.data.name}" has no visual effect. Add one in Details first`);
    this.sceneView.effects?.act(record.id, action);
  }

  setVisible(record, value) {
    const visible = Boolean(value);
    if (!this.usable(record) || visible === record.visible) return;
    record.visible = visible;
    this.sceneView.setVisible(record.id, visible);
  }

  setColor(record, value) {
    const color = toHexColor(value);
    if (!this.usable(record)) return;
    record.colourNow = color;
    this.moods?.paint(record.id, color);
    this.sceneView.setColor(record.id, color);
  }

  /** Opacity 0 to 1 for a tween's step. The view changes the entity's own material in place, so a fade makes no new material each step. */
  setOpacity(record, value) {
    if (!this.usable(record)) return;
    record.opacityNow = value;
    this.sceneView.setOpacity(record.id, value);
  }

  /** The user changed a field during Play (see user-edits.js): the running object takes the new value. */
  setUserValue(id, field, value) {
    const record = this.records.get(id);
    if (!record || !record.alive) return;
    if (field === 'transform.position') record.position.set(value[0], value[1], value[2]);
    else if (field === 'transform.rotation') record.rotation.set(value[0], value[1], value[2]);
    else if (field === 'transform.scale') record.scale.set(value[0], value[1], value[2]);
    else if (field === 'components.material.color') this.setColor(record, value);
  }

  /** What the height is now: the script's change if it made one, else the scene's own setting. */
  readHeight(record) {
    const own = record.height ?? {};
    const material = record.data.components.material ?? {};
    return {
      mode: own.mode ?? material.heightMode ?? 'parallax',
      strength: own.strength ?? material.heightStrength ?? 1,
      map: own.map !== undefined ? own.map : (material.heightMap ?? null),
    };
  }

  /** A script changes some of the height of an object until Stop. Each value is checked first. */
  setHeight(record, settings) {
    if (settings === null || typeof settings !== 'object' || Array.isArray(settings)) {
      throw new TypeError('setHeight needs an object, such as { mode: \'displacement\', strength: 2 }');
    }
    const change = {};
    for (const key of Object.keys(settings)) {
      if (!['mode', 'strength', 'map'].includes(key)) throw new TypeError(`setHeight does not know "${key}": use mode, strength or map`);
    }
    if (settings.mode !== undefined) {
      if (!HEIGHT_MODES.includes(settings.mode)) throw new TypeError(`Height mode must be 'parallax' or 'displacement', got ${JSON.stringify(settings.mode)}`);
      change.mode = settings.mode;
    }
    if (settings.strength !== undefined) {
      const strength = settings.strength;
      if (typeof strength !== 'number' || !Number.isFinite(strength) || strength < 0 || strength > 4) {
        throw new TypeError(`Height strength must be a number from 0 to 4, got ${JSON.stringify(strength)}`);
      }
      change.strength = strength;
    }
    if (settings.map !== undefined) {
      if (settings.map !== null && !(typeof settings.map === 'string' && Object.hasOwn(this.scene.assets.textures, settings.map))) {
        throw new Error(`The scene has no texture called "${settings.map}"`);
      }
      change.map = settings.map;
    }
    if (!this.usable(record)) return;
    record.height = { ...record.height, ...change };
    this.sceneView.setHeight?.(record.id, this.readHeight(record));
  }

  /** The script interface of an object's screen, or null when the screens look part is not running. */
  screenOf(record) {
    return this.sceneView.objectForEntity?.(record.id)?.userData?.screen ?? null;
  }

  /** What a script reads: the change that still waits, else the screen itself, else the scene. */
  readScreen(record, name) {
    const waiting = record.screenChange?.[name];
    if (waiting !== undefined) return waiting;
    return (this.screenOf(record) ?? record.data.components.screen)?.[name] ?? (name === 'show' ? 'off' : name === 'paused' ? false : null);
  }

  setScreen(record, name, value) {
    if (name === 'show' && !SCREEN_SHOWS.includes(value)) {
      throw new TypeError(`screen.show must be one of: ${SCREEN_SHOWS.join(', ')}`);
    }
    if (name === 'asset' && value !== null && (typeof value !== 'string' || value === '')) {
      throw new TypeError('screen.asset must be the name of an asset, or null');
    }
    if (name === 'youtube' && value !== null && (typeof value !== 'string' || value === '')) {
      throw new TypeError("screen.youtube must be a YouTube video's address, or null");
    }
    this.changeScreen(record, name, value);
  }

  drawOnScreen(record, fn) {
    if (fn !== null && typeof fn !== 'function') throw new TypeError('screen.draw needs a function, like (ctx, time) => { ... }');
    this.changeScreen(record, 'draw', fn);
  }

  /** Changes wait for the end of the frame, so `show` and `asset` arrive together in any order. */
  changeScreen(record, name, value) {
    if (!this.usable(record)) return;
    if (!record.data.components.screen) {
      throw new Error(`"${record.data.name}" has no screen. Give it a screen component first`);
    }
    if (!record.screenChange) {
      record.screenChange = {};
      this.screenQueue.push(record);
    }
    record.screenChange[name] = value;
  }

  flushScreens() {
    for (const record of this.screenQueue.splice(0)) {
      if (!record.alive) continue;
      const api = this.screenOf(record);
      if (!api && isSpawned(record.id) && ++record.screenWait < SCREEN_WAIT) {
        this.screenQueue.push(record); // the screens part looks for new objects a few times a second
        continue;
      }
      const change = record.screenChange;
      record.screenChange = null;
      if (api) {
        this.applyScreen(api, change);
      } else if (!record.screenTold) {
        record.screenTold = true;
        this.warn(`The screen on "${record.data.name}" is not shown, so nothing happened`);
      }
    }
  }

  applyScreen(api, { show = api.show, asset = api.asset, draw, paused, youtube }) {
    // On the game's clock, so that a drawing stands still during Pause.
    if (draw !== undefined) api.draw(draw && ((ctx) => draw(ctx, this.getTime())));
    // Off in between: a screen must not look for a video with the name of its last picture.
    if (show !== api.show && asset !== api.asset) api.show = 'off';
    if (asset !== api.asset) api.asset = asset;
    if (show !== api.show) api.show = show;
    if (youtube !== undefined) api.youtube = youtube;
    if (paused !== undefined) api.paused = paused; // last: a new picture starts playing
  }

  /** The scene for the screens part: the same one, with the objects made during play. */
  screenScene() {
    const world = this;
    return {
      get entities() { return world.withScreen; },
      get settings() { return world.scene.settings; },
      get assets() { return world.scene.assets; },
    };
  }

  setMood(id) {
    const mood = id === null ? null : String(id);
    if (mood !== null && !Object.hasOwn(this.scene.moods ?? {}, mood)) throw new Error(`The scene has no mood called "${mood}"`);
    if (this.running) this.moods?.set(mood);
  }
}
