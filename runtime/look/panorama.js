// The panorama walls of the screens look (release 1.1a, docs/design/look-1.1.md 2.4): a screen
// with show: "panorama" is a window onto the surroundings. The picture is looked up by the
// direction from the camera to each point, so several walls and a ceiling join up with no seam,
// and the same material serves every wall with equal effects.
//
// The effects fields (screen.effects) make the window a wall of panels: a grid in metres from
// the world position, seams, a pixel grid, dropped-out and dead panels, a rolling band and a
// glitch. Clean (no effects) is just the window. With reduced motion there is no dropout, band
// or glitch; a change of surroundings is a plain cross-fade.
//
// Nothing here knows where a picture comes from: screens.js loads it and shares it.
import {
  AdditiveBlending, CanvasTexture, DoubleSide, MeshStandardMaterial, ShaderMaterial, Vector2,
} from '../../vendor/three/three.module.js';
import { resolveUri } from '../resolve-uri.js';

/** The effects as stored when left out (core DEFAULTS.effects): the LED wall with its own numbers. */
export const EFFECT_DEFAULTS = Object.freeze({
  panel: 0.5, seams: 0.8, pixels: 0.55, perPanel: 16, dropout: 0.0012,
  band: 0.06, glitch: true, changeSeconds: 0.9, dead: [],
  // Glass (opt-in, so old walls look the same): see = how see-through the surface is (0 opaque),
  // glass = how strongly the PBR glass pane reflects the room/environment, rough = how blurred
  // that reflection is. fade = the flicker becomes a quick fade into a moving glitch material
  // instead of panels dropping out and jumping (at most two a second per panel; reduced motion: none).
  see: 0, glass: 0.5, rough: 0.35, fade: false,
});

// A glitch fade: each panel may glitch once per half second (~2% chance); it fades in and out in
// about a third of a second, with internal bar/row steps at most 3 times a second.
const GLITCH_PERIOD = 0.5;
const GLITCH_CHANCE = 0.02;

const clamp = (value, low, high) => Math.min(high, Math.max(low, Number(value) || 0));

/**
 * The effects with every field filled in and inside its range, or null for a clean screen.
 * An empty object is the LED wall (its defaults); no effects at all is clean.
 * @param {object|null|undefined} effects
 */
export function screenEffects(effects) {
  if (!effects || typeof effects !== 'object' || Array.isArray(effects)) return null;
  const e = { ...EFFECT_DEFAULTS, ...effects };
  const dead = Array.isArray(e.dead)
    ? e.dead.filter((pair) => Array.isArray(pair) && pair.length === 2 && pair.every(Number.isFinite))
      .slice(0, 20).map(([x, y]) => [Math.round(x), Math.round(y)])
    : [];
  return {
    panel: clamp(e.panel, 0.05, 10) || EFFECT_DEFAULTS.panel,
    seams: clamp(e.seams, 0, 1),
    pixels: clamp(e.pixels, 0, 1),
    perPanel: Math.round(clamp(e.perPanel, 1, 64)) || 1,
    dropout: clamp(e.dropout, 0, 1),
    band: clamp(e.band, 0, 1),
    glitch: e.glitch !== false,
    changeSeconds: clamp(e.changeSeconds, 0, 10),
    dead,
    see: clamp(e.see, 0, 1),
    glass: clamp(e.glass, 0, 1),
    rough: clamp(e.rough, 0, 1),
    fade: e.fade === true,
  };
}

/** A text that is equal for equal effects, to share one material between equal walls. */
export function effectsSignature(effects) {
  const e = screenEffects(effects);
  if (!e) return 'clean';
  return [e.panel, e.seams, e.pixels, e.perPanel, e.dropout, e.band, e.glitch ? 1 : 0,
    e.changeSeconds, e.dead.map((pair) => pair.join(',')).join(';'),
    e.see, e.glass, e.rough, e.fade ? 1 : 0].join('|');
}

/**
 * The look-up of a direction in an equirectangular picture, the same as three.js uses for a
 * background: [u, v] in 0..1. +X is the middle, +Z is a quarter to the right, +Y is the top.
 * @param {number} x @param {number} y @param {number} z a direction (not necessarily unit)
 */
export function panoramaUv(x, y, z) {
  const length = Math.hypot(x, y, z) || 1;
  return [
    Math.atan2(z / length, x / length) / (2 * Math.PI) + 0.5,
    Math.asin(Math.max(-1, Math.min(1, y / length))) / Math.PI + 0.5,
  ];
}

const vertexShader = /* glsl */`
varying vec3 vWorldPosition;
varying vec3 vWorldNormal;

void main() {
  vec4 world = modelMatrix * vec4(position, 1.0);
  vWorldPosition = world.xyz;
  vWorldNormal = normalize(mat3(modelMatrix) * normal);
  gl_Position = projectionMatrix * viewMatrix * world;
}
`;

// A window: every fragment looks the way its world position does from the camera. The panel
// grid comes from the world position too, so walls with the same effects line up and merge.
const fragmentShader = /* glsl */`
uniform sampler2D map;
uniform sampler2D mapOld;
uniform float mixAmount;
uniform float time;
uniform float glow;
uniform float panel;
uniform float seams;
uniform float pixels;
uniform float perPanel;
uniform float dropout;
uniform float band;
uniform float glitch;
uniform float changeSeconds;
uniform float hasEffects;
uniform float reduced;
uniform vec2 dead[20];
uniform int deadCount;
uniform float see;
uniform float glitchFade;

varying vec3 vWorldPosition;
varying vec3 vWorldNormal;

const float PI = 3.141592653589793;

float hash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

vec2 equirect(vec3 dir) {
  return vec2(atan(dir.z, dir.x) / (2.0 * PI) + 0.5,
              asin(clamp(dir.y, -1.0, 1.0)) / PI + 0.5);
}

void main() {
  vec3 dir = normalize(vWorldPosition - cameraPosition);
  vec2 uv = equirect(dir);
  vec2 cell = vec2(0.0);
  vec2 cellF = vec2(0.0);

  if (hasEffects > 0.5) {
    // The flattest way to read a panel grid off a wall: its two widest world axes.
    vec3 n = normalize(vWorldNormal);
    vec2 axes;
    if (abs(n.x) >= abs(n.y) && abs(n.x) >= abs(n.z)) axes = vWorldPosition.zy;
    else if (abs(n.y) >= abs(n.z)) axes = vWorldPosition.xz;
    else axes = vWorldPosition.xy;
    vec2 grid = axes / max(panel, 0.05);
    cell = floor(grid);
    cellF = fract(grid);
  }

  float stepTime = floor(time / max(changeSeconds, 0.001));

  // A glitch shifts one panel sideways now and then.
  if (hasEffects > 0.5 && glitch > 0.5 && reduced < 0.5 && glitchFade < 0.5) {
    if (hash21(cell + stepTime * 17.0) < 0.03) uv.x += (hash21(cell.yx + stepTime) - 0.5) * 0.03;
  }
  uv.x = fract(uv.x);
  uv.y = clamp(uv.y, 0.001, 0.999);

  vec3 color = texture2D(map, uv).rgb;
  if (mixAmount < 1.0) color = mix(texture2D(mapOld, uv).rgb, color, mixAmount);

  // When see > 0, the panorama screen lets the textured surface behind it show through; a
  // second PBR glass pane (createPanoramaGlassMaterial) adds room lights and reflections on top.
  float alpha = see > 0.0 ? clamp(1.0 - see, 0.0, 1.0) : 1.0;

  if (hasEffects > 0.5 && glitchFade > 0.5 && reduced < 0.5) {
    // A glitch fades in and out in about a third of a second, into a moving glitch material of bars
    // and noise. Each panel glitches rarely (~2% per half second), stepping at most 3 times a second.
    float inSlot = mod(time, 0.5);
    float slot = floor(time / 0.5);
    if (hash21(cell + slot * 5.3) < 0.02 && inSlot < 0.34) {
      float env = smoothstep(0.0, 0.1, inSlot) * (1.0 - smoothstep(0.22, 0.34, inSlot));
      float rows = hash21(vec2(floor(uv.y * 90.0 + floor(time * 2.5)), slot));
      float bars = hash21(vec2(floor(uv.x * 40.0 - floor(time * 2.0)), floor(uv.y * 60.0)));
      vec3 glitchCol = vec3(rows, bars, 1.0 - rows * 0.5) * 0.9;
      color = mix(color, glitchCol, env * 0.85);
    }
  }

  if (hasEffects > 0.5) {
    // Seams between panels.
    vec2 edge2 = min(cellF, 1.0 - cellF);
    float edge = min(edge2.x, edge2.y);
    float seam = 1.0 - smoothstep(0.0, 0.02 + 0.06 * seams, edge);
    color *= 1.0 - seam * seams;

    // The pixels inside each panel.
    vec2 pix = fract(cellF * perPanel);
    vec2 pixEdge2 = min(pix, 1.0 - pix);
    float pixEdge = min(pixEdge2.x, pixEdge2.y);
    float grid = 1.0 - smoothstep(0.0, 0.35, pixEdge);
    color *= 1.0 - grid * pixels * 0.7;

    // Dead panels stay dark.
    for (int i = 0; i < 20; i++) {
      if (i >= deadCount) break;
      if (all(equal(cell, dead[i]))) color = vec3(0.0);
    }

    if (reduced < 0.5 && glitchFade < 0.5) {
      // A panel drops out now and then (the old flicker; the fade replaces it when glitchFade is on).
      if (hash21(cell + stepTime * 3.7) < dropout) color *= 0.05;

      // A bright band rolls over the wall.
      float bandY = fract(time * 0.12);
      color += smoothstep(0.12, 0.0, abs(uv.y - bandY)) * band * 0.6;
    }
  }

  gl_FragColor = vec4(color * glow, alpha);
  #include <colorspace_fragment>
}
`;

/**
 * One material for a panorama wall.
 * @param {object} options
 * @param {object} options.texture the equirectangular picture
 * @param {object|null} [options.effects] screen.effects; null or absent is clean
 * @param {number} [options.glow] 0..10 brightness
 * @param {boolean} [options.reducedMotion] no dropout, band or glitch
 */
export function createPanoramaMaterial({ texture, effects = null, glow = 1, reducedMotion = false } = {}) {
  const e = screenEffects(effects);
  const dead = Array.from({ length: 20 }, () => new Vector2());
  for (let i = 0; i < (e?.dead.length ?? 0); i++) dead[i].set(e.dead[i][0], e.dead[i][1]);
  const material = new ShaderMaterial({
    uniforms: {
      map: { value: texture ?? null },
      mapOld: { value: texture ?? null },
      mixAmount: { value: 1 },
      time: { value: 0 },
      glow: { value: clamp(glow, 0, 10) },
      panel: { value: e?.panel ?? EFFECT_DEFAULTS.panel },
      seams: { value: e?.seams ?? 0 },
      pixels: { value: e?.pixels ?? 0 },
      perPanel: { value: e?.perPanel ?? EFFECT_DEFAULTS.perPanel },
      dropout: { value: e?.dropout ?? 0 },
      band: { value: e?.band ?? 0 },
      glitch: { value: e?.glitch ? 1 : 0 },
      changeSeconds: { value: e?.changeSeconds ?? EFFECT_DEFAULTS.changeSeconds },
      hasEffects: { value: e ? 1 : 0 },
      reduced: { value: reducedMotion ? 1 : 0 },
      dead: { value: dead },
      deadCount: { value: e?.dead.length ?? 0 },
      see: { value: e?.see ?? 0 },
      glitchFade: { value: e?.fade ? 1 : 0 },
    },
    vertexShader,
    fragmentShader,
    side: DoubleSide,
    fog: false,
    // A see-through wall blends with what is behind it and does not write depth.
    transparent: (e?.see ?? 0) > 0,
    depthWrite: !((e?.see ?? 0) > 0),
    // In front of the wall it lies on, also from far away (runtime/look/screens.js).
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -4,
  });
  material.name = 'MiniEnginePanorama';
  material.userData.panorama = true;
  material.userData.fade = null;
  return material;
}

/** True when a panorama wall opts into the PBR glass overlay (so old scenes stay untouched). */
export function hasPanoramaGlass(rawEffects, normalized = screenEffects(rawEffects)) {
  if (!normalized || normalized.glass <= 0) return false;
  if (normalized.see > 0) return true;
  return Boolean(rawEffects && typeof rawEffects === 'object' && ('glass' in rawEffects || 'rough' in rawEffects));
}

/** Normalize a wall-glass override ('on'|'off'|'true'|'false'|'1'|'0'|boolean), or null for auto. */
export function normalizeWallGlassChoice(value) {
  if (typeof value === 'boolean') return value;
  if (typeof value !== 'string') return null;
  const clean = value.trim().toLowerCase();
  if (clean === 'on' || clean === 'true' || clean === '1') return true;
  if (clean === 'off' || clean === 'false' || clean === '0') return false;
  return null;
}

/** Read ?wallGlass=on|off from a URL query string, or null when unset. */
export function readWallGlassParam(search = globalThis.location?.search) {
  if (!search || typeof search !== 'string') return null;
  try {
    return normalizeWallGlassChoice(new URLSearchParams(search).get('wallGlass'));
  } catch {
    return null;
  }
}

/**
 * True for touch-first, small-screen devices (phones): leaves out the extra PBR wall glass pane
 * while keeping it on computers and tablets.
 */
export function isPhoneDevice(win = globalThis) {
  if (!win) return false;
  // Touch emulation can still report a fine pointer, so any touch-capable device counts.
  const touch = win.matchMedia?.('(pointer: coarse)')?.matches === true || Number(win.navigator?.maxTouchPoints) > 0;
  if (!touch) return false;
  // The smaller of the window and the screen: a phone is narrow in both, however it is emulated.
  const sizes = [win.innerWidth, win.innerHeight, win.screen?.width, win.screen?.height]
    .map(Number).filter((n) => Number.isFinite(n) && n > 0);
  if (sizes.length >= 2) return Math.min(...sizes) <= 640;
  return win.matchMedia?.('(max-width: 899px)')?.matches === true;
}

/** Decide whether panorama walls get the extra PBR glass pane (override > ?wallGlass > !phone). */
export function usePanoramaWallGlass({ wallGlass, search = globalThis.location?.search, win = globalThis } = {}) {
  const forced = normalizeWallGlassChoice(wallGlass);
  if (forced !== null) return forced;
  const param = readWallGlassParam(search);
  if (param !== null) return param;
  return !isPhoneDevice(win);
}

/**
 * Thin PBR glass pane laid in front of a see-through panorama wall: black diffuse so it adds no
 * flat colour, dielectric specular + additive blending so scene lights and environment/probe
 * reflections sit naturally over the screen.
 * @param {object|null} [effects] screen.effects
 */
export function createPanoramaGlassMaterial(effects = null) {
  const e = screenEffects(effects) ?? EFFECT_DEFAULTS;
  const material = new MeshStandardMaterial({
    color: 0x000000,
    roughness: e.rough,
    metalness: 0,
    transparent: true,
    opacity: 1,
    blending: AdditiveBlending,
    depthWrite: false,
    side: DoubleSide,
    fog: false,
    envMapIntensity: e.glass,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -8,
  });
  material.name = 'MiniEnginePanoramaGlass';
  return material;
}

/** Cross-fade a material from the picture it shows to another; the old one is not disposed here. */
export function changePanorama(material, texture, now = 0) {
  const uniforms = material?.uniforms;
  if (!uniforms) return;
  uniforms.mapOld.value = uniforms.map.value;
  uniforms.map.value = texture;
  const ms = Math.max(0, uniforms.changeSeconds.value) * 1000;
  uniforms.mixAmount.value = ms > 0 ? 0 : 1;
  material.userData.fade = ms > 0 ? { at: now, ms } : null;
}

/** Move a cross-fade on; true while it is still running. */
export function updatePanorama(material, now) {
  const fade = material?.userData?.fade;
  if (!fade) return false;
  const t = Math.min(1, (now - fade.at) / fade.ms);
  material.uniforms.mixAmount.value = t;
  if (t >= 1) material.userData.fade = null;
  return t < 1;
}

/**
 * A picture from a URI, for surroundings that the asset loader does not load itself (it has no
 * environments yet). The texture is this module's to dispose. CanvasTexture is the one texture
 * class the runtime hands out; an image is a fine source for it.
 * @param {string} uri a relative path or a data: URI, as the scene stores it
 * @param {string} [baseUrl] scene base URL for resolving relative addresses
 * @returns {Promise<CanvasTexture>}
 */
export function loadPanoramaPicture(uri, baseUrl) {
  return new Promise((resolve, reject) => {
    if (typeof Image === 'undefined') {
      reject(new Error('this place cannot load a picture'));
      return;
    }
    const image = new Image();
    image.onload = () => {
      const texture = new CanvasTexture(image);
      texture.colorSpace = 'srgb';
      texture.needsUpdate = true;
      resolve(texture);
    };
    image.onerror = () => reject(new Error('the picture could not be read'));
    image.src = resolveUri(uri, baseUrl);
  });
}
