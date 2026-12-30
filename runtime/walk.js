// First-person walking for a scene with settings.walk.enabled: WASD or arrows walk, a drag looks round,
// and a click on the floor or a hotspot walks there round furniture (core/navmesh.js).
// Only the player loads this, and only for such a scene, so other games pay nothing for it.

import { buildNavMesh, clampMove, findPath } from '../core/navmesh.js';

const LOOK_SPEED = 0.005; // radians per pixel of drag
const PITCH_LIMIT = Math.PI / 2 - 0.05;
const ARRIVE = 0.05; // metres: close enough to a waypoint

/**
 * @param {object} options
 * @param {THREE.PerspectiveCamera} options.camera the camera that becomes the eye (its position and rotation are set here)
 * @param {object} options.navmesh the result of buildNavMesh(scene)
 * @param {number} [options.speed] metres per second
 * @param {number} [options.eye] camera height above the floor, in metres
 * @param {(id: string) => void} [options.onArrive] called with the hotspot id when a walk to it ends
 */
export function createWalker({ camera, navmesh, speed = 3, eye = 1.6, onArrive = () => {} }) {
  const floorY = navmesh.floorY;
  const feet = { x: 0, z: 0 };
  let yaw = 0;
  let pitch = 0;
  let path = []; // waypoints still to reach, as [x, y, z]
  let arriveId = null;

  function place() {
    camera.position.set(feet.x, floorY + eye, feet.z);
    camera.rotation.set(pitch, yaw, 0, 'YXZ');
  }

  /** Put the eye at (x, z), facing yaw (0 looks along -z), tilted lookPitch (negative looks down, clamped). */
  function start(x, z, facing = 0, lookPitch = 0) {
    feet.x = x;
    feet.z = z;
    yaw = facing;
    pitch = Math.min(PITCH_LIMIT, Math.max(-PITCH_LIMIT, lookPitch));
    path = [];
    arriveId = null;
    place();
  }

  /** Move towards (x, z) if the way is clear; furniture and walls stop the move and slide it along them. */
  function moveTo(x, z) {
    const [nx, , nz] = clampMove(navmesh, [feet.x, feet.z], [x, z]);
    feet.x = nx;
    feet.z = nz;
  }

  /**
   * Walk to a point round furniture. `point` is [x, y, z] or { x, z }; `hotspotId` (optional) is passed to
   * onArrive when the walk ends. Returns false when no walkable way exists, and the walk does not start.
   */
  function walkTo(point, hotspotId = null) {
    const to = Array.isArray(point) ? [point[0], point[2]] : [point.x, point.z];
    const waypoints = findPath(navmesh, [feet.x, feet.z], to);
    if (!waypoints) return false;
    path = waypoints.slice(1);
    arriveId = path.length > 0 ? hotspotId : null; // already there: nothing to walk, so no arrival here
    return true;
  }

  function cancel() {
    path = [];
    arriveId = null;
  }

  /**
   * One frame. `input`: { forward, strafe } each -1..1 (forward is ahead, strafe is to the right), and
   * `pointer`, the input's pointer (its down, pressed, dx and dy fields).
   */
  function update(dt, { forward = 0, strafe = 0, pointer = null } = {}) {
    if (pointer) {
      if (pointer.down && (pointer.dx || pointer.dy)) {
        yaw -= pointer.dx * LOOK_SPEED;
        pitch = Math.min(PITCH_LIMIT, Math.max(-PITCH_LIMIT, pitch - pointer.dy * LOOK_SPEED));
      }
    }
    const step = Math.min(0.1, dt) * speed;
    const fx = -Math.sin(yaw);
    const fz = -Math.cos(yaw);
    const rx = Math.cos(yaw);
    const rz = -Math.sin(yaw);

    if (forward !== 0 || strafe !== 0) {
      cancel(); // keys take over from a walk to a point
      let dx = fx * forward + rx * strafe;
      let dz = fz * forward + rz * strafe;
      const length = Math.hypot(dx, dz);
      if (length > 1) { dx /= length; dz /= length; }
      moveTo(feet.x + dx * step, feet.z + dz * step);
    } else if (path.length > 0) {
      const target = path[0];
      const dx = target[0] - feet.x;
      const dz = target[2] - feet.z;
      const distance = Math.hypot(dx, dz);
      if (distance <= ARRIVE || distance <= step) {
        feet.x = target[0];
        feet.z = target[2];
        path.shift();
      } else {
        const x0 = feet.x;
        const z0 = feet.z;
        moveTo(feet.x + (dx / distance) * step, feet.z + (dz / distance) * step);
        // Blocked at a corner or by rounding: give up the walk rather than stay 'walking' forever.
        if (Math.hypot(feet.x - x0, feet.z - z0) < 1e-9) { path = []; arriveId = null; }
      }
      if (path.length === 0 && arriveId !== null) {
        const id = arriveId;
        arriveId = null;
        onArrive(id);
      }
    }
    place();
  }

  return {
    start,
    update,
    walkTo,
    cancel,
    /** True while a walk to a point is still being followed. */
    get walking() { return path.length > 0; },
    get position() { return { x: feet.x, y: floorY + eye, z: feet.z }; },
    get yaw() { return yaw; },
    get pitch() { return pitch; },
  };
}

/**
 * The walker for a scene: its navmesh is built from the scene, and the eye starts where the camera stands,
 * looking the way the camera looks. Used by the player when settings.walk.enabled is on.
 * @param {object} scene the scene (a Scene or plain scene data)
 * @param {THREE.PerspectiveCamera} camera
 * @param {{ speed?: number, eye?: number, onArrive?: (id: string) => void }} [options]
 */
export function createWalkerFor(scene, camera, { speed = 3, eye = 1.6, onArrive } = {}) {
  const navmesh = buildNavMesh(scene);
  const walker = createWalker({ camera, navmesh, speed, eye, onArrive });
  const p = camera.position;
  const t = scene.settings.camera.target;
  const facing = Math.atan2(-(t[0] - p.x), -(t[2] - p.z));
  // Tilt the first view toward the scene's camera target, so a target below eye height stays on screen.
  const lookPitch = Math.atan2(t[1] - (navmesh.floorY + eye), Math.hypot(t[0] - p.x, t[2] - p.z));
  walker.start(p.x, p.z, facing, lookPitch);
  return walker;
}
