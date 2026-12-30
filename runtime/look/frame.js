// One picture drawn by a pipeline (a look), with the editor's lines on top of it.
// Used by runtime/viewport.js after setPipeline(); without a pipeline none of this runs.
//
// A pipeline is a plain object. Only render() is required:
//   render({ renderer, scene, camera, width, height, pixelRatio })
//                                    draw the world, the last pass to the canvas (render target null).
//                                    Positions are worked out before, once for all passes
//   setSize(width, height, ratio)    when it is set, and when the canvas changes its size
//   restore()                        the graphics context was lost and is back: pictures that are not
//                                    drawn in every frame must be made again
//   failed(error)                    render() threw; the viewport has already gone back to the plain picture
// The viewport never frees a pipeline. Whoever made it does, after setPipeline(null).

import { Group } from '../../vendor/three/three.module.js';

/**
 * What belongs to the editor and not to the picture: everything directly in the scene that is
 * neither a light nor the world (SceneView marks its root), and the selection outline.
 */
function collectOverlays(scene, list) {
  list.length = 0;
  const { children } = scene;
  for (let i = 0; i < children.length; i++) {
    const child = children[i];
    if (child.miniEngineWorld === true) {
      for (let k = 0; k < child.children.length; k++) {
        const inner = child.children[k];
        if (inner.miniEngineOverlay === true && inner.visible) list.push(inner);
      }
    } else if (child.isLight !== true && child.visible && (scene.miniEngineWorld !== true || child.miniEngineOverlay === true)) {
      list.push(child);
    }
  }
  return list;
}

/** Whether something to draw can be hidden behind the world, as the selection outline is. */
function needsDepth(object) {
  if (!object.visible) return false;
  const { material, children } = object;
  if (material?.visible && material.depthTest) return true;
  for (let i = 0; i < children.length; i++) if (needsDepth(children[i])) return true;
  return false;
}

/** @param {Array<Object3D>} hidden the grid and the origin cross: not shown while a look is on */
export function createLookFrame({ renderer, scene, hidden }) {
  // One group for all of them, so that three.js sorts them as it does without a look. They stay
  // where they are in the scene: the group only borrows them for one drawing.
  const lines = new Group();
  const overlays = lines.children;
  lines.matrixWorldAutoUpdate = false;
  const view = { renderer, scene, camera: null, width: 1, height: 1, pixelRatio: 1 };

  /** The world again, invisible, only to know what is in front of the lines. */
  function drawDepth(camera) {
    const color = renderer.state.buffers.color;
    const { background } = scene;
    scene.background = null; // a background colour would clear the finished picture
    renderer.shadowMap.autoUpdate = false;
    color.setMask(false);
    color.setLocked(true);
    try {
      renderer.render(scene, camera);
    } finally {
      color.setLocked(false);
      color.setMask(true);
      scene.background = background;
    }
  }

  function drawOverlays(camera, behindWorld) {
    renderer.autoClear = false;
    renderer.clear(false, true, false);
    if (behindWorld) drawDepth(camera);
    for (const overlay of overlays) overlay.visible = true;
    renderer.render(lines, camera);
  }

  /** Draws one frame. Throws what the pipeline throws, with everything put back. */
  return function drawLook(pipeline, camera, width, height, pixelRatio) {
    // Read in every frame: three.js makes new ones after a lost graphics context.
    const { info, shadowMap, toneMapping, toneMappingExposure, outputColorSpace, autoClear } = renderer;
    const { background, environment, fog, overrideMaterial } = scene;
    const shadows = shadowMap.autoUpdate;
    const putBack = () => {
      renderer.setRenderTarget(null);
      renderer.toneMapping = toneMapping;
      renderer.toneMappingExposure = toneMappingExposure;
      renderer.outputColorSpace = outputColorSpace;
      renderer.autoClear = autoClear;
      shadowMap.autoUpdate = shadows;
      scene.background = background;
      scene.environment = environment;
      scene.fog = fog;
      scene.overrideMaterial = overrideMaterial;
    };

    // Everything finds its place once, not in every pass. It may also build the selection outline.
    scene.updateMatrixWorld();
    scene.matrixWorldAutoUpdate = false;
    const shown = hidden.filter((object) => object.visible);
    for (const object of shown) object.visible = false;
    collectOverlays(scene, overlays);
    const behindWorld = overlays.some(needsDepth);
    for (const object of overlays) object.visible = false;
    view.camera = camera;
    view.width = width;
    view.height = height;
    view.pixelRatio = pixelRatio;
    // Every pass counts, not only the last one.
    info.autoReset = false;
    info.reset();
    try {
      pipeline.render(view);
      putBack();
      if (overlays.length > 0) drawOverlays(camera, behindWorld);
    } finally {
      putBack();
      info.autoReset = true;
      scene.matrixWorldAutoUpdate = true;
      for (const object of shown) object.visible = true;
      for (const object of overlays) object.visible = true;
      overlays.length = 0;
    }
  };
}

/** After a lost graphics context the shadow pictures are empty, and most are drawn only on change. */
export function redrawShadows(scene) {
  scene.traverse((object) => {
    if (object.isLight && object.shadow) object.shadow.needsUpdate = true;
  });
}
