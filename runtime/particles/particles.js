// Draws the basic visual effects (docs/design/particles.md). One draw call for each emitter; where a
// particle is comes from a seed and the time, worked out on the graphics chip, so a frame costs no work per particle.
import {
  AdditiveBlending, BufferAttribute, BufferGeometry, Color, Mesh, NormalBlending, ShaderMaterial, Sphere, Vector3,
} from '../../vendor/three/three.module.js';
import { EFFECTS, SCREEN_CAP, drawnCounts, reachOf, wantedCount } from './effects.js';

const LONG = 10000; // "long ago": the effect is in full swing
const STILL = 0.37; // where in its loop a still picture stands
const SKIP = 1; // as runtime/render/view.js: the view never walks into these

const VERTEX = `
#include <common>
#include <fog_pars_vertex>
attribute vec4 seed;
uniform float uPhase, uCycle, uLife, uSpan, uSinceStart, uSinceStop, uBurst, uHide, uScale, uCap;
uniform float uRise, uSpread, uRadial, uGravity, uWobble, uTall, uDown, uOpacity;
uniform vec2 uSize;
uniform vec3 uArea, uColorA, uColorB;
varying vec2 vAt;
varying vec4 vColor;
float rnd(float k) { return fract(sin(dot(vec2(k, seed.w * 91.7 + uCycleSeed), vec2(12.9898, 78.233))) * 43758.5453); }
void main() {
  float p = uPhase + seed.x;
  float age = fract(p);
  uCycleSeed = mod(uCycle + floor(p), 64.0);
  float ago = age * uLife;
  float alive = step(ago, uSinceStart) * step(uSinceStop, ago);
  if (uBurst > 0.5) {
    age = uSinceStart / (uLife * (0.65 + 0.35 * seed.x));
    alive = step(age, 0.999);
    uCycleSeed = uCycle;
  }
  alive *= 1.0 - uHide;
  float t = age * uSpan;
  vec3 local = (vec3(rnd(seed.x), rnd(seed.y), rnd(seed.z)) * 2.0 - 1.0) * uArea;
  vec3 ax = normalize(modelMatrix[0].xyz), ay = normalize(modelMatrix[1].xyz), az = normalize(modelMatrix[2].xyz);
  vec3 side = vec3(rnd(seed.y + 1.0) * 2.0 - 1.0, 0.0, rnd(seed.z + 2.0) * 2.0 - 1.0) * uSpread;
  float up = uRise * (0.7 + 0.6 * rnd(seed.x + 3.0));
  float turn = rnd(seed.y + 4.0) * 6.2831853, lift = rnd(seed.z + 5.0) * 2.0 - 1.0;
  vec3 out3 = vec3(sqrt(1.0 - lift * lift) * cos(turn), lift, sqrt(1.0 - lift * lift) * sin(turn)) * uRadial * (0.35 + 0.65 * rnd(seed.x + 6.0));
  vec3 move = (side + out3 + vec3(0.0, up, 0.0)) * t;
  move.x += sin(t * 2.3 + seed.y * 6.2831853) * uWobble;
  move.z += cos(t * 1.7 + seed.z * 6.2831853) * uWobble;
  vec3 world = (modelMatrix * vec4(local, 1.0)).xyz + ax * move.x + ay * move.y + az * move.z;
  world.y -= 0.5 * uGravity * t * t + uDown * t;
  vec4 mvPosition = viewMatrix * vec4(world, 1.0);
  float size = mix(uSize.x, uSize.y, age) * uScale * (0.7 + 0.6 * rnd(seed.z + 7.0));
  float depth = max(0.05, -mvPosition.z);
  float onScreen = 0.5 * size * uTall * projectionMatrix[1][1] / depth;
  // Close up, a particle is capped in size and some are left out, so a near effect does not slow the phone.
  float fit = min(1.0, uCap / max(onScreen, 0.0001));
  size *= fit * alive * step(rnd(seed.x + 8.0), max(0.35, fit));
  mvPosition.xy += position.xy * vec2(size, size * uTall) * 0.5;
  vAt = position.xy;
  float fade = smoothstep(0.0, 0.12, age) * (1.0 - smoothstep(0.6, 1.0, age));
  if (uBurst > 0.5) fade = 1.0 - smoothstep(0.5, 1.0, age);
  vColor = vec4(mix(uColorA, uColorB, age), uOpacity * fade * smoothstep(0.15, 0.7, depth));
  gl_Position = projectionMatrix * mvPosition;
  #include <fog_vertex>
}`.replace('float rnd(', 'float uCycleSeed;\nfloat rnd(');

const FRAGMENT = `
#include <common>
#include <fog_pars_fragment>
uniform float uTall, uGlow;
varying vec2 vAt;
varying vec4 vColor;
void main() {
  float soft = uTall > 4.0 ? (1.0 - abs(vAt.x)) * (1.0 - vAt.y * vAt.y) : max(0.0, 1.0 - dot(vAt, vAt));
  gl_FragColor = vec4(vColor.rgb, vColor.a * soft);
  if (gl_FragColor.a < 0.004) discard;
  #ifdef USE_FOG
    #ifdef FOG_EXP2
      float far = 1.0 - exp(-fogDensity * fogDensity * vFogDepth * vFogDepth);
    #else
      float far = smoothstep(fogNear, fogFar, vFogDepth);
    #endif
    // Fog hides a glowing particle and tints a covering one.
    gl_FragColor.a *= 1.0 - far * uGlow;
    gl_FragColor.rgb = mix(gl_FragColor.rgb, fogColor, far * (1.0 - uGlow));
  #endif
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

/** Four corners for each particle and four random numbers of its own, the same on every device. */
function geometryOf(count) {
  const position = new Float32Array(count * 12);
  const seed = new Float32Array(count * 16);
  const index = new Uint16Array(count * 6);
  let s = 12345;
  const next = () => (s = (s * 16807) % 2147483647) / 2147483647;
  for (let i = 0; i < count; i++) {
    position.set([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], i * 12);
    // The first number spreads the births evenly, so a thin stream has no gaps.
    const own = [(i * 0.6180339887) % 1, next(), next(), next()];
    for (let c = 0; c < 4; c++) seed.set(own, i * 16 + c * 4);
    const v = i * 4;
    index.set([v, v + 1, v + 2, v, v + 2, v + 3], i * 6);
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(position, 3));
  geometry.setAttribute('seed', new BufferAttribute(seed, 4));
  geometry.setIndex(new BufferAttribute(index, 1));
  geometry.boundingSphere = new Sphere(new Vector3(), 1);
  return geometry;
}

/** One program serves every effect: they differ only in numbers. */
function materialOf(spec) {
  const e = EFFECTS[spec.effect];
  const own = spec.color ? new Color(spec.color) : null;
  const first = own ? (e.glow ? own.clone().lerp(new Color('#ffffff'), 0.45) : own) : new Color(e.colors[0]);
  const second = own ?? new Color(e.colors[1]);
  const value = (v) => ({ value: v });
  const speed = spec.speed ?? 1;
  return new ShaderMaterial({
    vertexShader: VERTEX,
    fragmentShader: FRAGMENT,
    transparent: true,
    depthWrite: false,
    fog: true,
    blending: e.glow ? AdditiveBlending : NormalBlending,
    uniforms: {
      uPhase: value(STILL), uCycle: value(0), uLife: value(e.life / speed), uSpan: value(e.life),
      uSinceStart: value(LONG), uSinceStop: value(-1), uBurst: value(0), uHide: value(0),
      uScale: value(spec.size ?? 1), uCap: value(SCREEN_CAP.high), uRise: value(e.rise), uSpread: value(e.spread),
      uRadial: value(e.radial), uGravity: value(e.gravity), uWobble: value(e.wobble), uTall: value(e.tall),
      uDown: value(e.down), uOpacity: value(e.opacity), uGlow: value(e.glow ? 1 : 0),
      uSize: value(e.size), uArea: value(new Vector3(...e.area)), uColorA: value(first), uColorB: value(second),
      fogColor: value(new Color()), fogNear: value(1), fogFar: value(2), fogDensity: value(0),
    },
  });
}

function meshOf(spec, count, burst) {
  const mesh = new Mesh(geometryOf(count), materialOf(spec));
  mesh.material.uniforms.uBurst.value = burst ? 1 : 0;
  mesh.miniEngine = SKIP;
  mesh.raycast = () => {}; // nothing to click or hit: particles are drawn where the chip puts them
  mesh.matrixAutoUpdate = false;
  mesh.matrixWorldAutoUpdate = false;
  // A reflection picture is taken once in a while, so a particle would hang frozen in it.
  mesh.onBeforeRender = (renderer, scene, camera) => {
    const hide = camera.parent?.isCubeCamera ? 1 : 0;
    if (mesh.material.uniforms.uHide.value === hide) return;
    mesh.material.uniforms.uHide.value = hide;
    mesh.material.uniformsNeedUpdate = true;
  };
  return mesh;
}

class Emitter {
  constructor(host, spec, matrixWorld) {
    this.host = host;
    this.spec = spec;
    this.effect = EFFECTS[spec.effect];
    this.wanted = wantedCount(spec.effect, spec.amount);
    this.matrixWorld = matrixWorld;
    this.life = this.effect.life / (spec.speed ?? 1);
    this.meshes = [];
    this.loop = spec.effect === 'burst' ? null : this.add(false);
    this.puff = spec.effect === 'burst' ? this.add(true) : null;
    this.drawn = this.wanted;
    this.phase = STILL;
    this.cycle = 0;
    this.sinceStart = LONG;
    this.sinceStop = -1;
    this.sinceBurst = LONG;
  }

  add(burst) {
    // A burst is one short puff, so it needs no more than the burst effect's own count allows.
    const mesh = meshOf(this.spec, burst ? Math.min(this.wanted, wantedCount('burst', this.spec.amount)) : this.wanted, burst);
    mesh.matrixWorld = this.matrixWorld;
    this.meshes.push(mesh);
    this.parent?.add(mesh);
    return mesh;
  }

  attach(group) {
    this.parent = group;
    for (const mesh of this.meshes) group.add(mesh);
    this.place();
  }

  /** The bounds three.js culls with: around the object, as far as a particle can get. */
  place() {
    const m = this.matrixWorld.elements;
    const scale = [Math.hypot(m[0], m[1], m[2]), Math.hypot(m[4], m[5], m[6]), Math.hypot(m[8], m[9], m[10])];
    const largest = Math.max(...scale) || 1;
    const radius = reachOf(this.spec.effect, this.spec.size ?? 1, scale) / largest;
    for (const mesh of this.meshes) mesh.geometry.boundingSphere.radius = radius;
  }

  /** Start of Play. */
  begin() {
    const on = this.spec.playOnStart !== false;
    this.phase = 0;
    this.sinceStart = on ? LONG : 0;
    this.sinceStop = on ? -1 : LONG;
    this.sinceBurst = LONG;
    // Only the burst effect puffs by itself; a looping one has a puff only because a script asked for one.
    if (!this.loop && on) this.sinceBurst = 0;
    this.write();
  }

  /** The still picture of the editor. */
  rest() {
    this.phase = STILL;
    this.cycle = 0;
    this.sinceStart = LONG;
    this.sinceStop = -1;
    this.sinceBurst = this.loop ? LONG : this.life * 0.25;
    this.write();
  }

  start() {
    if (!this.loop) this.sinceBurst = 0;
    else if (this.sinceStop >= 0) {
      this.sinceStart = 0;
      this.sinceStop = -1;
    }
    this.write();
  }

  /** No new particles; those in the air finish their life. */
  stop() {
    if (this.loop && this.sinceStop < 0) this.sinceStop = 0;
    this.write();
  }

  burst() {
    this.puff ??= this.add(true);
    this.place();
    this.cycle = (this.cycle + 1) % 64;
    this.sinceBurst = 0;
    this.host.count();
    this.write();
  }

  advance(dt) {
    const turns = this.phase + dt / this.life;
    this.phase = turns % 1;
    this.cycle = (this.cycle + Math.floor(turns)) % 64;
    this.sinceStart = Math.min(LONG, this.sinceStart + dt);
    if (this.sinceStop >= 0) this.sinceStop = Math.min(LONG, this.sinceStop + dt);
    this.sinceBurst = Math.min(LONG, this.sinceBurst + dt);
    this.write();
  }

  write() {
    if (this.loop) {
      const u = this.loop.material.uniforms;
      u.uPhase.value = this.phase;
      u.uCycle.value = this.cycle;
      u.uSinceStart.value = this.sinceStart;
      u.uSinceStop.value = this.sinceStop;
      this.loop.visible = this.sinceStop < this.life;
      this.loop.material.uniformsNeedUpdate = true;
    }
    if (this.puff) {
      const u = this.puff.material.uniforms;
      u.uSinceStart.value = this.sinceBurst;
      u.uCycle.value = this.cycle;
      this.puff.visible = this.sinceBurst < this.life;
      this.puff.material.uniformsNeedUpdate = true;
    }
  }

  thin(drawn, cap) {
    this.drawn = drawn;
    for (const mesh of this.meshes) {
      mesh.geometry.setDrawRange(0, drawn * 6);
      mesh.material.uniforms.uCap.value = cap;
    }
  }

  dispose() {
    for (const mesh of this.meshes) {
      mesh.removeFromParent();
      mesh.geometry.dispose();
      mesh.material.dispose();
    }
    this.meshes.length = 0;
  }
}

/** All the effects of one view. The view makes and drops emitters; the player or editor moves time. */
export function createParticles() {
  const emitters = new Map(); // id -> Emitter
  let playing = false;
  let level = 'high';
  let dirty = false;
  let warm = null;

  const host = {
    get size() { return emitters.size; },
    count() { dirty = true; },
    /** Shares the particles of the scene out; runs once after changes, before they are next drawn. */
    settle() {
      if (!dirty) return;
      dirty = false;
      const list = [...emitters.values()];
      const counts = drawnCounts(list.map((emitter) => emitter.wanted), level);
      list.forEach((emitter, i) => emitter.thin(counts[i], SCREEN_CAP[level] ?? SCREEN_CAP.high));
    },
    create(id, spec, group) {
      host.remove(id);
      const emitter = new Emitter(host, spec, group.matrixWorld);
      emitter.attach(group);
      emitters.set(id, emitter);
      if (playing) emitter.begin();
      else emitter.rest();
      dirty = true;
      host.settle();
      return emitter;
    },
    remove(id) {
      const emitter = emitters.get(id);
      if (!emitter) return;
      emitter.dispose();
      emitters.delete(id);
      dirty = true;
    },
    get: (id) => emitters.get(id) ?? null,
    setPlaying(on) {
      playing = Boolean(on);
      for (const emitter of emitters.values()) {
        if (playing) emitter.begin();
        else emitter.rest();
      }
    },
    /** 'start', 'stop' or 'burst' on one object's effect. */
    act(id, action) {
      emitters.get(id)?.[action]();
      host.settle();
    },
    advance(dt) {
      host.settle();
      for (const emitter of emitters.values()) emitter.advance(dt);
    },
    /**
     * The editor: the chosen effects move, the others stand still. A burst repeats.
     * Returns true when something moves, so the picture must be drawn again.
     */
    preview(dt, ids) {
      host.settle();
      let moving = false;
      for (const [id, emitter] of emitters) {
        if (ids.has(id)) {
          emitter.live = true;
          moving = true;
          if (emitter.puff && !emitter.loop && emitter.sinceBurst > emitter.life + 0.5) emitter.burst();
          emitter.advance(dt);
        } else if (emitter.live) {
          emitter.live = false;
          emitter.rest();
          moving = true;
        }
      }
      return moving;
    },
    setQuality(next) {
      level = next;
      dirty = true;
      host.settle();
    },
    /**
     * Builds the drawing program before it is first needed, so that a later burst does not make the game stop
     * for a moment: one unseen particle, drawn once.
     */
    warm(parent) {
      if (warm) return;
      warm = meshOf({ effect: 'fire' }, 1, false);
      warm.material.uniforms.uHide.value = 1;
      warm.onBeforeRender = () => {};
      warm.onAfterRender = () => { warm.visible = false; };
      warm.frustumCulled = false;
      parent.add(warm);
    },
    dispose() {
      for (const id of [...emitters.keys()]) host.remove(id);
      warm?.removeFromParent();
      warm?.geometry.dispose();
      warm?.material.dispose();
      warm = null;
    },
  };
  return host;
}
