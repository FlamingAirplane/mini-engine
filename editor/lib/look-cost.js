// Measuring the cost of each look effect on this computer (design/look-1.1.md 2.8).
// Times every effect on and off, waits for the graphics card with a one-pixel readback before
// the clock stops, so the numbers are honest, and draws the editor view again afterwards.
// It never touches the scene: the look values go straight into a private pipeline, so there is
// no undo step and nothing is added to an export.

import { createLookPipeline } from '../../runtime/look/pipeline.js';

const SAMPLES = 5;
// Below this many milliseconds an effect cannot be told apart from noise on this computer.
const MIN_MEASURABLE_MS = 0.5;

/** One row per effect, with a clearly non-default value so its pass has real work to do. */
const EFFECTS = [
  ['exposure', 2], ['tone', 'film'], ['brightness', 0.5], ['contrast', 0.5],
  ['saturation', 1.5], ['warmth', 0.5], ['bloom', 1], ['contact', 0.5],
  ['vignette', 0.5], ['edges', 'smooth'],
];

/** Whether this quality never draws the effect (runtime/look/pipeline.js, plan()). */
function skippedAt(name, quality) {
  if (name === 'contact') return quality !== 'high'; // only High draws contact shadows
  return name === 'bloom' && quality === 'low'; // Low has no glow
}

/** Reads one pixel so the graphics card has finished before the clock stops. */
function readOnePixel(renderer) {
  const gl = renderer.getContext();
  gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
}

/**
 * Times each look effect on and off on this computer. The scene data is never read or changed.
 * @param {object} options
 * @param {object} options.viewport the editor's canvas and renderer
 * @param {string} [options.quality] already-resolved quality ('high'|'medium'|'low');
 *   editor passes resolveQuality(settings.quality), matching what the preview draws
 * @param {(message: string) => void} [options.warn]
 * @returns {{ costs: { [name: string]: string }, width: number, height: number, pixelRatio: number }}
 *   costs: "about N ms on this computer", "too small to measure" or "off at this quality" per
 *   effect; width and height are the CSS pixels the measurement used (the pipeline multiplies
 *   by pixelRatio itself).
 */
export function measureLookCost({ viewport, quality = 'high', warn } = {}) {
  const renderer = viewport.renderer;
  const ratio = renderer.getPixelRatio();
  // CSS pixels: the pipeline's setSize() multiplies by the ratio, so passing the buffer size
  // (already screen pixels) would time ratio times too many pixels.
  const width = Math.max(1, Math.round(renderer.domElement.width / ratio));
  const height = Math.max(1, Math.round(renderer.domElement.height / ratio));
  const q = quality === 'medium' || quality === 'low' ? quality : 'high';

  const time = (look) => {
    const pipe = createLookPipeline({ renderer, settings: look, width, height, pixelRatio: ratio, quality: q, warn });
    let best = Infinity;
    for (let i = 0; i < SAMPLES; i += 1) {
      const start = performance.now();
      pipe.render({ renderer, scene: viewport.scene, camera: viewport.camera, width, height, pixelRatio: ratio });
      readOnePixel(renderer);
      best = Math.min(best, performance.now() - start);
    }
    pipe.dispose();
    return best;
  };

  const costs = {};
  const baseline = time({}); // every effect off
  for (const [name, on] of EFFECTS) {
    if (skippedAt(name, q)) { costs[name] = 'off at this quality'; continue; }
    // "auto" edges may already smooth, so the smoothing is measured against edges off.
    const base = name === 'edges' ? time({ edges: 'off' }) : baseline;
    const delta = time({ [name]: on }) - base;
    costs[name] = delta >= MIN_MEASURABLE_MS ? `about ${Math.round(delta)} ms on this computer` : 'too small to measure';
  }
  viewport.requestRender?.(); // the last test picture does not stay on screen
  return { costs, width, height, pixelRatio: ratio };
}
