// Selection outline for edit mode. Each selected mesh gets a shell, pushed outwards by a
// fixed number of pixels and drawn from behind, so only its rim shows. Entities without a
// mesh (lights, empty groups) get a small diamond at their origin.

import {
  BackSide, BufferAttribute, BufferGeometry, Color, DoubleSide, Group, LineBasicMaterial, LineSegments,
  Mesh, ShaderMaterial, SkinnedMesh, Vector2, Vector3,
} from '../../vendor/three/three.module.js';

const OUTLINE_COLOR = '#ffb454';
const OUTLINE_PIXELS = 2.5;
const SMOOTH_LIMIT = 200000; // vertices; above this the plain normals are used

const _v = new Vector3();
const noRaycast = () => {};

const vertexShader = /* glsl */`
attribute vec3 outward;
uniform vec2 pixel;
#include <common>
#include <skinning_pars_vertex>
void main() {
  vec3 transformed = position;
  vec3 objectNormal = outward;
  #include <skinbase_vertex>
  #include <skinnormal_vertex>
  #include <skinning_vertex>
  vec4 clip = projectionMatrix * modelViewMatrix * vec4(transformed, 1.0);
  vec2 push = (projectionMatrix * vec4(normalMatrix * objectNormal, 0.0)).xy / pixel;
  float size = length(push);
  if (size > 1e-6) clip.xy += push / size * pixel * clip.w;
  gl_Position = clip;
}`;

const fragmentShader = /* glsl */`
uniform vec3 color;
void main() {
  gl_FragColor = vec4(color, 1.0);
  #include <colorspace_fragment>
}`;

/** Welds vertices at the same place. Returns the shared slot of each vertex. */
function weld(p, box, largest) {
  const grid = 1e5 / largest;
  const slots = new Map();
  const slotOf = new Uint32Array(p.count);
  for (let i = 0; i < p.count; i++) {
    const x = Math.round((p.getX(i) - box.min.x) * grid);
    const y = Math.round((p.getY(i) - box.min.y) * grid);
    const z = Math.round((p.getZ(i) - box.min.z) * grid);
    // Below 2^53: 100,001^3 is about 1e15.
    const key = (x * 100001 + y) * 100001 + z;
    let slot = slots.get(key);
    if (slot === undefined) {
      slot = slots.size;
      slots.set(key, slot);
    }
    slotOf[i] = slot;
  }
  return { slotOf, count: slots.size };
}

/**
 * A flat sheet has no back side to push out, so it gets a thin ribbon along its open
 * edges: the inner side stays on the edge, the outer side is pushed.
 */
function ribbonGeometry(source, p, slotOf, slotCount) {
  const { index } = source;
  const n = index ? index.count : p.count;
  const edges = new Map();
  for (let i = 0; i + 2 < n; i += 3) {
    const t = [0, 1, 2].map((k) => (index ? index.getX(i + k) : i + k));
    for (let k = 0; k < 3; k++) {
      const a = t[k];
      const b = t[(k + 1) % 3];
      const low = Math.min(slotOf[a], slotOf[b]);
      const key = low * slotCount + Math.max(slotOf[a], slotOf[b]);
      if (edges.has(key)) edges.set(key, null); // shared by two triangles: not on the rim
      else edges.set(key, [a, b, t[(k + 2) % 3]]);
    }
  }
  const rim = [...edges.values()].filter((edge) => edge !== null && slotOf[edge[0]] !== slotOf[edge[1]]);
  const out = Array.from({ length: slotCount }, () => new Vector3());
  const along = new Vector3();
  const away = new Vector3();
  for (const [a, b, c] of rim) {
    along.fromBufferAttribute(p, b).sub(_v.fromBufferAttribute(p, a)).normalize();
    away.fromBufferAttribute(p, a).sub(_v.fromBufferAttribute(p, c));
    away.addScaledVector(along, -away.dot(along)).normalize();
    out[slotOf[a]].add(away);
    out[slotOf[b]].add(away);
  }
  const position = new Float32Array(rim.length * 18);
  const outward = new Float32Array(rim.length * 18);
  let o = 0;
  for (const [a, b] of rim) {
    for (const [vertex, pushed] of [[a, 0], [b, 0], [b, 1], [a, 0], [b, 1], [a, 1]]) {
      _v.fromBufferAttribute(p, vertex).toArray(position, o);
      if (pushed) _v.copy(out[slotOf[vertex]]).normalize().toArray(outward, o);
      o += 3;
    }
  }
  const ribbon = new BufferGeometry();
  ribbon.setAttribute('position', new BufferAttribute(position, 3));
  ribbon.setAttribute('outward', new BufferAttribute(outward, 3));
  ribbon.userData.flat = true;
  return ribbon;
}

/** Copy of a geometry with an extra "outward" direction, smooth across hard edges. */
function shellGeometry(source) {
  const p = source.attributes.position;
  const n = source.attributes.normal;
  const count = p.count;
  source.computeBoundingBox();
  const box = source.boundingBox;
  const size = box.getSize(new Vector3());
  const largest = Math.max(size.x, size.y, size.z) || 1;
  const small = count <= SMOOTH_LIMIT;
  const { slotOf, count: slotCount } = small ? weld(p, box, largest) : {};
  const flat = Math.min(size.x, size.y, size.z) < largest * 1e-4;
  if (flat && small && !source.attributes.skinIndex) return ribbonGeometry(source, p, slotOf, slotCount);

  const outward = new Float32Array(count * 3);
  if (!n) {
    const center = box.getCenter(new Vector3());
    for (let i = 0; i < count; i++) _v.fromBufferAttribute(p, i).sub(center).normalize().toArray(outward, i * 3);
  } else if (!small) {
    for (let i = 0; i < count; i++) _v.fromBufferAttribute(n, i).toArray(outward, i * 3);
  } else {
    const sums = new Float32Array(slotCount * 3);
    for (let i = 0; i < count; i++) {
      const o = slotOf[i] * 3;
      sums[o] += n.getX(i);
      sums[o + 1] += n.getY(i);
      sums[o + 2] += n.getZ(i);
    }
    for (let i = 0; i < count; i++) _v.fromArray(sums, slotOf[i] * 3).normalize().toArray(outward, i * 3);
  }
  // Attributes are copied, not shared: disposing a geometry also frees the GPU buffers of
  // its attributes, and the model still needs its own.
  const shell = new BufferGeometry();
  shell.setAttribute('position', p.clone());
  shell.setAttribute('outward', new BufferAttribute(outward, 3));
  for (const name of ['skinIndex', 'skinWeight']) {
    if (source.attributes[name]) shell.setAttribute(name, source.attributes[name].clone());
  }
  if (source.index) shell.setIndex(source.index.clone());
  shell.userData.flat = false;
  return shell;
}

function makeMaterial(side) {
  return new ShaderMaterial({
    uniforms: { color: { value: new Color(OUTLINE_COLOR) }, pixel: { value: new Vector2(0.01, 0.01) } },
    vertexShader,
    fragmentShader,
    side,
    toneMapped: false,
  });
}

export class SelectionOutline {
  constructor() {
    this.group = new Group();
    this.group.name = 'MiniEngineOutline';
    this.group.miniEngineOverlay = true; // drawn after a look, see runtime/look/frame.js
    this.shells = new Map(); // source geometry -> shell geometry
    this.solid = null;
    this.sheet = null;
    this.marker = null;
    this.markerMaterial = null;
    this.size = new Vector2();
    const { size } = this;
    this.beforeRender = function beforeRender(renderer, scene, camera, geometry, material) {
      renderer.getDrawingBufferSize(size);
      const pixels = OUTLINE_PIXELS * renderer.getPixelRatio() * 2;
      material.uniforms.pixel.value.set(pixels / Math.max(1, size.x), pixels / Math.max(1, size.y));
      material.uniformsNeedUpdate = true;
    };
  }

  /** @param {Array} parts selected parts @param {Array<Object3D>} points transform nodes without a mesh */
  rebuild(parts, points) {
    const { group } = this;
    group.clear();
    const used = new Set();
    for (const part of parts) {
      used.add(part.geometry);
      let shell = this.shells.get(part.geometry);
      if (!shell) {
        shell = shellGeometry(part.geometry);
        this.shells.set(part.geometry, shell);
      }
      this.solid ??= makeMaterial(BackSide);
      if (shell.userData.flat) this.sheet ??= makeMaterial(DoubleSide);
      const material = shell.userData.flat ? this.sheet : this.solid;
      let mesh;
      if (part.mesh.isSkinnedMesh) {
        mesh = new SkinnedMesh(shell, material);
        mesh.skeleton = part.mesh.skeleton;
        mesh.bindMode = part.mesh.bindMode;
        mesh.bindMatrix = part.mesh.bindMatrix;
        mesh.bindMatrixInverse = part.mesh.bindMatrixInverse;
        mesh.boundingSphere = part.mesh.boundingSphere;
        mesh.updateMatrixWorld = noRaycast; // the matrices above belong to the model
      } else {
        mesh = new Mesh(shell, material);
      }
      mesh.onBeforeRender = this.beforeRender;
      this.attach(mesh, part.mesh);
    }
    for (const [source, shell] of this.shells) {
      if (used.has(source)) continue;
      shell.dispose();
      this.shells.delete(source);
    }
    for (const node of points) {
      if (!this.marker) {
        const s = 0.15;
        const c = [[s, 0, 0], [0, 0, s], [-s, 0, 0], [0, 0, -s]];
        const line = [];
        for (let i = 0; i < 4; i++) line.push(...c[i], ...c[(i + 1) % 4], ...c[i], 0, s, 0, ...c[i], 0, -s, 0);
        this.marker = new BufferGeometry();
        this.marker.setAttribute('position', new BufferAttribute(new Float32Array(line), 3));
        this.markerMaterial = new LineBasicMaterial({ color: OUTLINE_COLOR, depthTest: false, transparent: true, toneMapped: false, fog: false });
      }
      this.attach(new LineSegments(this.marker, this.markerMaterial), node);
    }
  }

  /** Follow a node without copying: both use the same world matrix object. */
  attach(object, node) {
    object.matrixAutoUpdate = false;
    object.matrixWorldAutoUpdate = false;
    object.matrixWorld = node.matrixWorld;
    object.raycast = noRaycast;
    this.group.add(object);
  }

  dispose() {
    this.group.clear();
    this.group.parent?.remove(this.group);
    for (const shell of this.shells.values()) shell.dispose();
    this.shells.clear();
    this.solid?.dispose();
    this.sheet?.dispose();
    this.marker?.dispose();
    this.markerMaterial?.dispose();
    this.solid = this.sheet = this.marker = this.markerMaterial = null;
  }
}
