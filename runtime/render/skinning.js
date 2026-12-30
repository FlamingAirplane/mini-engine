// Helpers for skinned (bone animated) models: clones that share one skeleton where the
// source did, and bounds that follow the bones so that culling is right while animating.

import { Matrix4, Sphere, Vector3 } from '../../vendor/three/three.module.js';
import { clone as cloneWithSkeletons } from '../../vendor/three/utils/SkeletonUtils.js';

const _v = new Vector3();
const _m = new Matrix4();
const radiusCache = new WeakMap(); // geometry -> { inverses, radii }

export function cloneModel(source) {
  const copy = cloneWithSkeletons(source);
  // SkeletonUtils gives every mesh its own skeleton. Meshes that shared one in the
  // source can share again: one bone update and one bone texture per character.
  const shared = [];
  copy.traverse((node) => {
    if (!node.isSkinnedMesh) return;
    const { skeleton } = node;
    for (const other of shared) {
      if (other.boneInverses === skeleton.boneInverses && other.bones.length === skeleton.bones.length
        && other.bones[0] === skeleton.bones[0]) {
        node.skeleton = other;
        return;
      }
    }
    shared.push(skeleton);
  });
  return copy;
}

/** For each bone: distance from the bone to the farthest vertex it moves, or -1 when unused. */
function boneRadii(mesh) {
  const { geometry, skeleton } = mesh;
  const cached = radiusCache.get(geometry);
  if (cached && cached.inverses === skeleton.boneInverses) return cached.radii;
  const { position, skinIndex, skinWeight } = geometry.attributes;
  const radii = new Float32Array(skeleton.bones.length).fill(-1);
  const toBone = skeleton.boneInverses.map((inverse) => new Matrix4().multiplyMatrices(inverse, mesh.bindMatrix));
  let morph = 0;
  for (const target of geometry.morphAttributes.position ?? []) {
    if (!geometry.morphTargetsRelative) break;
    for (let i = 0; i < target.count; i++) morph = Math.max(morph, _v.fromBufferAttribute(target, i).length());
  }
  if (position && skinIndex && skinWeight) {
    for (let i = 0; i < position.count; i++) {
      for (let k = 0; k < 4; k++) {
        if (skinWeight.getComponent(i, k) <= 0) continue;
        const bone = skinIndex.getComponent(i, k);
        if (bone >= radii.length) continue;
        const d = _v.fromBufferAttribute(position, i).applyMatrix4(toBone[bone]).length();
        if (d > radii[bone]) radii[bone] = d;
      }
    }
  }
  if (morph > 0) for (let b = 0; b < radii.length; b++) if (radii[b] >= 0) radii[b] += morph;
  radiusCache.set(geometry, { inverses: skeleton.boneInverses, radii });
  return radii;
}

/** Tracks one skinned mesh: its bounding sphere, and whether its pose changed. */
export class SkinTracker {
  constructor(mesh) {
    this.mesh = mesh;
    this.radii = boneRadii(mesh);
    this.signature = NaN;
    mesh.boundingSphere = new Sphere();
  }

  /** Returns true when the pose or place changed since the last call. No allocation. */
  update() {
    const { mesh, radii } = this;
    const { bones } = mesh.skeleton;
    let signature = 0;
    let minX = Infinity; let minY = Infinity; let minZ = Infinity;
    let maxX = -Infinity; let maxY = -Infinity; let maxZ = -Infinity;
    for (let i = 0; i < bones.length; i++) {
      const bone = bones[i];
      if (!bone || radii[i] < 0) continue;
      const e = bone.matrixWorld.elements;
      const s = Math.max(
        e[0] * e[0] + e[1] * e[1] + e[2] * e[2],
        e[4] * e[4] + e[5] * e[5] + e[6] * e[6],
        e[8] * e[8] + e[9] * e[9] + e[10] * e[10],
      );
      const r = radii[i] * Math.sqrt(s);
      const x = e[12]; const y = e[13]; const z = e[14];
      if (x - r < minX) minX = x - r; if (x + r > maxX) maxX = x + r;
      if (y - r < minY) minY = y - r; if (y + r > maxY) maxY = y + r;
      if (z - r < minZ) minZ = z - r; if (z + r > maxZ) maxZ = z + r;
      signature += (x * 1.7 + y * 3.1 + z * 5.3 + e[0] * 7.9 + e[5] * 11.3 + e[10] * 13.7 + e[1] * 17.1 + e[8] * 19.9) * (1 + i * 0.013);
    }
    if (signature === this.signature) return false;
    this.signature = signature;
    const sphere = mesh.boundingSphere;
    if (minX > maxX) {
      sphere.center.set(0, 0, 0);
      sphere.radius = Infinity; // no usable bones: never cull
      return true;
    }
    sphere.center.set((minX + maxX) / 2, (minY + maxY) / 2, (minZ + maxZ) / 2);
    sphere.radius = Math.hypot(maxX - minX, maxY - minY, maxZ - minZ) / 2;
    // three.js applies matrixWorld to this sphere, so store it in the mesh's own space.
    _m.copy(mesh.matrixWorld).invert();
    sphere.center.applyMatrix4(_m);
    sphere.radius /= mesh.matrixWorld.getMaxScaleOnAxis() || 1;
    return true;
  }
}
