// The "pleria" look part (docs/design/pleria.md): mosaic tiles over the rendered picture.
// Zero cost when settings.look.pleria is null/omitted (no targets, no shaders, no extra passes).
// Composes with an active part-picture upstream pipeline when both are enabled, and respects quality tiers.

import { createPleria, normalizePleriaQuality } from './pleria.js';

function isPleriaEnabled(look) {
  return Boolean(look?.pleria && typeof look.pleria === 'object' && !Array.isArray(look.pleria));
}

/**
 * @param {object} options what runtime/look/load.js gives a part
 * @param {object} options.viewport the canvas and the renderer
 * @param {object} options.scene the running scene data (settings.look)
 * @param {string} [options.quality] resolved 'high', 'medium' or 'low'
 * @param {(message: string) => void} [options.warn]
 */
export function start({ viewport, scene, warn, quality }) {
  const initialLook = scene?.settings?.look ?? {};
  if (!isPleriaEnabled(initialLook)) {
    return {
      set({ look } = {}) {
        return !isPleriaEnabled(look);
      },
      setQuality() {},
      setUpstream() {},
      dispose() {},
    };
  }

  let pleria = null;
  try {
    const upstream = viewport?.pipeline?.renderToTarget ? viewport.pipeline : null;
    const level = normalizePleriaQuality(quality ?? scene?.settings?.quality);
    pleria = createPleria({
      renderer: viewport?.renderer,
      settings: initialLook.pleria,
      upstream,
      quality: level,
    });
  } catch (error) {
    warn?.(`Pleria could not be made, so the picture is drawn without it. ${error?.message ?? ''}`.trim());
    return {
      set() { return true; },
      setQuality() {},
      setUpstream() {},
      dispose() {},
    };
  }

  return {
    pipeline: pleria.pipeline,
    set({ look } = {}) {
      if (!isPleriaEnabled(look)) return false;
      pleria.set(look.pleria);
      return true;
    },
    setQuality(nextQuality) {
      pleria.setQuality(nextQuality);
    },
    setUpstream(nextUpstream) {
      pleria.setUpstream(nextUpstream);
    },
    dispose() {
      pleria.dispose();
    },
  };
}
