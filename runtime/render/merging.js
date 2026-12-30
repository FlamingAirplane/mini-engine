// Static merging, play mode only. Objects that nothing is expected to move, that share a
// look but not a shape, become one mesh with baked world positions. If something does
// move, hide or recolour one of them, its triangles are blanked out of the merged mesh
// and the entity is drawn on its own from then on.

import { BufferAttribute, BufferGeometry, Color, Matrix3, Matrix4, Mesh, Vector3 } from '../../vendor/three/three.module.js';
import { splitSpatially } from './spatial.js';

const VERTICES_PER_MERGE = 65000; // keeps indices at 16 bits
const TOTAL_VERTICES = 400000; // memory guard for very detailed scenes
const COPIED = ['uv', 'uv1', 'uv2', 'uv3', 'tangent', 'color'];

const _v = new Vector3();
const _color = new Color();
const _normalMatrix = new Matrix3();
const _matrix = new Matrix4();
const noRaycast = () => {};

/** Part of the merge key: only geometries with the same extra data can be merged. */
export function mergeSignature(geometry) {
  const a = geometry.attributes;
  if (!a.position || !a.normal || geometry.drawRange.count !== Infinity) return null;
  if (geometry.groups.length > 1 && !geometry.index) return null;
  let out = 'pn';
  for (const name of COPIED) if (a[name]) out += `,${name}${a[name].itemSize}`;
  return out;
}

export class StaticMerge {
  /** @param {{ material, entry, colored, castShadow, receiveShadow, layer }} look */
  constructor(look, parts) {
    this.entry = look.entry;
    this.layer = look.layer;
    this.live = parts.length;
    this.indexRange = { start: 0, count: 0 };

    let vertices = 0;
    let indices = 0;
    for (const part of parts) {
      const g = part.geometry;
      vertices += g.attributes.position.count;
      indices += g.index ? g.index.count : g.attributes.position.count;
    }
    const position = new Float32Array(vertices * 3);
    const normal = new Float32Array(vertices * 3);
    const index = vertices > 65535 ? new Uint32Array(indices) : new Uint16Array(indices);
    const color = look.colored ? new Float32Array(vertices * 3) : null;
    const rough = look.perVertex ? new Float32Array(vertices) : null; // see applyPerVertex in materials.js
    const metal = look.perVertex ? new Float32Array(vertices) : null;
    const extra = [];
    const first = parts[0].geometry.attributes;
    for (const name of COPIED) {
      if (!first[name] || (name === 'color' && color)) continue;
      const size = first[name].itemSize;
      extra.push({ name, size, array: new Float32Array(vertices * size) });
    }

    let v0 = 0;
    let i0 = 0;
    for (const part of parts) {
      const g = part.geometry;
      const { position: p, normal: n } = g.attributes;
      _matrix.fromArray(part.elements);
      _normalMatrix.getNormalMatrix(_matrix);
      const mirrored = _matrix.determinant() < 0;
      if (color) _color.set(look.colorOf?.(part.record) ?? part.record.color ?? '#ffffff');
      if (rough) {
        rough.fill(part.mergeRough, v0, v0 + p.count);
        metal.fill(part.mergeMetal, v0, v0 + p.count);
      }
      for (let i = 0; i < p.count; i++) {
        const o = (v0 + i) * 3;
        _v.fromBufferAttribute(p, i).applyMatrix4(_matrix).toArray(position, o);
        _v.fromBufferAttribute(n, i).applyMatrix3(_normalMatrix).normalize().toArray(normal, o);
        if (color) _color.toArray(color, o);
      }
      for (const { name, size, array } of extra) {
        const source = g.attributes[name];
        for (let i = 0; i < source.count; i++) {
          if (name === 'tangent') {
            _v.fromBufferAttribute(source, i).transformDirection(_matrix).toArray(array, (v0 + i) * 4);
            array[(v0 + i) * 4 + 3] = source.getW(i) * (mirrored ? -1 : 1);
            continue;
          }
          for (let k = 0; k < size; k++) array[(v0 + i) * size + k] = source.getComponent(i, k);
        }
      }
      const count = g.index ? g.index.count : p.count;
      for (let i = 0; i < count; i++) {
        // Mirrored objects turn their triangles inside out; swap two corners back.
        const from = mirrored ? i - (i % 3) + [0, 2, 1][i % 3] : i;
        index[i0 + i] = v0 + (g.index ? g.index.getX(from) : from);
      }
      part.merge = this;
      part.mergeStart = i0;
      part.mergeCount = count;
      v0 += p.count;
      i0 += count;
    }

    const geometry = new BufferGeometry();
    geometry.setAttribute('position', new BufferAttribute(position, 3));
    geometry.setAttribute('normal', new BufferAttribute(normal, 3));
    if (color) geometry.setAttribute('color', new BufferAttribute(color, 3));
    if (rough) {
      geometry.setAttribute('aRough', new BufferAttribute(rough, 1));
      geometry.setAttribute('aMetal', new BufferAttribute(metal, 1));
    }
    for (const { name, size, array } of extra) geometry.setAttribute(name, new BufferAttribute(array, size));
    geometry.setIndex(new BufferAttribute(index, 1));
    geometry.computeBoundingSphere();

    const mesh = new Mesh(geometry, look.material);
    mesh.name = 'MiniEngineMerge';
    mesh.castShadow = look.castShadow;
    mesh.receiveShadow = look.receiveShadow;
    mesh.matrixAutoUpdate = false;
    mesh.matrixWorldAutoUpdate = false;
    mesh.raycast = noRaycast;
    this.parts = parts;
    this.mesh = mesh;
    this.vertices = vertices;
    this.layer.add(mesh);
  }

  /** Blank out one part. Returns true when nothing is left. */
  evict(part) {
    const attribute = this.mesh.geometry.index;
    attribute.array.fill(0, part.mergeStart, part.mergeStart + part.mergeCount);
    attribute.addUpdateRange(part.mergeStart, part.mergeCount);
    attribute.needsUpdate = true;
    part.merge = null;
    this.live -= 1;
    return this.live === 0;
  }

  dispose() {
    for (const part of this.parts) if (part.merge === this) part.merge = null;
    this.parts = [];
    this.layer.remove(this.mesh);
    this.mesh.geometry.dispose();
  }
}

/**
 * Build merged meshes from candidate parts.
 * @param {Map<string, Array>} groups merge key -> parts
 * @param {(part) => object} lookOf returns { material, entry, colored, castShadow, receiveShadow, layer }
 * @param {number} used vertices already merged
 */
export function buildMerges(groups, lookOf, used = 0) {
  const out = [];
  let total = used;
  const weight = (part) => part.geometry.attributes.position.count;
  for (const parts of groups.values()) {
    if (parts.length < 2) continue;
    for (const group of splitSpatially(parts, weight, VERTICES_PER_MERGE)) {
      if (group.length < 2) continue;
      let vertices = 0;
      for (const part of group) vertices += weight(part);
      if (total + vertices > TOTAL_VERTICES) continue;
      total += vertices;
      out.push(new StaticMerge(lookOf(group[0]), group));
    }
  }
  return out;
}
