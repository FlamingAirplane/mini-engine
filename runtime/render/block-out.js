// Block-out shapes for the renderer: turns the pure geometry from core/block-out.js into a BufferGeometry.
// A block-out is one entity with an optional `repeat`; copies are made at run time only.

import { BufferGeometry, Float32BufferAttribute, Uint16BufferAttribute, Uint32BufferAttribute } from '../../vendor/three/three.module.js';
import { buildBlockOut, repeatCopies } from '../../core/block-out.js';

/** Where every runtime copy of a block-out belongs: { x, y, z, angle }, angle a yaw about y. */
export function blockOutCopies(spec) {
  return repeatCopies(spec?.repeat);
}

export function blockOutGeometry(spec, options) {
  const built = buildBlockOut(spec, options);
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(built.positions, 3));
  geometry.setAttribute('normal', new Float32BufferAttribute(built.normals, 3));
  geometry.setAttribute('uv', new Float32BufferAttribute(built.uvs, 2));
  const Index = built.positions.length / 3 > 65535 ? Uint32BufferAttribute : Uint16BufferAttribute;
  geometry.setIndex(new Index(built.indices, 1));
  geometry.computeBoundingBox();
  return geometry;
}
