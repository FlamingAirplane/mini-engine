// The retro look (release 1.1a, docs/design/look-1.1.md 2.2): the world is drawn into a small
// picture, every pixel is snapped to the nearest colour of a palette with ordered dithering,
// and the small picture is enlarged with hard square pixels. The same weights, pattern and
// palette as the owner's website.
//
// A pipeline, as runtime/look/frame.js describes it, so it draws the world itself.
import {
  Camera, DepthTexture, HalfFloatType, Mesh, NearestFilter, NoToneMapping, PlaneGeometry, Scene, ShaderMaterial, Vector3, WebGLRenderTarget,
} from '../../vendor/three/three.module.js';
import { createSharp } from './sharp.js';

/** The 29 colours of the room on the website (palette.ts). */
export const ROOM_PALETTE = [
  '#05060a', '#0b0d18', '#141833', '#1f2350', '#2e2a6b', '#4a3a8c', '#6d4fa8', '#9a6fc4',
  '#0a0c04', '#1a1e10', '#2e3a1c', '#5a6a40', '#94a348', '#c8d4a8', '#f3f7e4',
  '#2a1a14', '#4d2f22', '#7a4a30', '#a8744a', '#d4a56a', '#f0d9a0',
  '#3a4048', '#6b7480', '#a4adb8',
  '#1d4a5a', '#3a8fa0', '#7fd4d8',
  '#b8405a', '#f07a5a',
];

export const RETRO_DEFAULTS = Object.freeze({ lines: 200, palette: 'room', dither: 2 });

/** The palette as #rrggbb colours: "room" (or nothing) is the 29 of the site, else the list given. */
export function paletteHex(palette) {
  if (palette === undefined || palette === null || palette === 'room') return ROOM_PALETTE;
  return Array.isArray(palette) ? palette : ROOM_PALETTE;
}

/** #rrggbb to [r, g, b] in 0..1, as the shader wants them (screen colours, not linear light). */
export function hexToRgb(hex) {
  return [1, 3, 5].map((at) => parseInt(String(hex).slice(at, at + 2), 16) / 255);
}

/**
 * The size of the small picture: the short side has `lines` lines, never more than the canvas.
 * The other side keeps the shape of the canvas. Both at least 1.
 */
export function retroSize(width, height, lines = RETRO_DEFAULTS.lines) {
  const w = Math.max(1, width);
  const h = Math.max(1, height);
  const short = Math.min(w, h);
  const wanted = Math.max(1, Math.min(Number(lines) || RETRO_DEFAULTS.lines, short));
  const scale = wanted / short;
  return { width: Math.max(1, Math.round(w * scale)), height: Math.max(1, Math.round(h * scale)) };
}

/** The swaps as a Map from a small-letter #rrggbb to its replacement. Only what a material can match. */
export function swapLookup(swaps) {
  const out = new Map();
  if (!swaps || typeof swaps !== 'object') return out;
  for (const [from, to] of Object.entries(swaps)) {
    if (typeof to !== 'string') continue;
    out.set(String(from).toLowerCase(), to.toLowerCase());
  }
  return out;
}

const BAYER = `
  float bayer2(float x, float y) {
    if (x < 0.5) return y < 0.5 ? 0.0 : 3.0;
    return y < 0.5 ? 2.0 : 1.0;
  }
  // Ordered 4x4 pattern of the site: 0 8 2 10 / 12 4 14 6 / 3 11 1 9 / 15 7 13 5
  float bayer4(vec2 p) {
    vec2 hi = floor(p * 0.5);
    vec2 lo = mod(p, 2.0);
    return 4.0 * bayer2(hi.x, hi.y) + bayer2(lo.x, lo.y);
  }
`;

const VERTEX = `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`;

const CRUSH = `
  precision highp float;
  uniform sampler2D tScene;
  uniform vec3 uPalette[64];
  uniform int uCount;
  uniform float uDither;
  varying vec2 vUv;
  ${BAYER}
  void main() {
    // The world picture holds linear light; the palette is in screen colours.
    vec3 color = pow(clamp(texture2D(tScene, vUv).rgb, 0.0, 1.0), vec3(1.0 / 2.2));
    float threshold = bayer4(mod(floor(gl_FragCoord.xy), 4.0));
    color = clamp(color + (threshold - 7.5) * uDither / 255.0, 0.0, 1.0);
    vec3 best = uPalette[0];
    float bestDist = 1e9;
    for (int i = 0; i < 64; i++) {
      if (i >= uCount) break;
      vec3 d = color - uPalette[i];
      // Weighted towards how the eye sees brightness, as on the site.
      float dist = dot(d * d, vec3(3.0, 4.0, 2.0));
      if (dist < bestDist) { bestDist = dist; best = uPalette[i]; }
    }
    // Alpha 0 is a see-through screen (the youtube part), and stays one.
    gl_FragColor = texture2D(tScene, vUv).a < 0.002 ? vec4(0.0) : vec4(best, 1.0);
  }
`;

const COPY = `
  precision highp float;
  uniform sampler2D tPicture;
  varying vec2 vUv;
  void main() { gl_FragColor = texture2D(tPicture, vUv); }
`;

/** A full-screen quad in its own little scene, drawn with the camera of the site's pass. */
function fullScreen(material) {
  const quad = new Mesh(new PlaneGeometry(2, 2), material);
  quad.frustumCulled = false;
  const scene = new Scene();
  scene.add(quad);
  return { scene, quad, eye: new Camera() };
}

/**
 * The retro drawing for one running game.
 * @param {object} options
 * @param {import('../../../vendor/three/three.module.js').WebGLRenderer} options.renderer
 * @param {object} options.settings settings.look.retro ({ lines, palette, dither })
 */
export function createRetro({ renderer, settings = {} }) {
  let lines = RETRO_DEFAULTS.lines;
  // The shader declares 64 places; three.js uploads exactly that many. It reads the first uCount.
  const palette = Array.from({ length: 64 }, () => new Vector3());

  const crushMaterial = new ShaderMaterial({
    uniforms: { tScene: { value: null }, uPalette: { value: palette }, uCount: { value: 0 }, uDither: { value: 0 } },
    vertexShader: VERTEX,
    fragmentShader: CRUSH,
    depthTest: false,
    depthWrite: false,
  });

  /** The numbers and the palette of settings.look.retro. The next picture has them. */
  function set(next) {
    const { uniforms } = crushMaterial;
    const colours = paletteHex(next.palette);
    colours.forEach((hex, i) => palette[i]?.set(...hexToRgb(hex)));
    uniforms.uCount.value = colours.length;
    uniforms.uDither.value = next.dither ?? RETRO_DEFAULTS.dither;
    lines = next.lines ?? RETRO_DEFAULTS.lines;
  }
  set(settings);
  const copyMaterial = new ShaderMaterial({
    uniforms: { tPicture: { value: null } },
    vertexShader: VERTEX,
    fragmentShader: COPY,
    depthTest: false,
    depthWrite: false,
  });
  const crush = fullScreen(crushMaterial);
  const copy = fullScreen(copyMaterial);

  let sceneTarget = null;
  let paletteTarget = null;
  let lowWidth = 0;
  let lowHeight = 0;
  let canvasWidth = 1;
  let canvasHeight = 1;
  let disposed = false;
  const sharp = createSharp();
  let keepDepth = false; // from the first sharp screen on

  /** Whether the world picture can keep more than 8 bits, so dark scenes keep their shapes. */
  function halfFloat() {
    try {
      return renderer.extensions.has('EXT_color_buffer_half_float') || renderer.extensions.has('EXT_color_buffer_float');
    } catch {
      return false;
    }
  }

  /** New empty small pictures; also after a lost graphics context, when the old ones are gone. */
  function makeTargets() {
    sceneTarget?.dispose();
    paletteTarget?.dispose();
    const options = { minFilter: NearestFilter, magFilter: NearestFilter, depthBuffer: true };
    if (halfFloat()) options.type = HalfFloatType;
    sceneTarget = new WebGLRenderTarget(1, 1, keepDepth ? { ...options, depthTexture: new DepthTexture(1, 1) } : options);
    paletteTarget = new WebGLRenderTarget(1, 1, { minFilter: NearestFilter, magFilter: NearestFilter, depthBuffer: false });
    crushMaterial.uniforms.tScene.value = sceneTarget.texture;
    copyMaterial.uniforms.tPicture.value = paletteTarget.texture;
    lowWidth = 0;
    lowHeight = 0;
    setSize(canvasWidth, canvasHeight);
  }

  function setSize(width, height) {
    if (disposed) return;
    canvasWidth = Math.max(1, width);
    canvasHeight = Math.max(1, height);
    const size = retroSize(canvasWidth, canvasHeight, lines);
    if (size.width === lowWidth && size.height === lowHeight) return;
    lowWidth = size.width;
    lowHeight = size.height;
    sceneTarget.setSize(lowWidth, lowHeight);
    paletteTarget.setSize(lowWidth, lowHeight);
  }

  makeTargets();

  /**
   * Draws a frame with the sharp screens on top: they are hidden while `paint` draws the world and
   * the small picture onto the canvas. paint(true) returns that world picture's depth.
   */
  function withSharp({ renderer: drawing, scene, camera }, paint) {
    const planes = sharp.list(scene);
    if (planes.length === 0) {
      paint(false);
      return;
    }
    let depth;
    for (const plane of planes) plane.visible = false;
    try {
      depth = paint(true);
    } finally {
      for (const plane of planes) plane.visible = true;
    }
    if (depth) sharp.draw(drawing, camera, planes, depth, lowWidth, lowHeight);
  }

  const pipeline = {
    seeThrough: true, // keeps a see-through screen see-through
    setSize,
    /** The graphics context was lost and is back: the small pictures are new and empty. */
    restore() {
      if (disposed) return;
      makeTargets();
    },
    render(view) {
      if (disposed) return;
      const { renderer: drawing, scene, camera, width, height } = view;
      setSize(width, height);
      const toneMapping = drawing.toneMapping;
      const target = drawing.getRenderTarget();
      try {
        drawing.toneMapping = NoToneMapping; // the crush pass does the colours
        withSharp(view, (needsDepth) => {
          if (needsDepth && !keepDepth) {
            keepDepth = true;
            makeTargets();
          }
          drawing.setRenderTarget(sceneTarget);
          drawing.render(scene, camera);
          drawing.setRenderTarget(paletteTarget);
          drawing.render(crush.scene, crush.eye);
          drawing.setRenderTarget(null);
          drawing.render(copy.scene, copy.eye);
          return sceneTarget.depthTexture;
        });
      } finally {
        drawing.toneMapping = toneMapping;
        drawing.setRenderTarget(target);
      }
    },
  };

  return {
    pipeline,
    /** How many lines the small picture has now. */
    get lines() { return lines; },
    set,
    withSharp,
    /** With look effects: dither `source` (their result, in plain light, at the small size) into
     *  the palette and copy it to the canvas of `width` by `height`. */
    crushCopy(source, drawing, width, height) {
      if (disposed) return;
      setSize(width, height);
      crushMaterial.uniforms.tScene.value = source;
      drawing.setRenderTarget(paletteTarget);
      drawing.render(crush.scene, crush.eye);
      drawing.setRenderTarget(null);
      drawing.render(copy.scene, copy.eye);
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      sharp.dispose();
      sceneTarget.dispose();
      paletteTarget.dispose();
      crush.quad.geometry.dispose();
      crushMaterial.dispose();
      copy.quad.geometry.dispose();
      copyMaterial.dispose();
    },
  };
}
