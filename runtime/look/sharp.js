// Sharp screens over the retro look (docs/design/sharp-screens.md). runtime/look/screens.js lists
// their planes in scene.userData.sharpScreens. They are left out of the small picture and drawn
// after it at full size, hidden where the small picture's depth says something is in front.
import { MeshBasicMaterial, NoToneMapping, Scene, Vector2 } from '../../vendor/three/three.module.js';

// A screen sits a hair in front of its own face. Comparing this pixel's depth with the depth of the
// small pixel under it would cut stripes into the screen at a steep angle, so the plane's depth is
// worked out at the centre of that small pixel (depth changes evenly across a flat plane).
const TEST = `
  vec2 cell = floor(gl_FragCoord.xy / uCanvas * uSmall) + 0.5;
  vec2 off = cell / uSmall * uCanvas - gl_FragCoord.xy;
  float plane = gl_FragCoord.z + dFdx(gl_FragCoord.z) * off.x + dFdy(gl_FragCoord.z) * off.y;
  if (texture2D(tWorldDepth, cell / uSmall).x < plane - 3e-7) discard;
`;

/** True when the object is in this scene and it and all its parents are shown. */
function shown(object, scene) {
  for (; object; object = object.parent) {
    if (!object.visible) return false;
    if (object === scene) return true;
  }
  return false;
}

export function createSharp() {
  const uniforms = { tWorldDepth: { value: null }, uSmall: { value: new Vector2() }, uCanvas: { value: new Vector2() } };
  const copies = new Map(); // a screen's material -> { material, drop }
  const layer = new Scene(); // borrows the planes for one drawing; they stay where they are
  layer.matrixWorldAutoUpdate = false;
  const none = layer.children;

  /** The screen's look on a material of our own, so the screen's own stays as it is. */
  function copyFor(source) {
    let entry = copies.get(source);
    if (!entry) {
      const material = new MeshBasicMaterial({ fog: false });
      material.onBeforeCompile = (shader) => {
        Object.assign(shader.uniforms, uniforms);
        shader.fragmentShader = `uniform sampler2D tWorldDepth;\nuniform vec2 uSmall;\nuniform vec2 uCanvas;\n${
          shader.fragmentShader.replace('#include <clipping_planes_fragment>', `${TEST}\n#include <clipping_planes_fragment>`)}`;
      };
      material.customProgramCacheKey = () => 'sharp-screen';
      const drop = () => {
        source.removeEventListener('dispose', drop);
        copies.delete(source);
        material.dispose();
      };
      source.addEventListener('dispose', drop);
      entry = { material, drop };
      copies.set(source, entry);
    }
    const { material } = entry;
    if (Boolean(material.map) !== Boolean(source.map)) material.needsUpdate = true;
    material.map = source.map;
    material.color.copy(source.color);
    return material;
  }

  return {
    /** The planes to draw at full size in this scene now. */
    list(scene) {
      const planes = scene?.userData?.sharpScreens;
      return planes?.size ? [...planes].filter((plane) => shown(plane, scene)) : [];
    },
    /**
     * Draws the planes on the canvas, over the finished small picture. No tone curve: they show
     * the colours of their own picture. `depth` is the small picture's, `width` by `height`.
     */
    draw(renderer, camera, planes, depth, width, height) {
      const own = planes.map((plane) => plane.material);
      const { autoClear, toneMapping } = renderer;
      try {
        uniforms.tWorldDepth.value = depth;
        uniforms.uSmall.value.set(width, height);
        renderer.getDrawingBufferSize(uniforms.uCanvas.value);
        for (const plane of planes) plane.material = copyFor(plane.material);
        layer.children = planes;
        renderer.autoClear = false;
        renderer.toneMapping = NoToneMapping;
        renderer.setRenderTarget(null);
        renderer.clearDepth(); // only among themselves: the world is in the depth picture
        renderer.render(layer, camera);
      } finally {
        layer.children = none;
        planes.forEach((plane, i) => { plane.material = own[i]; });
        renderer.autoClear = autoClear;
        renderer.toneMapping = toneMapping;
      }
    },
    dispose() {
      for (const { drop } of [...copies.values()]) drop();
    },
  };
}
