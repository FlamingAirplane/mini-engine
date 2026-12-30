// Runs a scene's physics without a screen. Used by `mini-engine physics simulate`.
// Contract: docs/CORE_API.md section 11. Scripts and animations do not run here.

import { createPhysics } from './physics.js';
import { worldTransforms } from './world-transform.js';
import { eulerFromQuat } from './math.js';

const STEP = 1 / 60;
const MAX_EVENTS = 10000;

const round = (n) => Math.round(n * 1e6) / 1e6 + 0;

/**
 * Simulates `steps` steps of `dt` seconds. A dt above 1/60 s is split into smaller solver steps.
 * bodies: every entity with a rigidbody, in scene order, with its world position and its world
 * rotation in degrees (Euler XYZ). events: [{ step, type, a, b }], steps counted from 1.
 */
export async function simulateScene(sceneData, { steps = 60, dt = STEP } = {}) {
  if (!Number.isInteger(steps) || steps < 0) throw new RangeError('steps must be a whole number of 0 or more.');
  if (!(dt > 0) || !Number.isFinite(dt)) throw new RangeError('dt must be more than 0 seconds.');
  const entities = sceneData.entities ?? [];
  const gravity = [...(sceneData.settings?.gravity ?? [0, -9.81, 0])];
  const substeps = Math.max(1, Math.ceil(dt / STEP - 1e-3));
  const physics = await createPhysics({ gravity, timestep: dt / substeps, maxSteps: substeps });
  try {
    const world = worldTransforms(entities);
    const tracked = [];
    for (const entity of entities) {
      const t = world.get(entity.id);
      if (!physics.addBody(entity, t.position, t.quaternion, t.scale)) continue;
      if (entity.components.rigidbody) tracked.push({ entity, start: t });
    }

    const events = [];
    let truncated = false;
    let current = 0;
    const collect = ({ type, a, b }) => {
      if (events.length < MAX_EVENTS) events.push({ step: current, type, a, b });
      else truncated = true;
    };
    for (current = 1; current <= steps; current += 1) {
      physics.step(dt);
      physics.drainEvents(collect);
    }

    const position = [0, 0, 0];
    const quaternion = [0, 0, 0, 1];
    const bodies = tracked.map(({ entity, start }) => {
      physics.getTransform(entity.id, position, quaternion);
      // An unturned root body keeps the angles as they were typed (180 stays 180, not -180).
      const dot = quaternion.reduce((sum, n, i) => sum + n * start.quaternion[i], 0);
      const untouched = !entity.parent && Math.abs(dot) > 1 - 1e-12;
      const rotation = untouched ? entity.transform?.rotation ?? [0, 0, 0] : eulerFromQuat(quaternion);
      return { id: entity.id, position: position.map(round), rotation: rotation.map(round) };
    });
    const result = { engine: 'rapier3d-compat 0.21.0', gravity, steps, dt, bodies, events };
    if (truncated) result.eventsTruncated = true;
    return result;
  } finally {
    physics.dispose();
  }
}
