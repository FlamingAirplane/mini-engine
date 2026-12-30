// Tilt-Spin Slice 1: editor state, live preview, and Bake-to-Sprite-Sheet (max 2048x2048).
// Delegates pixel math and baking to runtime/look/tilt-spin.js when available, and builds
// undoable scene commands for the baked texture asset + components.screen.sheet.

import { el, hasDom } from './dom.js';
import { freeId } from './files.js';

export const TILT_SPIN_MAX_SHEET_SIZE = 2048;

export const TILT_SPIN_DEFAULTS = Object.freeze({
  squash: 0.35,
  tiltDirection: 0,
  centreX: 0.5,
  centreY: 0.5,
  frameCount: 16,
  spinSpeed: 1,
  sampling: 'crisp',
});

export const TILT_SPIN_SAMPLING_CHOICES = Object.freeze([
  ['crisp', 'Crisp (sharp pixels)'],
  ['smooth', 'Smooth (soft edges)'],
]);

/** Clamps and normalizes Tilt-Spin UI settings. */
export function normalizeTiltSpinSettings(raw = {}) {
  const clamp = (v, lo, hi, def) => {
    const n = Number(v);
    return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : def;
  };
  return {
    squash: clamp(raw.squash, 0, 0.95, TILT_SPIN_DEFAULTS.squash),
    tiltDirection: clamp(raw.tiltDirection, 0, 360, TILT_SPIN_DEFAULTS.tiltDirection),
    centreX: clamp(raw.centreX, 0, 1, TILT_SPIN_DEFAULTS.centreX),
    centreY: clamp(raw.centreY, 0, 1, TILT_SPIN_DEFAULTS.centreY),
    frameCount: Math.round(clamp(raw.frameCount, 4, 64, TILT_SPIN_DEFAULTS.frameCount)),
    spinSpeed: clamp(raw.spinSpeed, 0.1, 5, TILT_SPIN_DEFAULTS.spinSpeed),
    sampling: raw.sampling === 'smooth' ? 'smooth' : 'crisp',
  };
}

/** Converts spinSpeed (turns/sec) and frameCount into a screen playback rate (1..30 fps). */
export function tiltSpinRate(settings) {
  const s = normalizeTiltSpinSettings(settings);
  return Math.min(30, Math.max(1, Math.round(s.spinSpeed * s.frameCount)));
}

/**
 * Computes a grid layout (cols, rows, frameWidth, frameHeight, sheetWidth, sheetHeight)
 * that fits all frames inside maxSheetSize x maxSheetSize.
 */
export function fallbackSheetLayout({ frameWidth, frameHeight, frames, maxSheetSize = TILT_SPIN_MAX_SHEET_SIZE }) {
  const fw = Math.max(1, Math.round(frameWidth));
  const fh = Math.max(1, Math.round(frameHeight));
  const count = Math.max(1, Math.round(frames));
  let bestCols = Math.ceil(Math.sqrt(count));
  let bestRows = Math.ceil(count / bestCols);
  let bestScale = 0;
  let bestSpan = Infinity;
  for (let cols = 1; cols <= count; cols += 1) {
    const rows = Math.ceil(count / cols);
    const scale = Math.min(1, maxSheetSize / (cols * fw), maxSheetSize / (rows * fh));
    const span = Math.max(cols * fw, rows * fh);
    if (scale > bestScale + 1e-9 || (Math.abs(scale - bestScale) <= 1e-9 && span < bestSpan)) {
      bestScale = scale;
      bestCols = cols;
      bestRows = rows;
      bestSpan = span;
    }
  }
  const outW = Math.max(1, Math.floor(fw * bestScale));
  const outH = Math.max(1, Math.floor(fh * bestScale));
  return {
    cols: bestCols,
    rows: bestRows,
    frames: count,
    frameWidth: outW,
    frameHeight: outH,
    sheetWidth: bestCols * outW,
    sheetHeight: bestRows * outH,
  };
}

/** Maps Details controls to the shared runtime/look/tilt-spin.js parameter shape. */
export function toTiltSpinRenderParams(settings, { srcWidth, srcHeight, dstWidth, dstHeight, spin = 0 } = {}) {
  const s = normalizeTiltSpinSettings(settings);
  const scaleY = Math.max(0.05, 1 - s.squash);
  const tiltRad = Math.acos(scaleY);
  const tiltDeg = (tiltRad * 180) / Math.PI;
  return {
    srcWidth,
    srcHeight,
    dstWidth,
    dstHeight,
    squash: scaleY,
    tiltDirection: s.tiltDirection,
    centre: [s.centreX, s.centreY],
    tilt: tiltDeg,
    roll: s.tiltDirection,
    spin,
    sampling: s.sampling,
    fit: 'contain',
  };
}

/**
 * Loads the shared runtime/look/tilt-spin.js module dynamically so the editor works
 * seamlessly with Engine Graphics's helper once present.
 */
export async function loadTiltSpinRuntime() {
  return import('../../runtime/look/tilt-spin.js');
}

/**
 * Builds the undoable scene commands to store a baked sprite-sheet PNG data URI as a new
 * texture asset and wire it onto the entity's screen component.
 */
export function bakeTiltSpinCommands({ scene, entity, sourceAssetId, dataUri, cols, rows, frames, settings }) {
  const s = normalizeTiltSpinSettings(settings);
  const textures = scene.assets?.textures ?? {};
  const takenIds = (id) => Object.hasOwn(textures, id);
  const baseName = textures[sourceAssetId]?.name || sourceAssetId || 'screen';
  const assetId = freeId(`${sourceAssetId || 'screen'}-tilt-spin`, takenIds);
  const existingNames = new Set(Object.values(textures).map((t) => t.name));
  let assetName = `${baseName} (tilt-spin)`;
  for (let i = 2; existingNames.has(assetName); i += 1) assetName = `${baseName} (tilt-spin ${i})`;

  const nextScreen = {
    ...(entity.components.screen ?? {}),
    show: 'picture',
    asset: assetId,
    sheet: { cols, rows, frames },
    rate: tiltSpinRate(s),
    loop: true,
    pixelated: s.sampling === 'crisp',
  };
  delete nextScreen.effects;

  return {
    assetId,
    assetName,
    commands: [
      { type: 'asset.add', kind: 'textures', id: assetId, uri: dataUri, name: assetName },
      { type: 'entity.set', id: entity.id, path: 'components.screen', value: nextScreen },
    ],
  };
}

/** Extracts RGBA pixel data from a Three.js Texture or an HTMLImageElement / canvas. */
export function imageToRgba(image) {
  if (!image) return null;
  if (image.data instanceof Uint8ClampedArray && image.width && image.height) {
    return { data: image.data, width: image.width, height: image.height };
  }
  const width = image.naturalWidth || image.videoWidth || image.width;
  const height = image.naturalHeight || image.videoHeight || image.height;
  if (!width || !height || !hasDom()) return null;
  const canvas = el('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.drawImage(image, 0, 0, width, height);
  const imgData = ctx.getImageData(0, 0, width, height);
  return { data: imgData.data, width, height };
}

/** Encodes an RGBA Uint8ClampedArray buffer into a PNG data URI via an offscreen canvas. */
export function rgbaToPngDataUri(data, width, height) {
  const canvas = el('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  const imgData = ctx.createImageData(width, height);
  imgData.data.set(data);
  ctx.putImageData(imgData, 0, 0);
  return canvas.toDataURL('image/png');
}

/** Loads RGBA pixels for a scene texture asset via editor.loader or its URI. */
export async function loadAssetRgba(editor, assetId) {
  if (!assetId) return null;
  if (typeof editor?.loader?.loadTexture === 'function') {
    const tex = await editor.loader.loadTexture(assetId);
    const rgba = imageToRgba(tex?.image);
    if (rgba) return rgba;
  }
  const uri = editor?.scene?.assets?.textures?.[assetId]?.uri;
  if (!uri || typeof Image === 'undefined') return null;
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(imageToRgba(img));
    img.onerror = () => reject(new Error('Could not read the picture for tilt-spin.'));
    img.src = uri;
  });
}

/** Bakes a Tilt-Spin sprite sheet (capped at 2048x2048) and applies it to the entity's screen. */
export async function bakeTiltSpinToScreen({ editor, entity, sourceAssetId, settings, run, setStatus, complain }) {
  try {
    const runtime = await loadTiltSpinRuntime();
    const src = await loadAssetRgba(editor, sourceAssetId);
    if (!src) throw new Error('The screen has no picture to bake.');
    const s = normalizeTiltSpinSettings(settings);
    const params = toTiltSpinRenderParams(s, { srcWidth: src.width, srcHeight: src.height });
    const baked = runtime.bakeTiltSpinSheet({
      source: src.data,
      srcWidth: src.width,
      srcHeight: src.height,
      frameWidth: src.width,
      frameHeight: src.height,
      frames: s.frameCount,
      tilt: params.tilt,
      roll: params.roll,
      squash: params.squash,
      tiltDirection: s.tiltDirection,
      centre: params.centre,
      spinStart: 0,
      spinEnd: 360,
      sampling: s.sampling,
      fit: 'contain',
      maxSheetSize: TILT_SPIN_MAX_SHEET_SIZE,
    });
    const dataUri = rgbaToPngDataUri(baked.data, baked.width, baked.height);
    const { commands, assetName } = bakeTiltSpinCommands({
      scene: editor.scene,
      entity,
      sourceAssetId,
      dataUri,
      cols: baked.cols,
      rows: baked.rows,
      frames: baked.frames,
      settings: s,
    });
    run(commands, `Baked ${baked.frames}-frame sprite sheet (${baked.width}×${baked.height}) as ${assetName}.`);
    setStatus?.(`Baked ${baked.frames}-frame sprite sheet (${baked.width}×${baked.height}) onto ${entity.name}.`);
    return true;
  } catch (error) {
    complain?.('Could not bake the tilt-spin sprite sheet.', error);
    return false;
  }
}

/** Live canvas preview controller for Tilt-Spin inside the Details panel. */
export function createTiltSpinPreview({ editor, getSettings, getAssetId }) {
  const canvas = el('canvas', {
    class: 'tilt-spin-preview',
    role: 'img',
    'aria-label': 'Live preview of tilt-spin',
  });
  canvas.width = 160;
  canvas.height = 160;

  const info = el('p', { class: 'hint tilt-spin-info' });

  let raf = 0;
  let playing = true;
  let cachedAsset = null;
  let cachedSrc = null;
  let runtime = null;
  let loadFailed = false;
  let startTime = typeof performance !== 'undefined' ? performance.now() : 0;

  function updateInfo(src) {
    const s = normalizeTiltSpinSettings(getSettings());
    const layoutFn = runtime?.computeSheetLayout ?? fallbackSheetLayout;
    const layout = layoutFn({
      frameWidth: src?.width ?? 256,
      frameHeight: src?.height ?? 256,
      frames: s.frameCount,
      maxSheetSize: TILT_SPIN_MAX_SHEET_SIZE,
    });
    const rate = tiltSpinRate(s);
    info.textContent = `${layout.frames} frames (${layout.cols}×${layout.rows}) · ${layout.sheetWidth}×${layout.sheetHeight} px · ${rate} fps`;
  }

  async function ensureAssets() {
    const assetId = getAssetId();
    if (!assetId) { cachedAsset = null; cachedSrc = null; return; }
    if (assetId !== cachedAsset) {
      cachedAsset = assetId;
      cachedSrc = null;
      try {
        cachedSrc = await loadAssetRgba(editor, assetId);
      } catch {
        cachedSrc = null;
      }
    }
    if (!runtime && !loadFailed) {
      try {
        runtime = await loadTiltSpinRuntime();
      } catch {
        loadFailed = true;
      }
    }
    updateInfo(cachedSrc);
  }

  function drawFrame(now) {
    if (!canvas.isConnected) { raf = 0; return; }
    const s = normalizeTiltSpinSettings(getSettings());
    updateInfo(cachedSrc);
    const ctx = canvas.getContext('2d');
    if (ctx && cachedSrc && runtime?.renderTiltSpinFrame) {
      const elapsed = playing ? (now - startTime) / 1000 : 0;
      const spin = ((elapsed * s.spinSpeed) % 1) * 360;
      const params = toTiltSpinRenderParams(s, {
        srcWidth: cachedSrc.width,
        srcHeight: cachedSrc.height,
        dstWidth: canvas.width,
        dstHeight: canvas.height,
        spin,
      });
      const out = runtime.renderTiltSpinFrame({
        source: cachedSrc.data,
        ...params,
      });
      const imgData = ctx.createImageData(out.width, out.height);
      imgData.data.set(out.data);
      ctx.putImageData(imgData, 0, 0);
    } else if (ctx && cachedSrc) {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      const elapsed = playing ? (now - startTime) / 1000 : 0;
      const angle = ((elapsed * s.spinSpeed) % 1) * Math.PI * 2;
      const rad = (s.tiltDirection * Math.PI) / 180;
      ctx.save();
      ctx.translate(canvas.width * s.centreX, canvas.height * s.centreY);
      ctx.rotate(rad);
      ctx.scale(1, Math.max(0.05, 1 - s.squash));
      ctx.rotate(angle - rad);
      const img = el('canvas');
      img.width = cachedSrc.width;
      img.height = cachedSrc.height;
      const ictx = img.getContext('2d');
      const id = ictx.createImageData(cachedSrc.width, cachedSrc.height);
      id.data.set(cachedSrc.data);
      ictx.putImageData(id, 0, 0);
      ctx.imageSmoothingEnabled = s.sampling === 'smooth';
      const scale = Math.min(canvas.width / cachedSrc.width, canvas.height / cachedSrc.height) * 0.85;
      const w = cachedSrc.width * scale;
      const h = cachedSrc.height * scale;
      ctx.drawImage(img, -w / 2, -h / 2, w, h);
      ctx.restore();
    }
    if (playing) raf = requestAnimationFrame(drawFrame);
    else raf = 0;
  }

  function start() {
    ensureAssets().then(() => {
      if (!raf && canvas.isConnected) raf = requestAnimationFrame(drawFrame);
    });
  }

  function stop() {
    if (raf) cancelAnimationFrame(raf);
    raf = 0;
  }

  function setPlaying(next) {
    playing = Boolean(next);
    if (playing) {
      startTime = typeof performance !== 'undefined' ? performance.now() : 0;
      start();
    } else {
      stop();
      drawFrame(startTime);
    }
  }

  return { canvas, info, start, stop, setPlaying, isPlaying: () => playing, refresh: () => ensureAssets() };
}

