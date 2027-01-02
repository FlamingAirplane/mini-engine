// Grass and foliage that react to wind, feet and the mower.
// Method from the video "Why Zelda's Grass Feels So Alive": spend triangles only where they are seen.
//   near the camera  real blades of 1-2 triangles, instanced in 2 m patches, fewer as a patch shrinks on screen
//   far away         flat cards painted with a whole clump, coloured and lit like the ground under them
//   wind             a wave that travels downwind, worked out in the shader from position and time
//   glint            the wave tilts the surface normal, so light ripples even where nothing moves
//   memory           one small texture over the garden: trodden grass stands up again, cut grass stays cut
// The engine has no public vertex animation, so this borrows its three.js classes from the loaded scene.
import { floorAt, hitsWall, setBox, step, PLAYER_RADIUS } from './walk.js';
import { MOWER_BOX } from './floor-plan-data.js';

const AREA = { minX: -10.5, minZ: -9, maxX: 10.5, maxZ: 10.5 }; // the ground slab
const CELL = 2; // patch size, metres
const STATE = 128; // memory texture, texels per side
const RECOVER_SECONDS = 14;
const WIND = { x: 0.88, z: 0.47 }; // direction the gusts travel

export const LEVELS = {
  high: { blades: 150, tris: 2, near: 6.5, cards: 3.2 },
  low: { blades: 70, tris: 1, near: 3.8, cards: 2 },
};

// Places with no lawn: house, porch and steps, garage and drive, paths, stones, blanket, side steps.
const NO_GRASS = [
  [-7.15, -2.65, 7.15, 4.65], [-3.15, 4.4, 3.15, 6.65], [-0.85, 6.5, 0.95, 7.15], [-7.15, 2.4, -2.9, 7.65],
  [-6.75, 7.4, -3.25, 9.05], [-0.6, 7.1, 0.7, 9.0], [3.85, -5.5, 6.45, -4.5], [0.75, -4.85, 2.65, -3.35], [-3.4, -3.9, -3.0, -2.55],
  [7.0, -3.9, 7.4, -2.55],
  ...[[0.12, -2.8], [0.5, -3.06], [1.08, -3.14], [1.7, -3.12], [2.32, -3.14], [2.94, -3.24], [3.52, -3.52], [4.06, -3.86], [4.56, -4.22], [5.04, -4.6]]
    .map(([x, z]) => [x - 0.24, z - 0.2, x + 0.24, z + 0.2]),
];
const BACKYARD = [-3, -5.5, 7, -2.5];
const within = (x, z, [x0, z0, x1, z1]) => x >= x0 && x <= x1 && z >= z0 && z <= z1;

const SWAYING = [
  [/^(Tree|Far tree)$/, 0.1], [/^Horizon tree$/, 0.13], [/bush|^Hedge$/i, 0.045], [/^Flower( color\w+)?$/, 0.06],
  [/^Grass tuft$/, 0.07], [/^Ivy leaf$/, 0.012], [/plant( plant)?( \(GLB\)( plant)?)?$/i, 0.02],
];
const swayOf = (name) => (/wood|books|sill plant$/i.test(name) && !/^Window sill plant( plant)?$/.test(name) ? 0 : SWAYING.find(([re]) => re.test(name))?.[1] ?? 0);

const GLSL = `
uniform float uTime, uStill, uNear;
uniform vec4 uWalker, uMower; // xz position, radius, on
uniform vec2 uWind;
float gustAt(vec2 p) {
  float along = dot(p, uWind), across = dot(p, vec2(-uWind.y, uWind.x));
  float wave = sin((along - uTime * 3.0) * 0.85 + sin(across * 0.5) * 1.4);
  float front = smoothstep(0.25, 1.0, wave);
  return front * (0.8 + 0.2 * sin((along - uTime * 3.4) * 3.1 + across * 2.3)) * (1.0 - uStill);
}
vec2 pushFrom(vec4 who, vec2 p) {
  vec2 d = p - who.xy;
  float l = length(d);
  return d / max(l, 0.001) * (1.0 - smoothstep(who.z * 0.25, who.z, l)) * who.w;
}`;

/** Deterministic noise, so a patch looks the same every time it is drawn. */
function random(seed) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function findClasses(scene) {
  const out = {};
  scene.traverse((o) => {
    if (o.isInstancedMesh) {
      out.InstancedMesh ??= o.constructor;
    }
    if (o.isMesh && o.geometry?.attributes?.position?.isBufferAttribute && o.geometry.type === 'BufferGeometry') {
      out.BufferGeometry ??= o.geometry.constructor;
      out.BufferAttribute ??= o.geometry.attributes.position.constructor;
    }
  });
  return out;
}

function meshOf(byId, id) {
  let found = null;
  byId.get(id)?.traverse((o) => { if (!found && o.isMesh) found = o; });
  return found;
}

function geometry({ BufferGeometry, BufferAttribute }, points, uvs, shade, index) {
  const g = new BufferGeometry();
  const set = (name, data, size) => g.setAttribute(name, new BufferAttribute(new Float32Array(data), size));
  set('position', points, 3);
  set('normal', points.map((_, i) => (i % 3 === 1 ? 1 : 0)), 3);
  set('uv', uvs, 2);
  set('color', shade.flatMap((v) => [v, v, v]), 3);
  g.setIndex(index);
  return g;
}

function bladeGeometry(three, tris) {
  return tris === 2
    ? geometry(three, [-0.5, 0, 0, 0.5, 0, 0, -0.32, 0.58, 0, 0.12, 1, 0], [0, 0, 1, 0, 0, 0.6, 0.5, 1], [0.9, 0.9, 1.35, 1.75], [0, 1, 2, 1, 3, 2])
    : geometry(three, [-0.5, 0, 0, 0.5, 0, 0, 0.1, 1, 0], [0, 0, 1, 0, 0.5, 1], [0.9, 0.9, 1.75], [0, 1, 2]);
}

const cardGeometry = (three) => geometry(three, [-0.5, 0, 0, 0.5, 0, 0, 0.5, 1, 0, -0.5, 1, 0], [0, 0, 1, 0, 1, 1, 0, 1], [1.1, 1.1, 1.4, 1.4], [0, 1, 2, 0, 2, 3]);

/** A whole clump of grass painted once; only its cut-out shape is used. */
function clumpTexture(Texture) {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 64;
  const c = canvas.getContext('2d');
  const r = random(7);
  for (let i = 0; i < 46; i++) {
    const x = 8 + r() * 112, w = 3 + r() * 4, h = 22 + r() * 40 * Math.sin((x / 128) * Math.PI), lean = (r() - 0.5) * 22;
    const v = 190 + r() * 65;
    c.fillStyle = `rgb(${v},${v},${v})`;
    c.beginPath();
    c.moveTo(x - w / 2, 64);
    c.quadraticCurveTo(x, 64 - h * 0.6, x + lean, 64 - h);
    c.quadraticCurveTo(x + w * 0.4, 64 - h * 0.6, x + w / 2, 64);
    c.fill();
  }
  const texture = new Texture(canvas);
  texture.needsUpdate = true;
  return texture;
}

export function startGrass({ viewport, sceneData, getCamera }) {
  const scene = viewport.scene;
  const param = new URLSearchParams(location.search).get('grass');
  if (param === 'off') return null;
  const phone = window.matchMedia?.('(pointer: coarse)').matches || window.innerWidth <= 640;
  const level = LEVELS[param] ?? LEVELS[phone ? 'low' : 'high'];
  const still = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true;

  const byId = new Map();
  scene.traverse((o) => { if (o.userData.entityId) byId.set(o.userData.entityId, o); });
  const named = (name) => sceneData.entities.find((e) => e.name === name);
  const grounds = [named('Ground'), named('Backyard floor')].map((e) => meshOf(byId, e.id));
  const three = findClasses(scene);
  const Texture = grounds[0]?.material.map?.constructor;
  if (!Texture || !three.InstancedMesh || !three.BufferGeometry || !grounds.every(Boolean)) {
    console.warn('Grass: scene is missing what it needs; leaving the lawn plain.');
    return null;
  }

  // ----- memory: R,G which way it lies, B how flat, A still uncut
  const pixels = new ImageData(STATE, STATE);
  for (let i = 0; i < STATE * STATE; i++) pixels.data.set([128, 128, 0, 255], i * 4);
  const memory = new Texture(pixels);
  Object.assign(memory, { flipY: false, generateMipmaps: false, minFilter: 1006, magFilter: 1006, colorSpace: '' });
  memory.needsUpdate = true;

  const shared = {
    uTime: { value: 0 }, uStill: { value: still ? 1 : 0 }, uNear: { value: level.near },
    uWalker: { value: { x: 99, y: 99, z: 0.55, w: 1 } }, uMower: { value: { x: 99, y: 99, z: 0.9, w: 0 } },
    uWind: { value: { x: WIND.x, y: WIND.z } }, uMemory: { value: memory },
  };
  const vec = (v) => `vec2(${v[0].toFixed(3)}, ${v[1].toFixed(3)})`;
  const toUv = `(root.xz - ${vec([AREA.minX, AREA.minZ])}) / ${vec([AREA.maxX - AREA.minX, AREA.maxZ - AREA.minZ])}`;

  /** kind: 'blade' bends and moves; 'card' only catches the light. Both take the ground's colour. */
  function lawnMaterial(ground, kind, clump) {
    const material = new ground.material.constructor();
    material.color.copy(ground.material.color);
    Object.assign(material, { map: ground.material.map, roughness: 1, metalness: 0, vertexColors: true, side: 2 });
    if (kind === 'card') Object.assign(material, { alphaMap: clump, alphaTest: 0.5 });
    const tiling = ground.material.map.repeat;
    material.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, shared);
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', `#include <common>\n${GLSL}\nuniform sampler2D uMemory;`)
        .replace('#include <uv_vertex>', `#include <uv_vertex>
  vec3 root = instanceMatrix[3].xyz;
  float cutHere = 1.0 - texture2D(uMemory, ${toUv}).a;
  vColor.rgb *= 1.0 + cutHere * 0.4; // cut ends are paler than the sunlit blade
  #ifdef USE_MAP
    vMapUv = root.xz * ${vec([0.9091 / (tiling.x || 1), 0.9091 / (tiling.y || 1)])};
  #endif
  vec4 mem = texture2D(uMemory, ${toUv});
  vec2 lie = (mem.rg * 2.0 - 1.0) * mem.b;
  float cut = 1.0 - mem.a;
  float gust = gustAt(root.xz);
  float far = distance(cameraPosition.xz, root.xz);`)
        .replace('#include <defaultnormal_vertex>', `#include <defaultnormal_vertex>
  vec2 tilt = uWind * gust * 0.75 + lie * 0.9;
  transformedNormal = normalize((viewMatrix * vec4(tilt.x, 1.0, tilt.y, 0.0)).xyz);`)
        .replace('#include <project_vertex>', `
  vec4 p = vec4(transformed, 1.0);
  float h = position.y;
  ${kind === 'blade' ? `p.x *= 1.0 + smoothstep(uNear * 0.35, uNear, far) * 0.9; // fewer blades, each wider
  p.y *= (1.0 - smoothstep(uNear * 0.78, uNear, far)) * (1.0 - cut * 0.72);
  vec4 world = instanceMatrix * p;
  float tall = length(instanceMatrix[1].xyz) * (1.0 - cut * 0.72);
  float phase = root.x * 7.3 + root.z * 5.1;
  vec2 sway = uWind * (gust * 0.55 + sin(uTime * 2.3 + phase) * 0.07 * (1.0 - uStill))
    + vec2(sin(phase), cos(phase)) * 0.16 + lie * 1.1 + (pushFrom(uWalker, root.xz) + pushFrom(uMower, root.xz)) * 0.8;
  float k = h * h * tall;
  world.xz += sway * k;
  world.y -= min(length(sway), 1.2) * k * 0.45 + mem.b * h * tall * 0.4;`
    : `p.y *= smoothstep(uNear * 0.6, uNear * 0.95, far) * (1.0 - cut * 0.72) * (1.0 - mem.b * 0.6);
  vec4 world = instanceMatrix * p;`}
  vec4 mvPosition = viewMatrix * modelMatrix * world;
  gl_Position = projectionMatrix * mvPosition;`);
      // Both faces of a blade are lit like the ground, not flipped to the dark side.
      shader.fragmentShader = shader.fragmentShader.replace('#include <normal_fragment_begin>', '#include <normal_fragment_begin>\n  normal = normalize(vNormal);');
    };
    material.customProgramCacheKey = () => `lawn-${kind}`;
    return material;
  }

  // The ground shows the cut too, so a mown stripe reads even where no blades are drawn.
  function groundMaterial(original) {
    const material = original.clone();
    material.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, shared);
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec2 vGroundAt;')
        .replace('#include <project_vertex>', '#include <project_vertex>\n  vGroundAt = (modelMatrix * vec4(transformed, 1.0)).xz;');
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\nuniform sampler2D uMemory;\nvarying vec2 vGroundAt;')
        .replace('#include <map_fragment>', `#include <map_fragment>
  diffuseColor.rgb *= 1.0 + (1.0 - texture2D(uMemory, ${toUv.replace('root.xz', 'vGroundAt')}).a) * 0.45;`);
    };
    material.customProgramCacheKey = () => 'lawn-ground';
    return material;
  }
  for (const name of ['Ground', 'Backyard floor']) {
    byId.get(named(name).id).traverse((o) => { if (o.isMesh) o.material = groundMaterial(o.material); });
  }

  // ----- lawn: patches of blades, and the far field's cards
  const clump = clumpTexture(Texture);
  const blade = bladeGeometry(three, level.tris);
  const card = cardGeometry(three);
  const materials = grounds.map((g) => ({ blade: lawnMaterial(g, 'blade'), card: lawnMaterial(g, 'card', clump) }));
  const patches = [];
  const cards = [[], []];
  const matrix = (x, y, z, yaw, w, h) => {
    const c = Math.cos(yaw), s = Math.sin(yaw);
    return [c * w, 0, -s * w, 0, 0, h, 0, 0, s, 0, c, 0, x, y, z, 1];
  };
  const add = (list, geo, material) => {
    const mesh = new three.InstancedMesh(geo, material, list.length);
    list.forEach((m, i) => mesh.instanceMatrix.array.set(m, i * 16));
    mesh.instanceMatrix.needsUpdate = true;
    mesh.receiveShadow = true;
    mesh.castShadow = false;
    mesh.raycast = () => {};
    mesh.matrixAutoUpdate = false;
    mesh.computeBoundingSphere();
    mesh.boundingSphere.radius += 0.5;
    scene.add(mesh);
    return mesh;
  };
  for (let px = AREA.minX; px < AREA.maxX - 0.01; px += CELL) {
    for (let pz = AREA.minZ; pz < AREA.maxZ - 0.01; pz += CELL) {
      const r = random(Math.round((px + 20) * 977 + (pz + 20) * 131));
      const zones = [[], []];
      const scatter = (count, each) => {
        for (let i = 0; i < count; i++) {
          const x = px + r() * CELL, z = pz + r() * CELL;
          if (x > AREA.maxX || z > AREA.maxZ || NO_GRASS.some((box) => within(x, z, box))) continue;
          const zone = within(x, z, BACKYARD) ? 1 : 0;
          each(zone, x, zone ? 0 : -0.37, z);
        }
      };
      scatter(level.blades * CELL * CELL, (zone, x, y, z) => zones[zone].push(matrix(x, y - 0.005, z, r() * 6.28, 0.018 + r() * 0.016, 0.09 + r() * r() * 0.13)));
      scatter(level.cards * CELL * CELL, (zone, x, y, z) => cards[zone].push(matrix(x, y - 0.012, z, r() * 3.14, 0.4 + r() * 0.25, 0.15 + r() * 0.09)));
      zones.forEach((list, zone) => {
        if (!list.length) return;
        patches.push({ mesh: add(list, blade, materials[zone].blade), full: list.length, x0: px, z0: pz });
      });
    }
  }
  const farMeshes = cards.map((list, zone) => list.length && add(list, card, materials[zone].card));

  // ----- other foliage: the same wind, glint and touch, on the engine's own meshes
  const owners = new Map(); // geometry -> { amp, ok }
  for (const e of sceneData.entities) {
    const root = byId.get(e.id);
    if (!root) continue;
    const amp = swayOf(e.name);
    root.traverse((o) => {
      if (!o.isMesh || o.userData.entityId && o.userData.entityId !== e.id) return;
      const own = owners.get(o.geometry) ?? { amp, ok: amp > 0, leaf: e.name === 'Ivy leaf' };
      if (!amp) own.ok = false;
      owners.set(o.geometry, own);
    });
  }
  const cloned = new Map();
  let foliage = 0;
  function foliageMaterial(original, geo, { amp, leaf }) {
    const key = `${original.uuid}|${geo.uuid}`;
    if (cloned.has(key)) return cloned.get(key);
    if (!geo.boundingBox) geo.computeBoundingBox();
    const uniforms = { uBase: { value: geo.boundingBox.min.y }, uHeight: { value: leaf ? 0 : Math.max(0.01, geo.boundingBox.max.y - geo.boundingBox.min.y) }, uAmp: { value: amp } };
    const material = original.clone();
    const before = original.onBeforeCompile;
    const cache = original.customProgramCacheKey?.bind(original);
    material.onBeforeCompile = (shader, renderer) => {
      before?.call(material, shader, renderer);
      Object.assign(shader.uniforms, shared, uniforms);
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', `#include <common>\n${GLSL}\nuniform float uBase, uHeight, uAmp;`)
        .replace('#include <defaultnormal_vertex>', `#include <defaultnormal_vertex>
  mat4 place = modelMatrix;
  #ifdef USE_INSTANCING
    place = modelMatrix * instanceMatrix;
  #endif
  vec4 at = place * vec4(position, 1.0);
  // Wind only outdoors; feet reach plants anywhere.
  float outside = 1.0 - step(abs(at.x), 7.1) * step(-2.55, at.z) * step(at.z, 4.55);
  float gust = gustAt(at.xz) * outside;
  transformedNormal = normalize(transformedNormal + (viewMatrix * vec4(uWind.x, 0.0, uWind.y, 0.0)).xyz * gust * 0.6);`)
        .replace('#include <project_vertex>', `
  float up = uHeight > 0.0 ? clamp((position.y - uBase) / uHeight, 0.0, 1.0) : 1.0;
  float bend = up * up;
  float flutter = sin(uTime * 3.1 + at.x * 4.0 + at.y * 5.0 + at.z * 3.0) * 0.18 * outside * (1.0 - uStill);
  vec2 shift = uWind * (gust + flutter) * uAmp * bend;
  float low = 1.0 - smoothstep(1.4, 2.0, at.y);
  shift += (pushFrom(uWalker, at.xz) + pushFrom(uMower, at.xz)) * 0.2 * up * low;
  at.xz += shift;
  vec4 mvPosition = viewMatrix * at;
  gl_Position = projectionMatrix * mvPosition;`);
    };
    material.customProgramCacheKey = () => `foliage-${cache?.() ?? ''}`;
    cloned.set(key, material);
    return material;
  }
  scene.traverse((o) => {
    const own = o.isMesh && owners.get(o.geometry);
    if (!own?.ok || Array.isArray(o.material)) return;
    o.material = foliageMaterial(o.material, o.geometry, own);
    foliage += 1;
  });

  // ----- footsteps, mower, and the frame loop
  const perX = STATE / (AREA.maxX - AREA.minX), perZ = STATE / (AREA.maxZ - AREA.minZ);
  let dirty = false;
  const flat = new Set(); // texels still standing up again
  function stamp(x, z, radius, dx, dz, cut) {
    for (let j = Math.floor((z - radius - AREA.minZ) * perZ); j <= (z + radius - AREA.minZ) * perZ; j++) {
      for (let i = Math.floor((x - radius - AREA.minX) * perX); i <= (x + radius - AREA.minX) * perX; i++) {
        if (i < 0 || j < 0 || i >= STATE || j >= STATE) continue;
        const ox = AREA.minX + (i + 0.5) / perX - x, oz = AREA.minZ + (j + 0.5) / perZ - z;
        const d = Math.hypot(ox, oz);
        if (d > radius) continue;
        const o = (j * STATE + i) * 4;
        if (cut) pixels.data[o + 3] = 0;
        else {
          // Feet push grass ahead and out to the sides.
          let lx = dx + (ox / radius) * 0.6, lz = dz + (oz / radius) * 0.6;
          const l = Math.hypot(lx, lz) || 1;
          pixels.data[o] = 128 + (lx / l) * 127;
          pixels.data[o + 1] = 128 + (lz / l) * 127;
          pixels.data[o + 2] = 255;
          flat.add(o);
        }
        dirty = true;
      }
    }
  }

  const mowerEntity = named('Ride-on mower');
  const home = mowerEntity.transform?.position ?? mowerEntity.components.transform.position;
  const centre = [(MOWER_BOX[0] + MOWER_BOX[2]) / 2, (MOWER_BOX[1] + MOWER_BOX[3]) / 2];
  const half = [(MOWER_BOX[2] - MOWER_BOX[0]) / 2, (MOWER_BOX[3] - MOWER_BOX[1]) / 2];
  const mower = { x: centre[0], z: centre[1], yaw: 0, held: false };
  window.addEventListener('room:mower', () => {
    mower.held = !mower.held;
    if (mower.held) setBox('mower', null);
    else setBox('mower', [mower.x - half[0], mower.z - half[1], mower.x + half[0], mower.z + half[1]]);
  });

  let last = performance.now(), fade = 0, walker = null, held = null; // held: wind clock stopped, for screenshots
  let ms = 0; // this module's own CPU time per frame, smoothed
  function tick(now) {
    const began = performance.now();
    const passed = Math.max(0, (now - last) / 1000);
    const dt = Math.min(0.1, passed);
    last = now;
    if (!still) shared.uTime.value = held ?? shared.uTime.value + dt;
    const cam = getCamera();
    const u = shared.uWalker.value;
    u.x = cam.x;
    u.y = cam.z;

    if (mower.held) {
      const fx = -Math.sin(cam.yaw), fz = -Math.cos(cam.yaw);
      const tx = cam.x + fx * 1.05, tz = cam.z + fz * 1.05;
      const speed = Math.min(1, dt * 8);
      const dx = (tx - mower.x) * speed, dz = (tz - mower.z) * speed;
      const moved = Math.hypot(dx, dz);
      // It stops at walls; its own radius is a little wider than the visitor's.
      const reach = 0.3 - PLAYER_RADIUS;
      const [nx, nz] = step(mower.x, mower.z, dx, dz, AREA);
      if (!hitsWall(nx + Math.sign(dx) * reach, nz + Math.sign(dz) * reach)) { mower.x = nx; mower.z = nz; }
      if (moved > 0.002) {
        mower.yaw = (Math.atan2(fx, fz) * 180) / Math.PI;
        stamp(mower.x, mower.z, 0.48, fx, fz, true);
      }
    }
    const m = shared.uMower.value;
    Object.assign(m, { x: mower.x, y: mower.z, w: mower.held ? 1 : 0 });
    window.__mowerPose = {
      x: home[0] + mower.x - centre[0], z: home[2] + mower.z - centre[1],
      y: home[1] + floorAt(mower.x, mower.z), ry: mower.yaw,
    };

    // Treading: only on the lawn, and only while moving.
    if (walker) {
      const dx = cam.x - walker[0], dz = cam.z - walker[1], d = Math.hypot(dx, dz);
      if (d > 0.04) {
        if (d < 1.5 && floorAt(cam.x, cam.z) <= 0 && !NO_GRASS.some((box) => within(cam.x, cam.z, box))) {
          for (let k = 0.5; k <= 1; k += 0.5) stamp(walker[0] + dx * k, walker[1] + dz * k, 0.3, dx / d, dz / d, false);
        }
        walker = [cam.x, cam.z];
      }
    } else walker = [cam.x, cam.z];

    fade += passed; // grass stands up by the clock, even when frames are slow
    if (fade >= 0.1) {
      const rise = Math.max(1, Math.round((255 * fade) / RECOVER_SECONDS));
      for (const o of flat) {
        pixels.data[o + 2] = Math.max(0, pixels.data[o + 2] - rise);
        if (!pixels.data[o + 2]) flat.delete(o);
        dirty = true;
      }
      fade = 0;
    }
    if (dirty) { memory.needsUpdate = true; dirty = false; }

    // Fewer blades as a patch gets smaller on screen, none past the near ring.
    for (const p of patches) {
      const d = Math.hypot(cam.x - Math.max(p.x0, Math.min(p.x0 + CELL, cam.x)), cam.z - Math.max(p.z0, Math.min(p.z0 + CELL, cam.z)));
      const share = d >= level.near ? 0 : Math.min(1, (level.near * 0.35 / Math.max(d, 0.01)) ** 1.5);
      const count = param === 'nolod' ? p.full : Math.ceil(p.full * share);
      p.mesh.visible = count > 0;
      p.mesh.count = count;
    }
    ms += (performance.now() - began - ms) * 0.1;
    requestAnimationFrame(tick);
  }
  requestAnimationFrame(tick);

  const stats = () => ({
    level: level === LEVELS.low ? 'low' : 'high', foliage,
    blades: patches.reduce((n, p) => n + p.full, 0), bladesDrawn: patches.reduce((n, p) => n + (p.mesh.visible ? p.mesh.count : 0), 0),
    patches: patches.length, patchesDrawn: patches.filter((p) => p.mesh.visible).length, cards: cards[0].length + cards[1].length,
    trisPerBlade: level.tris, cpuMs: +ms.toFixed(3),
  });
  window.__grass = { stats, hold: (t) => { held = t; }, stamp, mower, shared, patches, farMeshes, pixels };
  return window.__grass;
}
