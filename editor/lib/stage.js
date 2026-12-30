// The 3D side of the editor: selection, clicking, the move/turn/size handles, light markers,
// solid-shape lines and camera navigation. It never edits the scene itself; it reports
// finished handle moves through onTransform and the editor turns them into commands.

import * as THREE from '../../vendor/three/three.module.js';
import { TransformControls } from '../../vendor/three/controls/TransformControls.js';
import { createViewport } from '../../runtime/viewport.js';
import { createNavigation } from '../../runtime/navigation.js';
import { applySceneSettings, findEntityIdFromObject } from '../../runtime/scene-view.js';
import { readTransform } from './edits.js';
import { soundRayLines } from './ray-edits.js';

const MODES = { move: 'translate', turn: 'rotate', size: 'scale' };
const EDIT_FOV = 45; // degrees, for looking at the scene from outside
const CLICK_SLOP = 6; // CSS pixels a pointer may drift and still count as a click

function markerTexture(kind) {
  const size = 96;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const g = canvas.getContext('2d');
  g.beginPath();
  g.arc(48, 48, 40, 0, Math.PI * 2);
  g.fillStyle = kind === 'light' ? '#ffcf70' : '#a9c3e8';
  g.fill();
  g.lineWidth = 7;
  g.strokeStyle = '#10141c';
  g.stroke();
  g.beginPath();
  if (kind === 'light') {
    for (let i = 0; i < 8; i++) {
      const a = (i * Math.PI) / 4;
      g.moveTo(48 + Math.cos(a) * 17, 48 + Math.sin(a) * 17);
      g.lineTo(48 + Math.cos(a) * 27, 48 + Math.sin(a) * 27);
    }
    g.moveTo(59, 48);
    g.arc(48, 48, 11, 0, Math.PI * 2);
  } else {
    g.moveTo(48, 26); g.lineTo(48, 70);
    g.moveTo(26, 48); g.lineTo(70, 48);
  }
  g.lineWidth = 6;
  g.lineCap = 'round';
  g.stroke();
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

export function createStage({ canvas, onPick, onTransform, onStats, mood, onHoldFly }) {
  const viewport = createViewport({ canvas, onStats, seeThrough: true }); // Play may show a YouTube screen
  const { controls, editorCamera } = viewport;
  const navigation = createNavigation({ canvas, camera: editorCamera, controls, onChange: viewport.requestRender, onHold: onHoldFly });
  viewport.addFrameCallback((dt) => navigation.update(dt));

  let sceneView = null;
  let scene = null;
  let selectedId = null;
  let tool = 'move';
  let locked = false; // play mode
  let showSolids = false;
  let gameView = false; // G: the view without helpers, as the game looks
  const bare = () => locked || gameView;
  let grid = true;
  let colliderLines = null;
  const hidden = new Set();

  // The scene as it is drawn: a mood may lie over it (lib/mood-view.js). Edits read `scene`.
  const drawn = () => mood?.scene() ?? scene;
  const moodHides = (id) => !locked && Boolean(mood?.hides(id));

  // ---- helpers that are never part of the scene ----
  const helpers = new THREE.Group();
  helpers.name = 'EditorHelpers';
  viewport.scene.add(helpers);
  const markers = new Map();
  const markerMaterials = {};
  const markerMaterial = (kind) => {
    markerMaterials[kind] ??= new THREE.SpriteMaterial({
      map: markerTexture(kind), depthTest: false, transparent: true, sizeAttenuation: false, toneMapped: false, fog: false,
    });
    return markerMaterials[kind];
  };

  const lineMaterial = (color) => new THREE.LineBasicMaterial({ color, depthTest: false, transparent: true, toneMapped: false, fog: false });
  const boxHelper = new THREE.BoxHelper(new THREE.Object3D(), '#ffb454');
  boxHelper.material.dispose();
  boxHelper.material = lineMaterial('#ffb454');
  boxHelper.visible = false;
  helpers.add(boxHelper);
// The box around a selected reflection point's area (size x, y, z).
const probeBox = new THREE.LineSegments(
  new THREE.EdgesGeometry(new THREE.BoxGeometry(1, 1, 1)),
  lineMaterial('#ffb454'),
);
probeBox.frustumCulled = false;
probeBox.visible = false;
helpers.add(probeBox);
  const aim = new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3(0, -1, 0)]), lineMaterial('#ffcf70'));
  aim.frustumCulled = false;
  aim.visible = false;
  helpers.add(aim);
  const solids = new THREE.Group();
  helpers.add(solids);
  const solidMaterial = lineMaterial('#7ee0a1');
  // The sound rays of the selected object, for checking only (docs/design/ray-sound.md, section 9).
  const rays = new THREE.Group();
  helpers.add(rays);
  const rayMaterial = { clear: lineMaterial('#7ee0a1'), blocked: lineMaterial('#ff6b6b'), round: lineMaterial('#ffcf70') };
  let showRays = false;

  // ---- handles ----
  const gizmo = new TransformControls(editorCamera, canvas);
  gizmo.setSize(matchMedia('(pointer: coarse)').matches ? 1.25 : 0.9);
  const gizmoHelper = gizmo.getHelper();
  viewport.scene.add(gizmoHelper);
  let gizmoHeld = false; // this press began on a handle
  let gizmoUsed = false; // and moved the object
  let held = null; // the entity as it was when the drag began
  const pressed = new Set(); // pointers that are down on the canvas
  gizmo.addEventListener('change', viewport.requestRender);
  gizmo.addEventListener('dragging-changed', (event) => {
    if (event.value) {
      gizmoHeld = true;
      gizmoUsed = false;
      held = scene.get(selectedId);
      steerView();
      return;
    }
    const wasHeld = held;
    held = null;
    steerView();
    if (wasHeld && gizmo.object) onTransform(wasHeld.id, readTransform(gizmo.object));
  });
  /** The rest of a press that began on a handle must not turn the view, even when the drag ended early. */
  function steerView() {
    if (navigation.mode === 'orbit') viewport.setControlsEnabled(!locked && !gizmo.dragging && !(gizmoHeld && pressed.size > 0));
  }

  // One rule for a drag that is interrupted: Esc throws it away; anything else first lets go of
  // the handle, so the drag counts as one undo step, and then does its own work.
  function letGo() {
    if (!gizmo.dragging) return;
    gizmoUsed = true;
    gizmo.dragging = false;
    gizmo.axis = null;
  }
  /** Ends the drag without telling anyone. The object goes back, unless it is no longer the same one. */
  function dropDrag({ back = true } = {}) {
    if (!gizmo.dragging) return;
    if (back) gizmo.reset();
    held = null;
    letGo();
    refreshHelpers();
  }
  const MODIFIERS = new Set(['Shift', 'Control', 'Alt', 'AltGraph', 'Meta', 'CapsLock']);
  addEventListener('keydown', (event) => {
    if (!gizmo.dragging || MODIFIERS.has(event.key)) return;
    if (event.key !== 'Escape') { letGo(); return; }
    dropDrag();
    event.preventDefault();
    event.stopPropagation(); // this Esc is used up; the object stays selected
  }, true);
  addEventListener('blur', letGo);
  addEventListener('pointerdown', letGo, true); // a second finger, anywhere
  canvas.addEventListener('lostpointercapture', letGo);
  canvas.addEventListener('pointermove', (event) => { if (event.pointerType === 'mouse' && !(event.buttons & 1)) letGo(); }, true);
  gizmo.addEventListener('objectChange', () => {
    gizmoUsed = true;
    const object = gizmo.object;
    if (selectedId && object) sceneView?.setLocalTransform?.(selectedId, object.position, object.quaternion, object.scale);
    refreshHelpers();
  });

  // ---- picking ----
  const raycaster = new THREE.Raycaster();
  const ndc = new THREE.Vector2();
  const hits = [];
  let down = null;
  let lastClick = { x: -1000, y: -1000 };

  const isShown = (object) => {
    for (let o = object; o; o = o.parent) if (!o.visible) return false;
    return true;
  };

  function castAt(clientX, clientY) {
    const rect = canvas.getBoundingClientRect();
    ndc.set(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1);
    raycaster.setFromCamera(ndc, editorCamera);
  }

  function hitScene(skipId = null) {
    if (!sceneView) return null;
    if (sceneView.pick) {
      const own = skipId ? sceneView.objectForEntity(skipId) : null;
      if (!own) return sceneView.pick(raycaster);
      const { visible } = own;
      own.visible = false; // look through the object itself
      try {
        return sceneView.pick(raycaster);
      } finally {
        own.visible = visible;
      }
    }
    hits.length = 0;
    raycaster.intersectObjects(sceneView.root.children, true, hits);
    for (const hit of hits) {
      const id = findEntityIdFromObject(hit.object);
      if (!id || !isShown(hit.object)) continue;
      if (skipId && (id === skipId || scene.descendants(skipId).some((e) => e.id === id))) continue;
      return { id, point: hit.point, distance: hit.distance };
    }
    return null;
  }

  function pickAt(clientX, clientY) {
    castAt(clientX, clientY);
    // Markers are drawn on top of everything, so they win.
    const marker = raycaster.intersectObjects([...markers.values()].filter((m) => m.visible), false)[0];
    return marker ? { id: marker.object.userData.markerFor, marker: true } : hitScene();
  }

  canvas.addEventListener('pointerdown', (event) => {
    if (event.isPrimary) pressed.clear(); // whatever was there, its release never arrived
    pressed.add(event.pointerId);
    gizmo.enabled = pressed.size === 1; // the handles would follow both fingers
    if (pressed.size === 1) {
      gizmoHeld = false;
      steerView();
    }
  }, true);
  canvas.addEventListener('pointerdown', (event) => {
    down = pressed.size === 1 && event.button === 0 ? { x: event.clientX, y: event.clientY, id: event.pointerId } : null;
    if (pressed.size === 1 && !gizmo.dragging) gizmoUsed = false;
  });
  const lift = (event) => {
    letGo(); // after a normal release the handles have done this themselves
    pressed.delete(event.pointerId);
    if (pressed.size === 0) gizmo.enabled = true;
    steerView();
    const start = down;
    if (!start || event.pointerId !== start.id) return;
    down = null;
    if (event.type === 'pointercancel' || locked || gizmoUsed) return;
    if (Math.hypot(event.clientX - start.x, event.clientY - start.y) > CLICK_SLOP) return;
    // No time limit: slow hands and slow phones must be able to reach a part too.
    const again = Math.hypot(event.clientX - lastClick.x, event.clientY - lastClick.y) < CLICK_SLOP * 3;
    lastClick = { x: event.clientX, y: event.clientY };
    const hit = pickAt(event.clientX, event.clientY);
    // The handles can cover a small object. A click that moved nothing means what is behind them,
    // but a handle with only sky behind it must not drop the selection.
    if (gizmoHeld && !hit) return;
    onPick(hit?.id ?? null, { marker: hit?.marker === true, again });
  };
  canvas.addEventListener('pointerup', lift);
  canvas.addEventListener('pointercancel', lift);

  // ---- keeping helpers in step ----
  const worldPosition = new THREE.Vector3();
  const from = new THREE.Vector3();
  const to = new THREE.Vector3();

  function refreshHelpers() {
    const object = selectedId ? sceneView?.objectForEntity(selectedId) : null;
    for (const [id, sprite] of markers) {
      const target = sceneView?.objectForEntity(id);
      if (!target) continue;
      target.updateWorldMatrix(true, false);
      sprite.position.setFromMatrixPosition(target.matrixWorld);
      sprite.visible = !bare() && isShown(target);
    }
    const isMarker = selectedId && markers.has(selectedId);
    boxHelper.visible = Boolean(object) && !bare() && !isMarker && !sceneView.setSelection && isShown(object);
    if (boxHelper.visible) boxHelper.setFromObject(object);
    const probe = selectedId ? scene?.get(selectedId)?.components.reflection : null;
    if (probe && object) {
      const size = probe.size ?? [4, 3, 4];
      object.updateWorldMatrix(true, false);
      probeBox.position.setFromMatrixPosition(object.matrixWorld);
      probeBox.scale.set(size[0], size[1], size[2]);
      probeBox.visible = !bare() && isShown(object);
    } else {
      probeBox.visible = false;
    }

    const light = selectedId ? scene?.get(selectedId)?.components.light : null;
    aim.visible = Boolean(object && light && !bare() && (light.type === 'directional' || light.type === 'spot'));
    if (aim.visible) {
      object.updateWorldMatrix(true, false);
      from.setFromMatrixPosition(object.matrixWorld);
      if (light.type === 'spot') to.set(0, -2, 0).applyMatrix4(object.matrixWorld);
      else if (object.parent) to.setFromMatrixPosition(object.parent.matrixWorld);
      aim.geometry.attributes.position.setXYZ(0, from.x, from.y, from.z);
      aim.geometry.attributes.position.setXYZ(1, to.x, to.y, to.z);
      aim.geometry.attributes.position.needsUpdate = true;
    }
    for (const line of solids.children) {
      const target = sceneView?.objectForEntity(line.userData.solidFor);
      if (!target) continue;
      target.updateWorldMatrix(true, false);
      line.matrix.copy(target.matrixWorld);
      line.matrixWorldNeedsUpdate = true;
      line.visible = !bare() && isShown(target);
    }
    viewport.requestRender();
  }

  function refreshMarkers() {
    const wanted = new Set();
    const parents = new Set((scene?.entities ?? []).map((entity) => entity.parent));
    for (const entity of scene?.entities ?? []) {
      const { mesh, light } = entity.components;
      // Groups that hold something are easy to click already; only empty ones need a marker.
      if (mesh || (!light && parents.has(entity.id))) continue;
      wanted.add(entity.id);
      const kind = light ? 'light' : 'group';
      let sprite = markers.get(entity.id);
      if (sprite && sprite.userData.kind !== kind) {
        helpers.remove(sprite);
        sprite = null;
      }
      if (!sprite) {
        sprite = new THREE.Sprite(markerMaterial(kind));
        sprite.scale.setScalar(kind === 'light' ? 0.04 : 0.026);
        sprite.renderOrder = 5;
        sprite.userData = { markerFor: entity.id, kind };
        markers.set(entity.id, sprite);
        helpers.add(sprite);
      }
    }
    for (const [id, sprite] of markers) {
      if (wanted.has(id)) continue;
      helpers.remove(sprite);
      markers.delete(id);
    }
  }

  function refreshSolids() {
    for (const line of [...solids.children]) {
      line.geometry.dispose();
      solids.remove(line);
    }
    if (!scene || !sceneView || bare()) return;
    const wanted = scene.entities.filter((e) => e.components.collider && (showSolids || e.id === selectedId));
    if (wanted.length === 0) return;
    if (!colliderLines) {
      // Loaded the first time it is needed; this file does not bring the physics engine with it.
      if (colliderLines === null) {
        colliderLines = false;
        import('../../runtime/physics/collider-lines.js').then((module) => {
          colliderLines = module.colliderLines;
          refreshSolids();
          refreshHelpers();
        }).catch(() => {});
      }
      return;
    }
    for (const entity of wanted) {
      let points = null;
      try {
        points = colliderLines(entity, (id) => sceneView.geometryFor?.(id) ?? null);
      } catch { /* a model that has not arrived yet has no shape to draw */ }
      if (!points?.length) continue;
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute('position', new THREE.BufferAttribute(points, 3));
      const line = new THREE.LineSegments(geometry, solidMaterial);
      line.matrixAutoUpdate = false;
      line.frustumCulled = false;
      line.renderOrder = 4;
      line.userData.solidFor = entity.id;
      solids.add(line);
    }
  }

  /** The rays of the selected sound, drawn from its place to the scene's start view. Nothing when the overlay is off. */
  function refreshRays() {
    for (const line of [...rays.children]) {
      line.geometry.dispose();
      rays.remove(line);
    }
    if (!showRays || !scene || !sceneView || bare() || !selectedId) return;
    const entity = scene.get(selectedId);
    const target = sceneView.objectForEntity(selectedId);
    if (!entity?.components.audio || !target) return;
    target.updateWorldMatrix(true, false);
    const source = target.matrixWorld.elements.slice(12, 15);
    const { lines, doorways } = soundRayLines(drawn(), source, scene.settings.camera.position);
    const groups = { clear: [], blocked: [], round: [] };
    for (const { from, to, colour } of lines) groups[colour].push(...from, ...to);
    for (const [x, y, z] of doorways) {
      const s = 0.15; // a small cross at each opening
      groups.round.push(x - s, y, z, x + s, y, z, x, y - s, z, x, y + s, z, x, y, z - s, x, y, z + s);
    }
    for (const [colour, values] of Object.entries(groups)) {
      if (!values.length) continue;
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute('position', new THREE.Float32BufferAttribute(values, 3));
      const line = new THREE.LineSegments(geometry, rayMaterial[colour]);
      line.frustumCulled = false;
      line.renderOrder = 4;
      rays.add(line);
    }
    viewport.requestRender();
  }

  function refreshGizmo() {
    const object = selectedId && !bare() && tool !== 'select' && navigation.mode === 'orbit' && !hidden.has(selectedId) && !moodHides(selectedId)
      ? sceneView?.objectForEntity(selectedId) : null;
    if (!object) {
      if (gizmo.object) gizmo.detach();
      viewport.requestRender();
      return;
    }
    gizmo.setMode(MODES[tool]);
    gizmo.setSpace(tool === 'move' ? 'world' : 'local');
    if (gizmo.object !== object) gizmo.attach(object);
    viewport.requestRender();
  }

  function applyHidden() {
    for (const id of hidden) {
      if (!scene?.has(id)) hidden.delete(id);
      else showEntity(id, locked);
    }
    if (locked || !mood) return;
    for (const entity of scene?.entities ?? []) if (moodHides(entity.id)) showEntity(entity.id, false);
  }

  function showEntity(id, visible) {
    if (sceneView?.setVisible) sceneView.setVisible(id, visible);
    else {
      const object = sceneView?.objectForEntity(id);
      if (object) object.visible = visible;
    }
  }

  // ---- where to look from ----
  const sceneBounds = () => (sceneView ? new THREE.Box3().setFromObject(sceneView.root) : new THREE.Box3());

  const USUAL = { minDistance: controls.minDistance, maxDistance: controls.maxDistance, maxPolarAngle: controls.maxPolarAngle };
  function lookFrom(position, target, fov, limits = USUAL) {
    if (navigation.mode === 'fly') navigation.setMode('orbit');
    // A drag that was just let go still carries the view on a little. That ends here.
    controls.enableDamping = false;
    controls.update();
    Object.assign(controls, limits);
    editorCamera.fov = fov;
    editorCamera.updateProjectionMatrix();
    editorCamera.position.copy(position);
    controls.target.copy(target);
    controls.update();
    controls.enableDamping = true;
    viewport.requestRender();
  }

  /** Exactly a saved view, also one from farther, nearer or lower than a drag can go. */
  function jumpTo({ position, target, fov }) {
    letGo();
    const eye = new THREE.Vector3(...position);
    const at = new THREE.Vector3(...target);
    const distance = eye.distanceTo(at);
    lookFrom(eye, at, fov, {
      minDistance: Math.min(USUAL.minDistance, distance),
      maxDistance: Math.max(USUAL.maxDistance, distance),
      maxPolarAngle: Math.max(USUAL.maxPolarAngle, Math.acos(THREE.MathUtils.clamp((eye.y - at.y) / distance, -1, 1))),
    });
  }

  function lookFromCamera({ position, target, fov }) {
    lookFrom(new THREE.Vector3(...position), new THREE.Vector3(...target), THREE.MathUtils.clamp(fov ?? EDIT_FOV, 15, 110));
  }

  function lookAtEverything() {
    const bounds = sceneBounds();
    if (!scene || scene.size === 0 || bounds.isEmpty()) {
      lookFrom(new THREE.Vector3(4.8, 3.7, 5.8), new THREE.Vector3(0, 0.5, 0), EDIT_FOV);
      return;
    }
    lookAtBox(bounds, new THREE.Vector3(0.62, 0.5, 0.75), EDIT_FOV);
  }

  /** All of a box in the picture, seen from the given side. */
  function lookAtBox(bounds, side, fov) {
    const sphere = bounds.getBoundingSphere(new THREE.Sphere());
    const narrow = Math.min(1, editorCamera.aspect);
    const distance = Math.min(140, (Math.max(sphere.radius, 0.5) / Math.sin(THREE.MathUtils.degToRad(fov / 2))) / narrow);
    lookFrom(side.clone().normalize().multiplyScalar(distance).add(sphere.center), sphere.center, fov);
  }

  /** True when the game starts inside a room: something overhead and walls nearly all round. */
  function startsIndoors() {
    if (!scene || scene.size === 0 || !sceneView) return false;
    const origin = new THREE.Vector3(...scene.settings.camera.position);
    const blocked = (x, y, z) => {
      raycaster.set(origin, new THREE.Vector3(x, y, z));
      return hitScene() !== null;
    };
    if (!blocked(0, 1, 0)) return false;
    let walls = 0;
    for (let i = 0; i < 8; i++) if (blocked(Math.cos((i * Math.PI) / 4), 0, Math.sin((i * Math.PI) / 4))) walls += 1;
    return walls >= 6;
  }

  /** True when part of the scene is inside the present picture. Unknown (still loading) counts as yes. */
  function seesSomething() {
    const bounds = sceneBounds();
    if (bounds.isEmpty()) return true;
    editorCamera.updateMatrixWorld();
    const frustum = new THREE.Frustum().setFromProjectionMatrix(
      new THREE.Matrix4().multiplyMatrices(editorCamera.projectionMatrix, editorCamera.matrixWorldInverse),
    );
    return frustum.intersectsBox(bounds);
  }

  /** The middle of the view, or what it was before reveal() turned to the newest object. Otherwise a row of new objects would walk away. */
  let turnedTo = null;
  const workPlace = () => (turnedTo?.target.equals(controls.target) ? turnedTo.base : controls.target).clone();

  // ---- public ----
  function sync() {
    if (!scene || !sceneView) return;
    // Something else changed or removed the object in the middle of a drag: that wins.
    if (held && scene.get(held.id) !== held) dropDrag({ back: false });
    const shown = drawn();
    sceneView.sync(shown);
    const empty = scene.size === 0;
    viewport.setStudioMode(empty);
    if (!empty) {
      applySceneSettings(viewport.scene, shown.settings);
      // Without a light everything would be nearly black, so the editor lends its own until there is one,
      // or until the surroundings light the scene, as they do in Play.
      const lit = scene.entities.some((entity) => entity.components.light) || shown.settings.environment?.light > 0;
      if (!locked && !lit) viewport.setStudioLights(true);
    }
    viewport.setGridVisible(!bare() && (grid || empty));
    applyHidden();
    refreshMarkers();
    refreshSolids();
    refreshRays();
    refreshGizmo();
    refreshHelpers();
  }

  return {
    viewport,
    navigation,
    sync,
    pickAt,
    /** What a file dropped at this screen point lands on: the object under it and the point on it, or the floor. */
    dropSpot(clientX, clientY) {
      castAt(clientX, clientY);
      const r = (v) => Math.round(v * 1000) / 1000;
      const hit = hitScene();
      if (hit) return { targetId: hit.id, point: hit.point.toArray().map(r) };
      const at = new THREE.Vector3();
      if (!raycaster.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), 0), at)) return { targetId: null, point: null };
      return { targetId: null, point: [Math.round(at.x * 4) / 4, 0, Math.round(at.z * 4) / 4] };
    },
    get tool() { return tool; },
    get gridShown() { return grid; },
    get solidsShown() { return showSolids; },
    get dragging() { return gizmo.dragging; },
    letGo,
    /** Draws an object where the scene has it, after a change that was refused. */
    putBack(id) {
      const object = sceneView?.objectForEntity(id);
      const transform = drawn()?.get(id)?.transform;
      if (!object || !transform) return;
      object.position.fromArray(transform.position);
      object.rotation.set(...transform.rotation.map(THREE.MathUtils.degToRad), 'XYZ');
      object.scale.fromArray(transform.scale);
      refreshHelpers();
    },
    setScene(nextScene, nextView) {
      dropDrag();
      turnedTo = null;
      gizmo.detach();
      if (sceneView && sceneView !== nextView) viewport.scene.remove(sceneView.root);
      scene = nextScene;
      sceneView = nextView;
      selectedId = null;
      hidden.clear();
      if (sceneView.root.parent !== viewport.scene) viewport.scene.add(sceneView.root);
    },
    select(id) {
      letGo();
      selectedId = id;
      sceneView?.setSelection?.(id && !bare() ? [id] : []);
      refreshSolids();
      refreshRays();
      refreshGizmo();
      refreshHelpers();
    },
    setTool(next) {
      letGo();
      tool = next;
      refreshGizmo();
    },
    /** step in metres, or 0 for free movement */
    setSnap(step) {
      letGo();
      gizmo.setTranslationSnap(step || null);
      gizmo.setRotationSnap(step ? THREE.MathUtils.degToRad(15) : null);
      gizmo.setScaleSnap(step ? 0.1 : null);
    },
    setGrid(value) {
      grid = value;
      sync();
    },
    get gameView() { return gameView; },
    /** Hides every helper (grid, marks, handles, outline) so the view looks as the game does. */
    setGameView(value) {
      letGo();
      gameView = value;
      sceneView?.setSelection?.(selectedId && !bare() ? [selectedId] : []);
      sync();
    },
    setSolids(value) {
      showSolids = value;
      refreshSolids();
      refreshHelpers();
    },
    get raysShown() { return showRays; },
    setRays(value) {
      showRays = Boolean(value);
      refreshRays();
    },
    setFly(on) {
      letGo();
      navigation.setMode(on ? 'fly' : 'orbit');
      steerView();
      refreshGizmo();
    },
    /** Play mode: no handles, markers or grid, and hidden objects come back until Stop. */
    setLocked(value) {
      letGo();
      locked = value;
      if (value && navigation.mode === 'fly') navigation.setMode('orbit');
      steerView();
      sceneView?.setSelection?.(selectedId && !value && !gameView ? [selectedId] : []);
      if (value) {
        applyHidden();
        viewport.setGridVisible(false);
        refreshSolids();
        refreshGizmo();
        refreshHelpers();
      } else sync();
    },
    isHidden: (id) => hidden.has(id),
    /** Hidden objects are hidden in the editor only; the scene file does not change. */
    setHidden(id, value) {
      letGo();
      if (value) hidden.add(id);
      else hidden.delete(id);
      showEntity(id, !value);
      refreshGizmo();
      refreshHelpers();
    },
    refresh: refreshHelpers,
    focus(id) {
      const object = sceneView?.objectForEntity(id);
      if (!object) return false;
      const done = navigation.focus(object);
      viewport.requestRender();
      return done;
    },
    /** A newly opened scene starts where its game starts, unless nothing can be seen from there. */
    openView() {
      if (!scene || scene.size === 0) { lookAtEverything(); return; }
      lookFromCamera(scene.settings.camera);
      if (!seesSomething()) lookAtEverything();
    },
    /** Frame the whole scene. A room would show only the outside of its walls, so there it goes back inside. */
    resetView() {
      if (startsIndoors()) lookFromCamera(scene.settings.camera);
      else lookAtEverything();
    },
    /** Steps back when something just added does not fit in the picture. Inside a room walls are in the way. */
    makeRoomFor(min, size) {
      const bounds = new THREE.Box3(new THREE.Vector3(...min), new THREE.Vector3(...min).add(new THREE.Vector3(...size)));
      editorCamera.updateMatrixWorld();
      let fits = true;
      for (let i = 0; i < 8; i++) {
        const corner = new THREE.Vector3(i & 1 ? bounds.max.x : bounds.min.x, i & 2 ? bounds.max.y : bounds.min.y, i & 4 ? bounds.max.z : bounds.min.z).project(editorCamera);
        if (Math.abs(corner.x) > 1 || Math.abs(corner.y) > 1 || corner.z > 1) fits = false;
      }
      if (fits || startsIndoors()) return;
      const side = editorCamera.position.clone().sub(controls.target);
      if (side.y < side.length() * 0.2) side.y = side.length() * 0.2; // not from under the floor
      lookAtBox(bounds, side, editorCamera.fov);
    },
    /**
     * Brings a new object and its handles into the picture of a narrow screen: turns to it, and steps
     * back when that is not enough and no wall is behind. Nothing moves when all of it is in view.
     */
    reveal(id, bounds = null) {
      const object = sceneView?.objectForEntity(id);
      if (!object || navigation.mode !== 'orbit' || scene.get(id).components.light?.type === 'directional') return; // the place of a sun means nothing
      const center = object.getWorldPosition(new THREE.Vector3());
      const box = bounds ? new THREE.Box3(new THREE.Vector3(...bounds.min), new THREE.Vector3(...bounds.max)) : new THREE.Box3().setFromObject(object);
      if (box.isEmpty()) box.set(center, center);
      const eye = editorCamera.clone();
      // The panel below the picture may be open now and closed a moment later, so measure for the taller one.
      eye.aspect = Math.min(editorCamera.aspect, innerWidth / innerHeight);
      eye.updateProjectionMatrix();
      const arm = Math.tan(THREE.MathUtils.degToRad(eye.fov / 2)) / 4 * gizmo.size * 1.1; // length of an arrow, one metre away
      const point = new THREE.Vector3();
      const inPicture = () => {
        point.project(eye);
        return Math.abs(point.x) < 0.94 && Math.abs(point.y) < 0.7 && point.z < 1; // the tools cover the top and bottom edge
      };
      const fits = () => {
        eye.updateMatrixWorld();
        for (let i = 0; i < 8; i++) {
          point.set(i & 1 ? box.max.x : box.min.x, i & 2 ? box.max.y : box.min.y, i & 4 ? box.max.z : box.min.z);
          if (!inPicture()) return false;
        }
        const reach = center.distanceTo(eye.position) * arm;
        return ['x', 'y', 'z'].every((axis) => { point.copy(center); point[axis] += reach; return inPicture(); });
      };
      if (fits()) return;
      const target = box.getCenter(new THREE.Vector3());
      const line = editorCamera.position.clone().sub(target);
      const near = Math.max(line.length(), 0.5);
      line.normalize();
      eye.lookAt(target);
      raycaster.set(editorCamera.position, line);
      const most = Math.min(near * 8, 140, near + Math.max(0, (hitScene(id)?.distance ?? Infinity) - 0.3));
      let distance = near;
      for (; distance < most; distance = Math.min(most, distance * 1.06)) {
        eye.position.copy(target).addScaledVector(line, distance);
        if (fits()) break;
      }
      const base = workPlace();
      lookFrom(eye.position.copy(target).addScaledVector(line, distance), target, editorCamera.fov);
      turnedTo = { target, base };
    },
    /** Stand where the game starts. */
    viewFrom: lookFromCamera,
    jumpTo,
    /** The present view, to be saved: finer than currentView(), and with the zoom angle. */
    exactView() {
      const fine = (v) => v.toArray().map((n) => Number(n.toFixed(6)) || 0);
      const ahead = navigation.mode === 'fly' ? editorCamera.getWorldDirection(new THREE.Vector3()).multiplyScalar(3).add(editorCamera.position) : controls.target;
      return { position: fine(editorCamera.position), target: fine(ahead), fov: editorCamera.fov };
    },
    currentView() {
      const round = (v) => v.toArray().map((n) => Number(n.toFixed(3)));
      if (navigation.mode === 'fly') {
        const ahead = editorCamera.getWorldDirection(new THREE.Vector3()).multiplyScalar(3).add(editorCamera.position);
        return { position: round(editorCamera.position), target: round(ahead) };
      }
      return { position: round(editorCamera.position), target: round(controls.target) };
    },
    /** Where a new object goes: the floor or surface in the middle of the view. */
    spawnPoint() {
      const target = navigation.mode === 'orbit'
        ? workPlace()
        : editorCamera.getWorldDirection(new THREE.Vector3()).multiplyScalar(4).add(editorCamera.position);
      return [Math.round(target.x * 4) / 4, 0, Math.round(target.z * 4) / 4];
    },
    /** Position that lets an entity rest on whatever is below it (or the floor at 0). */
    restingPosition(id) {
      const object = sceneView?.objectForEntity(id);
      if (!object) return null;
      const box = new THREE.Box3().setFromObject(object);
      object.getWorldPosition(worldPosition);
      if (box.isEmpty()) box.set(worldPosition, worldPosition);
      const start = box.getCenter(new THREE.Vector3());
      raycaster.set(start, new THREE.Vector3(0, -1, 0));
      const below = hitScene(id);
      const ground = below ? below.point.y : 0;
      const next = worldPosition.clone();
      next.y += ground - box.min.y;
      if (object.parent) object.parent.worldToLocal(next);
      return next.toArray().map((n) => Number(n.toFixed(4)));
    },
    /** { size, center, min } of any three.js object as it stands. */
    measure(object) {
      const box = new THREE.Box3().setFromObject(object);
      if (box.isEmpty()) return null;
      return { size: box.getSize(new THREE.Vector3()).toArray(), center: box.getCenter(new THREE.Vector3()).toArray(), min: box.min.toArray() };
    },
    sizeOf(id) {
      const object = sceneView?.objectForEntity(id);
      if (!object) return null;
      const holder = object.clone(true);
      holder.position.set(0, 0, 0);
      holder.quaternion.identity();
      holder.scale.set(1, 1, 1);
      holder.traverse((part) => { part.matrixWorldAutoUpdate = true; }); // meshes otherwise keep the place they had in the scene
      holder.updateMatrixWorld(true);
      const box = new THREE.Box3().setFromObject(holder);
      if (box.isEmpty()) return null;
      return { size: box.getSize(new THREE.Vector3()).toArray(), center: box.getCenter(new THREE.Vector3()).toArray() };
    },
  };
}
