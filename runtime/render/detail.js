// Detail for the main picture: heavy static meshes switch to simpler copies (lod.js), and objects behind
// walls are not drawn (occlusion.js, an optional part loaded only for scenes with box walls). A hidden object
// only leaves the main picture: it moves to the shadow-only layer, so it still casts its shadow. Runs from BatchLayer.update once
// per camera; only the camera marked as the main picture (camera.userData.drawMain, set by runtime/viewport.js)
// changes what is hidden.
import { Matrix4 } from '../../vendor/three/three.module.js';
import { buildLodChain, focalPixels, forgetLodChain, LOD_MIN_TRIANGLES, pickLodLevel, triangleCount } from './lod.js';
import { SHADOW_LAYER } from './instancing.js';

/** ?detail=off turns both off; ?lod=off and ?occlusion=off turn one off (for measuring). */
export function readDetailChoice(search = globalThis.location?.search ?? '') {
  const params = new URLSearchParams(search);
  const all = params.get('detail') !== 'off';
  return { lod: all && params.get('lod') !== 'off', occlusion: all && params.get('occlusion') !== 'off' };
}

const _matrix = new Matrix4();
// Culled parts stay on this layer: the main camera does not draw it, but the shadow cameras still do.
const SHADOW_ONLY = 1 << SHADOW_LAYER;

export class DetailLayer {
  constructor(choice = readDetailChoice()) {
    this.lod = choice.lod;
    this.occlusion = choice.occlusion;
    this.box = null; // the occlusion module (runtime/render/occlusion.js), once a scene that needs it has loaded it
    this.buffer = null;
    this.known = new Set(); // every part the layer has seen, so walls can be found once the module arrives
    this.parts = new Set(); // parts drawn on their own that may get copies or be hidden
    this.walls = new Set(); // closed opaque boxes: they can hide other things
    this.culled = new Set(); // own-drawn parts hidden in the main picture now
    this.owners = new Map(); // source geometry -> { chain, users }, freed with the last user
    this.occluding = false; // true only while the main picture's buffer is current
    this.corners = new Float64Array(24);
    this.stats = { parts: 0, culled: 0 };
  }

  get active() { return this.lod || this.occlusion; }

  /**
   * Turns hidden-object culling on with the occlusion module. Parts added before this call are checked too,
   * so the scene does not need to be built after the module loads.
   */
  enableOcclusion(module) {
    if (!this.occlusion || this.box !== null || module.enabled === false) return;
    this.box = module;
    this.buffer = new module.OcclusionBuffer();
    for (const part of this.known) this.addWall(part);
  }

  addWall(part) {
    if (this.box !== null && !Array.isArray(part.mesh.material) && this.box.isBoxGeometry(part.geometry)) this.walls.add(part);
  }

  /** A mesh this big is drawn on its own, so that it can have copies (batches share one shape). */
  wantsAlone(geometry) {
    return this.lod && triangleCount(geometry) >= LOD_MIN_TRIANGLES;
  }

  /** Called from addPart, once the part's own-or-batched state is known. */
  add(part) {
    if (!this.active) return;
    this.known.add(part);
    this.addWall(part);
    const { mesh } = part;
    if (!part.alone || part.morphs !== null || mesh.isSkinnedMesh === true || mesh.children.length > 0 || Array.isArray(part.base)) return;
    if (part.record.dense === true) return;
    if (!part.geometry.boundingSphere) part.geometry.computeBoundingSphere();
    if (!part.geometry.boundingBox) part.geometry.computeBoundingBox();
    part.lodSource = part.geometry;
    part.lodLevel = 0;
    part.lodVersion = part.geometry.attributes.position?.version ?? -1;
    if (this.lod) {
      const chain = buildLodChain(part.geometry);
      if (chain !== null) {
        part.lodChain = chain;
        const owner = this.owners.get(part.geometry);
        if (owner) owner.users += 1;
        else this.owners.set(part.geometry, { chain, users: 1 });
      }
    }
    this.parts.add(part);
  }

  /** A part is gone: its copies are freed with the last part that used them. */
  remove(part) {
    this.known.delete(part);
    this.walls.delete(part);
    this.culled.delete(part);
    if (!this.parts.delete(part)) return;
    if (part.lodChain === null) return;
    part.lodChain = null;
    const owner = this.owners.get(part.lodSource);
    if (!owner || (owner.users -= 1) > 0) return;
    this.owners.delete(part.lodSource);
    for (let i = 1; i < owner.chain.length; i++) owner.chain[i].geometry.dispose();
    forgetLodChain(part.lodSource);
  }

  /** Called before each camera draws. Only the main picture hides or changes anything. */
  update(camera, main) {
    this.release();
    this.occluding = false;
    this.stats.parts = this.parts.size;
    if (!main || !this.active || camera.isPerspectiveCamera !== true) return;
    const height = camera.userData.drawHeight ?? 0;
    if (height <= 0) return;
    if (this.lod) this.chooseLevels(camera, height);
    if (this.occlusion && this.box !== null) this.cull(camera);
  }

  /** Culled parts go back to their own layers, so that the main picture draws them again. */
  release() {
    for (const part of this.culled) if (!part.removed) part.mesh.layers.mask = part.unseen ? SHADOW_ONLY : part.layerMask;
    this.culled.clear();
  }

  /** Is this sphere (world centre and radius) behind the walls in the main picture? */
  hides(sphere) {
    return this.occluding && this.buffer.occludes(sphere.center.x, sphere.center.y, sphere.center.z, sphere.radius);
  }

  chooseLevels(camera, height) {
    const focal = focalPixels(height, camera.fov);
    const eye = camera.matrixWorld.elements;
    for (const part of this.parts) {
      const chain = part.lodChain;
      if (chain === null) continue;
      if ((part.geometry.attributes.position?.version ?? -1) !== part.lodVersion) {
        // The shape changed under us: the copies no longer match, so the mesh stays whole from now on.
        this.setLevel(part, 0);
        continue;
      }
      const { center, radius, scale } = this.worldSphere(part);
      const distance = Math.max(0.01, Math.hypot(center.x - eye[12], center.y - eye[13], center.z - eye[14]) - radius);
      this.setLevel(part, pickLodLevel(chain, distance, focal, part.lodLevel, scale));
    }
  }

  setLevel(part, level) {
    if (part.lodLevel === level) return;
    part.lodLevel = level;
    part.mesh.geometry = level === 0 ? part.lodSource : part.lodChain[level].geometry;
  }

  cull(camera) {
    const buffer = this.buffer;
    _matrix.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    buffer.begin(_matrix.elements, camera.projectionMatrix.elements, camera.aspect, camera.near);
    for (const part of this.walls) {
      // A wall counts only while the view shows it: its own entity and every parent entity are on.
      if (part.removed || !part.drawn || part.unseen || !part.record.shown) continue;
      const m = part.mesh.material;
      if (m.visible === false || m.colorWrite === false) continue;
      if (m.transparent === true || m.opacity < 1 || m.alphaTest > 0) continue;
      buffer.addBox(this.box.boxCorners(part.geometry.boundingBox, part.mesh.matrixWorld.elements, this.corners));
    }
    this.occluding = buffer.walls > 0;
    let culled = 0;
    if (this.occluding) {
      for (const part of this.parts) {
        if (part.removed || !part.shown) continue;
        const { center, radius } = this.worldSphere(part);
        if (buffer.occludes(center.x, center.y, center.z, radius)) {
          part.mesh.layers.mask = SHADOW_ONLY;
          this.culled.add(part);
          culled += 1;
        }
      }
    }
    this.stats.culled = culled;
  }

  /** Bounding sphere of a part's original shape, in the world. */
  worldSphere(part) {
    const s = part.lodSource.boundingSphere;
    const e = part.mesh.matrixWorld.elements;
    const { x, y, z } = s.center;
    const center = {
      x: e[0] * x + e[4] * y + e[8] * z + e[12],
      y: e[1] * x + e[5] * y + e[9] * z + e[13],
      z: e[2] * x + e[6] * y + e[10] * z + e[14],
    };
    const scale = Math.max(Math.hypot(e[0], e[1], e[2]), Math.hypot(e[4], e[5], e[6]), Math.hypot(e[8], e[9], e[10]));
    return { center, radius: s.radius * scale, scale };
  }
}
