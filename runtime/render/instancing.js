// Automatic instancing. Parts with the same geometry, look and shadow flags form a
// family; once a family is big enough its members are drawn by InstancedMesh batches.
//
// The entity's own mesh stays in the scene graph (hidden) and keeps the true transform,
// so an entity can enter or leave a batch at any time.
//
// A batch usually reaches over the edge of the picture. Just before a camera draws, BatchLayer
// lets each batch put the instances in view first and draw only those.
//
// Shadows have their own list. A batch is drawn whole, but a light's shadow picture often
// covers only a small part of the scene, so each family copies just the instances inside
// that area into one extra mesh (ShadowCasters) that only our shadow cameras can see.

import { Color, DynamicDrawUsage, Frustum, InstancedBufferAttribute, InstancedMesh, LOD, Matrix4, Sphere, Vector3 } from '../../vendor/three/three.module.js';
import { splitSpatially } from './spatial.js';

export const MIN_BATCH = 4; // fewer objects than this are drawn on their own
const KEEP_BATCH = 2; // an existing batch is kept until its family is smaller than this
const TRIANGLES_PER_BATCH = 60000; // bigger families are split by place, for culling
const MIN_BATCH_LIMIT = 16;

/** Shadow cameras of this view look at layer 0 and at this one; no other camera should. */
export const SHADOW_LAYER = 30;

const _color = new Color();
const _sphere = new Sphere();
const _frustum = new Frustum();
const _matrix = new Matrix4();
const _corner = new Vector3();
const noRaycast = () => {}; // picking uses the entities' own meshes

/** Our own shadow cameras skip whole batches and see ShadowCasters instead. Other lights still get the batch. */
function skipForOwnLights(renderer, mesh, camera, shadowCamera) {
  mesh.count = shadowCamera.layers.isEnabled(SHADOW_LAYER) ? 0 : mesh.instances;
}

/**
 * Parent of all batches. three.js calls update(camera) of a LOD object in every render, before it
 * looks at the children; that is the one place where the camera is known and uploads are still to come.
 */
export class BatchLayer extends LOD {
  constructor(families, detail = null) {
    super();
    this.families = families;
    this.detail = detail; // DetailLayer: hides instances behind walls in the main picture only
  }

  update(camera) {
    const all = camera.isArrayCamera === true; // several eyes at once: no single view to go by
    if (!all) {
      _matrix.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
      _frustum.setFromProjectionMatrix(_matrix, camera.coordinateSystem, camera.reversedDepth);
    }
    const detail = this.detail;
    if (detail !== null) detail.update(camera, !all && camera.userData.drawMain === true);
    const occluder = detail !== null && detail.occluding ? detail : null;
    for (const { batches } of this.families.values()) {
      for (let i = 0; i < batches.length; i++) batches[i].show(all ? null : _frustum, occluder);
    }
  }
}

/** The instance in _sphere is in view and not behind a wall (occluder is the detail layer, or null). */
function seen(frustum, occluder) {
  return frustum.intersectsSphere(_sphere) && (occluder === null || !occluder.hides(_sphere));
}

function triangleCount(geometry) {
  return (geometry.index ? geometry.index.count : geometry.attributes.position.count) / 3;
}

function instancedMesh(geometry, material, capacity) {
  const mesh = new InstancedMesh(geometry, material, capacity);
  // Only faces at rest are batched, but three.js still wants the weights of their morph targets.
  const targets = Object.values(geometry.morphAttributes)[0];
  if (targets) mesh.morphTargetInfluences = targets.map(() => 0);
  return mesh;
}

class InstanceBatch {
  constructor(family, capacity) {
    this.family = family;
    this.parts = [];
    this.mesh = null;
    this.boundsDirty = true;
    this.matrixRange = { start: 0, count: 0 };
    this.colorRange = { start: 0, count: 0 };
    this.allocate(capacity);
  }

  allocate(capacity) {
    const { geometry, material, castShadow, receiveShadow, layer } = this.family;
    const old = this.mesh;
    const mesh = instancedMesh(geometry, material, capacity);
    mesh.instanceMatrix.setUsage(DynamicDrawUsage);
    if (this.family.colored) {
      mesh.instanceColor = new InstancedBufferAttribute(new Float32Array(capacity * 3), 3);
      mesh.instanceColor.setUsage(DynamicDrawUsage);
    }
    mesh.name = 'MiniEngineBatch';
    mesh.castShadow = castShadow;
    mesh.receiveShadow = receiveShadow;
    // Instance matrices are world matrices, so the batch itself never moves.
    mesh.matrixAutoUpdate = false;
    mesh.matrixWorldAutoUpdate = false;
    mesh.boundingSphere = new Sphere();
    mesh.raycast = noRaycast;
    mesh.onBeforeShadow = skipForOwnLights;
    mesh.onAfterShadow = () => { mesh.count = this.inView; };
    this.capacity = capacity;
    if (old) {
      mesh.instanceMatrix.array.set(old.instanceMatrix.array);
      if (mesh.instanceColor) mesh.instanceColor.array.set(old.instanceColor.array);
      layer.remove(old);
      old.dispose();
    }
    this.matrixRange.count = 0;
    this.colorRange.count = 0;
    this.mesh = mesh;
    this.recount();
    layer.add(mesh);
  }

  /** All instances count as in view until the next camera looks. */
  recount() {
    this.inView = this.parts.length;
    this.mesh.count = this.inView;
    this.mesh.instances = this.inView;
  }

  add(part) {
    if (this.parts.length === this.capacity) this.allocate(this.capacity * 2);
    part.batch = this;
    part.batchIndex = this.parts.length;
    this.parts.push(part);
    this.recount();
    this.writeMatrix(part);
    this.writeColor(part);
  }

  remove(part) {
    const last = this.parts.pop();
    if (last !== part) {
      last.batchIndex = part.batchIndex;
      this.parts[part.batchIndex] = last;
      this.writeMatrix(last);
      this.writeColor(last);
    }
    part.batch = null;
    this.recount();
    this.boundsDirty = true;
  }

  writeMatrix(part) {
    const e = part.elements;
    const attribute = this.mesh.instanceMatrix;
    const a = attribute.array;
    const o = part.batchIndex * 16;
    a[o] = e[0]; a[o + 1] = e[1]; a[o + 2] = e[2]; a[o + 3] = 0;
    a[o + 4] = e[4]; a[o + 5] = e[5]; a[o + 6] = e[6]; a[o + 7] = 0;
    a[o + 8] = e[8]; a[o + 9] = e[9]; a[o + 10] = e[10]; a[o + 11] = 0;
    a[o + 12] = e[12]; a[o + 13] = e[13]; a[o + 14] = e[14]; a[o + 15] = 1;
    markRange(attribute, this.matrixRange, o, 16);
    this.boundsDirty = true;
  }

  writeColor(part) {
    const attribute = this.mesh.instanceColor;
    if (!attribute) return;
    _color.set(this.family.colorOf?.(part.record) ?? part.record.color ?? '#ffffff');
    const o = part.batchIndex * 3;
    attribute.array[o] = _color.r;
    attribute.array[o + 1] = _color.g;
    attribute.array[o + 2] = _color.b;
    markRange(attribute, this.colorRange, o, 3);
  }

  /** Put the instances this camera can see first and draw only those. No allocation. */
  show(frustum, occluder = null) {
    const { parts, mesh } = this;
    let end = parts.length;
    // With walls about, every instance is tested, since a batch inside the view can still be behind one.
    if (frustum !== null && (occluder !== null || cutsThrough(frustum, mesh.boundingSphere))) {
      const own = this.family.geometry.boundingSphere;
      const a = mesh.instanceMatrix.array;
      for (let i = 0; i < end; i++) {
        instanceSphere(a, i * 16, own);
        if (seen(frustum, occluder)) continue;
        // Out of view: trade places with the last one that is in view.
        for (end -= 1; end > i; end--) {
          instanceSphere(a, end * 16, own);
          if (seen(frustum, occluder)) break;
        }
        if (end > i) this.swap(i, end);
      }
    }
    this.inView = end;
    mesh.count = end;
  }

  swap(i, j) {
    const { parts } = this;
    const part = parts[i];
    parts[i] = parts[j];
    parts[j] = part;
    parts[i].batchIndex = i;
    parts[j].batchIndex = j;
    const { instanceMatrix, instanceColor } = this.mesh;
    swapRows(instanceMatrix.array, i, j, 16);
    markRange(instanceMatrix, this.matrixRange, i * 16, 16);
    markRange(instanceMatrix, this.matrixRange, j * 16, 16);
    if (!instanceColor) return;
    swapRows(instanceColor.array, i, j, 3);
    markRange(instanceColor, this.colorRange, i * 3, 3);
    markRange(instanceColor, this.colorRange, j * 3, 3);
  }

  /** Sphere around all instances, used by three.js for camera and shadow culling. */
  updateBounds() {
    this.boundsDirty = false;
    const { geometry } = this.family;
    if (geometry.boundingSphere === null) geometry.computeBoundingSphere();
    const c = geometry.boundingSphere.center;
    const a = this.mesh.instanceMatrix.array;
    const n = this.parts.length;
    let minX = Infinity; let minY = Infinity; let minZ = Infinity;
    let maxX = -Infinity; let maxY = -Infinity; let maxZ = -Infinity;
    for (let i = 0, o = 0; i < n; i++, o += 16) {
      const x = a[o] * c.x + a[o + 4] * c.y + a[o + 8] * c.z + a[o + 12];
      const y = a[o + 1] * c.x + a[o + 5] * c.y + a[o + 9] * c.z + a[o + 13];
      const z = a[o + 2] * c.x + a[o + 6] * c.y + a[o + 10] * c.z + a[o + 14];
      if (x < minX) minX = x; if (x > maxX) maxX = x;
      if (y < minY) minY = y; if (y > maxY) maxY = y;
      if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
    }
    const sphere = this.mesh.boundingSphere;
    if (n === 0) {
      sphere.makeEmpty();
      return;
    }
    const cx = (minX + maxX) / 2; const cy = (minY + maxY) / 2; const cz = (minZ + maxZ) / 2;
    let radius = 0;
    for (let i = 0, o = 0; i < n; i++, o += 16) {
      instanceSphere(a, o, geometry.boundingSphere);
      const { x, y, z } = _sphere.center;
      const reach = Math.sqrt((x - cx) * (x - cx) + (y - cy) * (y - cy) + (z - cz) * (z - cz)) + _sphere.radius;
      if (reach > radius) radius = reach;
    }
    sphere.center.set(cx, cy, cz);
    sphere.radius = radius;
  }

  dispose() {
    for (const part of this.parts) part.batch = null;
    this.parts.length = 0;
    this.family.layer.remove(this.mesh);
    this.mesh.dispose();
  }
}

/** The instances of one family that can throw a shadow into the areas drawn right now. */
class ShadowCasters {
  constructor(family, capacity) {
    const mesh = instancedMesh(family.geometry, family.material, capacity);
    mesh.instanceMatrix.setUsage(DynamicDrawUsage);
    mesh.name = 'MiniEngineShadowBatch';
    mesh.castShadow = true;
    mesh.layers.set(SHADOW_LAYER);
    mesh.matrixAutoUpdate = false;
    mesh.matrixWorldAutoUpdate = false;
    mesh.boundingSphere = new Sphere();
    mesh.raycast = noRaycast;
    mesh.count = 0;
    this.mesh = mesh;
    this.layer = family.layer;
    this.capacity = capacity;
    this.range = { start: 0, count: 0 };
    this.layer.add(mesh);
  }

  /** areas: one entry per shadow to draw, each with intersectsSphere(sphere). No allocation. */
  collect(family, areas) {
    const { geometry, batches } = family;
    const attribute = this.mesh.instanceMatrix;
    const to = attribute.array;
    let count = 0;
    let reach = 0;
    let minX = Infinity; let minY = Infinity; let minZ = Infinity;
    let maxX = -Infinity; let maxY = -Infinity; let maxZ = -Infinity;
    for (let b = 0; b < batches.length; b++) {
      const { mesh, parts } = batches[b];
      if (!touchesAny(areas, mesh.boundingSphere)) continue;
      const a = mesh.instanceMatrix.array;
      for (let i = 0, o = 0; i < parts.length; i++, o += 16) {
        instanceSphere(a, o, geometry.boundingSphere);
        if (!touchesAny(areas, _sphere)) continue;
        const { x, y, z } = _sphere.center;
        if (x < minX) minX = x; if (x > maxX) maxX = x;
        if (y < minY) minY = y; if (y > maxY) maxY = y;
        if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
        if (_sphere.radius > reach) reach = _sphere.radius;
        const t = count * 16;
        let changed = false;
        for (let k = 0; k < 16; k++) {
          if (to[t + k] === a[o + k]) continue;
          to[t + k] = a[o + k];
          changed = true;
        }
        if (changed) markRange(attribute, this.range, t, 16);
        count += 1;
      }
    }
    this.mesh.count = count;
    this.mesh.visible = count > 0;
    if (count === 0) return;
    const sphere = this.mesh.boundingSphere;
    sphere.center.set((minX + maxX) / 2, (minY + maxY) / 2, (minZ + maxZ) / 2);
    sphere.radius = sphere.center.distanceTo(_corner.set(maxX, maxY, maxZ)) + reach;
  }

  dispose() {
    this.layer.remove(this.mesh);
    this.mesh.dispose();
  }
}

/** Is the sphere partly inside and partly outside? (Wholly outside is left to three.js.) */
function cutsThrough({ planes }, sphere) {
  let cut = false;
  for (let i = 0; i < 6; i++) {
    const distance = planes[i].distanceToPoint(sphere.center);
    if (distance < -sphere.radius) return false;
    if (distance < sphere.radius) cut = true;
  }
  return cut;
}

function swapRows(array, i, j, size) {
  for (let k = 0, p = i * size, q = j * size; k < size; k++, p++, q++) {
    const v = array[p];
    array[p] = array[q];
    array[q] = v;
  }
}

function touchesAny(areas, sphere) {
  for (let i = 0; i < areas.length; i++) if (areas[i].intersectsSphere(sphere)) return true;
  return false;
}

/**
 * Bounds of the instance whose matrix starts at a[o]; own are the bounds of its geometry.
 * The result is shared: use it at once. Runs for every instance in every frame, so it takes and
 * returns objects only: numbers passed on one by one (and Math.hypot) would leave garbage behind.
 */
export function instanceSphere(a, o, own) {
  const { x, y, z } = own.center;
  const { center } = _sphere;
  center.x = a[o] * x + a[o + 4] * y + a[o + 8] * z + a[o + 12];
  center.y = a[o + 1] * x + a[o + 5] * y + a[o + 9] * z + a[o + 13];
  center.z = a[o + 2] * x + a[o + 6] * y + a[o + 10] * z + a[o + 14];
  const sx = a[o] * a[o] + a[o + 1] * a[o + 1] + a[o + 2] * a[o + 2];
  const sy = a[o + 4] * a[o + 4] + a[o + 5] * a[o + 5] + a[o + 6] * a[o + 6];
  const sz = a[o + 8] * a[o + 8] + a[o + 9] * a[o + 9] + a[o + 10] * a[o + 10];
  _sphere.radius = own.radius * Math.sqrt(Math.max(sx, sy, sz));
  return _sphere;
}

/**
 * Upload only what changed. three.js empties updateRanges after an upload, so a
 * non-empty list means earlier changes still wait (for example while out of view).
 */
function markRange(attribute, range, start, count) {
  if (attribute.version > 0 && attribute.updateRanges.length === 0) range.count = 0;
  if (range.count === 0) {
    range.start = start;
    range.count = count;
  } else {
    const end = Math.max(range.start + range.count, start + count);
    range.start = Math.min(range.start, start);
    range.count = end - range.start;
  }
  if (attribute.updateRanges.length === 0) attribute.updateRanges.push(range);
  attribute.needsUpdate = true;
}

export class Family {
  /** openLook(family) and closeLook(family) set and free material and entry, only while batches exist. */
  constructor({ key, geometry, colored, castShadow, receiveShadow, layer, openLook, closeLook, colorOf }) {
    this.key = key;
    this.geometry = geometry;
    this.material = null;
    this.entry = null; // material pool entry held by this family, or null
    this.openLook = openLook;
    this.closeLook = closeLook;
    this.colorOf = colorOf ?? null; // the colour to show for a record, or null for its own
    this.colored = colored;
    this.castShadow = castShadow;
    this.receiveShadow = receiveShadow;
    this.layer = layer;
    this.members = [];
    this.batches = [];
    this.casters = null;
    this.dirty = false;
    this.limit = Math.max(MIN_BATCH_LIMIT, Math.floor(TRIANGLES_PER_BATCH / Math.max(1, triangleCount(geometry))));
  }

  join(part) {
    part.family = this;
    part.familyIndex = this.members.length;
    this.members.push(part);
  }

  /** The caller shows the part's own mesh again. */
  leave(part) {
    if (part.batch) part.batch.remove(part);
    const last = this.members.pop();
    if (last !== part) {
      last.familyIndex = part.familyIndex;
      this.members[part.familyIndex] = last;
    }
    part.family = null;
  }

  /**
   * Put members into batches, or take them all out when too few are left.
   * onDraw(part, batched) switches the part's own mesh off or on.
   */
  settle(onDraw) {
    this.dirty = false;
    const count = this.members.length;
    if (count < (this.batches.length ? KEEP_BATCH : MIN_BATCH)) {
      this.dissolve(onDraw);
      return;
    }
    if (this.batches.length === 0) {
      this.rebuild(onDraw);
      return;
    }
    for (let i = 0; i < count; i++) {
      const part = this.members[i];
      if (part.batch) continue;
      let target = this.batches[0];
      for (const batch of this.batches) if (batch.parts.length < target.parts.length) target = batch;
      if (target.parts.length >= this.limit * 2) {
        this.rebuild(onDraw);
        return;
      }
      onDraw(part, true);
      target.add(part);
    }
    for (let i = this.batches.length - 1; i >= 0; i--) {
      if (this.batches[i].parts.length > 0) continue;
      this.batches[i].dispose();
      this.batches.splice(i, 1);
    }
  }

  rebuild(onDraw) {
    for (const batch of this.batches) batch.dispose();
    this.batches.length = 0;
    if (!this.material) this.openLook(this);
    for (const group of splitSpatially(this.members, () => 1, this.limit)) {
      const batch = new InstanceBatch(this, Math.max(8, Math.ceil(group.length * 1.25)));
      this.batches.push(batch);
      for (const part of group) {
        onDraw(part, true);
        batch.add(part);
      }
    }
  }

  dissolve(onDraw) {
    for (const batch of this.batches) {
      const parts = batch.parts.slice();
      batch.dispose();
      for (const part of parts) onDraw(part, false);
    }
    this.batches.length = 0;
    this.casters?.dispose();
    this.casters = null;
    if (this.material) this.closeLook(this);
  }

  /** Pick the instances for the shadow pictures drawn in this frame. Call after updateBounds(). */
  collectCasters(areas) {
    if (!this.castShadow || this.batches.length === 0) return;
    let most = 0;
    for (let i = 0; i < this.batches.length; i++) most += this.batches[i].parts.length;
    if (this.casters === null || this.casters.capacity < most) {
      this.casters?.dispose();
      this.casters = new ShadowCasters(this, Math.ceil(most * 1.25));
    }
    this.casters.collect(this, areas);
  }

  updateBounds() {
    for (let i = 0; i < this.batches.length; i++) {
      if (this.batches[i].boundsDirty) this.batches[i].updateBounds();
    }
  }
}
