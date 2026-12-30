// Shared materials with reference counts.
//
// An entry is found by a short key made from the material fields, never from an asset
// URI. Entries know their own key, so releasing one is a single map delete.
//
// Released materials are disposed two frames later. three.js deletes a shader program
// when its last material is disposed; without the delay, every colour change on a lone
// object would compile its shader again and cause a visible hitch.
//
// The newer material fields (pictures, tiling, glass, lacquer and so on) come as one "extra"
// value, which is null for a material without them. See docs/handover/rendering.md, section 8.

import {
  BackSide, ClampToEdgeWrapping, DoubleSide, MeshPhysicalMaterial, MeshStandardMaterial, NoColorSpace, RepeatWrapping,
} from '../../vendor/three/three.module.js';

const WHITE = '#ffffff';
const RETIRE_FRAMES = 2;

/** The newer fields with the values that change nothing (the same as in core/schema-look.js). */
const EXTRA = {
  normalMap: null, normalStrength: 1, roughnessMap: null, metalnessMap: null, aoMap: null, aoStrength: 1,
  emissiveMap: null, emissiveStrength: 1, tiling: [1, 1], offset: [0, 0], glass: 0, ior: 1.5, lacquer: 0, doubleSided: false, tileSize: null,
  heightMap: null, heightStrength: 1, heightMode: 'parallax',
};

/**
 * Where a picture goes on the three.js material: always its own property. Three.js ignores a bump map
 * when the material also has a normal map, and a displacement map would be read by three.js in a way
 * that tears closed shapes, so displacement is baked into the geometry instead (view.js, height-bake.js).
 */
const SLOT_PROP = { heightMap: 'heightPicture' };
/** The UV varyings three.js declares for maps (their declarations come from includes, expanded later). */
const MAP_VARYINGS = ['vMapUv', 'vNormalMapUv', 'vBumpMapUv', 'vEmissiveMapUv', 'vAoMapUv', 'vRoughnessMapUv', 'vMetalnessMapUv', 'vAlphaMapUv', 'vSpecularMapUv', 'vLightMapUv', 'vClearcoatMapUv', 'vClearcoatNormalMapUv'];
/** Depths in metres at strength 1. Strength 0 switches the height off. Object scale does not change them. */
const HEIGHT_DEPTH = 0.05;
const DISPLACE_DEPTH = 0.08;

/** Fragment code for the height picture: a view-dependent UV shift (parallax) and shading from the height. */
export const HEIGHT_PARS = `varying float vHeightScale;
uniform sampler2D heightPicture;
uniform float heightDepth;
uniform float heightShift;
vec2 heightUv(vec2 uv, vec3 n) {
  vec3 q0 = dFdx(-vViewPosition); vec3 q1 = dFdy(-vViewPosition);
  vec2 st0 = dFdx(uv); vec2 st1 = dFdy(uv);
  vec3 q1perp = cross(q1, n); vec3 q0perp = cross(n, q0);
  vec3 T = q1perp * st0.x + q0perp * st1.x; vec3 B = q1perp * st0.y + q0perp * st1.y;
  float det = max(dot(T, T), dot(B, B)); float s = det == 0.0 ? 0.0 : inversesqrt(det);
  vec3 V = normalize(-vViewPosition);
  vec3 tv = vec3(dot(V, T * s), dot(V, B * s), dot(V, n));
  // Deep parallax (as in Godot's material): the view is walked down through layers until it
  // passes the surface. Grazing views take more layers (steps), so the shift stays smooth.
  // The depth in metres becomes UV units by the object's size (a unit shape spans one UV unit per metre).
  // V points from the surface toward the camera's side, so a front face has tv.z < 0: facing is how head-on the view is.
  float facing = -tv.z;
  float grazing = clamp(1.0 - facing, 0.0, 1.0);
  float layers = mix(4.0, 16.0, grazing);
  float layerDepth = 1.0 / layers;
  vec2 perDepth = heightShift * tv.xy / max(facing, 0.25) * (heightDepth / max(vHeightScale, 1e-6));
  vec2 step = perDepth * layerDepth;
  vec2 cur = uv;
  float curDepth = 0.0;
  float surface = 1.0 - textureLod(heightPicture, cur, 0.0).r;
  for (int i = 0; i < 16; i++) {
    if (curDepth >= surface || float(i) >= layers) break;
    cur += step;
    curDepth += layerDepth;
    surface = 1.0 - textureLod(heightPicture, cur, 0.0).r;
  }
  // Between the last two layers the surface is found by a straight line (relief interpolation).
  vec2 before = cur - step;
  float after = surface - curDepth;
  float previous = (1.0 - textureLod(heightPicture, before, 0.0).r) - (curDepth - layerDepth);
  float w = previous - after;
  return mix(cur, before, abs(w) > 1e-6 ? clamp(after / w, 0.0, 1.0) : 0.0);
}
vec3 heightNormal(vec3 n, float h) {
  // Zero derivatives (degenerate pixels) give a zero vector, so the result falls back to the plain normal.
  vec3 dX = dFdx(-vViewPosition);
  vec3 dY = dFdy(-vViewPosition);
  vec3 sigmaX = dX / max(length(dX), 1e-8);
  vec3 sigmaY = dY / max(length(dY), 1e-8);
  vec3 R1 = cross(sigmaY, n);
  vec3 R2 = cross(n, sigmaX);
  float fDet = dot(sigmaX, R1);
  vec2 dH = vec2(dFdx(h), dFdy(h)) * heightDepth;
  vec3 vGrad = sign(fDet) * (dH.x * R1 + dH.y * R2);
  vec3 bent = abs(fDet) * n - vGrad;
  float len = length(bent);
  return len > 1e-8 ? bent / len : n;
}
`;

/**
 * The newer fields of a material, or null when it uses none of them.
 * @param {boolean} flat the shape shows both sides anyway
 * @returns {object|null} every field, and `key`, which is equal for equal looks
 */
export function extraOf(material, flat) {
  const used = [];
  for (const name in material) {
    if (!(name in EXTRA) || `${material[name]}` === `${EXTRA[name]}`) continue;
    if (name === 'ior' ? material.glass > 0 : name !== 'doubleSided' || !flat) used.push(`|${name}:${material[name]}`);
  }
  if (used.length === 0) return null;
  return { ...EXTRA, ...material, key: used.sort().join('') };
}

/**
 * See-through without fading the light on the surface: only the body of the object gets thin;
 * its highlights, reflections and glow stay. Dull or tinted glass keeps more of its body.
 */
// With lacquer, three.js darkens the diffuse by the coat's Fresnel loss (1 - clearcoat * Fcc). That loss is
// taken here too, so coated glass is never brighter than its coated base. Fcc uses the view direction
// and a 0.04 coat reflectance (IOR 1.5); three.js uses the coat's own normal, so the two differ slightly.
// The shine is what is left after the darkened diffuse, so it is never negative.
const GLASS = `#include <opaque_fragment>
#ifdef USE_CLEARCOAT
float coatFresnel=.04+.96*pow(1.-clamp(dot(normal,normalize(vViewPosition)),0.,1.),5.);
vec3 diffuseLit=totalDiffuse*(1.-material.clearcoat*coatFresnel);
#else
vec3 diffuseLit=totalDiffuse;
#endif
vec3 shine=max(outgoingLight-diffuseLit,0.);
float body=1.-glass*(.95-.6*roughnessFactor)*(1.-.5*max3(1.-diffuseColor.rgb));
float cover=clamp(max3(shine),body,1.);
gl_FragColor=vec4((diffuseLit*body+shine)/cover,cover*diffuseColor.a);`;

/**
 * Roughness and metalness of each vertex, for merged static objects (merging.js): the material
 * keeps roughness 1 and metalness 1, and each vertex multiplies them, so one draw call can hold
 * objects with different values. The same product three.js makes of a uniform and a map.
 */
const PER_VERTEX_VERTEX = 'attribute float aRough;\nattribute float aMetal;\nvarying float vRough;\nvarying float vMetal;\n';
function applyPerVertex(material) {
  const before = material.onBeforeCompile;
  material.onBeforeCompile = (shader, renderer) => {
    before.call(material, shader, renderer);
    shader.vertexShader = `${PER_VERTEX_VERTEX}${shader.vertexShader.replace('void main() {', 'void main() {\n\tvRough = aRough;\n\tvMetal = aMetal;')}`;
    shader.fragmentShader = `varying float vRough;\nvarying float vMetal;\n${shader.fragmentShader
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\n\troughnessFactor *= vRough;')
      .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\n\tmetalnessFactor *= vMetal;')}`;
  };
}

/**
 * Adds the height picture to a material's shader. Parallax shifts the UVs as the view turns;
 * both modes shade the surface from the height (so it is lit as it looks). Imported models are
 * never displaced (their vertices are not ours to move), but they keep parallax.
 * Chains onto a glass or other onBeforeCompile that was set before.
 */
function applyHeight(material, extra, gltf, chain) {
  const displaced = extra.heightMode === 'displacement';
  if (displaced && gltf) return;
  material.heightPicture = null;
  const depth = extra.heightStrength * (displaced ? DISPLACE_DEPTH : HEIGHT_DEPTH);
  // The key says what changes the shader: displacement, the onBeforeCompile chains that came before
  // (glass, per-vertex roughness and metalness of merged parts) and per-vertex colour. three.js always
  // has a no-op onBeforeCompile, so the chains are passed in, not read from it.
  const prev = material.onBeforeCompile;
  const chains = `${chain.glass ? 'g' : ''}${chain.perVertex ? 'm' : ''}` || '0';
  const colour = material.vertexColors === true ? 'v' : 's';
  material.customProgramCacheKey = () => `height-${displaced ? 'd' : 'p'}-${chains}-${colour}`;
  material.onBeforeCompile = (shader, renderer) => {
    prev?.(shader, renderer);
    // A getter, so the picture that arrives later (fill) is the one the shader reads.
    shader.uniforms.heightPicture = { get value() { return material.heightPicture; } };
    shader.uniforms.heightDepth = { value: depth };
    shader.uniforms.heightShift = { value: displaced ? 0 : 1 };
    // Displacement: the vertex offset is baked per vertex (heightValue, welded direction heightDir).
    // The offset is in metres, so it is divided by the object's scale: a 2 m cube moves as far as a 1 m cube.
    const pars = `varying float vHeightScale;\nuniform float heightDepth;\n${displaced ? 'attribute float heightValue;\nattribute vec3 heightDir;\n' : ''}`;
    const bake = displaced ? 'transformed += heightDir * (heightValue - 0.5) * heightDepth / max(vHeightScale, 1e-6);' : '';
    shader.vertexShader = `#define USE_UV\n${shader.vertexShader
      .replace('#include <common>', `#include <common>\n${pars}`)
      .replace('#include <displacementmap_vertex>', `#include <displacementmap_vertex>\n\tvHeightScale = length(modelMatrix[0].xyz);\n\t${bake}`)}`;
    // The UV varyings of the maps are shifted by the height: a macro per map name, set before main.
    // The names are fixed: at this point the shader still has #include lines, not their declarations.
    const at = shader.fragmentShader.indexOf('void main() {');
    const macros = MAP_VARYINGS.map((name) => `#define ${name} (${name} + hOff)`).join('\n');
    const body = shader.fragmentShader.slice(at)
      .replace('void main() {', 'void main() {\n\tvec3 hN = normalize(vNormal);\n\tvec2 hUv = heightUv(vUv, hN);\n\tvec2 hOff = hUv - vUv;')
      .replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\n\tnormal = heightNormal(normal, texture2D(heightPicture, hUv).r);');
    shader.fragmentShader = `#define USE_UV\n${shader.fragmentShader.slice(0, at)}${HEIGHT_PARS}${macros}\n${body}`;
  };
}

/** Free a material and the pictures that were copied for it. */
function free({ material, copies }) {
  material.dispose();
  for (const copy of copies) copy.dispose();
}

export class MaterialPool {
  constructor(getTexture) {
    this.getTexture = getTexture;
    this.entries = new Map();
    this.retired = [];
    this.waiting = 0; // pictures that have not arrived yet, counted for each entry
  }

  /**
   * Key of the look without its colour. Objects with the same key and geometry can be
   * drawn together, because colour is stored per instance or per vertex.
   */
  lookKey(spec, side, base, probe) {
    return `${base ? base.uuid : side}|${spec.roughness}|${spec.metalness}|${spec.emissive}|${spec.opacity}|${spec.texture ?? ''}${spec.extra?.key ?? ''}${probe ? `|@${probe.key}|${probe.strength}` : ''}`;
  }

  /**
   * @param {object} spec color, roughness, metalness, emissive, opacity, texture; null keeps the base value; extra from extraOf()
   * @param {number} side three.js side constant, used when there is no base
   * @param {object|null} base a model's own material to tint; its maps are kept
   * @param {boolean} white ignore spec.color, for batches that carry colour themselves
   * @param {boolean} vertexColors colour comes from the geometry
   * @param {object|null} [probe] reflects this instead of the surroundings (SceneView.setProbes)
   */
  acquire(spec, side, base = null, white = false, vertexColors = false, probe = null, perVertex = false) {
    const tail = `${white ? 'w' : spec.color}${vertexColors ? '|v' : ''}${perVertex ? '|pv' : ''}`;
    const key = `${this.lookKey(spec, side, base, probe)}|${tail}`;
    let entry = this.entries.get(key);
    if (entry) {
      entry.refs += 1;
      return entry;
    }
    const extra = spec.extra ?? EXTRA;
    const { glass, lacquer } = extra;
    let material;
    if (glass > 0 || lacquer > 0) {
      // copy() needs every field, and the base may be of a simpler kind that has only some of them.
      // ior comes last, because the reflectivity of a Phong material would change it.
      material = new MeshPhysicalMaterial();
      material.copy(Object.assign(new MeshPhysicalMaterial(), base, { ior: base?.ior ?? 1.5 }));
    } else material = base ? base.clone() : new MeshStandardMaterial();
    if (base) material.userData = {};
    else material.side = side;
    if (white || spec.color) material.color?.set(white ? WHITE : spec.color); // else a model's own colour
    if (probe && material.isMeshStandardMaterial) {
      material.envMap = probe.texture;
      // Three.js scales the diffuse light from the probe as well as its reflections by this value, so
      // a strength above 1 would add light. Scenes may still store up to 10 (core/schema-look.js); the
      // rendered value is capped at 1 here.
      material.envMapIntensity = Math.min(1, probe.strength);
    }
    if (spec.roughness !== null && 'roughness' in material) material.roughness = spec.roughness;
    if (spec.metalness !== null && 'metalness' in material) material.metalness = spec.metalness;
    // Black is the default, so on a model it means "leave the model's own glow alone".
    if (spec.emissive !== null && material.emissive && !(base && spec.emissive === '#000000')) {
      material.emissive.set(spec.emissive);
    }
    if (spec.opacity !== null && (!base || spec.opacity < 1)) {
      material.opacity = spec.opacity;
      material.transparent = spec.opacity < 1;
    }
    if (vertexColors) material.vertexColors = true;
    // A closed shape drawn from both sides would shade its own lit faces in stripes, so a one-sided
    // material casts its shadow from the back (side 0 gives 1, BackSide). Written short for size (D31).
    if (extra.doubleSided) material.shadowSide = material.side || 1, material.side = DoubleSide;
    material.aoMapIntensity *= extra.aoStrength;
    if (material.emissive) {
      material.emissiveIntensity *= extra.emissiveStrength;
      material.normalScale.multiplyScalar(extra.normalStrength);
    }
    if (lacquer > 0) {
      material.clearcoat = lacquer;
      material.clearcoatRoughness = 0.05;
    }
    if (glass > 0) {
      if (extra.ior !== 1.5) material.ior = extra.ior; // 1.5 keeps the value of a model's own glass
      material.transparent = true;
      // The text of this function is the same for every glass, so they share one shader program.
      material.onBeforeCompile = (shader) => {
        shader.uniforms.glass = { value: glass };
        shader.fragmentShader = `uniform float glass;\n${shader.fragmentShader.replace('#include <opaque_fragment>', GLASS)}`;
      };
    }
    const gltf = Boolean(base?.userData.gltf);
    if (perVertex) applyPerVertex(material);
    if (extra.heightMap) applyHeight(material, extra, gltf, { glass: glass > 0, perVertex });
    entry = { key, tail, material, refs: 1, extra, slots: [], copies: new Set(), gltf };
    if (spec.texture || spec.extra) this.addPictures(entry, spec.texture);
    this.entries.set(key, entry);
    return entry;
  }

  /** The pictures of a new entry. A slot without one keeps the picture of the model. */
  addPictures(entry, map) {
    const { material, extra } = entry;
    for (const prop in material) {
      if (prop !== 'envMap' && material[prop]?.isTexture && !material[prop].isRenderTargetTexture) {
        material[prop] = this.fit(entry, material[prop], false);
      }
    }
    const ids = { map, ...extra };
    for (const name in ids) {
      const prop = SLOT_PROP[name] ?? name;
      if (!ids[name] || !/map$/i.test(name) || !(prop in material)) continue;
      if (name === 'heightMap' && entry.gltf && ids.heightMode === 'displacement') continue; // imported models are not displaced
      const slot = { id: ids[name], prop, own: material[prop], texture: null };
      entry.slots.push(slot);
      this.waiting += 1;
      this.fill(entry, slot, this.getTexture(slot.id));
    }
  }

  /**
   * A picture as this entry needs it: the picture itself, or a copy with its own tiling or
   * without a colour space. Copies share the picture on the graphics card.
   */
  fit({ copies, extra: { tiling: [x, y], offset: [left, up] }, gltf }, texture, plain) {
    const flip = gltf && texture.flipY;
    const tiled = `${[x, y, left, up]}` !== '1,1,0,0';
    if (!flip && !tiled && (!plain || !texture.colorSpace)) return texture;
    const { source } = texture;
    const { version } = source;
    const copy = texture.clone();
    source.version = version; // clone() raises it, and the shared picture would go to the graphics card again
    copies.add(copy);
    if (flip) copy.flipY = false;
    if (plain) copy.colorSpace = NoColorSpace;
    if (tiled) {
      copy.repeat.multiply({ x, y });
      copy.offset.multiply({ x, y }).add({ x: left, y: up });
      if (copy.wrapS === ClampToEdgeWrapping) copy.wrapS = RepeatWrapping;
      if (copy.wrapT === ClampToEdgeWrapping) copy.wrapT = RepeatWrapping;
    }
    return copy;
  }

  /** Put a picture in its slot, or take it out again (null). Returns true when the material changed. */
  fill(entry, slot, texture) {
    if (slot.texture === texture) return false;
    this.waiting += !texture - !slot.texture; // true counts as 1
    slot.texture = texture;
    const { material, copies } = entry;
    const { prop, own } = slot;
    const old = material[prop];
    material[prop] = texture ? this.fit(entry, texture, prop !== 'map' && prop !== 'emissiveMap') : own;
    if (old !== own && copies.delete(old)) old.dispose();
    material.needsUpdate = true;
    return true;
  }

  /**
   * Change the colour of an entry in place when nobody shares it. Avoids a new material
   * for every step of a colour picker or a script that recolours each frame.
   */
  recolor(entry, spec, side, base, probe) {
    if (entry.refs !== 1 || !entry.material.color) return false;
    const key = `${this.lookKey(spec, side, base, probe)}|${spec.color}`;
    if (this.entries.has(key)) return false;
    this.entries.delete(entry.key);
    entry.key = key;
    this.entries.set(key, entry);
    entry.material.color.set(spec.color);
    return true;
  }

  /**
   * Opacity for an entry that only one part uses, changed in place: the material keeps its identity and
   * is re-keyed. False means nothing was changed, and the caller acquires a material as usual.
   * Glass, height maps and a model's own opacity (base, not below 1) take the usual path.
   */
  reopacity(entry, spec, side, base, probe) {
    if (entry.refs !== 1 || !entry.material || !('opacity' in entry.material)) return false;
    if (spec.opacity === null || (base && !(spec.opacity < 1))) return false;
    if (entry.extra?.glass > 0 || entry.extra?.heightMap) return false;
    const key = `${this.lookKey(spec, side, base, probe)}|${entry.tail}`;
    if (key !== entry.key) {
      if (this.entries.has(key)) return false;
      this.entries.delete(entry.key);
      entry.key = key;
      this.entries.set(key, entry);
    }
    entry.material.opacity = spec.opacity;
    entry.material.transparent = spec.opacity < 1;
    return true;
  }

  release(entry) {
    if (!entry) return;
    entry.refs -= 1;
    if (entry.refs > 0) return;
    this.entries.delete(entry.key);
    for (const slot of entry.slots) if (!slot.texture) this.waiting -= 1;
    entry.age = 0;
    this.retired.push(entry);
  }

  /** A texture arrived (or was removed when texture is null). Returns true when a material changed. */
  setTexture(assetId, texture) {
    let changed = false;
    for (const entry of this.entries.values()) {
      for (const slot of entry.slots) if (slot.id === assetId && this.fill(entry, slot, texture)) changed = true;
    }
    return changed;
  }

  /** Ask again for textures that were missing. Used with loaders that send no texture event. */
  retryTextures() {
    if (this.waiting === 0) return false;
    let changed = false;
    for (const entry of this.entries.values()) {
      for (const slot of entry.slots) if (!slot.texture && this.fill(entry, slot, this.getTexture(slot.id))) changed = true;
    }
    return changed;
  }

  /** Call once per frame. */
  collect() {
    const retired = this.retired;
    let kept = 0;
    for (let i = 0; i < retired.length; i++) {
      const entry = retired[i];
      entry.age += 1;
      if (entry.age > RETIRE_FRAMES) free(entry);
      else retired[kept++] = entry;
    }
    retired.length = kept;
  }

  dispose() {
    for (const entry of [...this.entries.values(), ...this.retired]) free(entry);
    this.entries.clear();
    this.retired.length = 0;
    this.waiting = 0;
  }
}

/** The glass fragment text, for tests. */
export { GLASS as GLASS_SHADER };
