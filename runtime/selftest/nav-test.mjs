import * as THREE from '../../vendor/three/three.module.js';
import assert from 'node:assert/strict';
globalThis.HTMLElement = class {};
class FakeTarget { constructor() { this.listeners = {}; } addEventListener(t, fn) { (this.listeners[t] ??= []).push(fn); } removeEventListener(t, fn) { this.listeners[t] = (this.listeners[t] || []).filter(f => f !== fn); } dispatch(t, ev) { for (const fn of this.listeners[t] || []) fn(ev); } }
const { createNavigation } = await import('../../runtime/navigation.js');
const canvas = new FakeTarget(); canvas.setPointerCapture = () => {}; canvas.releasePointerCapture = () => {};
const win = new FakeTarget();
globalThis.window = win;
const camera = new THREE.PerspectiveCamera(50, 1.6, 0.05, 200);
camera.position.set(0, 2, 8);
camera.lookAt(0, 1, 0);
const controls = { enabled: true, target: new THREE.Vector3(0, 1, 0), update() {} };
const nav = createNavigation({ canvas, camera, controls });
// orbit -> fly
assert.equal(nav.mode, 'orbit');
assert.equal(nav.setMode('fly'), 'fly');
assert.equal(controls.enabled, false);
const before = camera.position.clone();
const dir0 = camera.getWorldDirection(new THREE.Vector3());
// press W and update 1 second in 60 steps
win.dispatch('keydown', { key: 'w', preventDefault() {}, target: null });
for (let i = 0; i < 60; i++) nav.update(1 / 60);
win.dispatch('keyup', { key: 'w', target: null });
const moved = camera.position.clone().sub(before);
assert.ok(Math.abs(moved.length() - 4.5) < 0.1, `moved ${moved.length()}`);
assert.ok(moved.clone().normalize().dot(dir0) > 0.999, 'moves along view direction');
// drag look
const dirBefore = camera.getWorldDirection(new THREE.Vector3());
canvas.dispatch('pointerdown', { pointerId: 1, pointerType: 'mouse', button: 0, clientX: 100, clientY: 100 });
canvas.dispatch('pointermove', { pointerId: 1, clientX: 200, clientY: 100 });
canvas.dispatch('pointerup', { pointerId: 1 });
const dirAfter = camera.getWorldDirection(new THREE.Vector3());
assert.ok(dirAfter.x > dirBefore.x + 0.1, 'drag right looks right: ' + dirAfter.toArray());
// touch axes
const p0 = camera.position.clone();
nav.setTouchAxes({ forward: 1, strafe: 0, up: 0 });
for (let i = 0; i < 60; i++) nav.update(1 / 60);
nav.setTouchAxes({});
assert.ok(camera.position.distanceTo(p0) > 4, 'touch forward moves');
// pitch clamp
canvas.dispatch('pointerdown', { pointerId: 2, pointerType: 'touch', button: 0, clientX: 0, clientY: 0 });
canvas.dispatch('pointermove', { pointerId: 2, clientX: 0, clientY: -100000 });
canvas.dispatch('pointerup', { pointerId: 2 });
const up = camera.getWorldDirection(new THREE.Vector3());
assert.ok(up.y > 0.99 && up.y <= 1, 'pitch clamped near straight up');
// focus in fly mode
const target = new THREE.Mesh(new THREE.BoxGeometry(2, 2, 2), new THREE.MeshBasicMaterial());
target.position.set(3, 1, -4); target.updateMatrixWorld(true);
nav.focus(target);
const c = new THREE.Vector3(3, 1, -4);
const d = camera.position.distanceTo(c);
const lookAt = new THREE.Vector3(); camera.getWorldDirection(lookAt);
const toCenter = c.clone().sub(camera.position).normalize();
assert.ok(d > 2 && d < 10, `focus distance ${d}`);
assert.ok(lookAt.dot(toCenter) > 0.999, 'focus centres target');
// back to orbit keeps view direction
const dirFly = camera.getWorldDirection(new THREE.Vector3());
assert.equal(nav.setMode('orbit'), 'orbit');
assert.equal(controls.enabled, true);
const dirOrbit = camera.getWorldDirection(new THREE.Vector3());
assert.ok(dirOrbit.dot(dirFly) > 0.999, 'orbit keeps view direction after switch');
// focus in orbit
const beforeT = controls.target.clone();
nav.focus(target);
assert.ok(controls.target.distanceTo(c) < 1e-6, 'orbit target centres on object');
nav.dispose();
console.log('navigation node checks passed');
