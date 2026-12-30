// The "picture" part: the looks that draw the picture themselves.
// - the retro look (runtime/look/retro.js, docs/design/look-1.1.md 2.2)
// - the look settings (runtime/look/pipeline.js, docs/design/1.1b-render.md 4): exposure, tone,
//   grading, bloom, contact shadows, vignette, smoothing.
// Without either the plain picture stays. One part draws, so the two cannot fight over the pipeline.
// With both on, the world is drawn once at the retro size, the effects run on it, and the retro
// dither comes last.
import { createRetro, retroSize, swapLookup } from './retro.js';
import { createLookPipeline } from './pipeline.js';
import { hasLookEffects } from './effects.js';

/** The concrete quality. 'auto' falls back to high when the caller did not resolve it. */
function normalizeLevel(value) {
  return value === 'medium' || value === 'low' ? value : 'high';
}

function qualityOf(scene) {
  return normalizeLevel(scene?.settings?.quality);
}

/** The effects, then the retro dither, as one pipeline (runtime/look/frame.js). */
function both(effects, retro) {
  return {
    setSize(width, height, ratio) {
      // The retro look counts in CSS pixels, so the effects get the small size at ratio 1.
      const size = retroSize(width, height, retro.lines);
      effects.setSize(size.width, size.height, 1);
      retro.pipeline.setSize(width, height, ratio);
    },
    restore() {
      effects.restore();
      retro.pipeline.restore();
    },
    render(view) {
      const size = retroSize(view.width, view.height, retro.lines);
      retro.withSharp(view, (needsDepth) => {
        if (needsDepth) effects.keepDepth();
        effects.render({ ...view, width: size.width, height: size.height, pixelRatio: 1 });
        retro.crushCopy(effects.finalTexture(), view.renderer, view.width, view.height);
        return needsDepth ? effects.depthTexture() : null;
      });
    },
  };
}

/**
 * @param {object} options what runtime/look/load.js gives a part
 * @param {object} options.viewport the canvas and the renderer
 * @param {object} options.scene the running scene data (settings.look)
 * @param {object} [options.sceneView] the world objects; it shows the swapped colours
 * @param {string} [options.quality] resolved 'high', 'medium' or 'low'
 * @param {boolean} [options.retroLook] player switch for the retro look (default true)
 * @param {(message: string) => void} [options.warn]
 */
export function start({ viewport, scene, sceneView, warn, quality, retroLook = true }) {
  let currentLook = scene?.settings?.look ?? {};
  let currentQuality = quality ? normalizeLevel(quality) : qualityOf(scene);
  let retroEnabled = retroLook !== false;
  const { renderer } = viewport;
  const failed = (what, error) => warn?.(`${what} could not be made, so the picture is drawn without ${what === 'The retro look' ? 'it' : 'them'}. ${error?.message ?? ''}`.trim());

  const makeEffects = (look, level, withRetro) => createLookPipeline({
    renderer, settings: look, pixelRatio: renderer?.getPixelRatio?.() ?? 1, quality: level, warn, retro: withRetro,
  });

  let retro = null;
  if (retroEnabled && currentLook.retro) {
    try {
      retro = createRetro({ renderer, settings: currentLook.retro });
    } catch (error) {
      failed('The retro look', error);
    }
  }
  let effects = null;
  if (hasLookEffects(currentLook)) {
    try {
      effects = makeEffects(currentLook, currentQuality, Boolean(retro));
    } catch (error) {
      failed('The look settings', error);
    }
  }

  let swap = null;
  let swaps = null; // what swap is made from
  /** The colours are swapped where the renderer writes them, so batches and merges get them too. */
  function swapColours(next = {}) {
    // The same again would colour every object anew, and a mood asks in each frame of its change.
    if (next === swaps || JSON.stringify(next) === JSON.stringify(swaps)) return;
    swaps = next;
    const lookup = swapLookup(next);
    swap = lookup.size > 0 ? lookup : null;
    sceneView?.setColorSwap?.(swap);
  }
  if (retro) swapColours(currentLook.retro.swaps);

  const renderPipelineToTarget = (active, view, target) => {
    const { renderer: drawing, scene: worldScene, camera } = view;
    if (!active) {
      const prev = drawing.getRenderTarget();
      try {
        drawing.setRenderTarget(target);
        drawing.render(worldScene, camera);
      } finally {
        drawing.setRenderTarget(prev);
      }
      return;
    }
    const origSet = drawing.setRenderTarget;
    const origGet = drawing.getRenderTarget;
    const prevTarget = origGet.call(drawing);
    drawing.setRenderTarget = function (next, ...rest) {
      return origSet.call(this, next === null ? target : next, ...rest);
    };
    drawing.getRenderTarget = function () {
      const cur = origGet.call(this);
      return cur === target ? null : cur;
    };
    try {
      active.render(view);
    } finally {
      drawing.setRenderTarget = origSet;
      drawing.getRenderTarget = origGet;
      origSet.call(drawing, prevTarget);
    }
  };

  const attachRenderToTarget = (nextPipeline) => {
    if (!nextPipeline) return nextPipeline;
    nextPipeline.renderToTarget = (view, target) => renderPipelineToTarget(nextPipeline, view, target);
    return nextPipeline;
  };

  const pipelineFor = (fx, rt) => attachRenderToTarget(rt && fx ? both(fx, rt) : (rt?.pipeline ?? fx ?? undefined));

  /** Another look from a mood (runtime/scripting/live-part.js). False: other passes are needed, start a new part. */
  function set({ look: next = {} }) {
    const wantsRetro = retroEnabled && Boolean(next.retro);
    if (wantsRetro !== Boolean(retro) || hasLookEffects(next) !== hasLookEffects(currentLook)) return false;
    if (effects && !effects.set(next, currentQuality)) return false;
    currentLook = next;
    if (retro) {
      retro.set(next.retro);
      swapColours(next.retro.swaps);
    }
    return true;
  }

  function applyPipeline(nextPipeline) {
    part.pipeline = nextPipeline;
    if (nextPipeline) nextPipeline.failed ??= (error) => failed('The look', error);
    viewport.setPipeline?.(nextPipeline ?? null);
    viewport.requestRender?.();
  }

  const part = {
    set,
    setQuality(nextQuality) {
      const level = normalizeLevel(nextQuality);
      if (level === currentQuality) return;
      currentQuality = level;
      if (!effects || effects.set(currentLook, level)) return;
      // Build the new passes first so the canvas never flashes the plain picture.
      let nextEffects;
      try {
        nextEffects = makeEffects(currentLook, level, Boolean(retro));
      } catch (error) {
        failed('The look settings', error);
        return;
      }
      const oldEffects = effects;
      effects = nextEffects;
      applyPipeline(pipelineFor(nextEffects, retro));
      oldEffects.dispose();
    },
    setRetroLook(on) {
      const wanted = on !== false;
      if (wanted === retroEnabled) return;
      retroEnabled = wanted;
      const wantsRetro = retroEnabled && Boolean(currentLook.retro);
      if (wantsRetro === Boolean(retro)) return;

      let nextRetro = null;
      if (wantsRetro) {
        try {
          nextRetro = createRetro({ renderer, settings: currentLook.retro });
        } catch (error) {
          failed('The retro look', error);
          return;
        }
      }
      let nextEffects = null;
      if (hasLookEffects(currentLook)) {
        try {
          nextEffects = makeEffects(currentLook, currentQuality, Boolean(nextRetro));
        } catch (error) {
          nextRetro?.dispose();
          failed('The look settings', error);
          return;
        }
      }
      const oldRetro = retro;
      const oldEffects = effects;
      retro = nextRetro;
      effects = nextEffects;
      swapColours(nextRetro ? currentLook.retro.swaps : {});
      applyPipeline(pipelineFor(nextEffects, nextRetro));
      oldRetro?.dispose();
      oldEffects?.dispose();
    },
    pipeline: pipelineFor(effects, retro),
    renderToTarget(view, target) {
      renderPipelineToTarget(part.pipeline, view, target);
    },
    dispose() {
      // Put back only what this part set: another part may have set a newer swap since.
      if (swap !== null && sceneView?.colorSwap === swap) sceneView.setColorSwap(null);
      retro?.dispose();
      effects?.dispose();
    },
  };
  return part;
}
