// Pleria (Step 1 + Step 2, docs/design/pleria.md): mosaic tile rendering over the 3D scene or an
// upstream look pipeline (part-picture.js).
// - Step 1 (followShapes: false): crisp square tiles sampled from a 3x3 grid per cell.
// - Step 2 (followShapes: true): world-locked Surface G-Buffer (object-local triplanar UV, objectId,
//   worldNormal, metalness, roughness), silhouette/crease edge + flow diffusion (Calm / Lively),
//   form-following anisotropic Voronoi tiles, and Raised pieces with scene-light bevels &
//   material-driven specular, with high / medium / low quality tiers.

import {
  Camera,
  ClampToEdgeWrapping,
  Color,
  DepthTexture,
  HalfFloatType,
  LinearFilter,
  Matrix4,
  Mesh,
  NearestFilter,
  NoBlending,
  NoToneMapping,
  PlaneGeometry,
  Scene,
  ShaderMaterial,
  Vector2,
  Vector3,
  WebGLRenderTarget,
} from '../../vendor/three/three.module.js';

export const PLERIA_DEFAULTS = Object.freeze({
  emptySpace: 'flat',
  size: 6,
  minShape: 0,
  shapeContrast: 0.5,
  followShapes: true,
  style: 'calm',
  minPieceSize: 3,
  maxPieceSize: 14,
  raised: true,
  lineDarkness: 0.35,
  shadeVariety: 0.35,
  unevenness: 0.25,
});

const EMPTY_MODES = Object.freeze({ flat: 0, dark: 1, sharp: 2 });
const STYLE_MODES = Object.freeze({ calm: 0, lively: 1 });
export const PLERIA_MAX_LIGHTS = 6;

const QUALITY_TIERS = Object.freeze({
  high: { flowPasses: 3, searchMode: 1, maxLights: 6, specMode: 2 },
  medium: { flowPasses: 1, searchMode: 1, maxLights: 3, specMode: 1 },
  low: { flowPasses: 0, searchMode: 0, maxLights: 1, specMode: 0 },
});

const clampNumber = (value, fallback, low, high) => (
  Number.isFinite(value) ? Math.min(high, Math.max(low, value)) : fallback
);

/** Normalizes quality string to 'high' | 'medium' | 'low'. */
export function normalizePleriaQuality(value) {
  return value === 'medium' || value === 'low' ? value : 'high';
}

/** Normalizes a Step 1 + Step 2 Pleria settings object, filling defaults and clamping ranges. */
export function pleriaSettings(raw = {}) {
  const r = raw && typeof raw === 'object' ? raw : {};
  let minPieceSize = clampNumber(r.minPieceSize, PLERIA_DEFAULTS.minPieceSize, 2, 24);
  let maxPieceSize = clampNumber(r.maxPieceSize, PLERIA_DEFAULTS.maxPieceSize, 4, 48);
  if (minPieceSize > maxPieceSize) {
    maxPieceSize = Math.max(4, minPieceSize);
    minPieceSize = Math.min(minPieceSize, maxPieceSize);
  }
  return {
    emptySpace: Object.hasOwn(EMPTY_MODES, r.emptySpace) ? r.emptySpace : PLERIA_DEFAULTS.emptySpace,
    size: clampNumber(r.size, PLERIA_DEFAULTS.size, 2, 32),
    minShape: clampNumber(r.minShape, PLERIA_DEFAULTS.minShape, 0, 1),
    shapeContrast: clampNumber(r.shapeContrast, PLERIA_DEFAULTS.shapeContrast, 0, 2),
    followShapes: typeof r.followShapes === 'boolean' ? r.followShapes : PLERIA_DEFAULTS.followShapes,
    style: Object.hasOwn(STYLE_MODES, r.style) ? r.style : PLERIA_DEFAULTS.style,
    minPieceSize,
    maxPieceSize,
    raised: typeof r.raised === 'boolean' ? r.raised : PLERIA_DEFAULTS.raised,
    lineDarkness: clampNumber(r.lineDarkness, PLERIA_DEFAULTS.lineDarkness, 0, 1),
    shadeVariety: clampNumber(r.shadeVariety, PLERIA_DEFAULTS.shadeVariety, 0, 1),
    unevenness: clampNumber(r.unevenness, PLERIA_DEFAULTS.unevenness, 0, 1),
  };
}

/** Picture-relative cell size in physical pixels: 6 px at 1280x800, proportional on phones/HiDPI. */
export function pleriaCellPx(size, cssHeight, pixelRatio = 1) {
  const h = Math.max(1, Number(cssHeight) || 800);
  const ratio = Math.max(0.1, Number(pixelRatio) || 1);
  return Math.max(2.0, size * (h / 800.0) * ratio);
}

function canHalfFloat(renderer) {
  try {
    return Boolean(
      renderer?.capabilities?.isWebGL2
      || renderer?.extensions?.has?.('EXT_color_buffer_half_float')
      || renderer?.extensions?.has?.('EXT_color_buffer_float')
    );
  } catch {
    return false;
  }
}

const _tmpVecA = new Vector3();
const _tmpVecB = new Vector3();
const _tmpColor = new Color();

/**
 * Collects active scene lights (visible, intensity > 0) up to maxLights, plus ambient colour.
 * Toggling a lamp's visibility or intensity immediately updates the returned arrays.
 */
export function collectPleriaLights(scene, maxLights = PLERIA_MAX_LIGHTS, out = null) {
  const target = out ?? {
    count: 0,
    ambient: new Vector3(0.18, 0.18, 0.2),
    posDir: Array.from({ length: PLERIA_MAX_LIGHTS }, () => new Vector3()),
    color: Array.from({ length: PLERIA_MAX_LIGHTS }, () => new Vector3()),
    type: new Array(PLERIA_MAX_LIGHTS).fill(0),
    range: new Array(PLERIA_MAX_LIGHTS).fill(0),
  };
  target.count = 0;
  target.ambient.set(0.12, 0.12, 0.14);
  const limit = Math.max(0, Math.min(PLERIA_MAX_LIGHTS, maxLights));

  if (!scene || typeof scene !== 'object') return target;

  const visit = (node, parentVisible) => {
    if (!node || !parentVisible || node.visible === false) return;
    if (node.isLight) {
      const intensity = Number(node.intensity) || 0;
      if (intensity > 0) {
        if (node.isAmbientLight || node.isHemisphereLight) {
          _tmpColor.copy(node.color ?? { r: 1, g: 1, b: 1 }).multiplyScalar(intensity * 0.45);
          target.ambient.x += _tmpColor.r;
          target.ambient.y += _tmpColor.g;
          target.ambient.z += _tmpColor.b;
        } else if (target.count < limit && (node.isDirectionalLight || node.isPointLight || node.isSpotLight)) {
          const idx = target.count++;
          _tmpColor.copy(node.color ?? { r: 1, g: 1, b: 1 }).multiplyScalar(intensity);
          target.color[idx].set(_tmpColor.r, _tmpColor.g, _tmpColor.b);
          if (node.isDirectionalLight) {
            node.getWorldPosition?.(_tmpVecA) ?? _tmpVecA.copy(node.position ?? { x: 0, y: 1, z: 0 });
            node.target?.getWorldPosition?.(_tmpVecB) ?? _tmpVecB.set(0, 0, 0);
            _tmpVecA.sub(_tmpVecB);
            if (_tmpVecA.lengthSq() < 1e-6) _tmpVecA.set(0.4, 1.0, 0.3);
            _tmpVecA.normalize();
            target.posDir[idx].copy(_tmpVecA);
            target.type[idx] = 0;
            target.range[idx] = 0;
          } else {
            node.getWorldPosition?.(_tmpVecA) ?? _tmpVecA.copy(node.position ?? { x: 0, y: 2, z: 0 });
            target.posDir[idx].copy(_tmpVecA);
            target.type[idx] = 1;
            target.range[idx] = Number(node.distance) > 0 ? Number(node.distance) : 0;
          }
        }
      }
    }
    const children = node.children;
    if (Array.isArray(children)) {
      for (let i = 0; i < children.length; i++) visit(children[i], true);
    }
  };

  visit(scene, true);
  return target;
}

// ---------------------------------------------------------------------------
// Shaders

const FULLSCREEN_VERTEX = `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`;

// Step 1 plain grid shader (used when followShapes === false).
const STEP1_FRAGMENT = `
  precision highp float;
  uniform sampler2D tScene;
  uniform vec2 uTexel;
  uniform float uCellPx;
  uniform int uEmptySpace;
  uniform float uMinShape;
  uniform float uShapeContrast;
  varying vec2 vUv;

  float hash12(vec2 p) {
    vec3 p3 = fract(vec3(p.xyx) * 0.1031);
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.x + p3.y) * p3.z);
  }

  void main() {
    vec2 cell = floor(gl_FragCoord.xy / uCellPx);
    vec2 f = fract(gl_FragCoord.xy / uCellPx);
    vec2 cellOrigin = cell * uCellPx;

    vec3 avgColor = vec3(0.0);
    float minLum = 1.0;
    float maxLum = 0.0;
    for (int j = 0; j < 3; j++) {
      for (int i = 0; i < 3; i++) {
        vec2 tapPx = cellOrigin + (vec2(float(i), float(j)) + 0.5) * (uCellPx / 3.0);
        vec2 tapUv = clamp(tapPx * uTexel, uTexel * 0.5, 1.0 - uTexel * 0.5);
        vec3 c = texture2D(tScene, tapUv).rgb;
        avgColor += c;
        float lum = dot(c, vec3(0.2126, 0.7152, 0.0722));
        minLum = min(minLum, lum);
        maxLum = max(maxLum, lum);
      }
    }
    avgColor /= 9.0;
    float lumRange = maxLum - minLum;

    float h = hash12(cell);
    float factor = clamp(h * 0.75 + lumRange * uShapeContrast, 0.0, 1.0);
    float coverage = clamp(mix(uMinShape, 1.0, factor), 0.0, 1.0);
    vec2 d = abs(f - 0.5);
    bool inside = coverage > 0.02 && max(d.x, d.y) <= 0.5 * coverage;

    if (inside) {
      gl_FragColor = vec4(avgColor, 1.0);
    } else if (uEmptySpace == 1) {
      gl_FragColor = vec4(0.0470588, 0.0509804, 0.0627451, 1.0);
    } else if (uEmptySpace == 2) {
      gl_FragColor = vec4(texture2D(tScene, vUv).rgb, 1.0);
    } else {
      gl_FragColor = vec4(avgColor * 0.72, 1.0);
    }
  }
`;

// Step 2 Surface G-Buffer pass (GLSL3 MRT: Target A = anchor (u, v, objectId, faceHash),
// Target B = octNormal.xy, metalness, roughness).
const GBUFFER_VERTEX = `
  varying vec3 vLocalPos;
  varying vec3 vLocalNormal;
  varying vec3 vWorldNormal;
  varying vec2 vTexUv;
  varying float vInstanceId;
  uniform vec4 uMapTransform;

  void main() {
    #ifdef USE_INSTANCING
      vInstanceId = float(gl_InstanceID) + 1.0;
      vec4 instPos = instanceMatrix * vec4(position, 1.0);
      vec3 instNorm = mat3(instanceMatrix) * normal;
    #else
      vInstanceId = 0.0;
      vec4 instPos = vec4(position, 1.0);
      vec3 instNorm = normal;
    #endif
    vec3 objScale = vec3(
      length(modelMatrix[0].xyz),
      length(modelMatrix[1].xyz),
      length(modelMatrix[2].xyz)
    );
    vLocalPos = instPos.xyz * max(objScale, vec3(0.001));
    vLocalNormal = instNorm;
    vWorldNormal = normalize(mat3(modelMatrix) * instNorm);
    vTexUv = uv * uMapTransform.xy + uMapTransform.zw;
    gl_Position = projectionMatrix * modelViewMatrix * instPos;
  }
`;

const GBUFFER_FRAGMENT = `
  precision highp float;
  layout(location = 0) out vec4 outAnchor;
  layout(location = 1) out vec4 outSurface;

  uniform float uObjectId;
  uniform float uMetalness;
  uniform float uRoughness;
  uniform float uHasMetalnessMap;
  uniform float uHasRoughnessMap;
  uniform sampler2D tMetalnessMap;
  uniform sampler2D tRoughnessMap;

  varying vec3 vLocalPos;
  varying vec3 vLocalNormal;
  varying vec3 vWorldNormal;
  varying vec2 vTexUv;
  varying float vInstanceId;

  vec2 octEncode(vec3 n) {
    n /= (abs(n.x) + abs(n.y) + abs(n.z) + 1e-6);
    if (n.z < 0.0) {
      vec2 s = vec2(n.x >= 0.0 ? 1.0 : -1.0, n.y >= 0.0 ? 1.0 : -1.0);
      n.xy = (1.0 - abs(n.yx)) * s;
    }
    return n.xy * 0.5 + 0.5;
  }

  void main() {
    vec3 ln = normalize(vLocalNormal);
    vec3 an = abs(ln);
    vec2 triUv;
    float faceHash;
    if (an.x >= an.y && an.x >= an.z) {
      triUv = vLocalPos.zy;
      faceHash = ln.x >= 0.0 ? 0.16 : 0.32;
    } else if (an.y >= an.z) {
      triUv = vLocalPos.xz;
      faceHash = ln.y >= 0.0 ? 0.48 : 0.64;
    } else {
      triUv = vLocalPos.xy;
      faceHash = ln.z >= 0.0 ? 0.80 : 0.96;
    }

    float objId = uObjectId;
    if (vInstanceId > 0.0) {
      objId = 0.05 + 0.95 * fract(uObjectId + vInstanceId * 0.1371);
    }

    float metal = uMetalness;
    if (uHasMetalnessMap > 0.5) {
      metal *= texture2D(tMetalnessMap, vTexUv).b;
    }
    float rough = uRoughness;
    if (uHasRoughnessMap > 0.5) {
      rough *= texture2D(tRoughnessMap, vTexUv).g;
    }

    vec3 wn = normalize(vWorldNormal);
    outAnchor = vec4(triUv, objId, faceHash);
    outSurface = vec4(octEncode(wn), clamp(metal, 0.0, 1.0), clamp(rough, 0.0, 1.0));
  }
`;

// Step 2 Edge & initial tangent extraction from G-Buffer + scene luma.
const EDGE_FLOW_FRAGMENT = `
  precision highp float;
  uniform sampler2D tAnchor;
  uniform sampler2D tSurface;
  uniform sampler2D tScene;
  uniform sampler2D tDepth;
  uniform vec2 uTexel;
  uniform int uStyle;
  varying vec2 vUv;

  vec3 octDecode(vec2 f) {
    f = f * 2.0 - 1.0;
    vec3 n = vec3(f.x, f.y, 1.0 - abs(f.x) - abs(f.y));
    if (n.z < 0.0) {
      vec2 s = vec2(n.x >= 0.0 ? 1.0 : -1.0, n.y >= 0.0 ? 1.0 : -1.0);
      n.xy = (1.0 - abs(n.yx)) * s;
    }
    return normalize(n);
  }

  float lumAt(vec2 uv) {
    return dot(texture2D(tScene, uv).rgb, vec3(0.2126, 0.7152, 0.0722));
  }

  void main() {
    vec4 aC = texture2D(tAnchor, vUv);
    vec4 sC = texture2D(tSurface, vUv);
    vec3 nC = aC.z > 0.01 ? octDecode(sC.xy) : vec3(0.0, 0.0, 1.0);
    float dC = texture2D(tDepth, vUv).r;

    vec2 dx = vec2(uTexel.x, 0.0);
    vec2 dy = vec2(0.0, uTexel.y);

    vec4 aL = texture2D(tAnchor, vUv - dx);
    vec4 aR = texture2D(tAnchor, vUv + dx);
    vec4 aD = texture2D(tAnchor, vUv - dy);
    vec4 aU = texture2D(tAnchor, vUv + dy);

    float dL = texture2D(tDepth, vUv - dx).r;
    float dR = texture2D(tDepth, vUv + dx).r;
    float dD = texture2D(tDepth, vUv - dy).r;
    float dU = texture2D(tDepth, vUv + dy).r;

    // Ignore closer foreground occluders when shading background pixels so silhouettes don't cast halos outward.
    bool occL = abs(aL.z - aC.z) > 0.025 && dL < dC;
    bool occR = abs(aR.z - aC.z) > 0.025 && dR < dC;
    bool occD = abs(aD.z - aC.z) > 0.025 && dD < dC;
    bool occU = abs(aU.z - aC.z) > 0.025 && dU < dC;

    vec4 eL = occL ? aC : aL;
    vec4 eR = occR ? aC : aR;
    vec4 eD = occD ? aC : aD;
    vec4 eU = occU ? aC : aU;

    vec3 nL = eL.z > 0.01 ? octDecode(texture2D(tSurface, occL ? vUv : vUv - dx).xy) : nC;
    vec3 nR = eR.z > 0.01 ? octDecode(texture2D(tSurface, occR ? vUv : vUv + dx).xy) : nC;
    vec3 nD = eD.z > 0.01 ? octDecode(texture2D(tSurface, occD ? vUv : vUv - dy).xy) : nC;
    vec3 nU = eU.z > 0.01 ? octDecode(texture2D(tSurface, occU ? vUv : vUv + dy).xy) : nC;

    float edL = occL ? dC : dL;
    float edR = occR ? dC : dR;
    float edD = occD ? dC : dD;
    float edU = occU ? dC : dU;

    float lumC = lumAt(vUv);
    float idEdgeX = abs(eR.z - eL.z) + abs(eR.w - eL.w) * 0.5;
    float idEdgeY = abs(eU.z - eD.z) + abs(eU.w - eD.w) * 0.5;
    float normEdgeX = 1.0 - max(0.0, dot(nL, nR));
    float normEdgeY = 1.0 - max(0.0, dot(nD, nU));
    float depthEdgeX = abs(edR - edL) * 40.0;
    float depthEdgeY = abs(edU - edD) * 40.0;
    float lumEdgeX = abs((occR ? lumC : lumAt(vUv + dx)) - (occL ? lumC : lumAt(vUv - dx)));
    float lumEdgeY = abs((occU ? lumC : lumAt(vUv + dy)) - (occD ? lumC : lumAt(vUv - dy)));

    vec2 grad = vec2(
      step(0.025, idEdgeX) * 2.0 + normEdgeX * 1.5 + depthEdgeX + lumEdgeX * (uStyle == 1 ? 1.5 : 0.75),
      step(0.025, idEdgeY) * 2.0 + normEdgeY * 1.5 + depthEdgeY + lumEdgeY * (uStyle == 1 ? 1.5 : 0.75)
    );
    float edgeStrength = clamp(length(grad), 0.0, 1.0);
    float rimMask = clamp(step(0.025, idEdgeX + idEdgeY) + (normEdgeX + normEdgeY) * 0.6, 0.0, 1.0);

    // Tangent perpendicular to edge gradient (locked into upper half-plane for smooth averaging).
    vec2 tangent = edgeStrength > 0.08 ? normalize(vec2(-grad.y, grad.x) + vec2(1e-5, 0.0)) : vec2(1.0, 0.0);
    if (tangent.y < 0.0 || (abs(tangent.y) < 1e-4 && tangent.x < 0.0)) tangent = -tangent;

    // Detail metric drives piece size between minPieceSize and maxPieceSize.
    float detail = clamp(edgeStrength * 0.8 + (lumEdgeX + lumEdgeY) * 1.6, 0.0, 1.0);
    gl_FragColor = vec4(tangent * 0.5 + 0.5, detail, rimMask);
  }
`;

// Separable/multi-tap direction diffusion pass (2x-4x radius) keeping objectId boundaries clean.
const FLOW_DIFFUSE_FRAGMENT = `
  precision highp float;
  uniform sampler2D tFlow;
  uniform sampler2D tAnchor;
  uniform vec2 uTexel;
  uniform float uStepPx;
  uniform int uStyle;
  varying vec2 vUv;

  void main() {
    vec4 centerFlow = texture2D(tFlow, vUv);
    float centerId = texture2D(tAnchor, vUv).z;
    vec2 accT = vec2(0.0);
    float accW = 0.0;
    float accDetail = centerFlow.z * 0.5;
    float detailW = 0.5;

    vec2 refT = centerFlow.xy * 2.0 - 1.0;

    for (int j = -1; j <= 1; j++) {
      for (int i = -1; i <= 1; i++) {
        vec2 off = vec2(float(i), float(j)) * uStepPx * uTexel;
        vec2 uv = clamp(vUv + off, uTexel * 0.5, 1.0 - uTexel * 0.5);
        float nid = texture2D(tAnchor, uv).z;
        float sameObj = 1.0 - step(0.025, abs(nid - centerId));
        vec4 nf = texture2D(tFlow, uv);
        vec2 t = nf.xy * 2.0 - 1.0;
        // Align hemisphere before averaging to avoid 180-deg cancellation.
        if (dot(t, refT) < 0.0) t = -t;
        float w = (i == 0 && j == 0 ? 1.5 : 1.0) * sameObj * (0.25 + nf.z);
        accT += t * w;
        accW += w;
        accDetail += nf.z * sameObj * 0.5;
        detailW += sameObj * 0.5;
      }
    }

    vec2 outT = accW > 1e-4 ? normalize(accT / accW) : refT;
    // Calm style gently relaxes flat interior areas toward axis alignment.
    if (uStyle == 0 && centerFlow.z < 0.2) {
      vec2 axis = abs(outT.x) >= abs(outT.y) ? vec2(sign(outT.x), 0.0) : vec2(0.0, sign(outT.y));
      outT = normalize(mix(outT, axis, 0.35));
    }
    if (outT.y < 0.0 || (abs(outT.y) < 1e-4 && outT.x < 0.0)) outT = -outT;
    gl_FragColor = vec4(outT * 0.5 + 0.5, clamp(accDetail / max(detailW, 1e-4), 0.0, 1.0), centerFlow.w);
  }
`;

// Step 2 Mosaic Composite pass: object-local anisotropic Voronoi + scene-light bevel + material specular.
const STEP2_FRAGMENT = `
  precision highp float;
  uniform sampler2D tScene;
  uniform sampler2D tAnchor;
  uniform sampler2D tSurface;
  uniform sampler2D tFlow;
  uniform sampler2D tDepth;

  uniform vec2 uTexel;
  uniform vec2 uResolution;
  uniform float uScaleRatio;
  uniform int uEmptySpace;
  uniform int uStyle;
  uniform float uMinPieceSize;
  uniform float uMaxPieceSize;
  uniform float uRaised;
  uniform float uLineDarkness;
  uniform float uShadeVariety;
  uniform float uUnevenness;
  uniform int uSearchMode; // 1 = 3x3 (high/med), 0 = 2x2 (low)
  uniform int uSpecMode;   // 2 = GGX (high), 1 = Blinn (med), 0 = cheap (low)

  uniform mat4 uInvProj;
  uniform mat4 uCamWorld;
  uniform vec3 uCamPos;
  uniform vec3 uAmbientLight;
  uniform int uLightCount;
  uniform vec3 uLightPosDir[${PLERIA_MAX_LIGHTS}];
  uniform vec3 uLightColor[${PLERIA_MAX_LIGHTS}];
  uniform int uLightType[${PLERIA_MAX_LIGHTS}];
  uniform float uLightRange[${PLERIA_MAX_LIGHTS}];

  varying vec2 vUv;

  vec2 hash22(vec2 p) {
    vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.xx + p3.yz) * p3.zy);
  }

  float hash12(vec2 p) {
    vec3 p3 = fract(vec3(p.xyx) * 0.1031);
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.x + p3.y) * p3.z);
  }

  vec3 octDecode(vec2 f) {
    f = f * 2.0 - 1.0;
    vec3 n = vec3(f.x, f.y, 1.0 - abs(f.x) - abs(f.y));
    if (n.z < 0.0) {
      vec2 s = vec2(n.x >= 0.0 ? 1.0 : -1.0, n.y >= 0.0 ? 1.0 : -1.0);
      n.xy = (1.0 - abs(n.yx)) * s;
    }
    return normalize(n);
  }

  float ggxDistribution(float NdotH, float rough) {
    float a = rough * rough;
    float a2 = a * a;
    float d = (NdotH * NdotH) * (a2 - 1.0) + 1.0;
    return a2 / (3.14159265 * d * d + 1e-5);
  }

  void main() {
    vec4 anchor = texture2D(tAnchor, vUv);
    vec4 surface = texture2D(tSurface, vUv);
    vec4 flow = texture2D(tFlow, vUv);
    float depth = texture2D(tDepth, vUv).r;

    // Background / sky: fallback cleanly to screen-locked mosaic or sharp/dark if no geometry.
    bool hasGeo = anchor.z > 0.01;
    vec2 screenT = flow.xy * 2.0 - 1.0;
    float rimMask = flow.w;

    // Steady piece scale avoids radial zoom speckles when detail changes near silhouettes.
    float basePiecePx = max(2.0, mix(uMaxPieceSize, uMinPieceSize, 0.35) * uScaleRatio);

    // Build boundary-safe derivatives of object-local triplanar UV (never crossing objectId/faceHash).
    vec2 triUv = anchor.xy;
    vec2 dx = vec2(uTexel.x, 0.0);
    vec2 dy = vec2(0.0, uTexel.y);
    vec4 aL = texture2D(tAnchor, vUv - dx);
    vec4 aR = texture2D(tAnchor, vUv + dx);
    vec4 aD = texture2D(tAnchor, vUv - dy);
    vec4 aU = texture2D(tAnchor, vUv + dy);
    bool sameL = abs(aL.z - anchor.z) < 0.025 && abs(aL.w - anchor.w) < 0.05;
    bool sameR = abs(aR.z - anchor.z) < 0.025 && abs(aR.w - anchor.w) < 0.05;
    bool sameD = abs(aD.z - anchor.z) < 0.025 && abs(aD.w - anchor.w) < 0.05;
    bool sameU = abs(aU.z - anchor.z) < 0.025 && abs(aU.w - anchor.w) < 0.05;

    vec2 dUdx = (sameL && sameR) ? (aR.xy - aL.xy) * 0.5
      : (sameR ? (aR.xy - triUv) : (sameL ? (triUv - aL.xy) : vec2(0.004, 0.0)));
    vec2 dUdy = (sameD && sameU) ? (aU.xy - aD.xy) * 0.5
      : (sameU ? (aU.xy - triUv) : (sameD ? (triUv - aD.xy) : vec2(0.0, 0.004)));
    float uvPerPx = max(1e-4, length(vec2(length(dUdx), length(dUdy))) * 0.7071);

    // Project screen-space flow tangent into object-local UV tangent so rows follow outlines!
    vec2 localT = dUdx * screenT.x + dUdy * screenT.y;
    float localTLen = length(localT);
    vec2 flowAxis = localTLen > 1e-6 ? localT / localTLen : vec2(1.0, 0.0);

    // Scale object-local UV so one unit equals basePiecePx at current surface foreshortening,
    // while keeping coordinates strictly anchored to object-local space (zero camera crawl).
    float worldStep = max(0.015, uvPerPx * basePiecePx);
    vec2 pSpace = hasGeo ? (triUv / worldStep) : (gl_FragCoord.xy / basePiecePx);
    vec2 flowRot = hasGeo ? flowAxis : screenT;
    vec2 flowRotP = vec2(-flowRot.y, flowRot.x);

    // Anisotropic stretch: rectangular tiles along flow (applied to local diff so curving flow never speckles).
    float aniso = uStyle == 1 ? 1.45 : 1.25;
    float jitterAmt = clamp(uUnevenness * (uStyle == 1 ? 1.15 : 0.85), 0.0, 0.95);
    vec2 baseCell = floor(pSpace);

    float d1 = 1e6;
    float d2 = 1e6;
    vec2 bestCell = baseCell;
    vec2 bestCenter = baseCell + 0.5;
    vec2 bestVec = vec2(0.0);
    vec2 secondVec = vec2(0.0);

    int minOff = uSearchMode == 1 ? -1 : 0;
    int maxOff = 1;

    for (int j = -1; j <= 1; j++) {
      if (j < minOff || j > maxOff) continue;
      for (int i = -1; i <= 1; i++) {
        if (i < minOff || i > maxOff) continue;
        vec2 cell = baseCell + vec2(float(i), float(j));
        vec2 h = hash22(cell + anchor.w * 17.0);
        vec2 center = cell + 0.5 + (h - 0.5) * 0.65 * jitterAmt;
        vec2 diff = pSpace - center;
        vec2 dFlow = vec2(dot(diff, flowRot) / aniso, dot(diff, flowRotP));
        float dist = length(dFlow);
        if (dist < d1) {
          d2 = d1;
          secondVec = bestVec;
          d1 = dist;
          bestVec = dFlow;
          bestCell = cell;
          bestCenter = center;
        } else if (dist < d2) {
          d2 = dist;
          secondVec = dFlow;
        }
      }
    }

    float edgeDist = d2 - d1;
    vec2 deltaUv = (bestCenter - pSpace) * worldStep;

    // Map cell center back to screen UV using local Jacobian, clamped to same objectId to prevent bleeding/black holes.
    float det = dUdx.x * dUdy.y - dUdx.y * dUdy.x;
    vec2 sampleOffsetPx = abs(det) > 1e-8
      ? vec2(dUdy.y * deltaUv.x - dUdy.x * deltaUv.y, -dUdx.y * deltaUv.x + dUdx.x * deltaUv.y) / det
      : vec2(0.0);
    sampleOffsetPx = clamp(sampleOffsetPx, vec2(-basePiecePx * 0.75), vec2(basePiecePx * 0.75));
    vec2 centerUv = clamp(vUv + sampleOffsetPx * uTexel, uTexel * 0.5, 1.0 - uTexel * 0.5);

    vec4 centerAnchor = texture2D(tAnchor, centerUv);
    bool sameObject = !hasGeo || abs(centerAnchor.z - anchor.z) < 0.025;
    vec3 tileColor = texture2D(tScene, sameObject ? centerUv : vUv).rgb;

    // Shade variety + occasional bright flecks (matching reference mosaics).
    float cellRand = hash12(bestCell + anchor.w * 31.0);
    float shade = 1.0 + (cellRand - 0.5) * 0.28 * uShadeVariety;
    float fleck = step(0.965, hash12(bestCell * 2.13 + 7.7)) * uShadeVariety * 0.16;
    tileColor = clamp(tileColor * shade + fleck, 0.0, 1.0);

    // Calm style adds a subtle lighter rim around object silhouettes.
    if (uStyle == 0 && hasGeo) {
      tileColor = mix(tileColor, min(tileColor * 1.18 + 0.06, vec3(1.0)), rimMask * 0.35);
    }

    // Grout line width & darkness.
    float lineWidth = mix(0.055, 0.125, uLineDarkness) * (uStyle == 1 ? 1.25 : 0.9);
    float groutMask = 1.0 - smoothstep(lineWidth * 0.65, lineWidth * 1.35, edgeDist);

    // Raised pieces: scene-light bevel + material-driven specular.
    if (uRaised > 0.5 && hasGeo) {
      vec3 worldN = octDecode(surface.xy);
      float metalness = surface.z;
      float roughness = surface.w;

      // Analytic bevel gradient pointing toward nearest tile seam.
      vec2 grad2d = normalize((bestVec / (d1 + 1e-4)) - (secondVec / (d2 + 1e-4)) + vec2(1e-5));
      // Build tangent basis around worldN using camera up/right approximation.
      vec3 upRef = abs(worldN.y) < 0.9 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0);
      vec3 tanX = normalize(cross(upRef, worldN));
      vec3 tanY = cross(worldN, tanX);

      float bevelZone = 1.0 - smoothstep(lineWidth, lineWidth + 0.24, edgeDist);
      vec3 nPiece = normalize(worldN + (tanX * grad2d.x + tanY * grad2d.y) * bevelZone * 0.65);

      // Reconstruct worldPos and view vector V from depth.
      vec4 ndc = vec4(vUv * 2.0 - 1.0, depth * 2.0 - 1.0, 1.0);
      vec4 viewPos = uInvProj * ndc;
      viewPos /= max(abs(viewPos.w), 1e-5);
      vec3 worldPos = (uCamWorld * viewPos).xyz;
      vec3 V = normalize(uCamPos - worldPos);

      vec3 bevelLight = uAmbientLight;
      vec3 flatLight = uAmbientLight;
      vec3 specAccum = vec3(0.0);

      vec3 F0 = mix(vec3(0.04), tileColor, metalness);
      float effRough = clamp(roughness, 0.06, 1.0);
      // Fully rough non-metals (roughness >= 0.95, metalness <= 0.05) get zero glints.
      float specMask = mix(smoothstep(0.95, 0.65, roughness), 1.0, metalness);

      for (int i = 0; i < ${PLERIA_MAX_LIGHTS}; i++) {
        if (i >= uLightCount) break;
        vec3 L;
        float atten = 1.0;
        if (uLightType[i] == 0) {
          L = normalize(uLightPosDir[i]);
        } else {
          vec3 toLight = uLightPosDir[i] - worldPos;
          float distL = length(toLight);
          L = toLight / max(distL, 1e-4);
          if (uLightRange[i] > 0.0) {
            float f = clamp(1.0 - distL / uLightRange[i], 0.0, 1.0);
            atten = f * f;
          } else {
            atten = 1.0 / (1.0 + 0.09 * distL * distL);
          }
        }
        vec3 lCol = uLightColor[i] * atten;
        float nDotL = max(dot(nPiece, L), 0.0);
        float nDotLFlat = max(dot(worldN, L), 0.0);
        bevelLight += lCol * nDotL;
        flatLight += lCol * nDotLFlat;

        if (specMask > 0.001 && nDotL > 0.0) {
          vec3 H = normalize(L + V);
          float NdotH = max(dot(nPiece, H), 0.0);
          float VdotH = max(dot(V, H), 0.0);
          vec3 F = F0 + (1.0 - F0) * pow(1.0 - VdotH, 5.0);
          if (uSpecMode == 2) {
            float D = ggxDistribution(NdotH, effRough);
            specAccum += lCol * F * D * 0.28 * nDotL * specMask;
          } else if (uSpecMode == 1) {
            float shininess = mix(128.0, 6.0, effRough * effRough);
            float spec = pow(NdotH, shininess) * (shininess * 0.02 + 0.15);
            specAccum += lCol * F * spec * nDotL * specMask;
          } else {
            float spec = pow(NdotH, 16.0) * 0.35;
            specAccum += lCol * F * spec * nDotL * specMask;
          }
        }
      }

      // Modulate tile by bevel edge lighting difference so toggling a lamp visibly changes edges.
      float bevelRatio = clamp(dot(bevelLight, vec3(0.333)) / max(dot(flatLight, vec3(0.333)), 0.08), 0.45, 1.65);
      tileColor = clamp(tileColor * mix(1.0, bevelRatio, bevelZone * 0.85) + specAccum, 0.0, 1.0);
    }

    // Grout / empty space composition.
    vec3 groutColor;
    if (uEmptySpace == 1) {
      groutColor = vec3(0.0470588, 0.0509804, 0.0627451);
    } else if (uEmptySpace == 2) {
      groutColor = texture2D(tScene, vUv).rgb;
    } else {
      float darkFactor = mix(0.82, 0.22, uLineDarkness) * (uStyle == 1 ? 0.72 : 1.0);
      groutColor = tileColor * darkFactor;
    }

    vec3 finalColor = mix(tileColor, groutColor, groutMask);
    gl_FragColor = vec4(finalColor, 1.0);
  }
`;

// ---------------------------------------------------------------------------
// Targets & Pipeline

function makeWorldTarget(renderer) {
  const target = new WebGLRenderTarget(1, 1, {
    depthBuffer: true,
    minFilter: LinearFilter,
    magFilter: LinearFilter,
  });
  target.isXRRenderTarget = true;
  target.texture.colorSpace = renderer?.outputColorSpace ?? 'srgb';
  target.texture.internalFormat = 'RGBA8';
  return target;
}

function makeGBufferTarget(halfFloat) {
  const target = new WebGLRenderTarget(1, 1, {
    count: 2,
    depthBuffer: true,
    minFilter: NearestFilter,
    magFilter: NearestFilter,
    ...(halfFloat ? { type: HalfFloatType } : {}),
  });
  target.depthTexture = new DepthTexture(1, 1);
  target.depthTexture.minFilter = NearestFilter;
  target.depthTexture.magFilter = NearestFilter;
  return target;
}

function makeFlowTarget(halfFloat) {
  const target = new WebGLRenderTarget(1, 1, {
    depthBuffer: false,
    minFilter: LinearFilter,
    magFilter: LinearFilter,
    wrapS: ClampToEdgeWrapping,
    wrapT: ClampToEdgeWrapping,
    ...(halfFloat ? { type: HalfFloatType } : {}),
  });
  return target;
}

function objectIdHash(object) {
  const raw = Number(object?.id) || 1;
  const h = ((raw * 2654435761) >>> 0) / 4294967295;
  return 0.05 + 0.95 * h;
}

/**
 * Creates the Pleria mosaic pipeline (Step 1 + Step 2).
 * @param {object} options
 * @param {import('../../vendor/three/three.module.js').WebGLRenderer} options.renderer
 * @param {object} [options.settings] settings.look.pleria
 * @param {object|null} [options.upstream] optional upstream pipeline with renderToTarget(view, target)
 * @param {number} [options.width]
 * @param {number} [options.height]
 * @param {number} [options.pixelRatio]
 * @param {string} [options.quality] 'high' | 'medium' | 'low'
 */
export function createPleria({
  renderer,
  settings = {},
  upstream = null,
  width = 1,
  height = 1,
  pixelRatio = 1,
  quality = 'high',
} = {}) {
  const current = pleriaSettings(settings);
  let activeQuality = normalizePleriaQuality(quality);
  let activeUpstream = upstream ?? null;
  let canvasWidth = Math.max(1, width);
  let canvasHeight = Math.max(1, height);
  let ratio = Math.max(0.1, pixelRatio);
  let drawWidth = 0;
  let drawHeight = 0;
  let disposed = false;

  const halfFloat = canHalfFloat(renderer);
  const clearBlack = new Color(0, 0, 0);
  const restoreClearColor = new Color();

  // Step 1 shader material (always ready; also keeps Step 1 uniforms accessible).
  const step1Material = new ShaderMaterial({
    uniforms: {
      tScene: { value: null },
      uTexel: { value: new Vector2(1, 1) },
      uCellPx: { value: pleriaCellPx(current.size, canvasHeight, ratio) },
      uEmptySpace: { value: EMPTY_MODES[current.emptySpace] },
      uMinShape: { value: current.minShape },
      uShapeContrast: { value: current.shapeContrast },
    },
    vertexShader: FULLSCREEN_VERTEX,
    fragmentShader: STEP1_FRAGMENT,
    depthTest: false,
    depthWrite: false,
  });

  // Step 2 materials (created lazily when followShapes === true).
  let gBufferMaterial = null;
  let edgeFlowMaterial = null;
  let diffuseMaterial = null;
  let step2Material = null;

  const lightData = collectPleriaLights(null, PLERIA_MAX_LIGHTS);
  const invProj = new Matrix4();
  const camWorld = new Matrix4();
  const camPos = new Vector3();

  function ensureStep2Materials() {
    if (step2Material) return;
    const tier = QUALITY_TIERS[activeQuality];

    gBufferMaterial = new ShaderMaterial({
      glslVersion: '300 es',
      uniforms: {
        uObjectId: { value: 0.5 },
        uMetalness: { value: 0.0 },
        uRoughness: { value: 1.0 },
        uHasMetalnessMap: { value: 0.0 },
        uHasRoughnessMap: { value: 0.0 },
        tMetalnessMap: { value: null },
        tRoughnessMap: { value: null },
        uMapTransform: { value: [1, 1, 0, 0] },
      },
      vertexShader: GBUFFER_VERTEX,
      fragmentShader: GBUFFER_FRAGMENT,
      blending: NoBlending,
    });

    gBufferMaterial.onBeforeRender = (_r, _s, _c, _g, object, group) => {
      const srcMat = Array.isArray(object?.material)
        ? object.material[group?.materialIndex ?? 0]
        : object?.material;
      const u = gBufferMaterial.uniforms;
      u.uObjectId.value = objectIdHash(object);
      u.uMetalness.value = Number.isFinite(srcMat?.metalness) ? srcMat.metalness : 0.0;
      u.uRoughness.value = Number.isFinite(srcMat?.roughness) ? srcMat.roughness : 1.0;
      const mMap = srcMat?.metalnessMap ?? null;
      const rMap = srcMat?.roughnessMap ?? null;
      u.uHasMetalnessMap.value = mMap ? 1.0 : 0.0;
      u.uHasRoughnessMap.value = rMap ? 1.0 : 0.0;
      u.tMetalnessMap.value = mMap;
      u.tRoughnessMap.value = rMap;
      const refMap = rMap ?? mMap ?? srcMat?.map;
      if (refMap?.repeat && refMap?.offset) {
        u.uMapTransform.value = [refMap.repeat.x, refMap.repeat.y, refMap.offset.x, refMap.offset.y];
      } else {
        u.uMapTransform.value = [1, 1, 0, 0];
      }
      gBufferMaterial.uniformsNeedUpdate = true;
    };

    edgeFlowMaterial = new ShaderMaterial({
      uniforms: {
        tAnchor: { value: null },
        tSurface: { value: null },
        tScene: { value: null },
        tDepth: { value: null },
        uTexel: { value: new Vector2(1, 1) },
        uStyle: { value: STYLE_MODES[current.style] },
      },
      vertexShader: FULLSCREEN_VERTEX,
      fragmentShader: EDGE_FLOW_FRAGMENT,
      depthTest: false,
      depthWrite: false,
    });

    diffuseMaterial = new ShaderMaterial({
      uniforms: {
        tFlow: { value: null },
        tAnchor: { value: null },
        uTexel: { value: new Vector2(1, 1) },
        uStepPx: { value: 2.0 },
        uStyle: { value: STYLE_MODES[current.style] },
      },
      vertexShader: FULLSCREEN_VERTEX,
      fragmentShader: FLOW_DIFFUSE_FRAGMENT,
      depthTest: false,
      depthWrite: false,
    });

    step2Material = new ShaderMaterial({
      uniforms: {
        tScene: { value: null },
        tAnchor: { value: null },
        tSurface: { value: null },
        tFlow: { value: null },
        tDepth: { value: null },
        uTexel: { value: new Vector2(1, 1) },
        uResolution: { value: new Vector2(1, 1) },
        uScaleRatio: { value: (canvasHeight / 800.0) * ratio },
        uEmptySpace: { value: EMPTY_MODES[current.emptySpace] },
        uStyle: { value: STYLE_MODES[current.style] },
        uMinPieceSize: { value: current.minPieceSize },
        uMaxPieceSize: { value: current.maxPieceSize },
        uRaised: { value: current.raised ? 1.0 : 0.0 },
        uLineDarkness: { value: current.lineDarkness },
        uShadeVariety: { value: current.shadeVariety },
        uUnevenness: { value: current.unevenness },
        uSearchMode: { value: tier.searchMode },
        uSpecMode: { value: tier.specMode },
        uInvProj: { value: invProj },
        uCamWorld: { value: camWorld },
        uCamPos: { value: camPos },
        uAmbientLight: { value: lightData.ambient },
        uLightCount: { value: 0 },
        uLightPosDir: { value: lightData.posDir },
        uLightColor: { value: lightData.color },
        uLightType: { value: lightData.type },
        uLightRange: { value: lightData.range },
      },
      vertexShader: FULLSCREEN_VERTEX,
      fragmentShader: STEP2_FRAGMENT,
      depthTest: false,
      depthWrite: false,
    });
  }

  const quad = new Mesh(new PlaneGeometry(2, 2), step1Material);
  quad.frustumCulled = false;
  const passScene = new Scene();
  passScene.add(quad);
  const eye = new Camera();

  let worldTarget = null;
  let gBufferTarget = null;
  let flowTargetA = null;
  let flowTargetB = null;

  function disposeStep2Targets() {
    gBufferTarget?.depthTexture?.dispose?.();
    gBufferTarget?.dispose();
    flowTargetA?.dispose();
    flowTargetB?.dispose();
    gBufferTarget = null;
    flowTargetA = null;
    flowTargetB = null;
  }

  function makeTargets() {
    worldTarget?.dispose();
    worldTarget = makeWorldTarget(renderer);
    step1Material.uniforms.tScene.value = worldTarget.texture;

    disposeStep2Targets();
    if (current.followShapes) {
      ensureStep2Materials();
      gBufferTarget = makeGBufferTarget(halfFloat);
      flowTargetA = makeFlowTarget(halfFloat);
      flowTargetB = makeFlowTarget(halfFloat);
      const anchorTex = gBufferTarget.textures?.[0] ?? gBufferTarget.texture;
      const surfaceTex = gBufferTarget.textures?.[1] ?? gBufferTarget.texture;
      edgeFlowMaterial.uniforms.tAnchor.value = anchorTex;
      edgeFlowMaterial.uniforms.tSurface.value = surfaceTex;
      edgeFlowMaterial.uniforms.tScene.value = worldTarget.texture;
      edgeFlowMaterial.uniforms.tDepth.value = gBufferTarget.depthTexture;
      diffuseMaterial.uniforms.tAnchor.value = anchorTex;
      step2Material.uniforms.tScene.value = worldTarget.texture;
      step2Material.uniforms.tAnchor.value = anchorTex;
      step2Material.uniforms.tSurface.value = surfaceTex;
      step2Material.uniforms.tDepth.value = gBufferTarget.depthTexture;
    }

    drawWidth = 0;
    drawHeight = 0;
    setSize(canvasWidth, canvasHeight, ratio);
  }

  function setSize(nextWidth, nextHeight, nextRatio = ratio) {
    if (disposed) return;
    canvasWidth = Math.max(1, nextWidth);
    canvasHeight = Math.max(1, nextHeight);
    ratio = Math.max(0.1, nextRatio);
    step1Material.uniforms.uCellPx.value = pleriaCellPx(current.size, canvasHeight, ratio);
    if (step2Material) {
      step2Material.uniforms.uScaleRatio.value = Math.max(0.25, (canvasHeight / 800.0) * ratio);
    }
    activeUpstream?.setSize?.(canvasWidth, canvasHeight, ratio);
    const w = Math.max(1, Math.round(canvasWidth * ratio));
    const h = Math.max(1, Math.round(canvasHeight * ratio));
    if (w === drawWidth && h === drawHeight) return;
    drawWidth = w;
    drawHeight = h;
    worldTarget.setSize(drawWidth, drawHeight);
    step1Material.uniforms.uTexel.value.set(1 / drawWidth, 1 / drawHeight);
    if (current.followShapes && gBufferTarget) {
      gBufferTarget.setSize(drawWidth, drawHeight);
      flowTargetA.setSize(drawWidth, drawHeight);
      flowTargetB.setSize(drawWidth, drawHeight);
      edgeFlowMaterial.uniforms.uTexel.value.set(1 / drawWidth, 1 / drawHeight);
      diffuseMaterial.uniforms.uTexel.value.set(1 / drawWidth, 1 / drawHeight);
      step2Material.uniforms.uTexel.value.set(1 / drawWidth, 1 / drawHeight);
      step2Material.uniforms.uResolution.value.set(drawWidth, drawHeight);
    }
  }

  function syncUniforms() {
    step1Material.uniforms.uEmptySpace.value = EMPTY_MODES[current.emptySpace];
    step1Material.uniforms.uCellPx.value = pleriaCellPx(current.size, canvasHeight, ratio);
    step1Material.uniforms.uMinShape.value = current.minShape;
    step1Material.uniforms.uShapeContrast.value = current.shapeContrast;

    if (step2Material) {
      const tier = QUALITY_TIERS[activeQuality];
      edgeFlowMaterial.uniforms.uStyle.value = STYLE_MODES[current.style];
      diffuseMaterial.uniforms.uStyle.value = STYLE_MODES[current.style];
      const u = step2Material.uniforms;
      u.uEmptySpace.value = EMPTY_MODES[current.emptySpace];
      u.uStyle.value = STYLE_MODES[current.style];
      u.uMinPieceSize.value = current.minPieceSize;
      u.uMaxPieceSize.value = current.maxPieceSize;
      u.uRaised.value = current.raised ? 1.0 : 0.0;
      u.uLineDarkness.value = current.lineDarkness;
      u.uShadeVariety.value = current.shadeVariety;
      u.uUnevenness.value = current.unevenness;
      u.uSearchMode.value = tier.searchMode;
      u.uSpecMode.value = tier.specMode;
      u.uScaleRatio.value = Math.max(0.25, (canvasHeight / 800.0) * ratio);
    }
  }

  function set(next = {}) {
    if (disposed) return;
    const prevFollow = current.followShapes;
    const normalized = pleriaSettings(next);
    Object.assign(current, normalized);
    if (current.followShapes !== prevFollow) {
      makeTargets();
    }
    syncUniforms();
  }

  function setQuality(nextQuality) {
    if (disposed) return;
    const normalized = normalizePleriaQuality(nextQuality);
    if (normalized === activeQuality) return;
    activeQuality = normalized;
    syncUniforms();
  }

  function setUpstream(nextUpstream) {
    activeUpstream = nextUpstream ?? null;
    if (!disposed) activeUpstream?.setSize?.(canvasWidth, canvasHeight, ratio);
  }

  makeTargets();

  function renderGBuffer(drawing, scene, camera) {
    const prevBg = scene.background;
    const prevFog = scene.fog;
    const prevOverride = scene.overrideMaterial;
    const prevShadows = drawing.shadowMap?.autoUpdate;
    const prevAutoClear = drawing.autoClear;
    const prevAlpha = drawing.getClearAlpha?.() ?? 1;
    drawing.getClearColor?.(restoreClearColor);
    try {
      scene.background = null;
      scene.fog = null;
      scene.overrideMaterial = gBufferMaterial;
      if (drawing.shadowMap) drawing.shadowMap.autoUpdate = false;
      drawing.autoClear = false;
      drawing.setRenderTarget(gBufferTarget);
      drawing.setClearColor?.(clearBlack, 0);
      drawing.clear?.(true, true, false);
      drawing.render(scene, camera);
    } finally {
      scene.background = prevBg;
      scene.fog = prevFog;
      scene.overrideMaterial = prevOverride;
      if (drawing.shadowMap && prevShadows !== undefined) drawing.shadowMap.autoUpdate = prevShadows;
      drawing.autoClear = prevAutoClear;
      drawing.setClearColor?.(restoreClearColor, prevAlpha);
    }
  }

  const pipeline = {
    setSize,
    restore() {
      if (disposed) return;
      activeUpstream?.restore?.();
      makeTargets();
    },
    render(view) {
      if (disposed) return;
      const {
        renderer: drawing = renderer,
        scene,
        camera,
        width: w = canvasWidth,
        height: h = canvasHeight,
        pixelRatio: p = ratio,
      } = view;
      setSize(w, h, p);
      const toneMapping = drawing.toneMapping;
      const target = drawing.getRenderTarget();
      try {
        if (activeUpstream?.renderToTarget) {
          activeUpstream.renderToTarget(view, worldTarget);
        } else {
          drawing.setRenderTarget(worldTarget);
          drawing.render(scene, camera);
        }

        if (!current.followShapes) {
          quad.material = step1Material;
          drawing.toneMapping = NoToneMapping;
          drawing.setRenderTarget(null);
          drawing.render(passScene, eye);
          return;
        }

        // Step 2: Surface G-Buffer -> Edge & Flow Diffusion -> Form-Following Composite.
        renderGBuffer(drawing, scene, camera);

        drawing.toneMapping = NoToneMapping;
        quad.material = edgeFlowMaterial;
        drawing.setRenderTarget(flowTargetA);
        drawing.render(passScene, eye);

        let currentFlow = flowTargetA;
        let nextFlow = flowTargetB;
        const { flowPasses, maxLights } = QUALITY_TIERS[activeQuality];
        for (let pass = 0; pass < flowPasses; pass++) {
          diffuseMaterial.uniforms.tFlow.value = currentFlow.texture;
          diffuseMaterial.uniforms.uStepPx.value = pass === 0 ? 2.0 : pass === 1 ? 4.0 : 8.0;
          quad.material = diffuseMaterial;
          drawing.setRenderTarget(nextFlow);
          drawing.render(passScene, eye);
          const swap = currentFlow;
          currentFlow = nextFlow;
          nextFlow = swap;
        }

        // Sync camera & active scene lights for bevel & material-driven specular.
        if (camera?.projectionMatrixInverse) invProj.copy(camera.projectionMatrixInverse);
        if (camera?.matrixWorld) camWorld.copy(camera.matrixWorld);
        camera?.getWorldPosition?.(camPos);
        collectPleriaLights(scene, maxLights, lightData);

        step2Material.uniforms.tFlow.value = currentFlow.texture;
        step2Material.uniforms.uLightCount.value = lightData.count;
        quad.material = step2Material;
        drawing.setRenderTarget(null);
        drawing.render(passScene, eye);
      } finally {
        drawing.toneMapping = toneMapping;
        drawing.setRenderTarget(target);
      }
    },
  };

  return {
    pipeline,
    settings: current,
    get quality() { return activeQuality; },
    uniforms: step1Material.uniforms,
    get step2Uniforms() { return step2Material?.uniforms ?? null; },
    get gBufferUniforms() { return gBufferMaterial?.uniforms ?? null; },
    set,
    setQuality,
    setUpstream,
    dispose() {
      if (disposed) return;
      disposed = true;
      worldTarget?.dispose();
      disposeStep2Targets();
      quad.geometry.dispose();
      step1Material.dispose();
      gBufferMaterial?.dispose();
      edgeFlowMaterial?.dispose();
      diffuseMaterial?.dispose();
      step2Material?.dispose();
    },
  };
}
