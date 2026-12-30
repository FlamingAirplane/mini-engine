// The small picture of one material, on a shape of its own (docs/design/ui-unreal.md, 3.4).
//
// It borrows the renderer of the 3D view: the shape is drawn into a corner of its canvas, copied
// into the panel, and the view is drawn over it in the same frame. Only when a value changes.

import {
  CanvasTexture, DirectionalLight, HemisphereLight, Mesh, MeshBasicMaterial, NearestFilter, PerspectiveCamera,
  PlaneGeometry, RepeatWrapping, Scene, SRGBColorSpace, Vector4,
} from '../../vendor/three/three.module.js';
import { extraOf, MaterialPool } from '../../runtime/render/materials.js';
import { createPrimitiveGeometry } from '../../runtime/render/primitives.js';
import { DEFAULTS } from '../../core/index.js';
import { el } from './dom.js';

export const PREVIEW_SHAPES = [['sphere', 'Ball'], ['cube', 'Cube'], ['plane', 'Flat'], ['cylinder', 'Cylinder']];

/** A checked wall behind the shape, so that glass and see-through things can be told apart. */
function checks() {
  const canvas = el('canvas', { width: 2, height: 2 });
  const g = canvas.getContext('2d');
  g.fillStyle = '#2a3140';
  g.fillRect(0, 0, 2, 2);
  g.fillStyle = '#454f66';
  g.fillRect(0, 0, 1, 1);
  g.fillRect(1, 1, 1, 1);
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  texture.magFilter = NearestFilter;
  texture.wrapS = texture.wrapT = RepeatWrapping;
  texture.repeat.set(12, 6);
  return texture;
}

export function createMaterialPreview({ editor }) {
  const canvas = el('canvas', { class: 'preview-picture', role: 'img', 'aria-label': 'Preview of the material' });
  let shape = 'sphere';
  let stale = true;
  let drawn = '';
  const shapes = el('div', { class: 'preview-shapes', role: 'group', 'aria-label': 'Preview shape' },
    ...PREVIEW_SHAPES.map(([id, name]) => el('button', {
      type: 'button', class: 'btn', 'aria-pressed': String(id === shape),
      onclick: () => {
        shape = id;
        stale = true;
        for (const button of shapes.children) button.setAttribute('aria-pressed', String(button.textContent === name));
      },
    }, name)));
  const node = el('div', { class: 'material-preview' }, canvas, shapes);

  const scene = new Scene();
  const camera = new PerspectiveCamera(30, 2, 0.1, 20);
  camera.position.set(1.1, 0.9, 2.4);
  camera.lookAt(0, 0, 0);
  const sun = new DirectionalLight(0xffffff, 2);
  sun.position.set(2, 3, 2);
  scene.add(new HemisphereLight(0xffffff, 0x404654, 1.2), sun);
  const wall = new Mesh(new PlaneGeometry(9, 5), new MeshBasicMaterial({ map: checks() }));
  wall.position.copy(camera.position).multiplyScalar(-0.8);
  wall.lookAt(camera.position);
  scene.add(wall);
  const meshes = Object.fromEntries(PREVIEW_SHAPES.map(([id]) => {
    const geometry = createPrimitiveGeometry(id);
    if (id === 'plane') geometry.rotateX(Math.PI / 2); // it stands up and faces the front
    return [id, geometry];
  }));
  const mesh = new Mesh();
  scene.add(mesh);

  let pool = null;
  let loader = null;
  let entry = null;
  let stopTextures = null;
  let viewport = null;
  let stopFrames = null;

  /** Another scene brings another loader, and another view. */
  function connect() {
    if (loader !== editor.loader) {
      stopTextures?.();
      pool?.dispose();
      entry = null;
      drawn = '';
      loader = editor.loader;
      pool = new MaterialPool((id) => loader.getTexture(id));
      stopTextures = loader.onTextureChange?.((id, texture) => { if (pool.setTexture(id, texture)) { drawn = ''; stale = true; } });
    }
    if (viewport !== editor.viewport) {
      stopFrames?.();
      viewport = editor.viewport;
      stopFrames = viewport?.addFrameCallback(() => { if (stale && canvas.isConnected && canvas.clientWidth) draw(); });
    }
  }

  function draw() {
    stale = false;
    const material = editor.scene.get(editor.selectedId)?.components.material;
    if (!material) return;
    const { renderer } = viewport;
    const full = renderer.domElement;
    const ratio = renderer.getPixelRatio();
    const width = Math.min(canvas.clientWidth, Math.floor(full.width / ratio));
    const height = Math.min(canvas.clientHeight, Math.floor(full.height / ratio));
    if (!width || !height) return;
    const surroundings = viewport.scene.environment;
    const signature = JSON.stringify([material, shape, width, height, ratio, surroundings?.uuid]);
    if (signature === drawn) return;
    drawn = signature;
    const began = performance.now();

    const filled = { ...DEFAULTS.material, ...material };
    const next = pool.acquire({ ...filled, extra: extraOf(material, shape === 'plane') }, shape === 'plane' ? 2 : 0);
    if (entry) pool.release(entry);
    entry = next;
    mesh.material = entry.material;
    mesh.geometry = meshes[shape];
    scene.environment = surroundings;
    camera.aspect = width / height;
    camera.updateProjectionMatrix();

    const before = { viewport: renderer.getViewport(new Vector4()), scissor: renderer.getScissor(new Vector4()), test: renderer.getScissorTest(), target: renderer.getRenderTarget() };
    renderer.setRenderTarget(null);
    renderer.setViewport(0, 0, width, height);
    renderer.setScissor(0, 0, width, height);
    renderer.setScissorTest(true);
    renderer.render(scene, camera);
    canvas.width = Math.round(width * ratio);
    canvas.height = Math.round(height * ratio);
    canvas.getContext('2d').drawImage(full, 0, full.height - canvas.height, canvas.width, canvas.height, 0, 0, canvas.width, canvas.height);
    renderer.setViewport(before.viewport);
    renderer.setScissor(before.scissor);
    renderer.setScissorTest(before.test);
    renderer.setRenderTarget(before.target);
    pool.collect();
    viewport.requestRender(); // the view takes its corner back in this same frame

    canvas.dataset.ms = (performance.now() - began).toFixed(1);
    canvas.dataset.draws = String(Number(canvas.dataset.draws ?? 0) + 1);
  }

  return {
    node,
    refresh() {
      connect();
      stale = true;
      viewport?.requestRender();
      node.hidden = !viewport;
    },
  };
}
