// The only file that knows Rapier. It loads the solver on demand and hides every Rapier type:
// physics.js passes its own body records in and gets plain numbers back.
//
// A body record (made in physics.js) has: id, type, trigger, character, mask, layerBit, and two
// fields owned by this file: `body` and `collider`.

import { PhysicsError } from './shapes.js';

export const STATIC = 0;
export const DYNAMIC = 1;
export const KINEMATIC = 2;

const ALL_LAYERS = 0xffff;
const CHARACTER_GAP = 0.01; // metres kept between a character and what it touches
// A refresh is a step of almost no time. With exactly 0, Rapier 0.21 loses bodies that were
// teleported, and then rays miss everything near them.
const NO_TIME = 1e-9;
const MAX_SLOPE = (50 * Math.PI) / 180;
const STEEP = Math.cos(MAX_SLOPE);
const OVERLAP = CHARACTER_GAP * 0.2; // closer than this to a moving body, a character is pushed clear
const REACH = 0.03; // how far below the feet a platform still counts as stood on

let R = null;
let loading = null;

/** Loads Rapier once. After a failed download the next call tries again. */
export function loadRapier() {
  if (!loading) {
    loading = import('../../vendor/rapier/rapier.mjs')
      .then(async (module) => { await module.init(); R = module; })
      .catch((error) => {
        loading = null;
        throw new PhysicsError('PHYSICS_LOAD_FAILED', `The physics engine could not be loaded: ${error?.message ?? error}`);
      });
  }
  return loading;
}

const vec0 = () => ({ x: 0, y: 0, z: 0 });

/** The highest step a character climbs. */
const stepHeight = (record) => Math.min(0.35, record.height * 0.25);

export class RapierWorld {
  constructor(gravity, timestep) {
    this.timestep = timestep;
    this.world = new R.World({ x: gravity[0], y: gravity[1], z: gravity[2] });
    this.world.timestep = timestep;
    this.queue = new R.EventQueue(true);
    this.owners = new Map(); // collider handle -> record
    this.retired = []; // handles of removed colliders, kept until their "end" events are read
    this.kinematics = 0; // kinematic bodies with a collider, characters included
    this.maskZero = 0; // records that collide with no layer; rays must still find them
    this.v = { x: 0, y: 0, z: 0 };
    this.q = { x: 0, y: 0, z: 0, w: 1 };
    this.ray = new R.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 0 });
    this.hit = new R.RayColliderIntersection(null, 0, { x: 0, y: 0, z: 0 });
    this.rayMask = ALL_LAYERS;
    this.rayIgnore = [];
    this.onEvent = null;
    this.onActive = null;
    // Character queries reuse these. Rapier fills them in.
    this.noBodies = new R.RigidBodySet();
    this.at = { x: 0, y: 0, z: 0 };
    this.turn = { x: 0, y: 0, z: 0, w: 1 };
    this.way = { x: 0, y: 0, z: 0 };
    this.down = { x: 0, y: -1, z: 0 };
    this.cast = new R.ColliderShapeCastHit(null, 0, vec0(), vec0(), vec0(), vec0());
    this.touch = new R.ShapeContact(0, vec0(), vec0(), vec0(), vec0());
    this.bump = new R.CharacterCollision();
    this.walker = null;
    this.walk = null;
    this.push = null;
    this.overlaps = false;
    this.steps = 0;
    this.movedAt = -2; // step in which a platform or door last moved
    // Made once here, so stepping creates no functions.
    this.forwardEvent = (h1, h2, started) => {
      const a = this.owners.get(h1);
      const b = this.owners.get(h2);
      if (a && b) this.onEvent(a, b, started);
    };
    this.forwardActive = (body) => { if (body.userData) this.onActive(body.userData); };
    this.pushClear = (handle) => { this.clearOf(handle); };
    this.rayFilter = (handle) => {
      const record = this.owners.get(handle);
      return record !== undefined && (record.layerBit & this.rayMask) !== 0 && !this.rayIgnore.includes(handle);
    };
  }

  // ---- building ----

  add(record, pose, spec, shape) {
    const type = record.type;
    const desc = type === DYNAMIC ? R.RigidBodyDesc.dynamic()
      : type === KINEMATIC ? R.RigidBodyDesc.kinematicPositionBased()
        : R.RigidBodyDesc.fixed();
    desc.setTranslation(pose[0], pose[1], pose[2])
      .setRotation({ x: pose[3], y: pose[4], z: pose[5], w: pose[6] })
      .setUserData(record);
    if (type === DYNAMIC) {
      // CCD stops small fast bodies from passing through thin walls.
      desc.setLinearDamping(spec.linearDamping).setAngularDamping(spec.angularDamping)
        .setGravityScale(spec.gravityScale).setCcdEnabled(true);
      if (!shape) {
        const inertia = 0.1 * spec.mass; // like a solid ball of half a metre
        desc.setAdditionalMassProperties(spec.mass, { x: 0, y: 0, z: 0 }, { x: inertia, y: inertia, z: inertia }, { x: 0, y: 0, z: 0, w: 1 });
      }
    }
    // The collider description can fail, so it is made before anything enters the world.
    const colliderDesc = shape ? this.describe(record, spec, shape) : null;
    record.body = this.world.createRigidBody(desc);
    if (!colliderDesc) return;
    record.collider = this.world.createCollider(colliderDesc, record.body);
    this.owners.set(record.collider.handle, record);
    if (record.mask === 0) this.maskZero += 1;
    if (type === KINEMATIC) this.kinematics += 1;
    if (record.character) {
      const { world } = this;
      record.controller = this.prepare(world.createCharacterController(CHARACTER_GAP), record);
      // Beside a kinematic body Rapier 0.21 cancels the small nudge that frees a character from what
      // it touches, so it hits the same floor again and again and stops. A second controller that is
      // given no bodies takes every collider for a fixed one. physics.js does the carrying.
      record.calmController = this.prepare(new R.KinematicCharacterController(
        CHARACTER_GAP, world.integrationParameters, world.broadPhase, world.narrowPhase, this.noBodies, world.colliders,
      ), record);
      record.calmController.setApplyImpulsesToDynamicBodies(false);
    }
  }

  prepare(controller, record) {
    const step = stepHeight(record);
    controller.setUp({ x: 0, y: 1, z: 0 });
    controller.setSlideEnabled(true);
    controller.enableAutostep(step, step * 0.5, false);
    controller.enableSnapToGround(step * 0.6);
    controller.setMaxSlopeClimbAngle(MAX_SLOPE);
    controller.setMinSlopeSlideAngle(MAX_SLOPE);
    return controller;
  }

  describe(record, spec, shape) {
    const C = R.ColliderDesc;
    let desc;
    switch (shape.kind) {
      case 'box': desc = C.cuboid(shape.x, shape.y, shape.z); break;
      case 'sphere': desc = C.ball(shape.radius); break;
      case 'capsule': desc = shape.halfHeight > 1e-6 ? C.capsule(shape.halfHeight, shape.radius) : C.ball(shape.radius); break;
      case 'cylinder': desc = C.cylinder(shape.halfHeight, shape.radius); break;
      case 'hull': desc = C.convexHull(shape.points); break;
      default: desc = C.trimesh(shape.positions, shape.indices, R.TriMeshFlags.FIX_INTERNAL_EDGES);
    }
    if (!desc) throw new PhysicsError('BAD_GEOMETRY', `The ${shape.kind} collider on "${record.id}" could not be built from its mesh.`, { entityId: record.id });
    const T = R.ActiveCollisionTypes;
    let types = T.DEFAULT;
    // Triggers and characters also report what is static or kinematic, for example a coin or a wall.
    if (record.trigger || record.character) types |= T.KINEMATIC_FIXED | T.KINEMATIC_KINEMATIC;
    return desc
      .setTranslation(shape.offset[0], shape.offset[1], shape.offset[2])
      .setMass(spec.mass)
      .setFriction(spec.friction)
      .setRestitution(spec.restitution)
      .setRestitutionCombineRule(R.CoefficientCombineRule.Max) // a bouncy ball bounces on any floor
      .setSensor(record.trigger)
      .setCollisionGroups(record.groups)
      .setActiveCollisionTypes(types)
      .setActiveEvents(R.ActiveEvents.COLLISION_EVENTS);
  }

  remove(record) {
    if (record.controller) { this.world.removeCharacterController(record.controller); record.controller = null; }
    if (record.calmController) { record.calmController.free(); record.calmController = null; }
    if (record.collider) {
      if (record.type === KINEMATIC) this.kinematics -= 1;
      this.retired.push(record.collider.handle);
      if (record.mask === 0) this.maskZero -= 1;
    }
    this.world.removeRigidBody(record.body);
    record.body = null;
    record.collider = null;
  }

  // ---- stepping ----

  step() {
    this.steps += 1;
    this.advance();
  }

  advance() {
    this.world.step(this.queue);
    this.queue.drainCollisionEvents(this.forwardEvent);
    this.forgetRetired();
  }

  /** Lets rays and characters see bodies that were just added, moved or removed. */
  refresh() {
    this.world.timestep = NO_TIME;
    this.advance();
    this.world.timestep = this.timestep;
  }

  forgetRetired() {
    if (this.retired.length === 0) return;
    for (let i = 0; i < this.retired.length; i += 1) this.owners.delete(this.retired[i]);
    this.retired.length = 0;
  }

  forEachActive() {
    this.world.forEachActiveRigidBody(this.forwardActive);
  }

  // ---- poses: 7 numbers, position then quaternion ----

  readPose(record, out, at) {
    const p = record.body.translation(this.v);
    out[at] = p.x; out[at + 1] = p.y; out[at + 2] = p.z;
    const r = record.body.rotation(this.q);
    out[at + 3] = r.x; out[at + 4] = r.y; out[at + 5] = r.z; out[at + 6] = r.w;
  }

  setPose(record, pose, at) {
    if (record.type === KINEMATIC && !record.character) this.movedAt = this.steps;
    record.body.setTranslation(this.vec(pose, at), true);
    record.body.setRotation(this.quat(pose, at + 3), true);
  }

  setNextPose(record, pose, at) {
    if (!record.character) this.movedAt = this.steps;
    record.body.setNextKinematicTranslation(this.vec(pose, at));
    record.body.setNextKinematicRotation(this.quat(pose, at + 3));
  }

  vec(a, at) { const v = this.v; v.x = a[at]; v.y = a[at + 1]; v.z = a[at + 2]; return v; }

  quat(a, at) { const q = this.q; q.x = a[at]; q.y = a[at + 1]; q.z = a[at + 2]; q.w = a[at + 3]; return q; }

  // ---- forces and velocity ----

  addForce(record, v) { record.body.addForce(this.vec(v, 0), true); }

  clearForces(record) { record.body.resetForces(false); }

  applyImpulse(record, v) { record.body.applyImpulse(this.vec(v, 0), true); }

  setVelocity(record, v) { record.body.setLinvel(this.vec(v, 0), true); }

  getVelocity(record) { return record.body.linvel(this.v); }

  isAwake(record) { return !record.body.isSleeping(); }

  setGravity(v) {
    const g = this.world.gravity;
    g.x = v[0]; g.y = v[1]; g.z = v[2];
  }

  wake(record) { record.body.wakeUp(); }

  // ---- queries ----

  /**
   * Nearest solid body on the layers in mask, or null. Fills this.hit (timeOfImpact, normal).
   * Bodies that contain the start point are skipped, so a ray from inside a player does not hit it.
   */
  castRay(origin, direction, maxDistance, mask) {
    const { ray, world } = this;
    ray.origin.x = origin[0]; ray.origin.y = origin[1]; ray.origin.z = origin[2];
    ray.dir.x = direction[0]; ray.dir.y = direction[1]; ray.dir.z = direction[2];
    this.rayMask = mask;
    this.rayIgnore.length = 0;
    const groups = ((ALL_LAYERS << 16) | mask) >>> 0;
    let careful = this.maskZero > 0;
    for (;;) {
      const hit = world.broadPhase.castRayAndGetNormal(
        world.narrowPhase, world.bodies, world.colliders, ray, maxDistance, true,
        R.QueryFilterFlags.EXCLUDE_SENSORS, careful ? undefined : groups, undefined, undefined,
        careful ? this.rayFilter : undefined, this.hit,
      );
      if (!hit) return null;
      if (hit.timeOfImpact > 0) return this.owners.get(hit.collider.handle) ?? null;
      this.rayIgnore.push(hit.collider.handle);
      careful = true;
    }
  }

  /** How far a character may really move for the wanted displacement. Writes to out, returns grounded. */
  slide(record, wanted, out, push) {
    const groups = record.groups;
    const way = this.vec(wanted, 0);
    let { controller } = record;
    const alone = this.kinematics < 2; // no other kinematic body: Rapier's own way works
    if (alone) {
      controller.setApplyImpulsesToDynamicBodies(push);
      controller.computeColliderMovement(record.collider, way, R.QueryFilterFlags.EXCLUDE_SENSORS, groups);
    } else {
      controller = record.calmController;
      controller.computeColliderMovement(record.collider, way, R.QueryFilterFlags.EXCLUDE_SENSORS, groups);
      if (this.bumpedLoose(controller)) {
        // This controller cannot tell a loose box from a step. Walk again without climbing, and let
        // the other one do the pushing.
        const step = stepHeight(record);
        controller.disableAutostep();
        controller.computeColliderMovement(record.collider, way, R.QueryFilterFlags.EXCLUDE_SENSORS, groups);
        controller.enableAutostep(step, step * 0.5, false);
        if (push) {
          record.controller.setApplyImpulsesToDynamicBodies(true);
          record.controller.computeColliderMovement(record.collider, way, R.QueryFilterFlags.EXCLUDE_SENSORS | R.QueryFilterFlags.EXCLUDE_KINEMATIC, groups);
        }
      }
    }
    const m = controller.computedMovement(this.v);
    out[0] = m.x; out[1] = m.y; out[2] = m.z;
    return controller.computedGrounded();
  }

  bumpedLoose(controller) {
    for (let i = controller.numComputedCollisions() - 1; i >= 0; i -= 1) {
      const collider = controller.computedCollision(i, this.bump)?.collider;
      if (collider && this.owners.get(collider.handle)?.type === DYNAMIC) return true;
    }
    return false;
  }

  /**
   * A door or lift that moved into a character pushes it clear. The step it wants to make loses its
   * part into that body, and push becomes the way out. True when something overlaps the character.
   */
  findPush(record, step, push) {
    push[0] = 0; push[1] = 0; push[2] = 0;
    if (this.kinematics < 2 || (!record.squeezed && this.movedAt < this.steps - 1)) return false;
    this.walker = record;
    this.walk = step;
    this.push = push;
    this.overlaps = false;
    this.world.narrowPhase.contactPairsWith(record.collider.handle, this.pushClear);
    this.walker = null;
    record.squeezed = this.overlaps;
    return this.overlaps;
  }

  clearOf(handle) {
    const { walker, walk, push } = this;
    const owner = this.owners.get(handle);
    if (!owner || owner.type !== KINEMATIC || owner.character || owner.trigger || !owner.collider) return;
    if (owner === walker.platform && !walker.squeezed) return; // it has just been carried along
    if ((owner.layerBit & walker.mask) === 0 || (walker.layerBit & owner.mask) === 0) return;
    const contact = owner.collider.contactCollider(walker.collider, CHARACTER_GAP, this.touch);
    if (!contact || contact.distance > OVERLAP) return;
    this.overlaps = true;
    const n = contact.normal1; // out of the other body
    const into = Math.min(0, walk[0] * n.x + walk[1] * n.y + walk[2] * n.z);
    walk[0] -= n.x * into; walk[1] -= n.y * into; walk[2] -= n.z * into;
    // Two bodies that push the same way add up to the longer push, not to the sum.
    const by = Math.max(0, CHARACTER_GAP - contact.distance - (push[0] * n.x + push[1] * n.y + push[2] * n.z));
    push[0] += n.x * by; push[1] += n.y * by; push[2] += n.z * by;
  }

  /** Puts the collider's place after moving by offset in this.at and this.turn. */
  aim(record, offset) {
    const { at } = this;
    record.collider.translation(at);
    record.collider.rotation(this.turn);
    at.x += offset[0]; at.y += offset[1]; at.z += offset[2];
  }

  /**
   * The kinematic body that carries a character that has moved by offset, or null. That is the one
   * under its middle; at an edge or on a slope, the one its shape rests on.
   */
  platformUnder(record, offset) {
    if (this.kinematics < 2) return null;
    const { world, at, ray, cast } = this;
    this.aim(record, offset);
    ray.origin.x = at.x; ray.origin.y = at.y; ray.origin.z = at.z;
    ray.dir.x = 0; ray.dir.y = -1; ray.dir.z = 0;
    let hit = world.broadPhase.castRayAndGetNormal(
      world.narrowPhase, world.bodies, world.colliders, ray, record.height * 0.5 + REACH, true,
      R.QueryFilterFlags.EXCLUDE_SENSORS, record.groups, record.collider.handle, undefined, undefined, this.hit,
    );
    if (!hit) {
      hit = world.broadPhase.castShape(
        world.narrowPhase, world.bodies, world.colliders, at, this.turn, this.down, record.collider.shape, 0, REACH, false,
        R.QueryFilterFlags.EXCLUDE_SENSORS, record.groups, record.collider.handle, undefined, undefined, cast,
      );
    }
    const owner = hit ? this.owners.get(hit.collider.handle) : null;
    return owner && owner.type === KINEMATIC && !owner.character ? owner : null;
  }

  /**
   * Shortens carry, the way a platform takes a character that has already moved by offset, where a
   * static body is in the way. It slides along what it hits. True when something was in the way.
   */
  sweep(record, offset, carry) {
    const { world, way, cast } = this;
    this.aim(record, offset);
    for (let i = 0; i < 4; i += 1) {
      way.x = carry[0]; way.y = carry[1]; way.z = carry[2];
      const hit = world.broadPhase.castShape(
        world.narrowPhase, world.bodies, world.colliders, this.at, this.turn, way, record.collider.shape, 0, 1, false,
        R.QueryFilterFlags.EXCLUDE_SENSORS | R.QueryFilterFlags.ONLY_FIXED, record.groups, record.collider.handle, undefined, undefined, cast,
      );
      if (!hit) return i > 0;
      const n = hit.normal1; // out of the static body
      const into = way.x * n.x + way.y * n.y + way.z * n.z;
      if (i === 3 || !(into < 0)) break;
      const back = Math.min(0, into * hit.time_of_impact + CHARACTER_GAP) - into;
      carry[0] += n.x * back; carry[1] += n.y * back; carry[2] += n.z * back;
    }
    carry[0] = 0; carry[1] = 0; carry[2] = 0; // wedged
    return true;
  }

  /** True when the ground under a character's middle is too steep to stand on. */
  onSteepGround(record) {
    const { ray, world } = this;
    record.collider.translation(ray.origin);
    ray.dir.x = 0; ray.dir.y = -1; ray.dir.z = 0;
    const hit = world.broadPhase.castRayAndGetNormal(
      world.narrowPhase, world.bodies, world.colliders, ray, record.height * 1.5, true,
      R.QueryFilterFlags.EXCLUDE_SENSORS, record.groups, record.collider.handle, undefined, undefined, this.hit,
    );
    return hit !== null && hit.normal.y < STEEP;
  }

  debugLines() { return this.world.debugRender().vertices; }

  free() {
    for (const record of this.owners.values()) {
      if (record.calmController) { record.calmController.free(); record.calmController = null; }
    }
    this.noBodies.free();
    this.queue.free();
    this.world.free();
    this.owners.clear();
    this.world = null;
    this.queue = null;
  }
}
