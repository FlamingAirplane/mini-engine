// The pieces of the look-settings picture (release 1.1b, docs/design/1.1b-render.md 4): the values
// with their defaults, which passes a setting needs, and the small shaders. It knows nothing about
// the scene format; pipeline.js hands it settings.look, and Core checks the values.

import { Camera, Mesh, PlaneGeometry, Scene, ShaderMaterial } from '../../vendor/three/three.module.js';
import { FXAAShader } from '../../vendor/three/shaders/FXAAShader.js';

/** The settings as stored when left out (core's look defaults, 1.1b-format.md 6.1). */
export const LOOK_DEFAULTS = Object.freeze({
  exposure: 1, tone: 'none', brightness: 0, contrast: 0, saturation: 1, warmth: 0,
  bloom: 0, bloomFrom: 1, contact: 0, contactSize: 0.3, vignette: 0, edges: 'auto',
});

/** three.js's ACESFilmicToneMapping and NeutralToneMapping, as numbers: names cost export bytes. */
export const TONE_MAPPING = Object.freeze({ off: 0, film: 4, neutral: 7 });
/** three.js's AdditiveBlending, as a number for the same reason. */
export const ADDITIVE = 2;

const TONES = new Set(['none', 'film', 'neutral']);
const EDGES = new Set(['auto', 'smooth', 'fast', 'off']);

const number = (value, fallback, low = -Infinity, high = Infinity) => (
  Number.isFinite(value) ? Math.min(high, Math.max(low, value)) : fallback
);

/**
 * The look settings with every field filled in and inside its range. Missing and wrong values
 * become the default; Core's schema refuses them before a scene gets here.
 * @param {object} [raw] settings.look
 */
export function lookSettings(raw = {}) {
  const r = raw ?? {};
  return {
    exposure: number(r.exposure, LOOK_DEFAULTS.exposure, 0, 8),
    tone: TONES.has(r.tone) ? r.tone : LOOK_DEFAULTS.tone,
    brightness: number(r.brightness, LOOK_DEFAULTS.brightness, -1, 1),
    contrast: number(r.contrast, LOOK_DEFAULTS.contrast, -1, 1),
    saturation: number(r.saturation, LOOK_DEFAULTS.saturation, 0, 2),
    warmth: number(r.warmth, LOOK_DEFAULTS.warmth, -1, 1),
    bloom: number(r.bloom, LOOK_DEFAULTS.bloom, 0, 3),
    bloomFrom: number(r.bloomFrom, LOOK_DEFAULTS.bloomFrom, 0, 10),
    contact: number(r.contact, LOOK_DEFAULTS.contact, 0, 1),
    contactSize: number(r.contactSize, LOOK_DEFAULTS.contactSize, 0.02, 2),
    vignette: number(r.vignette, LOOK_DEFAULTS.vignette, 0, 1),
    edges: EDGES.has(r.edges) ? r.edges : LOOK_DEFAULTS.edges,
  };
}

/** Whether anything in settings.look (except the retro look) asks for a picture pass. */
export function hasLookEffects(settings) {
  const look = lookSettings(settings);
  return Object.entries(LOOK_DEFAULTS).some(([name, value]) => look[name] !== value);
}

/**
 * How many times the picture is shrunk for bloom: 0 for off, 2 for half size, 4 for quarter size.
 * Low quality has no bloom, and it needs a picture with more than 8 bits (decided in pipeline.js).
 */
export function bloomScale(bloom, quality = 'high') {
  if (!(bloom > 0) || quality === 'low') return 0;
  return quality === 'medium' ? 4 : 2;
}

/** The height of the smallest glow picture. It sets how far the glow reaches: about 5 % of the picture. */
export const BLOOM_SMALLEST = 40;

/**
 * The heights of the glow pictures, largest first: the largest is half or quarter of the picture,
 * below it 40, 80, 160 pixels high and so on. The smallest is the same on every device and at
 * every size, so the glow reaches the same share of the picture everywhere.
 * @param {number} top the height of the largest picture
 */
export function bloomHeights(top) {
  const heights = [];
  // Never two pictures of nearly the same size.
  for (let height = BLOOM_SMALLEST; height <= top * 0.75; height *= 2) heights.unshift(height);
  // A small picture still gets one blurred step, or its glow would not spread at all.
  if (heights.length === 0) heights.push(Math.max(1, Math.min(BLOOM_SMALLEST, top)));
  heights.unshift(Math.max(1, top));
  return heights;
}

/**
 * Which smoothing the edges get: 'smooth' (4 samples on the picture), 'fast' (FXAA) or 'off'.
 * 'auto' keeps 4 samples for High quality at a pixel ratio up to 1.5, FXAA otherwise, and
 * nothing at Low.
 * @param {string} edges settings.look.edges
 * @param {{ samples?: number, pixelRatio?: number, quality?: string }} [device]
 */
export function edgeChoice(edges, { samples = 0, pixelRatio = 1, quality = 'high' } = {}) {
  if (edges === 'off') return 'off';
  if (edges === 'smooth') return samples >= 2 ? 'smooth' : 'fast';
  if (edges === 'fast') return 'fast';
  if (quality === 'low') return 'off';
  if (quality === 'high' && samples >= 4 && pixelRatio <= 1.5) return 'smooth';
  return 'fast';
}

const VERTEX = /* glsl */`
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`;

// The world picture holds what the canvas would hold: after three.js's tone curve, in screen
// colours, with sky and fog as three.js draws them. A pass that needs light again (bloom and
// contact shadows work before the curve) turns the curve back; both curves can be reversed.
const CURVES = /* glsl */`
  uniform float uExposure, uTone;

  const mat3 ACES_IN = mat3(
    vec3(0.59719, 0.07600, 0.02840), vec3(0.35458, 0.90834, 0.13383), vec3(0.04823, 0.01566, 0.83777)
  );
  const mat3 ACES_OUT = mat3(
    vec3(1.60475, -0.10208, -0.00327), vec3(-0.53108, 1.10813, -0.07276), vec3(-0.07367, -0.00605, 1.07602)
  );

  vec3 aces(vec3 color) {
    color = ACES_IN * (color / 0.6);
    vec3 a = color * (color + 0.0245786) - 0.000090537;
    vec3 b = color * (0.983729 * color + 0.4329510) + 0.238081;
    return clamp(ACES_OUT * (a / b), 0.0, 1.0);
  }

  const mat3 ACES_IN_BACK = inverse(ACES_IN);
  const mat3 ACES_OUT_BACK = inverse(ACES_OUT);

  vec3 acesBack(vec3 color) {
    vec3 y = min(ACES_OUT_BACK * color, 1.0);
    vec3 a = 1.0 - 0.983729 * y;
    vec3 b = 0.0245786 - 0.4329510 * y;
    vec3 c = -(0.000090537 + 0.238081 * y);
    vec3 v = (-b + sqrt(max(b * b - 4.0 * a * c, 0.0))) / (2.0 * a);
    return max(ACES_IN_BACK * v * 0.6, 0.0);
  }

  vec3 neutral(vec3 color) {
    float x = min(color.r, min(color.g, color.b));
    color -= x < 0.08 ? x - 6.25 * x * x : 0.04;
    float peak = max(color.r, max(color.g, color.b));
    if (peak < 0.76) return color;
    float newPeak = 1.0 - 0.0576 / (peak - 0.52);
    color *= newPeak / peak;
    float g = 1.0 - 1.0 / (0.15 * (peak - newPeak) + 1.0);
    return mix(color, vec3(newPeak), g);
  }

  vec3 neutralBack(vec3 color) {
    // A clipped pixel may have been any brightness: take about what the film curve takes (15).
    color = min(color, 0.996);
    float newPeak = max(color.r, max(color.g, color.b));
    if (newPeak >= 0.76) {
      float peak = 0.0576 / (1.0 - newPeak) + 0.52;
      float g = 1.0 - 1.0 / (0.15 * (peak - newPeak) + 1.0);
      color = (color - newPeak * g) / (1.0 - g) * (peak / newPeak);
    }
    // Rounding can leave a pure colour a little below 0, which the curve would raise again.
    color = max(color, 0.0);
    float low = min(color.r, min(color.g, color.b));
    return color + (low < 0.04 ? sqrt(low / 6.25) - low : 0.04);
  }

  // Scene light to linear screen light, and back. Tone 0 (retro without a curve) only cuts at white.
  vec3 curve(vec3 light) {
    light *= uExposure;
    if (uTone < 0.5) return clamp(light, 0.0, 1.0);
    return uTone < 1.5 ? aces(light) : clamp(neutral(light), 0.0, 1.0);
  }
  vec3 uncurve(vec3 color) {
    return (uTone < 1.5 ? acesBack(color) : neutralBack(color)) / max(uExposure, 0.0001);
  }

  vec3 toScreen(vec3 color) {
    return mix(pow(color, vec3(0.41666)) * 1.055 - vec3(0.055), color * 12.92, vec3(lessThanEqual(color, vec3(0.0031308))));
  }
  vec3 toLinear(vec3 color) {
    return mix(pow(color * 0.9478672986 + vec3(0.0521327014), vec3(2.4)), color * 0.0773993808, vec3(lessThanEqual(color, vec3(0.04045))));
  }
`;

// Where a pixel is, in metres in front of the camera, from the depth picture; and how much fog
// three.js put over it. Depth 1 is the sky, which has no surface and no fog.
const DEPTH = /* glsl */`
  uniform sampler2D tDepth;
  uniform vec2 uSize;
  uniform mat4 uProjectionInverse;
  uniform float uFog, uFogNear, uFogFar, uFogDensity;

  // The middle of the full-size pixel: depth is not blended between pixels.
  vec2 texel(vec2 uv) {
    return (floor(uv * uSize) + 0.5) / uSize;
  }
  float depthAt(vec2 uv) {
    return texture2D(tDepth, uv).x;
  }
  vec3 viewPosition(vec2 uv) {
    vec4 position = uProjectionInverse * vec4(vec3(uv, depthAt(uv)) * 2.0 - 1.0, 1.0);
    return position.xyz / position.w;
  }
  // Only the distance: cheaper, and the same for every pixel with this depth.
  float viewZ(float depth) {
    float ndc = depth * 2.0 - 1.0;
    return (uProjectionInverse[2][2] * ndc + uProjectionInverse[3][2])
      / (uProjectionInverse[2][3] * ndc + uProjectionInverse[3][3]);
  }
  float fogAmount(vec2 uv) {
    if (uFog < 0.5 || depthAt(uv) >= 1.0) return 0.0;
    float z = -viewZ(depthAt(uv));
    return uFog < 1.5 ? smoothstep(uFogNear, uFogFar, z) : 1.0 - exp(-uFogDensity * uFogDensity * z * z);
  }
`;

// The last pass: contact shadows and glow on the world, then grading and vignette.
// With everything neutral it hands the world picture on unchanged. LINEAR is for the retro look:
// its world picture holds plain light, and its dither wants plain light back.
export const GRADING = /* glsl */`
  precision highp float;
  uniform sampler2D tScene;
  uniform sampler2D tBloom;
  uniform sampler2D tContact;
  uniform sampler2D tDepth;
  uniform float uBloom, uContact, uOpen, uBrightness, uContrast, uSaturation, uWarmth, uVignette;
  uniform vec3 uSky;
  varying vec2 vUv;
  ${CURVES}

  void main() {
    vec4 picture = texture2D(tScene, vUv);
    float contact = 1.0;
    if (uContact > 0.5 && texture2D(tDepth, vUv).x < 1.0) contact = texture2D(tContact, vUv).r;
    vec3 glow = uBloom > 0.0 ? texture2D(tBloom, vUv).rgb * uBloom : vec3(0.0);
    // With bloom the sky is left out of the world picture, so that it never glows: put it behind.
  #ifdef LINEAR
    vec3 light = picture.rgb;
    if (uOpen > 0.5) light += uSky * (1.0 - picture.a);
    vec3 color = curve(light * contact + glow);
  #else
    vec3 screen = picture.rgb;
    if (uOpen > 0.5) screen += toScreen(clamp(uSky, 0.0, 1.0)) * (1.0 - picture.a);
    vec3 color = toLinear(clamp(screen, 0.0, 1.0));
    if (contact < 0.999 || max(glow.r, max(glow.g, glow.b)) > 0.0005) color = curve(uncurve(color) * contact + glow);
  #endif

    color += uBrightness;
    float luma = dot(color, vec3(0.2126, 0.7152, 0.0722));
    color = mix(vec3(luma), color, uSaturation);
    color = (color - 0.5) * (1.0 + uContrast) + 0.5;
    color += vec3(uWarmth, uWarmth * 0.35, -uWarmth) * 0.08;
    vec2 d = vUv - 0.5;
    color *= 1.0 - uVignette * dot(d, d) * 2.2;
  #ifdef LINEAR
    gl_FragColor = vec4(clamp(color, 0.0, 1.0), 1.0);
  #else
    gl_FragColor = vec4(toScreen(clamp(color, 0.0, 1.0)), 1.0);
  #endif
  }
`;

// What is bright enough to glow, as far as it shows: behind fog or glass it glows less, and
// thick fog hides it. Fog and sky are not sources of light.
export const BLOOM_BRIGHT = /* glsl */`
  precision highp float;
  uniform sampler2D tScene;
  uniform float uFrom, uOpen;
  uniform vec2 uOffset;
  uniform vec3 uFogColor;
  varying vec2 vUv;
  ${CURVES}
  ${DEPTH}

  // A pixel's colour without fog, times the share of it that is seen; w is that share.
  vec4 shown(vec2 uv) {
    vec4 picture = texture2D(tScene, uv);
    float cover = uOpen > 0.5 ? picture.a : 1.0;
    if (cover <= 0.0) return vec4(0.0);
    vec3 color = picture.rgb / cover;
    float share = cover;
  #ifdef FOGGY
    float fog = fogAmount(uv);
    if (fog > 0.99) return vec4(0.0);
    // A smoothed edge against the sky may have the depth of the sky: its fog is not known.
    if (cover < 0.999 && depthAt(uv) >= 1.0) return vec4(0.0);
    vec3 haze = clamp(uFogColor, 0.0, 1.0);
  #ifndef LINEAR
    haze = toScreen(haze);
  #endif
    color = max(color - haze * fog, 0.0) / (1.0 - fog);
    share *= 1.0 - fog;
  #endif
  #ifndef LINEAR
    color = clamp(color, 0.0, 1.0);
  #endif
    return vec4(color * share, share);
  }

  void main() {
  #if defined(FOGGY)
    // Fog differs from pixel to pixel: take them singly.
    vec4 sum = 0.25 * (shown(texel(vUv + uOffset)) + shown(texel(vUv - uOffset))
      + shown(texel(vUv + vec2(uOffset.x, -uOffset.y))) + shown(texel(vUv + vec2(-uOffset.x, uOffset.y))));
  #elif defined(QUARTER)
    // Four blended samples cover all 16 pixels, so that a small lamp does not flicker.
    vec4 sum = 0.25 * (shown(vUv + uOffset) + shown(vUv - uOffset)
      + shown(vUv + vec2(uOffset.x, -uOffset.y)) + shown(vUv + vec2(-uOffset.x, uOffset.y)));
  #else
    // One blended sample is exact at half size.
    vec4 sum = shown(vUv);
  #endif
  #ifdef LINEAR
    vec3 light = sum.rgb;
  #else
    vec3 light = vec3(0.0);
    if (sum.a > 0.0) light = uncurve(toLinear(sum.rgb / sum.a)) * sum.a;
  #endif
    float bright = max(light.r, max(light.g, light.b));
    gl_FragColor = vec4(light * max(bright - uFrom, 0.0) / max(bright, 0.0001), 1.0);
  }
`;

// The glow spreads by shrinking the bright picture step by step, then enlarging it again and
// adding each size on top. uStep is one pixel of the picture that is read; both steps look half
// a pixel around, which sets the reach together with BLOOM_SMALLEST.
export const BLOOM_DOWN = /* glsl */`
  precision highp float;
  uniform sampler2D tPicture;
  uniform vec2 uStep;
  varying vec2 vUv;
  void main() {
    vec2 near = uStep * 0.5;
    vec2 cross_ = vec2(near.x, -near.y);
    vec3 sum = texture2D(tPicture, vUv + near).rgb + texture2D(tPicture, vUv - near).rgb
      + texture2D(tPicture, vUv + cross_).rgb + texture2D(tPicture, vUv - cross_).rgb;
    gl_FragColor = vec4(sum * 0.25, 1.0);
  }
`;

export const BLOOM_UP = /* glsl */`
  precision highp float;
  uniform sampler2D tPicture;
  uniform vec2 uStep;
  varying vec2 vUv;
  vec3 at(float x, float y) {
    return texture2D(tPicture, vUv + uStep * vec2(x, y) * 0.5).rgb;
  }
  void main() {
    vec3 sum = at(0.0, 0.0) * 4.0
      + (at(1.0, 0.0) + at(-1.0, 0.0) + at(0.0, 1.0) + at(0.0, -1.0)) * 2.0
      + at(1.0, 1.0) + at(-1.0, 1.0) + at(1.0, -1.0) + at(-1.0, -1.0);
    gl_FragColor = vec4(sum / 16.0, 1.0);
  }
`;

// three.js's FXAA, run on the finished picture. Its blur of single pixels is turned down from
// 1 to 0.5: at 1 a straight edge loses 7 of 255 levels, at 0.5 it loses 3.
export const FXAA = FXAAShader.fragmentShader.replace('float _SubpixelBlending = 1.0;', 'float _SubpixelBlending = 0.5;');

// Contact shadows: around each surface point, at most contactSize metres away, look for surfaces
// that rise above its own plane. A flat floor or wall has none. Half size, 16 looks per pixel;
// the directions and distances differ in a 4 by 4 pattern, which CONTACT_BLUR takes out again.
export const CONTACT = /* glsl */`
  precision highp float;
  uniform mat4 uProjection;
  uniform float uRadius, uStrength;
  varying vec2 vUv;
  ${DEPTH}

  // The difference to the neighbour on the same surface: the smaller of the two sides, and at
  // the border of the picture the side that has a neighbour.
  vec3 along(vec3 here, vec2 uv, vec2 next) {
    vec3 ahead = viewPosition(uv + next) - here;
    vec3 behind = here - viewPosition(uv - next);
    if (any(greaterThan(uv + next, vec2(1.0)))) return behind;
    if (any(lessThan(uv - next, vec2(0.0)))) return ahead;
    return abs(ahead.z) < abs(behind.z) ? ahead : behind;
  }

  void main() {
    vec2 uv = texel(vUv);
    gl_FragColor = vec4(1.0);
    if (depthAt(uv) >= 1.0) return;
    vec3 here = viewPosition(uv);
    vec3 normal = normalize(cross(along(here, uv, vec2(1.0 / uSize.x, 0.0)), along(here, uv, vec2(0.0, 1.0 / uSize.y))));
    bool flatCamera = uProjection[3][3] > 0.5;
    if (dot(normal, flatCamera ? vec3(0.0, 0.0, 1.0) : -here) < 0.0) normal = -normal;

    // The reach in pixels of the full picture; very close up it stops at a quarter of the height.
    float reach = uRadius * uProjection[1][1] * 0.5 * uSize.y / (flatCamera ? 1.0 : max(-here.z, 0.01));
    reach = min(reach, 0.25 * uSize.y);
    if (reach < 2.0) return;
    float rise = 0.004 + 0.0008 * abs(here.z);

    vec2 cell = mod(floor(gl_FragCoord.xy), 4.0);
    float shade = 0.0;
    for (int i = 0; i < 8; i++) {
      float angle = (float(i) + (cell.x + 0.5) * 0.25) * 0.7853982;
      vec2 way = vec2(cos(angle), sin(angle)) * reach / uSize;
      float most = 0.0;
      for (int j = 0; j < 2; j++) {
        vec2 at = uv + way * (float(j) + (cell.y + 0.5) * 0.25) * 0.5;
        if (at.x < 0.0 || at.x > 1.0 || at.y < 0.0 || at.y > 1.0) continue;
        vec3 to = viewPosition(texel(at)) - here;
        float far2 = dot(to, to);
        float above = dot(normal, to);
        if (above > rise && far2 < uRadius * uRadius) {
          most = max(most, (above / sqrt(far2) - 0.1) * (1.0 - far2 / (uRadius * uRadius)));
        }
      }
      shade += most;
    }
    shade = clamp(shade * 0.4, 0.0, 1.0) * (1.0 - fogAmount(uv));
    gl_FragColor = vec4(vec3(1.0 - uStrength * shade), 1.0);
  }
`;

// One direction of a blur over 4 contact pixels, which takes the pattern of CONTACT out. It only
// mixes pixels at about the same distance, so a shadow does not spread over an edge.
export const CONTACT_BLUR = /* glsl */`
  precision highp float;
  uniform sampler2D tPicture;
  uniform vec2 uStep;
  uniform float uRadius;
  varying vec2 vUv;
  ${DEPTH}

  void main() {
    gl_FragColor = vec4(1.0);
    float centre = depthAt(texel(vUv));
    if (centre >= 1.0) return;
    float z = viewZ(centre);
    float near = max(0.5 * uRadius, 0.02 * abs(z));
    float sum = 0.0;
    float total = 0.0;
    for (int i = -2; i <= 2; i++) {
      vec2 at = vUv + uStep * float(i);
      float depth = depthAt(texel(at));
      if (depth >= 1.0 || abs(viewZ(depth) - z) > near) continue;
      float weight = (i == -2 || i == 2) ? 0.5 : 1.0;
      sum += texture2D(tPicture, at).r * weight;
      total += weight;
    }
    if (total > 0.0) gl_FragColor = vec4(vec3(sum / total), 1.0);
  }
`;

/**
 * One full-screen drawing: a quad in a small scene, drawn with a plain camera.
 * @param {string} fragment the shader source
 * @param {object} [uniforms]
 * @param {number} [blending] three.js blending mode, e.g. ADDITIVE
 */
export function fullScreen(fragment, uniforms = {}, blending) {
  const material = new ShaderMaterial({
    vertexShader: VERTEX,
    fragmentShader: fragment,
    uniforms,
    depthTest: false,
    depthWrite: false,
    ...(blending !== undefined ? { blending } : {}),
  });
  const quad = new Mesh(new PlaneGeometry(2, 2), material);
  quad.frustumCulled = false;
  const scene = new Scene();
  scene.add(quad);
  return {
    material,
    uniforms: material.uniforms,
    scene,
    camera: new Camera(),
    render(renderer, target = null) {
      renderer.setRenderTarget(target);
      renderer.render(scene, this.camera);
    },
    dispose() {
      quad.geometry.dispose();
      material.dispose();
    },
  };
}
