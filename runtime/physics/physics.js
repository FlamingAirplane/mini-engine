// Physics for play mode and for the command line. Engine-neutral: Rapier stays in rapier-adapter.js.
//
//   const physics = await createPhysics({ gravity: [0, -9.81, 0], geometryFor });
//   physics.addBody(entity, worldPosition, worldQuaternion, worldScale);
//   each frame: physics.step(dt); physics.drainEvents(onEvent); physics.forEachMoved(onMoved);
//   physics.dispose();
//
// Vectors go in as {x,y,z} or [x,y,z], quaternions as {x,y,z,w} or [x,y,z,w], all in world space.
// Vectors handed to callbacks are reused objects: copy them, never keep them.
// Methods that act on one body return false, and do nothing, when the id has no body, the body type
// does not fit, or a value is not a finite number. More in docs/PHYSICS_CHOICE.md.

import { RapierWorld, loadRapier, STATIC, DYNAMIC, KINEMATIC } from './rapier-adapter.js';
import { PhysicsError, resolveShape } from './shapes.js';
import { readVec, readQuat, writeVec, writeQuat } from './math.js';
import { buildBlockOut, BlockOutError } from '../../core/block-out.js';

export { PhysicsError } from './shapes.js';

const TYPES = { static: STATIC, dynamic: DYNAMIC, kinematic: KINEMATIC };
const START = 0;
const END = 1;
const ENTER = 2;
const EXIT = 3;
const EVENT_NAMES = ['collisionstart', 'collisionend', 'triggerenter', 'triggerexit'];
const ALL_LAYERS = 0xffff;
const DEFAULT_GRAVITY = [0, -9.81, 0];

// Offsets into record.pose
const PREV = 0;
const CURR = 7;
const TARGET = 14;

function bodySpec(rigidbody) {
  const r = rigidbody ?? {};
  return {
    mass: r.mass ?? 1,
    friction: r.friction ?? 0.5,
    restitution: r.restitution ?? 0,
    linearDamping: r.linearDamping ?? 0,
    angularDamping: r.angularDamping ?? 0,
    gravityScale: r.gravityScale ?? 1,
    layer: r.layer ?? 0,
    mask: r.mask ?? ALL_LAYERS,
  };
}

// A body record with every field the physics and the adapter read. Used for the entity's own body and for each block-out box.
function newRecord(id, { type, trigger, character, spec, height, pose }) {
  const layerBit = 1 << spec.layer;
  return {
    id,
    type,
    trigger,
    character,
    layerBit,
    mask: spec.mask,
    groups: ((layerBit << 16) | spec.mask) >>> 0,
    height,
    body: null,
    collider: null,
    controller: null,
    pose,
    stamp: -1, // step in which it last moved
    removed: false,
    inMoved: false,
    inPushed: false,
    hasTarget: false,
    aimed: false, // the target includes a position, not only a rotation
    isDriven: false,
    calls: 0, // moveCharacter calls since the last step
    onGround: false, // grounded when this frame began
    calmController: null,
    platform: null, // the kinematic body a character stands on
    isRider: false,
    squeezed: false, // may overlap a door or lift
    stuck: false, // a static body kept that door or lift from taking it along
    lags: false, // carried by a body that is drawn between two steps, so this one is too
    lag: new Float64Array(3), // how far the platform took it in the last step
    ahead: false, // last drawn with a move of its platform that is still to be stepped
    force: new Float64Array(3),
    impulse: new Float64Array(3),
    velocity: new Float64Array(3),
    wanted: new Float64Array(3),
    result: { grounded: false, position: { x: pose[CURR], y: pose[CURR + 1], z: pose[CURR + 2] } },
  };
}

// The solid boxes of an entity's block-out, each as { pose, shape } in world space. Boxes come from
// buildBlockOut (the one shared list, repeats included). Their centres and sizes are in the entity's
// frame, so the entity's scale and transform apply here, once. A non-uniform scale on a turned copy
// only approximates the wall, since a box cannot shear.
function blockOutBodies(entity, blockout, pose, scale) {
  let boxes;
  try {
    boxes = buildBlockOut(blockout).boxes;
  } catch (error) {
    if (error instanceof BlockOutError) throw new PhysicsError('BAD_BLOCKOUT', `The block-out on "${entity.id}" is refused: ${error.message}`, { entityId: entity.id });
    throw error;
  }
  const q = [pose[CURR + 3], pose[CURR + 4], pose[CURR + 5], pose[CURR + 6]];
  return boxes.map((box) => {
    const [x, y, z] = rotateByQuat(q, box.centre[0] * scale[0], box.centre[1] * scale[1], box.centre[2] * scale[2]);
    const turn = quatMul(q, [0, Math.sin(box.angle / 2), 0, Math.cos(box.angle / 2)]);
    const boxPose = new Float64Array(21);
    writeVec(boxPose.subarray(CURR, CURR + 3), pose[CURR] + x, pose[CURR + 1] + y, pose[CURR + 2] + z);
    writeQuat(boxPose.subarray(CURR + 3, CURR + 7), turn[0], turn[1], turn[2], turn[3]);
    boxPose.copyWithin(PREV, CURR, CURR + 7);
    boxPose.copyWithin(TARGET, CURR, CURR + 7);
    const shape = resolveShape({ id: entity.id, components: { collider: { shape: 'box', size: box.size } } }, scale, null);
    return { pose: boxPose, shape };
  });
}

// Rotates the vector (x, y, z) by the unit quaternion q = [x, y, z, w].
function rotateByQuat([qx, qy, qz, qw], x, y, z) {
  // t = 2 * (q.xyz x v); v' = v + w * t + q.xyz x t
  const tx = 2 * (qy * z - qz * y); const ty = 2 * (qz * x - qx * z); const tz = 2 * (qx * y - qy * x);
  return [
    x + qw * tx + (qy * tz - qz * ty),
    y + qw * ty + (qz * tx - qx * tz),
    z + qw * tz + (qx * ty - qy * tx),
  ];
}

// Hamilton product a * b of two quaternions [x, y, z, w].
function quatMul(a, b) {
  const [ax, ay, az, aw] = a; const [bx, by, bz, bw] = b;
  return [
    aw * bx + ax * bw + ay * bz - az * by,
    aw * by - ax * bz + ay * bw + az * bx,
    aw * bz + ax * by - ay * bx + az * bw,
    aw * bw - ax * bx - ay * by - az * bz,
  ];
}

function shapeHeight(shape) {
  switch (shape.kind) {
    case 'box': return shape.y * 2;
    case 'sphere': return shape.radius * 2;
    case 'capsule': return (shape.halfHeight + shape.radius) * 2;
    case 'cylinder': return shape.halfHeight * 2;
    default: {
      const points = shape.points ?? shape.positions;
      let lo = Infinity;
      let hi = -Infinity;
      for (let i = 1; i < points.length; i += 3) { lo = Math.min(lo, points[i]); hi = Math.max(hi, points[i]); }
      return hi - lo;
    }
  }
}

class Physics {
  constructor({ gravity, timestep, maxSteps, geometryFor }) {
    this.timestep = timestep;
    this.maxSteps = maxSteps;
    this.geometryFor = geometryFor ?? null;
    this.adapter = new RapierWorld(gravity, timestep);
    this.records = new Map();
    this.blocks = new Map(); // entity id -> records of its block-out boxes (fixed, no pose changes)
    this.disposed = false;
    this.accumulator = 0;
    this.alpha = 0;
    this.stepCount = 0;
    this.stale = false; // bodies changed since the solver last looked

    this.moved = []; // records to report in forEachMoved
    this.pushed = []; // records with a force waiting
    this.targeted = []; // kinematic records with a target waiting
    this.driven = []; // kinematic records moving at a set velocity
    this.riders = []; // characters that stand on a kinematic body

    // Events wait here as parallel lists that are reused, not rebuilt.
    this.eventCount = 0;
    this.eventKinds = [];
    this.eventA = [];
    this.eventB = [];
    this.event = { type: '', a: '', b: '' };

    this.v = new Float64Array(3);
    this.d = new Float64Array(3);
    this.q = new Float64Array(4);
    this.next = new Float64Array(7);
    this.level = new Float64Array(3);
    this.offset = new Float64Array(3);
    this.carry = new Float64Array(3);
    this.outPosition = { x: 0, y: 0, z: 0 };
    this.outQuaternion = { x: 0, y: 0, z: 0, w: 1 };

    this.adapter.onEvent = (a, b, started) => this.queueEvent(a, b, started);
    this.adapter.onActive = (record) => this.recordMotion(record);
  }

  // ---- bodies ----

  /**
   * Adds the entity's body. True when it got one, false when it has no rigidbody and no collider.
   * Adding an id again replaces its body. Throws a PhysicsError with code NO_GEOMETRY when a hull
   * or trimesh collider needs a model that is not loaded yet; try again once it is.
   */
  addBody(entity, worldPosition, worldQuaternion, worldScale) {
    if (this.disposed) return false;
    const collider = entity.components?.collider ?? null;
    const rigidbody = entity.components?.rigidbody ?? null;
    const blockout = entity.components?.blockout ?? null;
    if (!collider && !rigidbody && !blockout) return false;

    const pose = new Float64Array(21);
    const scale = [1, 1, 1];
    if (!readVec(worldPosition, pose, CURR) || !readQuat(worldQuaternion ?? [0, 0, 0, 1], pose, CURR + 3) || (worldScale && !readVec(worldScale, scale))) {
      throw new PhysicsError('BAD_TRANSFORM', `The position, rotation or scale of "${entity.id}" is not a finite number.`, { entityId: entity.id });
    }
    pose.copyWithin(PREV, CURR, CURR + 7);
    pose.copyWithin(TARGET, CURR, CURR + 7);

    // Built before anything is removed, so a refused block-out leaves the old bodies in place.
    const blocks = blockout ? blockOutBodies(entity, blockout, pose, scale) : [];
    if (!collider && !rigidbody) {
      this.removeBody(entity.id);
      this.addBlocks(entity.id, blocks);
      this.stale = true;
      return true;
    }

    const type = rigidbody ? TYPES[rigidbody.type] : STATIC;
    if (type === undefined) throw new PhysicsError('BAD_BODY', `Unknown rigidbody type "${rigidbody.type}" on "${entity.id}".`, { entityId: entity.id });
    if (collider?.shape === 'trimesh' && type !== STATIC) {
      throw new PhysicsError('BAD_SHAPE', `The trimesh collider on "${entity.id}" only works on a static body. Use hull for a body that moves.`, { entityId: entity.id });
    }
    const shape = collider ? resolveShape(entity, scale, this.geometryFor) : null;
    const spec = bodySpec(rigidbody);
    const record = newRecord(entity.id, {
      type,
      trigger: collider?.isTrigger === true,
      character: type === KINEMATIC && rigidbody.character === true,
      spec,
      height: shape ? shapeHeight(shape) : 0,
      pose,
    });
    this.removeBody(entity.id);
    this.adapter.add(record, pose.subarray(CURR, CURR + 7), spec, shape);
    this.records.set(entity.id, record);
    this.addBlocks(entity.id, blocks);
    this.stale = true;
    return true;
  }

  /** Adds one fixed box per solid box of the entity's block-out. Each box keeps the entity's id. */
  addBlocks(id, blocks) {
    if (blocks.length === 0) return;
    const spec = bodySpec(null);
    const list = blocks.map(({ pose, shape }) => {
      const record = newRecord(id, { type: STATIC, trigger: false, character: false, spec, height: 0, pose });
      this.adapter.add(record, pose.subarray(CURR, CURR + 7), spec, shape);
      return record;
    });
    this.blocks.set(id, list);
  }

  /** Safe at any time, also inside drainEvents and forEachMoved. */
  removeBody(id) {
    let removed = false;
    const blocks = this.blocks.get(id);
    if (blocks) {
      for (const record of blocks) this.dropRecord(record);
      this.blocks.delete(id);
      removed = true;
    }
    const record = this.records.get(id);
    if (record) {
      this.dropRecord(record);
      this.records.delete(id);
      removed = true;
    }
    if (removed) this.stale = true;
    return removed;
  }

  dropRecord(record) {
    record.removed = true; // the waiting lists drop it when they next run
    this.adapter.remove(record);
  }

  // Block-out boxes are fixed: they have no transform to read or set, so they are not counted here.
  hasBody(id) { return this.records.has(id); }

  get bodyCount() { return this.records.size; }

  /** Number of dynamic bodies that are awake. For tests and statistics, not for every frame. */
  countAwake() {
    let count = 0;
    for (const record of this.records.values()) if (record.type === DYNAMIC && this.adapter.isAwake(record)) count += 1;
    return count;
  }

  // ---- stepping ----

  /**
   * Moves time forward in fixed steps. Returns alpha (0 to 1), how far the picture is between the
   * last two steps. A very slow frame runs at most maxSteps steps and drops the rest of the time,
   * so the game slows down instead of freezing.
   */
  step(dt) {
    if (this.disposed || !(dt > 0) || dt === Infinity) return this.alpha;
    const h = this.timestep;
    this.accumulator += dt;
    let steps = Math.floor(this.accumulator / h + 1e-6);
    if (steps > this.maxSteps) {
      steps = this.maxSteps;
      this.accumulator = steps * h;
    }
    this.accumulator = Math.max(0, this.accumulator - steps * h);
    this.alpha = Math.min(1, this.accumulator / h);
    this.gatherForces(Math.min(dt, this.maxSteps * h));
    if (steps > 0) {
      this.startForces(steps * h);
      this.carryDriven(steps * h);
      this.carryRiders(steps, h);
      for (let k = 1; k <= steps; k += 1) {
        this.moveKinematics(k / steps, h);
        this.adapter.step();
        this.stepCount += 1;
        this.stale = false;
        // Only the last two poses are drawn, so earlier catch-up steps are not read back.
        if (k >= steps - 1) this.adapter.forEachActive();
        this.finishDriven();
      }
      this.finishTargets();
      this.finishRiders();
      this.endForces();
    }
    return this.alpha;
  }

  // A force acts for the length of the frame it was applied in. Turning it into an amount of push
  // gives the same motion at 30, 60 or 144 frames per second.
  gatherForces(dt) {
    const list = this.pushed;
    for (let i = 0; i < list.length; i += 1) {
      const { force, impulse } = list[i];
      for (let j = 0; j < 3; j += 1) { impulse[j] += force[j] * dt; force[j] = 0; }
    }
  }

  startForces(duration) {
    const list = this.pushed;
    for (let i = 0; i < list.length; i += 1) {
      const record = list[i];
      if (record.removed) continue;
      const v = this.v;
      for (let j = 0; j < 3; j += 1) { v[j] = record.impulse[j] / duration; record.impulse[j] = 0; }
      this.adapter.addForce(record, v);
    }
  }

  endForces() {
    const list = this.pushed;
    for (let i = 0; i < list.length; i += 1) {
      list[i].inPushed = false;
      if (!list[i].removed) this.adapter.clearForces(list[i]);
    }
    list.length = 0;
  }

  // A body that moves at a set velocity and was only turned this frame keeps moving.
  carryDriven(duration) {
    for (let i = 0; i < this.driven.length; i += 1) {
      const { pose, velocity, hasTarget, aimed, isDriven } = this.driven[i];
      if (!hasTarget || aimed || !isDriven) continue;
      for (let j = 0; j < 3; j += 1) pose[TARGET + j] = pose[CURR + j] + velocity[j] * duration;
    }
  }

  // A character moves exactly as far as the point of the platform under it: up, down, sideways and
  // round. Its own steps come on top. Static bodies still stop it.
  carryRiders(steps, h) {
    const { riders, carry, offset } = this;
    let kept = 0;
    for (let i = 0; i < riders.length; i += 1) {
      const record = riders[i];
      const { platform, pose } = record;
      record.lags = false;
      if (record.removed || !platform || platform.removed) {
        record.platform = null;
        record.isRider = false;
        if (record.ahead) this.report(record); // draw it where it really is
        continue;
      }
      riders[kept] = record;
      kept += 1;
      if (platform.hasTarget) {
        if (!record.hasTarget) pose.copyWithin(TARGET, CURR, CURR + 7);
        this.rideAlong(platform.pose, pose, carry);
      } else if (platform.isDriven) {
        for (let j = 0; j < 3; j += 1) carry[j] = platform.velocity[j] * steps * h;
      } else continue;
      if (carry[0] === 0 && carry[1] === 0 && carry[2] === 0) continue;
      if (!record.hasTarget) { pose.copyWithin(TARGET, CURR, CURR + 7); record.wanted.fill(0); }
      for (let j = 0; j < 3; j += 1) offset[j] = pose[TARGET + j] - pose[CURR + j];
      // Stopped by a wall, the platform may slide away under it: the next walk looks again.
      if (this.adapter.sweep(record, offset, carry)) { record.platform = null; record.squeezed = true; record.stuck = true; }
      for (let j = 0; j < 3; j += 1) { pose[TARGET + j] += carry[j]; record.lag[j] = carry[j] / steps; }
      record.lags = !platform.hasTarget;
      this.markTarget(record);
    }
    riders.length = kept;
  }

  // Where the platform's move and turn take the point that is now at the rider's target.
  rideAlong(platform, rider, out) {
    const { q } = this;
    // q = the turn from the platform's present rotation to its next one
    const ax = platform[TARGET + 3]; const ay = platform[TARGET + 4]; const az = platform[TARGET + 5]; const aw = platform[TARGET + 6];
    const bx = -platform[CURR + 3]; const by = -platform[CURR + 4]; const bz = -platform[CURR + 5]; const bw = platform[CURR + 6];
    q[0] = aw * bx + ax * bw + ay * bz - az * by;
    q[1] = aw * by - ax * bz + ay * bw + az * bx;
    q[2] = aw * bz + ax * by - ay * bx + az * bw;
    q[3] = aw * bw - ax * bx - ay * by - az * bz;
    const x = rider[TARGET] - platform[CURR]; const y = rider[TARGET + 1] - platform[CURR + 1]; const z = rider[TARGET + 2] - platform[CURR + 2];
    const tx = 2 * (q[1] * z - q[2] * y); const ty = 2 * (q[2] * x - q[0] * z); const tz = 2 * (q[0] * y - q[1] * x);
    out[0] = platform[TARGET] - platform[CURR] + q[3] * tx + q[1] * tz - q[2] * ty;
    out[1] = platform[TARGET + 1] - platform[CURR + 1] + q[3] * ty + q[2] * tx - q[0] * tz;
    out[2] = platform[TARGET + 2] - platform[CURR + 2] + q[3] * tz + q[0] * ty - q[1] * tx;
  }

  // On a screen faster than the steps, a platform that a script places is already drawn at its next
  // place. Riders are drawn there too: this reports them, lookAhead says how far to shift them.
  reportRiders() {
    for (let i = 0; i < this.riders.length; i += 1) {
      const record = this.riders[i];
      if (record.ahead || this.platformWaits(record)) this.report(record);
    }
  }

  platformWaits({ platform }) { return platform !== null && !platform.removed && platform.hasTarget; }

  // The same move that carryRiders will make in the next step, for the picture only. Static bodies
  // stop it here too. Nothing the simulation uses is changed.
  lookAhead(record, out) {
    const { pose } = record;
    if (!record.hasTarget) pose.copyWithin(TARGET, CURR, CURR + 7);
    this.rideAlong(record.platform.pose, pose, out);
    if (out[0] === 0 && out[1] === 0 && out[2] === 0) return;
    this.freshen();
    for (let j = 0; j < 3; j += 1) this.offset[j] = pose[TARGET + j] - pose[CURR + j];
    this.adapter.sweep(record, this.offset, out);
  }

  finishRiders() {
    for (let i = 0; i < this.riders.length; i += 1) {
      if (this.riders[i].lags) this.riders[i].stamp = this.stepCount;
    }
  }

  // Which platform a character stands on after this move. A step with an upward part is a jump.
  findPlatform(record, grounded) {
    record.platform = grounded && !(record.wanted[1] > 1e-6) ? this.adapter.platformUnder(record, this.d) : null;
    if (record.platform && !record.isRider) { record.isRider = true; this.riders.push(record); }
  }

  // A flat foot that lands can lose the sideways part of that step in the solver. When most of it is
  // gone, try the step level, which ends with the feet put down, and keep the longer of the two.
  finishLanding(record) {
    const { d, level } = this;
    const asked = Math.hypot(level[0], level[2]);
    const got = Math.hypot(d[0], d[2]);
    if (got > asked * 0.5) return;
    level[1] = 0;
    if (this.adapter.slide(record, level, level, false) && Math.hypot(level[0], level[2]) > got) d.set(level);
  }

  letGo(platform) {
    for (let i = 0; i < this.riders.length; i += 1) if (this.riders[i].platform === platform) this.riders[i].platform = null;
  }

  // Spreads a kinematic move over all steps of the frame, so carried bodies are not jerked.
  moveKinematics(t, h) {
    const next = this.next;
    for (let i = 0; i < this.targeted.length; i += 1) {
      const record = this.targeted[i];
      if (record.removed || !record.hasTarget) continue;
      this.blend(record.pose, CURR, TARGET, t, next);
      this.adapter.setNextPose(record, next, 0);
    }
    let kept = 0;
    for (let i = 0; i < this.driven.length; i += 1) {
      const record = this.driven[i];
      if (record.removed || !record.isDriven) continue;
      this.driven[kept] = record;
      kept += 1;
      if (record.hasTarget) continue;
      const { pose, velocity } = record;
      for (let j = 0; j < 7; j += 1) { pose[PREV + j] = pose[CURR + j]; next[j] = pose[CURR + j]; }
      for (let j = 0; j < 3; j += 1) next[j] += velocity[j] * h;
      for (let j = 0; j < 3; j += 1) pose[TARGET + j] = next[j];
      this.adapter.setNextPose(record, next, 0);
    }
    this.driven.length = kept;
  }

  finishDriven() {
    for (let i = 0; i < this.driven.length; i += 1) {
      const record = this.driven[i];
      if (record.removed || record.hasTarget) continue;
      record.pose.copyWithin(CURR, TARGET, TARGET + 7);
      record.stamp = this.stepCount;
      this.report(record);
    }
  }

  finishTargets() {
    for (let i = 0; i < this.targeted.length; i += 1) {
      const record = this.targeted[i];
      if (record.removed || !record.hasTarget) continue;
      record.pose.copyWithin(PREV, TARGET, TARGET + 7);
      record.pose.copyWithin(CURR, TARGET, TARGET + 7);
      record.hasTarget = false;
      record.calls = 0;
    }
    this.targeted.length = 0;
  }

  recordMotion(record) {
    if (record.type !== DYNAMIC) return;
    record.pose.copyWithin(PREV, CURR, CURR + 7);
    this.adapter.readPose(record, record.pose, CURR);
    record.stamp = this.stepCount;
    this.report(record);
  }

  report(record) {
    if (record.inMoved) return;
    record.inMoved = true;
    this.moved.push(record);
  }

  blend(pose, from, to, t, out) {
    for (let j = 0; j < 3; j += 1) out[j] = pose[from + j] + (pose[to + j] - pose[from + j]) * t;
    let dot = 0;
    for (let j = 3; j < 7; j += 1) dot += pose[from + j] * pose[to + j];
    const s = dot < 0 ? -1 : 1;
    let length = 0;
    for (let j = 3; j < 7; j += 1) {
      out[j] = pose[from + j] * (1 - t) + pose[to + j] * s * t;
      length += out[j] * out[j];
    }
    length = Math.sqrt(length) || 1;
    for (let j = 3; j < 7; j += 1) out[j] /= length;
  }

  /**
   * Calls fn(id, position, quaternion) for each body whose picture changed, with smooth poses
   * between two steps. A body that falls asleep is reported once more, exactly where it stopped.
   */
  forEachMoved(fn) {
    if (this.disposed) return;
    const list = this.moved;
    const p = this.outPosition;
    const q = this.outQuaternion;
    const out = this.next;
    this.reportRiders();
    for (let i = list.length - 1; i >= 0; i -= 1) {
      const record = list[i];
      const fresh = !record.removed && record.stamp === this.stepCount;
      const smooth = fresh && !record.hasTarget;
      const lags = fresh && record.lags;
      if (!smooth && !lags) {
        list[i] = list[list.length - 1];
        list.length -= 1;
        record.inMoved = false;
        if (record.removed) continue;
      }
      if (smooth) this.blend(record.pose, PREV, CURR, this.alpha, out);
      else {
        if (record.type === DYNAMIC) this.adapter.readPose(record, record.pose, CURR);
        const at = record.hasTarget ? TARGET : CURR;
        for (let j = 0; j < 7; j += 1) out[j] = record.pose[at + j];
      }
      record.ahead = !record.removed && this.platformWaits(record);
      if (record.ahead) {
        this.lookAhead(record, this.carry);
        for (let j = 0; j < 3; j += 1) out[j] += this.carry[j];
      } else if (lags) for (let j = 0; j < 3; j += 1) out[j] -= record.lag[j] * (1 - this.alpha);
      p.x = out[0]; p.y = out[1]; p.z = out[2];
      q.x = out[3]; q.y = out[4]; q.z = out[5]; q.w = out[6];
      fn(record.id, p, q);
      if (this.disposed) return;
    }
  }

  // ---- events ----

  queueEvent(a, b, started) {
    const trigger = a.trigger || b.trigger;
    const n = this.eventCount;
    // In trigger events a is the trigger and b is what entered it.
    const swap = trigger && !a.trigger;
    this.eventKinds[n] = trigger ? (started ? ENTER : EXIT) : (started ? START : END);
    this.eventA[n] = swap ? b : a;
    this.eventB[n] = swap ? a : b;
    this.eventCount = n + 1;
  }

  /**
   * Calls fn({ type, a, b }) once per change since the last call and empties the list. a and b are
   * entity ids; in trigger events a is the trigger. The event object is reused. Removing a body
   * ends its contacts: the end event comes with the next step and may name an id that is gone.
   */
  drainEvents(fn) {
    if (this.disposed) return;
    const event = this.event;
    try {
      for (let i = 0; i < this.eventCount; i += 1) {
        const a = this.eventA[i];
        const b = this.eventB[i];
        const kind = this.eventKinds[i];
        // Nothing starts touching a body that a handler has just removed.
        if ((kind === START || kind === ENTER) && (a.removed || b.removed)) continue;
        event.type = EVENT_NAMES[kind];
        event.a = a.id;
        event.b = b.id;
        fn(event);
        if (this.disposed) return;
      }
    } finally {
      for (let i = 0; i < this.eventCount; i += 1) { this.eventA[i] = null; this.eventB[i] = null; }
      this.eventCount = 0;
    }
  }

  // ---- queries ----

  freshen() {
    if (!this.stale) return;
    this.adapter.refresh();
    this.stale = false;
  }

  /**
   * Nearest solid collider along the ray: { id, point, normal, distance } or null. Triggers and
   * bodies that contain the origin are skipped. mask is a bitmask of layers to hit. Pass out (an
   * earlier result) to reuse it instead of making a new one.
   */
  raycast(origin, direction, maxDistance = 1000, mask = ALL_LAYERS, out = null) {
    if (this.disposed || !readVec(origin, this.v) || !readVec(direction, this.d)) return null;
    const { v, d } = this;
    const length = Math.hypot(d[0], d[1], d[2]);
    if (!(length > 1e-12) || !(maxDistance > 0)) return null;
    for (let j = 0; j < 3; j += 1) d[j] /= length;
    this.freshen();
    const record = this.adapter.castRay(v, d, Math.min(maxDistance, 1e6), mask & ALL_LAYERS);
    if (!record) return null;
    const distance = this.adapter.hit.timeOfImpact;
    const n = this.adapter.hit.normal;
    const hit = out ?? { id: '', point: { x: 0, y: 0, z: 0 }, normal: { x: 0, y: 0, z: 0 }, distance: 0 };
    hit.id = record.id;
    hit.distance = distance;
    writeVec(hit.point, v[0] + d[0] * distance, v[1] + d[1] * distance, v[2] + d[2] * distance);
    writeVec(hit.normal, n.x, n.y, n.z);
    return hit;
  }

  // ---- moving bodies ----

  /** Pushes a dynamic body for the length of this frame. Call it every frame for a steady push. */
  applyForce(id, v) {
    const record = this.dynamic(id);
    if (!record || !readVec(v, this.v)) return false;
    for (let j = 0; j < 3; j += 1) record.force[j] += this.v[j];
    if (!record.inPushed) { record.inPushed = true; this.pushed.push(record); }
    return true;
  }

  /** One instant push, such as a jump or a hit: the speed changes by v / mass. */
  applyImpulse(id, v) {
    const record = this.dynamic(id);
    if (!record || !readVec(v, this.v)) return false;
    this.adapter.applyImpulse(record, this.v);
    return true;
  }

  dynamic(id) {
    const record = this.records.get(id);
    return record && record.type === DYNAMIC ? record : null;
  }

  /** Sets the speed in metres per second. A kinematic body keeps moving at it, for a lift or door. */
  setVelocity(id, v) {
    const record = this.records.get(id);
    if (!record || record.type === STATIC || record.character || !readVec(v, this.v)) return false;
    if (record.type === DYNAMIC) {
      this.adapter.setVelocity(record, this.v);
      return true;
    }
    record.velocity.set(this.v);
    record.isDriven = this.v[0] !== 0 || this.v[1] !== 0 || this.v[2] !== 0;
    if (record.isDriven && !this.driven.includes(record)) this.driven.push(record);
    return true;
  }

  /** Current speed, written into out. Zero for an id without a body. */
  getVelocity(id, out) {
    const record = this.records.get(id);
    if (!record) return writeVec(out, 0, 0, 0);
    if (record.isDriven) return writeVec(out, record.velocity[0], record.velocity[1], record.velocity[2]);
    const v = this.adapter.getVelocity(record);
    return writeVec(out, v.x, v.y, v.z);
  }

  /** Moves a kinematic body there during the next step, pushing what is in the way. Either part may be null. */
  setKinematicTarget(id, position, quaternion) {
    const record = this.records.get(id);
    if (!record || record.type !== KINEMATIC) return false;
    if (position && !readVec(position, this.v)) return false;
    if (quaternion && !readQuat(quaternion, this.q)) return false;
    const { pose, wanted } = record;
    if (!record.hasTarget) { pose.copyWithin(TARGET, CURR, CURR + 7); wanted.fill(0); record.aimed = false; }
    if (position) {
      pose.set(this.v, TARGET);
      for (let j = 0; j < 3; j += 1) wanted[j] = pose[TARGET + j] - pose[CURR + j];
      record.aimed = true;
      record.platform = null; // placed by hand, not walking
    }
    if (quaternion) pose.set(this.q, TARGET + 3);
    this.markTarget(record);
    return true;
  }

  markTarget(record) {
    if (!record.hasTarget) { record.hasTarget = true; this.targeted.push(record); }
    this.report(record);
  }

  /**
   * Teleports a body of any type. It keeps its speed and does not sweep through what is between.
   * Either part may be null, which keeps what the body has, including a walk made this frame.
   */
  setTransform(id, position, quaternion) {
    const record = this.records.get(id);
    if (!record) return false;
    if (!position && record.type === KINEMATIC) return this.setKinematicTarget(id, null, quaternion);
    if (position && !readVec(position, this.v)) return false;
    if (quaternion && !readQuat(quaternion, this.q)) return false;
    const { pose } = record;
    if (record.type === DYNAMIC) this.adapter.readPose(record, pose, CURR);
    if (position) pose.set(this.v, CURR);
    if (quaternion) pose.set(this.q, CURR + 3);
    pose.copyWithin(PREV, CURR, CURR + 7);
    pose.copyWithin(TARGET, CURR, CURR + 7);
    record.hasTarget = false;
    record.calls = 0;
    record.result.grounded = false;
    record.platform = null;
    record.lags = false;
    if (record.type === KINEMATIC && position) this.letGo(record); // a teleport carries nobody
    this.adapter.setPose(record, pose, CURR);
    this.stale = true;
    this.report(record);
    return true;
  }

  /** The simulated pose now, not smoothed. False when the id has no body. */
  getTransform(id, position, quaternion) {
    const record = this.records.get(id);
    if (!record) return false;
    const { pose } = record;
    if (record.type === DYNAMIC) this.adapter.readPose(record, pose, CURR);
    const at = record.hasTarget ? TARGET : CURR;
    if (position) writeVec(position, pose[at], pose[at + 1], pose[at + 2]);
    if (quaternion) writeQuat(quaternion, pose[at + 3], pose[at + 4], pose[at + 5], pose[at + 6]);
    return true;
  }

  /**
   * Walks a character by displacement (metres, this call). It slides along walls, climbs small
   * steps and pushes loose bodies. Gravity is up to the caller: add a downward part. A character that
   * stands on a kinematic body is carried by it in step(), on top of its own walk.
   * Returns { grounded, position }, one reused object per character. Several calls in one frame add up.
   */
  moveCharacter(id, displacement, dt) { // eslint-disable-line no-unused-vars
    const record = this.records.get(id);
    if (!record) return NOT_GROUNDED;
    if (!record.character) {
      throw new PhysicsError('NOT_A_CHARACTER', `"${id}" is not a character. Give it a rigidbody of type "kinematic" with "character" switched on.`, { entityId: id });
    }
    const { pose, wanted, result } = record;
    if (!readVec(displacement, this.v)) return result;
    if (!record.hasTarget) { wanted.fill(0); pose.copyWithin(TARGET, CURR, CURR + 7); }
    record.aimed = true;
    // The solver still has the pose of the last step, so all moves since then are tried together.
    for (let j = 0; j < 3; j += 1) wanted[j] += this.v[j];
    if (record.controller) {
      this.freshen();
      if (record.calls === 0) record.onGround = result.grounded;
      // On the ground the controller itself keeps the feet down. Adding gravity there would press a
      // round capsule into the edge of a step, where it gets stuck. A steep slope still pulls it down.
      this.d.set(wanted);
      if (record.onGround && this.d[1] < 0 && !this.adapter.onSteepGround(record)) this.d[1] = 0;
      const { d, level, carry, adapter } = this;
      const pushed = adapter.findPush(record, d, carry);
      level.set(d);
      result.grounded = adapter.slide(record, d, d, record.calls === 0);
      if (result.grounded && !record.onGround && level[1] < 0 && !pushed) this.finishLanding(record);
      if (pushed) {
        if (record.stuck) {
          // Squeezed between a lift and a ceiling the solver may slip through either. Only static
          // bodies count then: the lift passes, the ceiling holds.
          d.set(level);
          adapter.sweep(record, NOWHERE, d);
        }
        // Its own step may already lead out of the way; the push only adds what is missing.
        const own = (d[0] * carry[0] + d[1] * carry[1] + d[2] * carry[2])
          / (carry[0] * carry[0] + carry[1] * carry[1] + carry[2] * carry[2] || 1);
        const missing = 1 - Math.min(1, Math.max(0, own));
        for (let j = 0; j < 3; j += 1) carry[j] *= missing;
        record.stuck = adapter.sweep(record, d, carry);
        for (let j = 0; j < 3; j += 1) d[j] += carry[j];
      } else record.stuck = false;
      this.findPlatform(record, result.grounded);
    } else {
      this.d.set(wanted); // no collider: nothing can stop it
    }
    record.calls += 1;
    for (let j = 0; j < 3; j += 1) pose[TARGET + j] = pose[CURR + j] + this.d[j];
    writeVec(result.position, pose[TARGET], pose[TARGET + 1], pose[TARGET + 2]);
    this.markTarget(record);
    return result;
  }

  // ---- the rest ----

  setGravity(v) {
    if (this.disposed || !readVec(v, this.v)) return false;
    this.adapter.setGravity(this.v);
    for (const record of this.records.values()) if (record.type === DYNAMIC) this.adapter.wake(record);
    return true;
  }

  /** Line segments of all colliders in world space, six numbers per line. For a debug view. */
  debugLines() {
    return this.disposed ? new Float32Array(0) : this.adapter.debugLines();
  }

  /** Frees the solver's memory. Afterwards every method is a harmless no-op. */
  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.adapter.free();
    this.records.clear();
    this.blocks.clear();
    this.moved.length = 0;
    this.pushed.length = 0;
    this.targeted.length = 0;
    this.driven.length = 0;
    this.riders.length = 0;
  }
}

const NOWHERE = Object.freeze([0, 0, 0]);
const NOT_GROUNDED = Object.freeze({ grounded: false, position: null });

/**
 * Loads the solver on first use and makes an empty world.
 * geometryFor(id) -> { positions, indices } | null, in entity space, for hull and trimesh colliders.
 */
export async function createPhysics({ gravity = DEFAULT_GRAVITY, timestep = 1 / 60, maxSteps = 5, geometryFor = null } = {}) {
  const g = [0, 0, 0];
  if (!readVec(gravity, g)) throw new PhysicsError('BAD_GRAVITY', 'Gravity must be three finite numbers.');
  if (!(timestep > 0) || !Number.isFinite(timestep)) throw new PhysicsError('BAD_TIMESTEP', 'The physics timestep must be more than 0 seconds.');
  await loadRapier();
  return new Physics({ gravity: g, timestep, maxSteps: Math.max(1, Math.floor(maxSteps) || 1), geometryFor });
}
