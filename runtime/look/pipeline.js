// The look-settings picture (release 1.1b, docs/design/1.1b-render.md 4.1): the world is drawn
// once into a picture, then only the passes that are on are drawn, then one last pass does
// grading and vignette, then edge smoothing if it is FXAA. A look never draws the world twice.
//
// The world picture is drawn exactly as three.js draws the canvas (tone curve, sky, fog, screen
// colours), so that a look with every value neutral shows the plain picture (4.2).
//
// A pipeline, as runtime/look/frame.js describes it. It reads settings.look (Core's names) and
// settings.quality; it never reads the scene data itself.

import {
  Color, DepthTexture, HalfFloatType, Vector2, WebGLRenderTarget,
} from '../../vendor/three/three.module.js';
import {
  ADDITIVE, BLOOM_BRIGHT, BLOOM_DOWN, BLOOM_UP, CONTACT, CONTACT_BLUR, FXAA, GRADING, TONE_MAPPING,
  bloomHeights, bloomScale, edgeChoice, fullScreen, lookSettings,
} from './effects.js';

const MAX_SAMPLES = 4;

function canHalfFloat(renderer) {
  try {
    return renderer.capabilities?.isWebGL2 || renderer.extensions.has('EXT_color_buffer_half_float') || renderer.extensions.has('EXT_color_buffer_float');
  } catch {
    return false;
  }
}

const maxSamples = (renderer) => Math.max(0, Math.min(MAX_SAMPLES, Number(renderer?.capabilities?.maxSamples) || 0));

/**
 * The picture the world is drawn into. three.js applies the tone curve and screen colours only to
 * the canvas and to a picture marked as a headset's (`isXRRenderTarget`, WebGLPrograms), so the
 * mark is what keeps the picture equal to the canvas. tests/render/look-pipeline.browser.mjs
 * compares the two; run it after a three.js update.
 */
function worldPicture(renderer, { samples, bloom, depth }) {
  const target = new WebGLRenderTarget(1, 1, {
    depthBuffer: true,
    ...(bloom ? { type: HalfFloatType } : {}),
    ...(samples ? { samples } : {}),
    ...(depth ? { depthTexture: new DepthTexture(1, 1) } : {}),
  });
  target.isXRRenderTarget = true;
  target.texture.colorSpace = renderer.outputColorSpace ?? 'srgb';
  // Without this an 8-bit picture would be stored as sRGB and encoded twice.
  if (!bloom) target.texture.internalFormat = 'RGBA8';
  return target;
}

/** The world picture for the retro look: plain light, as the retro look draws it on its own. */
function plainPicture({ halfFloat, depth }) {
  return new WebGLRenderTarget(1, 1, {
    depthBuffer: true,
    ...(halfFloat ? { type: HalfFloatType } : {}),
    ...(depth ? { depthTexture: new DepthTexture(1, 1) } : {}),
  });
}

/**
 * The look-settings pipeline for one running game.
 * @param {object} options
 * @param {import('../../../vendor/three/three.module.js').WebGLRenderer} options.renderer
 * @param {object} [options.settings] settings.look
 * @param {number} [options.width] the canvas size in CSS pixels
 * @param {number} [options.height]
 * @param {number} [options.pixelRatio]
 * @param {string} [options.quality] 'high', 'medium' or 'low' (settings.quality, 'auto' read as high here)
 * @param {(message: string) => void} [options.warn]
 * @param {boolean} [options.retro] the retro look dithers afterwards: the last pass stays in a
 *   picture (finalTexture), all in plain light, without smoothing, and tone "none" means no curve
 */
export function createLookPipeline({ renderer, settings = {}, width = 1, height = 1, pixelRatio = 1, quality = 'high', warn, retro = false } = {}) {
  const look = lookSettings(settings);
  const halfFloat = canHalfFloat(renderer);
  let activeQuality = quality === 'medium' || quality === 'low' ? quality : 'high';
  /** The passes a look needs. */
  function plan({ bloom: strength, contact: dark, edges: wanted }, q = activeQuality) {
    const shades = dark > 0 && q === 'high';
    let smoothing = edgeChoice(wanted, { samples: maxSamples(renderer), pixelRatio, quality: q });
    // Contact shadows read the depth of the picture at every pixel; FXAA then does the smoothing.
    if (shades && smoothing === 'smooth') smoothing = 'fast';
    // Smoothed pixels would be dithered into speckles, and the retro look wants hard pixels.
    if (retro) smoothing = 'off';
    return { bloom: halfFloat ? bloomScale(strength, q) : 0, contact: shades, edges: smoothing };
  }
  const { bloom, contact, edges } = plan(look);
  if (look.bloom > 0 && bloom === 0 && activeQuality !== 'low') {
    warn?.('Bloom needs a picture with more than 8 bits, so it is off.');
  }
  const samples = edges === 'smooth' ? maxSamples(renderer) : 0;

  // three.js draws the plain picture with ACES; the retro look draws it without a curve.
  const curve = (tone) => (tone === 'neutral' ? 2 : (retro && tone === 'none' ? 0 : 1));

  let sceneTarget = null;
  let finalTarget = null;
  const glows = []; // the glow pictures, largest first: half size on High, quarter size on Medium
  let aoTarget = null;
  let aoBetween = null;
  let drawWidth = 0;
  let drawHeight = 0;
  let canvasWidth = Math.max(1, width);
  let canvasHeight = Math.max(1, height);
  let ratio = Math.max(0.1, pixelRatio);
  let disposed = false;
  let depthAsked = false; // sharp screens read the world picture's depth

  // Read by several passes: the depth picture, the camera and the scene's fog.
  const shared = {
    tDepth: { value: null },
    uSize: { value: new Vector2(1, 1) },
    uProjectionInverse: { value: new Float32Array(16) },
    uFog: { value: 0 }, uFogNear: { value: 1 }, uFogFar: { value: 2 }, uFogDensity: { value: 0 },
    uExposure: { value: 1 },
    uTone: { value: curve(look.tone) },
    uOpen: { value: 0 },
  };
  const final = fullScreen(GRADING, {
    tScene: { value: null }, tBloom: { value: null }, tContact: { value: null }, tDepth: shared.tDepth,
    uBloom: { value: 0 }, uContact: { value: contact ? 1 : 0 }, uOpen: shared.uOpen,
    uSky: { value: new Color() }, uExposure: shared.uExposure, uTone: shared.uTone,
    uBrightness: { value: look.brightness }, uContrast: { value: look.contrast },
    uSaturation: { value: look.saturation }, uWarmth: { value: look.warmth }, uVignette: { value: look.vignette },
  });
  if (retro) final.material.defines = { LINEAR: '' };
  const fxaa = edges === 'fast'
    ? fullScreen(FXAA, { tDiffuse: { value: null }, resolution: { value: new Vector2(1, 1) } })
    : null;
  const bright = bloom ? fullScreen(BLOOM_BRIGHT, {
    ...shared, tScene: { value: null }, uFrom: { value: look.bloomFrom }, uFogColor: { value: new Color() }, uOffset: { value: new Vector2() },
  }) : null;
  const brightDefines = (foggy) => ({
    ...(foggy ? { FOGGY: '' } : {}), ...(retro ? { LINEAR: '' } : {}), ...(bloom === 4 ? { QUARTER: '' } : {}),
  });
  if (bright) bright.material.defines = brightDefines(false);
  const glowPass = (shader, blending) => (bloom
    ? fullScreen(shader, { tPicture: { value: null }, uStep: { value: new Vector2() } }, blending) : null);
  const shrink = glowPass(BLOOM_DOWN);
  const enlarge = glowPass(BLOOM_UP, ADDITIVE);
  const contactPass = contact ? fullScreen(CONTACT, {
    ...shared, uProjection: { value: new Float32Array(16) },
    uRadius: { value: look.contactSize }, uStrength: { value: look.contact },
  }) : null;

  const contactBlur = (x, y) => (contact ? fullScreen(CONTACT_BLUR, {
    ...shared, tPicture: { value: null }, uStep: { value: new Vector2(x, y) }, uRadius: { value: look.contactSize },
  }) : null);
  const contactX = contactBlur(1, 0);
  const contactY = contactBlur(0, 1);

  // The order of the drawings, named so a test can read it. How many glow pictures there are
  // depends on the size of the picture, so the list changes with it.
  const passes = [];
  function listPasses() {
    passes.length = 0;
    passes.push('world');
    if (contactPass) passes.push('contact', 'contact-blur-x', 'contact-blur-y');
    if (bright) passes.push('bloom-bright');
    for (let i = 1; i < glows.length; i++) passes.push(`bloom-down-${i}`);
    for (let i = glows.length - 2; i >= 0; i--) passes.push(`bloom-up-${i}`);
    passes.push('final');
    if (fxaa) passes.push('fxaa');
  }
  final.scene.name = 'final';
  if (fxaa) fxaa.scene.name = 'fxaa';
  if (contactPass) contactPass.scene.name = 'contact';
  if (contactX) contactX.scene.name = 'contact-blur-x';
  if (contactY) contactY.scene.name = 'contact-blur-y';
  if (bright) bright.scene.name = 'bloom-bright';

  // The sky and fog colours as they were, while the world is drawn with changed ones.
  const sky = new Color();
  const fogColor = new Color();
  const clearColor = new Color();
  const noColor = new Color(0x000000);
  const plain = { depthBuffer: false };

  function freeTargets() {
    sceneTarget?.dispose();
    finalTarget?.dispose();
    for (const glow of glows.splice(0)) glow.dispose();
    aoTarget?.dispose();
    aoBetween?.dispose();
  }

  /** New empty pictures, wired to their passes; also after a lost graphics context. */
  function makeTargets() {
    freeTargets();
    const depth = Boolean(depthAsked || contactPass || bright);
    sceneTarget = retro ? plainPicture({ halfFloat, depth }) : worldPicture(renderer, { samples, bloom, depth });
    // Plain light needs more than 8 bits, or dark scenes lose their shapes.
    finalTarget = (fxaa || retro)
      ? new WebGLRenderTarget(1, 1, retro && halfFloat ? { ...plain, type: HalfFloatType } : plain) : null;
    aoTarget = contactPass ? new WebGLRenderTarget(1, 1, plain) : null;
    aoBetween = contactPass ? new WebGLRenderTarget(1, 1, plain) : null;

    shared.tDepth.value = sceneTarget.depthTexture ?? null;
    final.uniforms.tScene.value = sceneTarget.texture;
    final.uniforms.tContact.value = aoTarget?.texture ?? null;
    if (fxaa) fxaa.uniforms.tDiffuse.value = finalTarget.texture;
    if (bright) bright.uniforms.tScene.value = sceneTarget.texture;
    if (contactX) contactX.uniforms.tPicture.value = aoTarget.texture;
    if (contactY) contactY.uniforms.tPicture.value = aoBetween.texture;
    drawWidth = 0;
    drawHeight = 0;
    setSize(canvasWidth, canvasHeight, ratio);
  }

  /** The glow pictures for this size; their number grows with the height of the picture. */
  function sizeGlows(width, height) {
    if (!bloom) return;
    const topWidth = Math.max(1, Math.floor(width / bloom));
    const topHeight = Math.max(1, Math.floor(height / bloom));
    const heights = bloomHeights(topHeight);
    while (glows.length > heights.length) glows.pop().dispose();
    while (glows.length < heights.length) glows.push(new WebGLRenderTarget(1, 1, { ...plain, type: HalfFloatType }));
    heights.forEach((each, i) => {
      glows[i].setSize(Math.max(1, Math.round((topWidth * each) / topHeight)), each);
    });
    final.uniforms.tBloom.value = glows[0].texture;
    // Every size adds the whole light once more, so share the strength among them.
    final.uniforms.uBloom.value = look.bloom / glows.length;
  }

  function setSize(nextWidth, nextHeight, nextRatio = ratio) {
    if (disposed) return;
    canvasWidth = Math.max(1, nextWidth);
    canvasHeight = Math.max(1, nextHeight);
    ratio = Math.max(0.1, nextRatio);
    const width = Math.max(1, Math.round(canvasWidth * ratio));
    const height = Math.max(1, Math.round(canvasHeight * ratio));
    if (width === drawWidth && height === drawHeight) return;
    drawWidth = width;
    drawHeight = height;
    sceneTarget.setSize(width, height);
    finalTarget?.setSize(width, height);
    sizeGlows(width, height);
    listPasses();
    const contactWidth = Math.max(1, Math.floor(width / 2));
    const contactHeight = Math.max(1, Math.floor(height / 2));
    aoTarget?.setSize(contactWidth, contactHeight);
    aoBetween?.setSize(contactWidth, contactHeight);
    contactX?.uniforms.uStep.value.set(1 / contactWidth, 0);
    contactY?.uniforms.uStep.value.set(0, 1 / contactHeight);
    shared.uSize.value.set(width, height);
    bright?.uniforms.uOffset.value.set((bloom || 1) / 4 / width, (bloom || 1) / 4 / height);
    fxaa?.uniforms.resolution.value.set(1 / width, 1 / height);
  }

  /** The camera and the fog, for the passes that work out where a pixel is. */
  function readView(camera, fog) {
    if (camera?.projectionMatrixInverse) shared.uProjectionInverse.value = camera.projectionMatrixInverse;
    if (contactPass && camera?.projectionMatrix) contactPass.uniforms.uProjection.value = camera.projectionMatrix;
    shared.uFog.value = fog ? (fog.isFogExp2 ? 2 : 1) : 0;
    // The bloom shader is built without the fog work for a scene without fog: it costs even unused.
    if (bright && Boolean(fog) !== ('FOGGY' in bright.material.defines)) {
      bright.material.defines = brightDefines(Boolean(fog));
      bright.material.needsUpdate = true;
    }
    if (!fog) return;
    shared.uFogNear.value = fog.near ?? 1;
    shared.uFogFar.value = fog.far ?? 2;
    shared.uFogDensity.value = fog.density ?? 0;
    bright?.uniforms.uFogColor.value.copy(fog.color);
  }

  /**
   * The world into its picture. Exposure is three.js's own for lit surfaces; the sky and the fog
   * are not tone mapped, so they get it on their colour (for the retro look the last pass gives it
   * to everything). With bloom the sky is left out (the
   * picture keeps how much of each pixel is covered) and put back by the last pass.
   */
  function drawWorld(drawing, scene, camera) {
    const { background, fog } = scene;
    let clearAlpha = null;
    let fogChanged = false;
    const noDepth = []; // materials whose depth writing was turned off, and is put back below
    try {
      if (look.exposure !== 1 && !retro) {
        if (background?.isColor) scene.background = sky.copy(background).multiplyScalar(look.exposure);
        if (fog?.color) {
          fogColor.copy(fog.color);
          fog.color.multiplyScalar(look.exposure);
          fogChanged = true;
        }
      }
      shared.uOpen.value = bright && scene.background?.isColor ? 1 : 0;
      if (shared.uOpen.value) {
        final.uniforms.uSky.value.copy(scene.background);
        scene.background = null;
        drawing.getClearColor(clearColor);
        clearAlpha = drawing.getClearAlpha();
        drawing.setClearColor(noColor, 0);
      }
      readView(camera, fog);
      // Contact shadows read this picture's depth. Glass drawn into it would hide the floor and the
      // walls behind it, and the shadow there would be lost. So see-through materials colour the
      // picture but leave its depth to the solid surfaces; put back below.
      if (contactPass) {
        scene.traverse?.((object) => {
          const { material } = object;
          if (!object.isMesh || !material) return;
          for (const one of Array.isArray(material) ? material : [material]) {
            if (one.transparent && one.depthWrite) {
              one.depthWrite = false;
              noDepth.push(one);
            }
          }
        });
      }
      drawing.setRenderTarget(sceneTarget);
      drawing.render(scene, camera);
    } finally {
      for (const material of noDepth) material.depthWrite = true;
      if (clearAlpha !== null) drawing.setClearColor(clearColor, clearAlpha);
      if (fogChanged) fog.color.copy(fogColor);
      if (scene.background !== background) scene.background = background;
    }
  }

  function glow(drawing, pass, name, from, to) {
    pass.uniforms.tPicture.value = from.texture;
    pass.uniforms.uStep.value.set(1 / from.width, 1 / from.height);
    pass.scene.name = name;
    pass.render(drawing, to);
  }

  makeTargets();

  return {
    passes,
    look,
    /** The picture sizes, for tests and the status bar. */
    sizes() {
      return {
        scene: [drawWidth, drawHeight],
        bloom: glows.length ? [glows[0].width, glows[0].height] : null,
        contact: aoTarget ? [aoTarget.width, aoTarget.height] : null,
      };
    },
    setSize,
    /** Other values in the same passes, for a mood or quality change. False when other passes are needed. */
    set(next, nextQuality = activeQuality) {
      const wanted = lookSettings(next);
      const q = nextQuality === 'medium' || nextQuality === 'low' ? nextQuality : 'high';
      const passesOf = plan(wanted, q);
      if (disposed || passesOf.bloom !== bloom || passesOf.contact !== contact || passesOf.edges !== edges) return false;
      activeQuality = q;
      Object.assign(look, wanted);
      shared.uTone.value = curve(look.tone);
      for (const [uniform, key] of [['uBrightness', 'brightness'], ['uContrast', 'contrast'], ['uSaturation', 'saturation'], ['uWarmth', 'warmth'], ['uVignette', 'vignette']]) {
        final.uniforms[uniform].value = look[key];
      }
      if (glows.length > 0) final.uniforms.uBloom.value = look.bloom / glows.length;
      if (bright) bright.uniforms.uFrom.value = look.bloomFrom;
      if (contactPass) {
        contactPass.uniforms.uStrength.value = look.contact;
        for (const pass of [contactPass, contactX, contactY]) pass.uniforms.uRadius.value = look.contactSize;
      }
      return true;
    },
    /** The last pass in plain light, for the retro look to dither. Null without the retro look. */
    finalTexture() { return retro ? finalTarget?.texture ?? null : null; },
    /** Keep the world picture's depth from now on, also for a look that does not read it. */
    keepDepth() {
      if (depthAsked || disposed) return;
      depthAsked = true;
      if (!sceneTarget.depthTexture) makeTargets();
    },
    depthTexture() { return sceneTarget?.depthTexture ?? null; },
    /** The graphics context was lost and is back: the pictures are new and empty. */
    restore() {
      if (!disposed) makeTargets();
    },
    render({ renderer: drawing = renderer, scene, camera, width: w = canvasWidth, height: h = canvasHeight, pixelRatio = ratio }) {
      if (disposed) return;
      setSize(w, h, pixelRatio);
      const { toneMapping, autoClear } = drawing;
      const exposure = drawing.toneMappingExposure ?? 1;
      const target = drawing.getRenderTarget();
      try {
        drawing.toneMapping = TONE_MAPPING[look.tone === 'neutral' ? 'neutral' : (shared.uTone.value ? 'film' : 'off')];
        drawing.toneMappingExposure = exposure * look.exposure;
        // Without a curve the renderer's own brightness does not count, as in the retro look.
        shared.uExposure.value = (shared.uTone.value ? exposure : 1) * look.exposure;
        drawWorld(drawing, scene, camera);
        if (contactPass) {
          contactPass.render(drawing, aoTarget);
          contactX.render(drawing, aoBetween);
          contactY.render(drawing, aoTarget);
        }
        if (bright) {
          bright.render(drawing, glows[0]);
          for (let i = 1; i < glows.length; i++) glow(drawing, shrink, `bloom-down-${i}`, glows[i - 1], glows[i]);
          // The enlarged picture is added to what is there, so nothing may be cleared.
          drawing.autoClear = false;
          for (let i = glows.length - 2; i >= 0; i--) glow(drawing, enlarge, `bloom-up-${i}`, glows[i + 1], glows[i]);
          drawing.autoClear = autoClear;
        }
        final.render(drawing, finalTarget);
        fxaa?.render(drawing, null);
      } finally {
        drawing.autoClear = autoClear;
        drawing.toneMapping = toneMapping;
        drawing.toneMappingExposure = exposure;
        drawing.setRenderTarget(target);
      }
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      freeTargets();
      final.dispose();
      fxaa?.dispose();
      bright?.dispose();
      shrink?.dispose();
      enlarge?.dispose();
      contactPass?.dispose();
      contactX?.dispose();
      contactY?.dispose();
    },
  };
}
