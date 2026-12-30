// The viewport owns the renderer, the editor camera and the only frame loop
// (docs/STATUS.md, D2). While editing it draws only when something changed; play mode
// switches it to continuous drawing and adds its own work with addFrameCallback().

// Relative imports per the swarm plan: no import map, Node can load the same files.
import * as THREE from '../vendor/three/three.module.js';
import { OrbitControls } from '../vendor/three/controls/OrbitControls.js';
import { createLookFrame, redrawShadows } from './look/frame.js';
import { resolutionRatio } from './quality.js';

const GRID_SIZE = 20;
const GRID_DIVISIONS = 20;

/**
 * Create the editor viewport.
 * @param {object} options
 * @param {HTMLCanvasElement} options.canvas
 * @param {(stats: {fps:number, draws:number, triangles:number, geometries:number, textures:number}) => void} [options.onStats]
 * @param {number} [options.pixelRatioCap]
 * @param {boolean} [options.helpers] show the studio grid and origin cross (default true)
 * @param {boolean} [options.controls] create the orbit camera controls (default true)
 * @param {boolean} [options.seeThrough] the canvas can have see-through places (for a YouTube screen)
 */
export function createViewport({ canvas, onStats, pixelRatioCap, helpers = true, controls: createControls = true, seeThrough = false }) {
  if (!canvas) throw new Error('createViewport needs a canvas');
  if (!(canvas instanceof HTMLCanvasElement)) throw new Error('createViewport needs an HTMLCanvasElement');

  const renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: true,
    alpha: seeThrough,
    powerPreference: 'high-performance',
    preserveDrawingBuffer: false,
  });
  if (seeThrough) renderer.setClearAlpha(1); // the canvas stays solid where nothing asks otherwise
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;
  renderer.shadowMap.enabled = true;
  // three.js 0.187 removed PCFSoftShadowMap; PCFShadowMap is the soft-looking default now.
  renderer.shadowMap.type = THREE.PCFShadowMap;

  // Phones get a lower cap so a full-screen canvas does not melt the battery.
  const isCoarse = window.matchMedia?.('(pointer: coarse)').matches ?? false;
  const defaultCap = Number.isFinite(pixelRatioCap) ? pixelRatioCap : isCoarse ? 1.5 : 2;
  let cap = defaultCap;
  let scale = 1; // Automatic quality's pixel scale (1 = full size)

  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#0b0e14');
  scene.fog = new THREE.Fog('#0b0e14', 22, 52);

  let camera = new THREE.PerspectiveCamera(45, 1, 0.05, 400);
  camera.position.set(4.8, 3.7, 5.8);
  camera.lookAt(0, 0.5, 0);
  const editorCamera = camera;

  let controls = null;
  if (createControls) {
    controls = new OrbitControls(camera, canvas);
    controls.target.set(0, 0.5, 0);
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;
    controls.screenSpacePanning = true;
    controls.minDistance = 0.15;
    controls.maxDistance = 150;
    controls.maxPolarAngle = Math.PI * 0.97;
    controls.update();
    controls.addEventListener('change', requestRender);
  }

  // Studio grid. Colors are deliberately low contrast so added meshes pop.
  let grid = null;
  if (helpers) {
    grid = new THREE.GridHelper(GRID_SIZE, GRID_DIVISIONS, '#3d4b63', '#1b2433');
    grid.material.opacity = 0.72;
    grid.material.transparent = true;
    grid.material.depthWrite = false;
    scene.add(grid);
  }

  // A faint centre cross so the origin is readable without a giant axes helper.
  const axisPoints = [
    new THREE.Vector3(-0.55, 0.002, 0), new THREE.Vector3(0.55, 0.002, 0),
    new THREE.Vector3(0, 0.002, -0.55), new THREE.Vector3(0, 0.002, 0.55),
  ];
  const axisGeo = new THREE.BufferGeometry().setFromPoints(axisPoints);
  const axisMat = new THREE.LineBasicMaterial({ color: '#ffb454', transparent: true, opacity: 0.55 });
  const axes = new THREE.LineSegments(axisGeo, axisMat);
  if (helpers) scene.add(axes);

  // Soft sky light and one directional key light, ready for meshes in M2.
  const hemi = new THREE.HemisphereLight('#dbe7ff', '#0b0e14', 1.1);
  scene.add(hemi);
  const keyLight = new THREE.DirectionalLight('#fff4e0', 2.2);
  keyLight.position.set(6, 10, 7);
  keyLight.castShadow = true;
  keyLight.shadow.mapSize.set(1024, 1024);
  keyLight.shadow.camera.left = -8;
  keyLight.shadow.camera.right = 8;
  keyLight.shadow.camera.top = 8;
  keyLight.shadow.camera.bottom = -8;
  keyLight.shadow.bias = -0.0005;
  scene.add(keyLight);
  const fillLight = new THREE.DirectionalLight('#8bb8ff', 0.55);
  fillLight.position.set(-7, 4, -5);
  scene.add(fillLight);

  let width = 1;
  let height = 1;
  let raf = 0;
  let disposed = false;
  const frameCallbacks = [];
  // Editing draws on change; play mode calls setContinuous(true).
  let continuous = false;
  let dirty = true;
  let lastFrameAt = performance.now();
  let statsLastAt = 0;
  let frameCount = 0;
  let fps = 0;
  let pipeline = null;
  let drawLook = null;

  function resize() {
    if (disposed) return;
    const nextWidth = Math.max(1, canvas.clientWidth || 1);
    const nextHeight = Math.max(1, canvas.clientHeight || 1);
    if (nextWidth === width && nextHeight === height) return;
    width = nextWidth;
    height = nextHeight;
    const ratio = resolutionRatio(window.devicePixelRatio, cap, scale);
    renderer.setPixelRatio(ratio);
    renderer.setSize(width, height, false);
    fitCamera(editorCamera);
    if (camera !== editorCamera) fitCamera(camera);
    if (pipeline?.setSize) withLook(() => pipeline.setSize(width, height, ratio));
    dirty = true;
  }

  function fitCamera(target) {
    if (!target.isPerspectiveCamera) return;
    target.aspect = width / height;
    target.updateProjectionMatrix();
  }

  const resizeObserver = typeof ResizeObserver !== 'undefined'
    ? new ResizeObserver(resize)
    : null;
  resizeObserver?.observe(canvas);
  window.addEventListener('resize', resize);
  canvas.addEventListener('webglcontextrestored', onContextRestored);
  resize();

  function frame(now) {
    if (disposed) return;
    raf = requestAnimationFrame(frame);
    const dt = Math.min(0.1, (now - lastFrameAt) / 1000);
    lastFrameAt = now;

    // OrbitControls.update() would fight the fly camera, so it runs only while enabled.
    if (controls && controls.enabled) controls.update(dt);
    for (let i = 0; i < frameCallbacks.length; i++) frameCallbacks[i](dt, now);
    if (continuous || dirty) {
      dirty = false;
      frameCount += 1;
      // The camera on screen is the main picture: only it hides far-off detail behind walls and picks copies.
      camera.userData.drawMain = true;
      camera.userData.drawHeight = renderer.domElement.height;
      try {
        if (pipeline === null) renderer.render(scene, camera);
        else renderLook();
      } finally {
        camera.userData.drawMain = false;
      }
    }

    if (now - statsLastAt >= 500) {
      const elapsed = (now - statsLastAt) / 1000;
      fps = elapsed > 0 ? Math.round(frameCount / elapsed) : 0;
      frameCount = 0;
      statsLastAt = now;
      onStats?.({
        fps,
        continuous,
        draws: renderer.info.render.calls,
        triangles: renderer.info.render.triangles,
        geometries: renderer.info.memory.geometries,
        textures: renderer.info.memory.textures,
      });
    }
  }

  /** A look that breaks is taken away and says why. The plain picture stays, never a black page. */
  function withLook(work) {
    const used = pipeline;
    try {
      work();
      return true;
    } catch (error) {
      if (pipeline === used) pipeline = null;
      dirty = true;
      if (used.failed) used.failed(error);
      else console.error(error);
      return false;
    }
  }

  function renderLook() {
    if (renderer.getContext().isContextLost()) return;
    const whole = withLook(() => drawLook(pipeline, camera, width, height, renderer.getPixelRatio()));
    if (!whole) renderer.render(scene, camera);
  }

  /**
   * Let a look draw the picture, or go back to the plain one with null. What a pipeline is,
   * and what the viewport does around it: runtime/look/frame.js.
   */
  function setPipeline(next = null) {
    if (next === pipeline) return;
    if (next !== null) {
      drawLook ??= createLookFrame({ renderer, scene, hidden: grid ? [grid, axes] : [axes] });
      next.setSize?.(width, height, renderer.getPixelRatio());
    }
    pipeline = next;
    dirty = true;
  }

  // three.js has already made its own things again. Pictures drawn only on change are gone.
  function onContextRestored() {
    redrawShadows(scene);
    if (pipeline?.restore) withLook(() => pipeline.restore());
    dirty = true;
  }

  function start() {
    if (disposed || raf) return;
    lastFrameAt = performance.now();
    statsLastAt = lastFrameAt;
    raf = requestAnimationFrame(frame);
  }

  function stop() {
    if (raf) cancelAnimationFrame(raf);
    raf = 0;
  }

  /** Run fn(dt, now) before each render. Returns an unsubscribe function. */
  function addFrameCallback(fn) {
    if (typeof fn !== 'function') return () => {};
    frameCallbacks.push(fn);
    return () => {
      const index = frameCallbacks.indexOf(fn);
      if (index >= 0) frameCallbacks.splice(index, 1);
    };
  }

  /**
   * Mark the scene dirty so the next frame renders even in render-on-change mode.
   */
  function requestRender() {
    dirty = true;
  }

  function applyRatio() {
    const ratio = resolutionRatio(window.devicePixelRatio, cap, scale);
    renderer.setPixelRatio(ratio);
    renderer.setSize(width, height, false);
    if (pipeline?.setSize) withLook(() => pipeline.setSize(width, height, ratio));
    dirty = true;
  }

  function setPixelRatioCap(nextCap) {
    const resolved = Number.isFinite(nextCap) && nextCap > 0 ? nextCap : defaultCap;
    if (resolved === cap) return;
    cap = resolved;
    applyRatio();
  }

  /** Automatic quality's pixel scale: 1 is full size, lower draws fewer pixels. */
  function setResolutionScale(next) {
    const resolved = Number.isFinite(next) && next > 0 ? Math.min(1, next) : 1;
    if (resolved === scale) return;
    scale = resolved;
    applyRatio();
  }

  /** Switch between continuous rendering (play mode) and render-on-change (edit mode). */
  function setContinuous(value) {
    continuous = Boolean(value);
    dirty = true;
  }

  /** Draw through another camera, or go back to the editor camera with null. */
  function setCamera(cameraToUse = null) {
    camera = cameraToUse ?? editorCamera;
    fitCamera(camera);
    dirty = true;
  }

  /** Enable or disable the orbit controls. */
  function setControlsEnabled(value) {
    if (controls) controls.enabled = Boolean(value);
  }

  /** Show or hide the floor grid and the origin cross. */
  function setGridVisible(visible) {
    if (grid) grid.visible = Boolean(visible);
    axes.visible = Boolean(visible);
    dirty = true;
  }

  /** Neutral working lights, for a scene that has no lights of its own yet. */
  function setStudioLights(enabled) {
    hemi.visible = enabled;
    keyLight.visible = enabled;
    fillLight.visible = enabled;
    dirty = true;
  }

  /**
   * Studio mode is for an empty editor scene: dark backdrop and neutral lights.
   * Turn it off when showing a real scene, then call applySceneSettings().
   */
  function setStudioMode(enabled) {
    setStudioLights(enabled);
    if (enabled) {
      scene.background = new THREE.Color('#0b0e14');
      scene.fog = new THREE.Fog('#0b0e14', 22, 52);
      const ambient = scene.userData.miniEngineAmbient;
      if (ambient) ambient.intensity = 0;
    }
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    pipeline = null;
    stop();
    resizeObserver?.disconnect();
    window.removeEventListener('resize', resize);
    canvas.removeEventListener('webglcontextrestored', onContextRestored);
    controls?.dispose();
    grid?.geometry.dispose();
    grid?.material.dispose();
    axisGeo?.dispose();
    axisMat?.dispose();
    keyLight.shadow.map?.dispose();
    renderer.dispose();
  }

  start();

  return {
    renderer,
    scene,
    /** The camera being drawn through right now. */
    get camera() { return camera; },
    editorCamera,
    controls,
    resize,
    start,
    stop,
    dispose,
    setStudioMode,
    setStudioLights,
    setGridVisible,
    addFrameCallback,
    requestRender,
    setContinuous,
    setCamera,
    setControlsEnabled,
    setPipeline,
    setPixelRatioCap,
    setResolutionScale,
    get pixelRatioCap() { return cap; },
    get resolutionScale() { return scale; },
    /** The look that draws the picture now, or null. */
    get pipeline() { return pipeline; },
    getStats: () => ({
      fps,
      draws: renderer.info.render.calls,
      triangles: renderer.info.render.triangles,
      geometries: renderer.info.memory.geometries,
      textures: renderer.info.memory.textures,
    }),
  };
}
