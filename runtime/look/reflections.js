// Reflection probes (component "reflection", docs/design/1.1b-render.md 6). Part of the "light"
// part of the look.
//
// A probe is a box. Six pictures are taken from its middle and every object whose centre is inside
// reflects them instead of the surroundings, so a chrome ball shows the wall next to it. The smallest
// box wins. Nothing is saved: the pictures are taken when the game starts, and again when the light
// has changed and then stayed the same for a moment (after a mood change, or when late pictures have
// arrived), at most every two seconds. Low quality has none.
//
// During play a picture is made one step per frame: one face of the six per frame, then the blur in
// a frame of its own. A whole picture in one frame drew the room six times and froze the phone (the
// slow frames of the profiler). The start-up pictures are still made at once, before the first frame.
//
// three.js has no box correction, so a reflection is as if the room were a ball around the probe.

import { CubeCamera, HalfFloatType, PMREMGenerator, Vector3, WebGLCubeRenderTarget } from '../../vendor/three/three.module.js';

/** Frames without a further change before the pictures are taken again, and ms between two such times. */
const SETTLE = 4;
const REST_MS = 400; // a blinking lamp must not cost a stutter at every blink
const INTEGRATION_SIZE = 16;
const INTEGRATION_LEVELS = 3;
const GGX_SAMPLES = 256;

function renderCubeFaces(renderer, cubeCamera, subject, target, lod, startFace, endFace, mipmaps = target.texture.mipmapsAutoUpdate) {
  cubeCamera.updateMatrixWorld();
  if (cubeCamera.coordinateSystem !== renderer.coordinateSystem) {
    cubeCamera.coordinateSystem = renderer.coordinateSystem;
    cubeCamera.updateCoordinateSystem();
  }
  const reversedDepth = renderer.isWebGLRenderer === true
    ? renderer.state.buffers.depth.getReversed()
    : renderer.reversedDepthBuffer;
  const savedTarget = renderer.getRenderTarget();
  const savedFace = renderer.getActiveCubeFace();
  const savedLevel = renderer.getActiveMipmapLevel();
  const xr = renderer.xr.enabled;
  renderer.xr.enabled = false;
  cubeCamera.renderTarget = target;
  cubeCamera.activeMipmapLevel = lod;
  const size = target.width >> lod;
  target.viewport.set(0, 0, size, size);
  try {
    for (let face = startFace; face < endFace; face++) {
      // Mipmaps are generated when the last face of the level finishes.
      target.texture.mipmapsAutoUpdate = face === 5 ? mipmaps : false;
      renderer.setRenderTarget(target, face, lod);
      if (reversedDepth && renderer.autoClear === false) renderer.clearDepth();
      renderer.render(subject, cubeCamera.children[face]);
    }
  } finally {
    target.texture.mipmapsAutoUpdate = mipmaps;
    target.viewport.set(0, 0, target.width, target.height);
    renderer.setRenderTarget(savedTarget, savedFace, savedLevel);
    renderer.xr.enabled = xr;
  }
  if (endFace === 6) target.texture.needsPMREMUpdate = true;
}

function pmremFacesPerStep(stage, lod) {
  if (stage === 'cubemap') return 3;
  if (lod === 1) return 1; // 128x128 with 256 GGX samples is the heaviest pass
  if (lod === 2) return 2; // 64x64 with 256 GGX samples
  if (lod === 0 || lod === 3) return 3;
  return 6; // 16x16 and 8x8 integration passes
}

/**
 * @param {object} options
 * @param {object} options.viewport the canvas and the renderer
 * @param {object} options.sceneView draws the scene; setProbes() tells it who reflects what
 * @param {object} options.scene the running scene data
 * @returns {{start(): void, dispose(): void}} start() takes the first pictures
 */
export function createReflections({ viewport, sceneView, scene, quality }) {
  const detailFor = (base, level) => (level === 'medium' ? Math.min(64, base) : base);
  let level = quality ?? scene.settings?.quality ?? 'high';
  const probes = !sceneView?.setProbes ? [] : (scene.entities ?? [])
    .filter((entity) => entity?.components?.reflection)
    .slice(0, 8)
    .map((entity) => {
      const { size = [4, 3, 4], detail = 128, strength = 1 } = entity.components.reflection;
      return { key: entity.id, half: size.map((side) => side / 2), volume: size[0] * size[1] * size[2], baseDetail: detail, detail: detailFor(detail, level), strength, centre: new Vector3(), target: null, texture: null };
    })
    .sort((a, b) => a.volume - b.volume);
  const none = { start() {}, setQuality() {}, dispose() {} };
  if (probes.length === 0) return none;

  const { renderer } = viewport;
  const world = viewport.scene;
  // After Stop and a quick Play an old game must not take the view from the new one.
  const claim = {};
  sceneView.probesFor = claim;
  let maker = null;
  let offFrame = null;
  let started = false;
  let closed = false;
  let seen = NaN;
  let calm = 0; // frames left before the pictures are taken again
  let lastTakeAt = 0; // time of the last recapture
  let next = probes.length; // the probe to take again, one for each picture
  let job = null; // the picture being made, one face per frame: { probe, cube, camera, face, mipmaps }

  const find = ({ x, y, z }) => probes.find(({ centre, half }) => Math.abs(x - centre.x) <= half[0]
    && Math.abs(y - centre.y) <= half[1] && Math.abs(z - centre.z) <= half[2]) ?? null;

  /** Starts a picture of the probe. Nothing is drawn yet. */
  function begin(probe) {
    const cube = new WebGLCubeRenderTarget(probe.detail, { type: HalfFloatType });
    const camera = new CubeCamera(0.05, 1000, cube);
    camera.position.copy(probe.centre);
    return {
      probe,
      cube,
      camera,
      stage: 'scene',
      face: 0,
      mipmaps: cube.texture.mipmapsAutoUpdate,
      lod: 0,
      maxLod: 0,
      pmremFace: 0,
      sourceTarget: null,
    };
  }

  function swapSelfReflection(probe) {
    const swapped = [];
    if (probe.texture && world.environment && sceneView.pool?.entries) {
      for (const { material } of sceneView.pool.entries.values()) {
        if (material.envMap === probe.texture) {
          swapped.push([material, material.envMap, material.envMapIntensity]);
          material.envMap = world.environment;
          material.envMapIntensity = world.environmentIntensity;
        }
      }
    }
    return swapped;
  }

  function restoreSelfReflection(swapped) {
    for (const [material, envMap, intensity] of swapped) {
      material.envMap = envMap;
      material.envMapIntensity = intensity;
    }
  }

  /** The same steps as CubeCamera.update(), one face at a time; PMREM runs in steps after the sixth. */
  function drawFace(step) {
    const { probe, cube, camera, face } = step;
    // Avoid stale self-reflection feedback (e.g. returning from a dark mood) when surroundings exist.
    const swapped = swapSelfReflection(probe);
    try {
      renderCubeFaces(renderer, camera, world, cube, camera.activeMipmapLevel, face, face + 1, step.mipmaps);
    } finally {
      restoreSelfReflection(swapped);
    }
    step.face += 1;
  }

  /** Synchronous PMREM conversion for start-up and immediate quality transitions. */
  function finish({ probe, cube }) {
    cube.texture.needsPMREMUpdate = true;
    maker ??= new PMREMGenerator(renderer);
    probe.target = maker.fromCubemap(cube.texture, probe.target);
    probe.texture = probe.target.texture;
    cube.dispose();
  }

  function completeJob(done) {
    done.probe.texture = done.probe.target.texture;
    done.cube?.dispose();
    done.cube = null;
    job = null;
    lastTakeAt = performance.now();
  }

  /** One step per frame: one scene face, then PMREM cubemap and mip levels across frames. */
  function stepJob() {
    if (job.stage === 'scene') {
      drawFace(job);
      if (job.face === 6) job.stage = 'pmrem-start';
      return;
    }

    if (job.stage === 'pmrem-start') {
      const { probe, cube } = job;
      cube.texture.needsPMREMUpdate = true;
      maker ??= new PMREMGenerator(renderer);
      if (!probe.target || !maker._ggxMaterial || !maker._cubemapMaterial || !maker._integrationMaterial) {
        const done = job;
        job = null;
        finish(done);
        lastTakeAt = performance.now();
        return;
      }
      maker._setSize(probe.detail);
      const sourceTarget = maker._getSourceTarget();
      const cubemapMaterial = maker._cubemapMaterial;
      cubemapMaterial.uniforms.flipEnvMap.value = cube.texture.isRenderTargetTexture === false ? -1 : 1;
      cubemapMaterial.uniforms.envMap.value = cube.texture;
      job.stage = 'cubemap';
      job.pmremFace = 0;
      job.sourceTarget = sourceTarget;
    }

    if (job.stage === 'cubemap') {
      maker._boxMesh.material = maker._cubemapMaterial;
      const endFace = Math.min(6, job.pmremFace + pmremFacesPerStep('cubemap', 0));
      renderCubeFaces(renderer, maker._cubeCamera, maker._boxMesh, job.sourceTarget, 0, job.pmremFace, endFace);
      job.pmremFace = endFace;
      if (job.pmremFace < 6) return;

      job.cube.dispose();
      job.cube = null;
      job.stage = 'pmrem';
      job.lod = 0;
      job.pmremFace = 0;
      job.maxLod = job.probe.target.texture.mipmaps.length - 1;
      maker._ggxMaterial.uniforms.envMap.value = job.sourceTarget.texture;
      maker._integrationMaterial.uniforms.envMap.value = job.sourceTarget.texture;
      maker._integrationMaterial.uniforms.sourceLod.value = Math.log2(maker._cubeSize / INTEGRATION_SIZE);
      return;
    }

    const { lod, maxLod, probe } = job;
    const roughness = PMREMGenerator.lodToRoughness(lod, maxLod);
    let material;
    if (lod > maxLod - INTEGRATION_LEVELS) {
      material = maker._integrationMaterial;
      material.uniforms.roughness.value = roughness;
    } else {
      material = maker._ggxMaterial;
      const size = maker._cubeSize;
      const lodBias = roughness > 0 ? Math.log2(size) + 0.5 * Math.log2(6 / (GGX_SAMPLES * Math.pow(roughness, 4))) + 0.5 : 0;
      material.uniforms.roughness.value = roughness;
      material.uniforms.lodBias.value = lodBias;
    }
    maker._boxMesh.material = material;
    const endFace = Math.min(6, job.pmremFace + pmremFacesPerStep('pmrem', lod));
    renderCubeFaces(renderer, maker._cubeCamera, maker._boxMesh, probe.target, lod, job.pmremFace, endFace);
    job.pmremFace = endFace;
    if (job.pmremFace < 6) return;

    job.pmremFace = 0;
    job.lod += 1;
    if (job.lod > maxLod) completeJob(job);
  }

  /** Gives up a picture in progress (quality change, dispose, a fresh full set): the old pictures stay. */
  function cancelJob() {
    if (!job) return;
    job.cube?.dispose();
    job = null;
  }

  /** The whole picture at once, for the start and for a quality change. */
  function takeNow(probe) {
    const step = begin(probe);
    for (let face = 0; face < 6; face++) drawFace(step);
    finish(step);
  }

  /** One number for what a picture would show differently after a mood or a late file. */
  function state() {
    let sum = 0;
    const add = (value) => { sum = (sum * 31 + (value || 0)) % 1000003; };
    const colour = (value) => add(value?.isColor ? value.getHex() : value?.id);
    add(sceneView.loading);
    add(sceneView.pool?.waiting);
    add(sceneView.looks); // counts the objects a mood has changed
    add(world.environment?.id);
    add(world.environmentIntensity * 1000);
    add(world.environmentRotation.y * 1000);
    colour(world.background);
    colour(world.fog?.color);
    add((world.fog?.density ?? world.fog?.far) * 1000);
    const light = (one) => {
      add(one.intensity * 1000);
      colour(one.color);
      colour(one.groundColor);
    };
    for (const one of world.children) if (one.isLight) light(one);
    for (const record of sceneView.lights ?? []) {
      light(record.light);
      const at = record.group.matrixWorld.elements;
      add((record.shown ?? record.group.visible) ? at[12] * 101 + at[13] * 103 + at[14] * 107 : -1);
    }
    return sum;
  }

  function frame() {
    if (level === 'low') return;
    if (job) {
      stepJob();
      viewport.requestRender?.();
      return;
    }
    const now = state();
    if (now !== seen) {
      seen = now;
      calm = SETTLE;
    } else if (calm > 0) {
      calm -= 1;
      if (calm > 0) return;
      if (performance.now() - lastTakeAt < REST_MS) calm = 1;
      else {
        next = 0;
        lastTakeAt = performance.now();
      }
    } else if (next < probes.length) {
      job = begin(probes[next++]);
      lastTakeAt = performance.now();
      viewport.requestRender?.();
    }
  }

  // The pictures were drawn by the graphics card and are empty after it was lost.
  const restore = () => { seen = NaN; };

  function captureAll() {
    cancelJob();
    world.updateMatrixWorld(); // the objects stand where they will be drawn
    for (const probe of probes) {
      const object = sceneView.objectForEntity(probe.key);
      if (object) probe.centre.setFromMatrixPosition(object.matrixWorld);
      takeNow(probe);
    }
    sceneView.setProbes(find);
    seen = state();
    lastTakeAt = performance.now();
  }

  return {
    start() {
      if (closed || sceneView.probesFor !== claim || sceneView.disposed) return;
      started = true;
      if (level !== 'low') captureAll();
      offFrame = viewport.addFrameCallback?.(frame);
      renderer.domElement?.addEventListener('webglcontextrestored', restore);
      viewport.requestRender?.();
    },
    setQuality(nextQuality) {
      const nextLevel = nextQuality === 'medium' || nextQuality === 'low' ? nextQuality : 'high';
      if (nextLevel === level) return;
      const wasLow = level === 'low';
      level = nextLevel;
      if (!started || closed || sceneView.probesFor !== claim || sceneView.disposed) return;
      cancelJob();
      if (level === 'low') {
        if (sceneView.findProbe === find) sceneView.setProbes(null);
        viewport.requestRender?.();
        return;
      }
      for (const probe of probes) probe.detail = detailFor(probe.baseDetail, level);
      if (wasLow && !probes.every((p) => p.texture)) {
        captureAll(); // the game started on Low, so there are no pictures yet
        next = probes.length;
        calm = 0;
      } else if (wasLow) {
        sceneView.setProbes(find);
        next = 0;
        seen = state();
        calm = 0;
      } else {
        next = 0;
        calm = 0;
      }
      viewport.requestRender?.();
    },
    dispose() {
      if (closed) return;
      closed = true;
      offFrame?.();
      cancelJob();
      renderer.domElement?.removeEventListener('webglcontextrestored', restore);
      if (sceneView.findProbe === find && !sceneView.disposed) sceneView.setProbes(null);
      for (const probe of probes) probe.target?.dispose();
      maker?.dispose();
    },
  };
}
