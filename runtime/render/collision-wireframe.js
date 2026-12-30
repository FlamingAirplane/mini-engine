// Debug collision-shape wireframe overlay for Play. Renderer-only: no DOM, no physics import.
// Feed world-space line pairs from physics.debugLines(): six finite numbers per segment.

import {
  BufferAttribute, BufferGeometry, Color, DynamicDrawUsage, LineBasicMaterial, LineSegments,
} from '../../vendor/three/three.module.js';

export const DEBUG_WIREFRAME_COLOR = '#5fd7ff';

const noRaycast = () => {};

export class CollisionWireframe {
  /**
   * @param {object} [options]
   * @param {string|number|Color} [options.color] line colour (default cyan)
   * @param {number} [options.opacity] opacity from 0 to 1 (default 1)
   */
  constructor({ color = DEBUG_WIREFRAME_COLOR, opacity = 1 } = {}) {
    this.geometry = new BufferGeometry();
    this.geometry.setDrawRange(0, 0);
    this.material = new LineBasicMaterial({
      color: color instanceof Color ? color : new Color(color),
      opacity,
      transparent: true,
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
      fog: false,
    });
    this.object = new LineSegments(this.geometry, this.material);
    this.object.name = 'MiniEngineCollisionWireframe';
    this.object.visible = false;
    this.object.frustumCulled = false;
    this.object.matrixAutoUpdate = false;
    this.object.renderOrder = 1000;
    this.object.raycast = noRaycast;
    this.object.miniEngineOverlay = true; // drawn after a look, see runtime/look/frame.js
    this.object.userData.isMiniEngineDebug = true;
    this.lines = 0;
    this.disposed = false;
    this.attribute = null;
    this.capacity = 0; // line pairs the buffer can hold
  }

  /** Number of line segments currently drawn. */
  get count() { return this.lines; }

  get visible() { return this.object.visible; }

  /** Switch the overlay on or off; returns its new visibility. */
  setVisible(on) {
    if (this.disposed) return false;
    this.object.visible = Boolean(on);
    return this.object.visible;
  }

  /** Flip on/off; returns its new visibility. */
  toggle() { return this.setVisible(!this.object.visible); }

  /**
   * Replace the drawn lines. `lines` holds six finite numbers per segment (ax, ay, az, bx, by, bz)
   * in world space, or null/empty to draw nothing. Bad input throws TypeError and keeps the old lines.
   */
  update(lines) {
    if (this.disposed) throw new Error('CollisionWireframe has been disposed');
    if (lines === null || lines === undefined) lines = [];
    if (!(Array.isArray(lines) || ArrayBuffer.isView(lines)) || typeof lines.length !== 'number') {
      throw new TypeError('Collision wireframe lines must be an array or typed array');
    }
    const length = lines.length;
    if (length % 6 !== 0) throw new TypeError('Collision wireframe lines need six numbers per segment');
    for (let i = 0; i < length; i++) {
      if (typeof lines[i] !== 'number' || !Number.isFinite(lines[i])) {
        throw new TypeError(`Collision wireframe line value at ${i} must be a finite number`);
      }
    }
    const count = length / 6;
    if (count === 0) {
      this.geometry.setDrawRange(0, 0);
      this.lines = 0;
      return;
    }
    if (count > this.capacity) {
      this.capacity = Math.max(count, this.capacity * 2, 16); // line pairs
      this.attribute = new BufferAttribute(new Float32Array(this.capacity * 6), 3);
      this.attribute.setUsage(DynamicDrawUsage);
      this.geometry.setAttribute('position', this.attribute);
    }
    this.attribute.array.set(lines); // copy: the caller may reuse its array
    this.attribute.needsUpdate = true;
    this.geometry.setDrawRange(0, count * 2);
    this.lines = count;
  }

  /** Frees the GPU resources and detaches the overlay. Safe to call twice. */
  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.object.removeFromParent();
    this.geometry.dispose();
    this.material.dispose();
    this.attribute = null;
    this.lines = 0;
  }
}
