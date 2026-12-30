// Navigation: orbit (via OrbitControls) and a small fly camera (WASD + drag look,
// with touch axes supplied by the editor's on-screen controls). No per-frame
// allocations: all vectors are preallocated.

import * as THREE from '../vendor/three/three.module.js';

const FLY_LOOK_SPEED = 0.0026; // radians per CSS pixel
const PITCH_LIMIT = Math.PI / 2 - 0.02;
const MOVE_KEYS = new Set(['w', 'a', 's', 'd', 'q', 'e', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright', 'shift']);

function isTypingTarget(target) {
  return target instanceof HTMLElement && (
    target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable
  );
}

/**
 * @param {object} options
 * @param {HTMLCanvasElement} options.canvas
 * @param {THREE.PerspectiveCamera} options.camera
 * @param {import('../vendor/three/controls/OrbitControls.js').OrbitControls} options.controls
 * @param {number} [options.speed] fly speed in metres per second
 * @param {() => void} [options.onChange] called when the fly camera moved (draw a new frame)
 * @param {(on: boolean) => void} [options.onHold] pass it to fly while the right mouse button is held
 *   and W A S D Q E are pressed, as in Unreal; it switches the fly camera on and off again
 */
export function createNavigation({ canvas, camera, controls, speed = 4.5, onChange = () => {}, onHold }) {
  let mode = 'orbit';
  let disposed = false;
  let yaw = 0;
  let pitch = 0;
  let cameraUsesYawPitch = false;
  const keys = new Set();
  const touch = { forward: 0, strafe: 0, up: 0, sprint: false };
  const look = { pointerId: null, lastX: 0, lastY: 0 };

  // Preallocated temporaries (no allocations in the frame loop).
  const forward = new THREE.Vector3();
  const right = new THREE.Vector3();
  const move = new THREE.Vector3();
  const lookDir = new THREE.Vector3();
  const box = new THREE.Box3();
  const boxSize = new THREE.Vector3();
  const boxCenter = new THREE.Vector3();

  camera.rotation.order = 'YXZ';

  function readYawPitchFromCamera() {
    camera.getWorldDirection(lookDir);
    pitch = Math.asin(THREE.MathUtils.clamp(lookDir.y, -1, 1));
    yaw = Math.atan2(-lookDir.x, -lookDir.z);
    cameraUsesYawPitch = true;
    applyYawPitch();
  }

  function applyYawPitch() {
    camera.rotation.set(pitch, yaw, 0, 'YXZ');
    onChange();
  }

  function setMode(nextMode) {
    if (nextMode !== 'orbit' && nextMode !== 'fly') return mode;
    if (nextMode === mode) return mode;
    if (nextMode === 'fly') {
      controls.enabled = false;
      readYawPitchFromCamera();
      mode = 'fly';
    } else {
      // Keep looking where we were: put the orbit target in front of the camera.
      camera.getWorldDirection(lookDir);
      controls.target.copy(camera.position).addScaledVector(lookDir, 4);
      controls.enabled = true;
      controls.update();
      cameraUsesYawPitch = false;
      mode = 'orbit';
      keys.clear();
    }
    return mode;
  }

  // ---- fly look (mouse drag or one finger drag) ----
  let rightPointer = null; // the mouse, while its right button is down on the canvas
  let holding = false; // flying only as long as that button stays down
  const HOLD_KEYS = new Set(['w', 'a', 's', 'd', 'q', 'e']);

  function endHold() {
    rightPointer = null;
    if (!holding) return;
    holding = false;
    look.pointerId = null;
    onHold(false);
  }
  function onRightUp(event) {
    if (event.pointerId === rightPointer?.id && !(event.buttons & 2)) endHold();
  }
  function onRightMove(event) {
    if (event.pointerId !== rightPointer?.id) return;
    if (!(event.buttons & 2)) { endHold(); return; }
    rightPointer.x = event.clientX;
    rightPointer.y = event.clientY;
  }

  function onPointerDown(event) {
    if (onHold && event.pointerType === 'mouse' && event.button === 2 && mode === 'orbit' && controls.enabled && !disposed) {
      rightPointer = { id: event.pointerId, x: event.clientX, y: event.clientY };
    }
    if (mode !== 'fly' || disposed) return;
    if (event.pointerType === 'mouse' && event.button !== 0 && event.button !== 2) return;
    if (look.pointerId !== null) return;
    look.pointerId = event.pointerId;
    look.lastX = event.clientX;
    look.lastY = event.clientY;
    try { canvas.setPointerCapture(event.pointerId); } catch { /* not fatal */ }
  }

  function onPointerMove(event) {
    if (mode !== 'fly' || event.pointerId !== look.pointerId) return;
    const dx = event.clientX - look.lastX;
    const dy = event.clientY - look.lastY;
    look.lastX = event.clientX;
    look.lastY = event.clientY;
    yaw -= dx * FLY_LOOK_SPEED;
    pitch = THREE.MathUtils.clamp(pitch - dy * FLY_LOOK_SPEED, -PITCH_LIMIT, PITCH_LIMIT);
    applyYawPitch();
  }

  function endLook(event) {
    if (event.pointerId !== look.pointerId) return;
    look.pointerId = null;
    try { canvas.releasePointerCapture(event.pointerId); } catch { /* already released */ }
  }

  // ---- keyboard ----
  function onKeyDown(event) {
    if (rightPointer && mode === 'orbit' && HOLD_KEYS.has(event.key.toLowerCase()) && !disposed && !isTypingTarget(event.target) && !event.ctrlKey && !event.metaKey && !event.altKey) {
      holding = true;
      look.pointerId = rightPointer.id;
      look.lastX = rightPointer.x;
      look.lastY = rightPointer.y;
      onHold(true);
    }
    if (mode !== 'fly' || disposed || isTypingTarget(event.target) || event.ctrlKey || event.metaKey || event.altKey) return;
    const key = event.key.toLowerCase();
    if (MOVE_KEYS.has(key)) {
      keys.add(key);
      event.preventDefault();
    }
  }

  function onKeyUp(event) {
    keys.delete(event.key.toLowerCase());
  }

  function clearKeys() {
    keys.clear();
    endHold();
  }

  canvas.addEventListener('pointerdown', onPointerDown);
  canvas.addEventListener('pointermove', onPointerMove);
  canvas.addEventListener('pointerup', endLook);
  canvas.addEventListener('pointercancel', endLook);
  window.addEventListener('keydown', onKeyDown);
  window.addEventListener('keyup', onKeyUp);
  window.addEventListener('pointermove', onRightMove);
  window.addEventListener('pointerup', onRightUp);
  window.addEventListener('pointercancel', onRightUp);
  window.addEventListener('blur', clearKeys);

  /** Advance the fly camera. Call once per frame with seconds since last frame. */
  function update(dt) {
    if (disposed || mode !== 'fly') return;
    if (!cameraUsesYawPitch) applyYawPitch();
    const step = Math.min(0.1, dt);

    let axisForward = touch.forward;
    let axisStrafe = touch.strafe;
    let axisUp = touch.up;
    if (keys.has('w') || keys.has('arrowup')) axisForward += 1;
    if (keys.has('s') || keys.has('arrowdown')) axisForward -= 1;
    if (keys.has('d') || keys.has('arrowright')) axisStrafe += 1;
    if (keys.has('a') || keys.has('arrowleft')) axisStrafe -= 1;
    if (keys.has('e')) axisUp += 1;
    if (keys.has('q')) axisUp -= 1;

    if (axisForward === 0 && axisStrafe === 0 && axisUp === 0) return;

    // Forward includes pitch so W flies where you look; strafing stays level.
    const cp = Math.cos(pitch);
    forward.set(-Math.sin(yaw) * cp, Math.sin(pitch), -Math.cos(yaw) * cp);
    right.set(Math.cos(yaw), 0, -Math.sin(yaw));
    move.set(0, 0, 0)
      .addScaledVector(forward, axisForward)
      .addScaledVector(right, axisStrafe);
    move.y += axisUp;
    if (move.lengthSq() > 1) move.normalize();

    const sprinting = keys.has('shift') || touch.sprint;
    const distance = speed * (sprinting ? 3 : 1) * step;
    camera.position.addScaledVector(move, distance);
    onChange();
  }

  /** Touch/on-screen controller input; each axis is -1..1. */
  function setTouchAxes({ forward: f = 0, strafe: s = 0, up: u = 0, sprint = false } = {}) {
    touch.forward = THREE.MathUtils.clamp(f, -1, 1);
    touch.strafe = THREE.MathUtils.clamp(s, -1, 1);
    touch.up = THREE.MathUtils.clamp(u, -1, 1);
    touch.sprint = Boolean(sprint);
  }

  /**
   * Frame an object (or a point). In orbit mode this moves the camera and orbit target;
   * in fly mode it backs the camera up along the current view direction so the point is centred.
   * @param {THREE.Object3D | THREE.Vector3 | null} targetObject
   */
  function focus(targetObject) {
    let center;
    let radius = 0.5;
    if (targetObject && targetObject.isVector3) {
      center = targetObject;
    } else if (targetObject && targetObject.isObject3D) {
      targetObject.updateWorldMatrix(true, true);
      box.setFromObject(targetObject);
      if (box.isEmpty()) {
        targetObject.getWorldPosition(boxCenter);
        center = boxCenter;
        radius = 0.25;
      } else {
        box.getCenter(boxCenter);
        box.getSize(boxSize);
        center = boxCenter;
        radius = Math.max(0.25, boxSize.length() * 0.5);
      }
    } else {
      return false;
    }

    const fov = THREE.MathUtils.degToRad(camera.fov || 50);
    const fitRadius = radius / Math.sin(fov / 2);
    const distance = Math.max(0.8, fitRadius * 1.35);

    if (mode === 'fly') {
      // Keep the camera's approach direction; place it beside the target and look at it.
      camera.getWorldDirection(lookDir);
      camera.position.copy(center).addScaledVector(lookDir, -distance);
      yaw = Math.atan2(-lookDir.x, -lookDir.z);
      pitch = Math.asin(THREE.MathUtils.clamp(lookDir.y, -1, 1));
      applyYawPitch();
    } else {
      camera.getWorldDirection(lookDir);
      controls.target.copy(center);
      camera.position.copy(center).addScaledVector(lookDir, -distance);
      controls.update();
    }
    return true;
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    canvas.removeEventListener('pointerdown', onPointerDown);
    canvas.removeEventListener('pointermove', onPointerMove);
    canvas.removeEventListener('pointerup', endLook);
    canvas.removeEventListener('pointercancel', endLook);
    window.removeEventListener('keydown', onKeyDown);
    window.removeEventListener('keyup', onKeyUp);
    window.removeEventListener('pointermove', onRightMove);
    window.removeEventListener('pointerup', onRightUp);
    window.removeEventListener('pointercancel', onRightUp);
    window.removeEventListener('blur', clearKeys);
    keys.clear();
  }

  return {
    get mode() { return mode; },
    setMode,
    update,
    focus,
    setTouchAxes,
    clearKeys,
    dispose,
  };
}
