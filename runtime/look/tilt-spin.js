// Tilt-Spin Slice 1: deprojection, inverse-mapping, reprojection, and sprite-sheet baker.
// Pure ES module (no DOM or Three.js dependency) shared by Editor live preview and Bake-to-Sprite-Sheet.

export const TILT_SPIN_MAX_SHEET_SIZE = 2048;

export const TILT_SPIN_DEFAULTS = Object.freeze({
  squash: 1,
  tiltDirection: 0,
  centre: Object.freeze([0.5, 0.5]),
  spin: 0,
  fov: 0,
  sampling: 'crisp',
  fit: 'none',
});

const DEG_TO_RAD = Math.PI / 180;
const EPS = 1e-9;

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function mul3x3(a, b) {
  const out = new Float64Array(9);
  for (let r = 0; r < 3; r += 1) {
    const r3 = r * 3;
    for (let c = 0; c < 3; c += 1) {
      out[r3 + c] = a[r3] * b[c] + a[r3 + 1] * b[3 + c] + a[r3 + 2] * b[6 + c];
    }
  }
  return out;
}

function rot2d3x3(rad) {
  const c = Math.cos(rad);
  const s = Math.sin(rad);
  return [
    c, -s, 0,
    s, c, 0,
    0, 0, 1,
  ];
}

function scale3x3(sx, sy) {
  return [
    sx, 0, 0,
    0, sy, 0,
    0, 0, 1,
  ];
}

function translate3x3(tx, ty) {
  return [
    1, 0, tx,
    0, 1, ty,
    0, 0, 1,
  ];
}

/** Resolve squash from explicit squash or tilt angle (degrees). */
export function resolveSquash({ squash, tilt } = {}) {
  if (squash !== undefined && Number.isFinite(Number(squash))) {
    return clamp(Number(squash), 0.05, 1);
  }
  if (tilt !== undefined && Number.isFinite(Number(tilt))) {
    return clamp(Math.cos(Number(tilt) * DEG_TO_RAD), 0.05, 1);
  }
  return TILT_SPIN_DEFAULTS.squash;
}

function resolveCentre(centre) {
  if (Array.isArray(centre) && centre.length === 2) {
    const cx = Number.isFinite(Number(centre[0])) ? Number(centre[0]) : 0.5;
    const cy = Number.isFinite(Number(centre[1])) ? Number(centre[1]) : 0.5;
    return [cx, cy];
  }
  return [0.5, 0.5];
}

/**
 * Compute the 3x3 inverse-mapping homography H_inv that maps destination pixel
 * coordinates (xd, yd, 1) to source UV coordinates (u, v) via:
 *   u = (H[0]*xd + H[1]*yd + H[2]) / w
 *   v = (H[3]*xd + H[4]*yd + H[5]) / w
 *   w =  H[6]*xd + H[7]*yd + H[8]
 *
 * Steps encoded in H_inv:
 *   1. Destination pixel (xd, yd) -> aspect-corrected coords around `centre`
 *   2. Rotate by -tiltDirection, un-squash Y by 1/squash (deprojection to flat plane)
 *   3. Rotate by -spin (inverse spin)
 *   4. Re-squash Y by squash, rotate by +tiltDirection (reprojection)
 *   5. Shift back to `centre` and convert to source UV (u, v)
 */
export function tiltSpinInverseMatrix({
  srcWidth,
  srcHeight,
  dstWidth = srcWidth,
  dstHeight = srcHeight,
  squash,
  tilt,
  tiltDirection = TILT_SPIN_DEFAULTS.tiltDirection,
  centre = TILT_SPIN_DEFAULTS.centre,
  spin = TILT_SPIN_DEFAULTS.spin,
  fit = TILT_SPIN_DEFAULTS.fit,
  fitScale = null,
}) {
  const s = resolveSquash({ squash, tilt });
  const [cx, cy] = resolveCentre(centre);
  const dirRad = tiltDirection * DEG_TO_RAD;
  const spinRad = spin * DEG_TO_RAD;
  const aspect = srcWidth / srcHeight;

  let scale = fitScale ?? 1;
  if (fitScale === null && fit === 'contain') {
    scale = tiltSpinContainScale({
      srcWidth, srcHeight, dstWidth, dstHeight, squash: s, tiltDirection, centre: [cx, cy], spins: [spin],
    });
  }

  // Destination pixel -> aspect-corrected coords relative to centre
  const dstPxToNorm = mul3x3(
    scale3x3(aspect / (dstWidth * scale), 1 / (dstHeight * scale)),
    translate3x3(-cx * dstWidth, -cy * dstHeight),
  );

  // Deproject -> inverse-spin -> reproject in aspect-corrected space
  // Note: image Y points down, so positive screen-space angle is clockwise in Y-down
  const deproject = mul3x3(scale3x3(1, 1 / s), rot2d3x3(-dirRad));
  const invSpin = rot2d3x3(-spinRad);
  const reproject = mul3x3(rot2d3x3(dirRad), scale3x3(1, s));
  const transform = mul3x3(reproject, mul3x3(invSpin, deproject));

  // Aspect-corrected coords relative to centre -> source UV (0..1)
  const normToSrcUv = mul3x3(
    translate3x3(cx, cy),
    scale3x3(1 / aspect, 1),
  );

  return mul3x3(normToSrcUv, mul3x3(transform, dstPxToNorm));
}

/**
 * Compute uniform contain scale (<= 1) so all 4 source corners stay inside [0, dstWidth] x [0, dstHeight]
 * across the given spin angles.
 */
function tiltSpinContainScale({
  srcWidth, srcHeight, dstWidth, dstHeight, squash, tiltDirection, centre, spins,
}) {
  const aspect = srcWidth / srcHeight;
  const [cx, cy] = centre;
  const dirRad = tiltDirection * DEG_TO_RAD;
  const deproject = mul3x3(scale3x3(1, 1 / squash), rot2d3x3(-dirRad));
  const reproject = mul3x3(rot2d3x3(dirRad), scale3x3(1, squash));

  let maxRight = EPS;
  let maxLeft = EPS;
  let maxBottom = EPS;
  let maxTop = EPS;

  const corners = [
    [(0 - cx) * aspect, 0 - cy],
    [(1 - cx) * aspect, 0 - cy],
    [(0 - cx) * aspect, 1 - cy],
    [(1 - cx) * aspect, 1 - cy],
  ];

  for (const spinDeg of spins) {
    const fwd = mul3x3(reproject, mul3x3(rot2d3x3(spinDeg * DEG_TO_RAD), deproject));
    for (const [x, y] of corners) {
      const rx = (fwd[0] * x + fwd[1] * y) / aspect;
      const ry = fwd[3] * x + fwd[4] * y;
      if (rx > maxRight) maxRight = rx;
      if (-rx > maxLeft) maxLeft = -rx;
      if (ry > maxBottom) maxBottom = ry;
      if (-ry > maxTop) maxTop = -ry;
    }
  }

  const sRight = (1 - cx) / maxRight;
  const sLeft = cx / maxLeft;
  const sBottom = (1 - cy) / maxBottom;
  const sTop = cy / maxTop;
  const aspectScale = Math.min(dstWidth / srcWidth, dstHeight / srcHeight);
  return Math.min(1, sRight, sLeft, sBottom, sTop) * (aspectScale > 0 ? 1 : 1);
}

/**
 * Compute sprite-sheet grid layout capped at maxSheetSize x maxSheetSize (default 2048x2048).
 * Scales frameWidth and frameHeight proportionally if the grid would exceed maxSheetSize.
 */
export function tiltSpinSheetLayout({
  frameWidth,
  frameHeight,
  frames,
  frameCount,
  maxSheetSize = TILT_SPIN_MAX_SHEET_SIZE,
}) {
  const fw0 = Math.max(1, Math.round(frameWidth));
  const fh0 = Math.max(1, Math.round(frameHeight));
  const count = Math.max(1, Math.round(frameCount ?? frames ?? 1));
  const cap = Math.max(1, Math.round(maxSheetSize));

  let bestCols = 1;
  let bestRows = count;
  let bestMaxDim = Infinity;
  let bestArea = Infinity;

  for (let cols = 1; cols <= count; cols += 1) {
    const rows = Math.ceil(count / cols);
    const maxDim = Math.max(cols * fw0, rows * fh0);
    const area = cols * fw0 * rows * fh0;
    if (maxDim < bestMaxDim || (maxDim === bestMaxDim && area < bestArea)) {
      bestCols = cols;
      bestRows = rows;
      bestMaxDim = maxDim;
      bestArea = area;
    }
  }

  const rawW = bestCols * fw0;
  const rawH = bestRows * fh0;
  const scale = rawW > cap || rawH > cap ? Math.min(cap / rawW, cap / rawH) : 1;
  const actualW = Math.max(1, Math.floor(fw0 * scale));
  const actualH = Math.max(1, Math.floor(fh0 * scale));

  return {
    cols: bestCols,
    rows: bestRows,
    frames: count,
    frameWidth: actualW,
    frameHeight: actualH,
    sheetWidth: bestCols * actualW,
    sheetHeight: bestRows * actualH,
  };
}

/**
 * Render one Tilt-Spin frame into an RGBA Uint8ClampedArray using exact inverse mapping.
 * Supports sampling: 'crisp' (nearest-neighbour) and 'smooth' (premultiplied bilinear).
 */
export function renderTiltSpinFrame({
  source,
  srcWidth,
  srcHeight,
  dstWidth = srcWidth,
  dstHeight = srcHeight,
  target = null,
  squash,
  tilt,
  tiltDirection = TILT_SPIN_DEFAULTS.tiltDirection,
  centre = TILT_SPIN_DEFAULTS.centre,
  spin = TILT_SPIN_DEFAULTS.spin,
  sampling = TILT_SPIN_DEFAULTS.sampling,
  fit = TILT_SPIN_DEFAULTS.fit,
  fitScale = null,
}) {
  const out = target ?? new Uint8ClampedArray(dstWidth * dstHeight * 4);
  if (target) out.fill(0, 0, dstWidth * dstHeight * 4);

  const H = tiltSpinInverseMatrix({
    srcWidth, srcHeight, dstWidth, dstHeight, squash, tilt, tiltDirection, centre, spin, fit, fitScale,
  });

  const [h0, h1, h2, h3, h4, h5, h6, h7, h8] = H;
  const isSmooth = sampling === 'smooth';
  const maxSx = srcWidth - 1;
  const maxSy = srcHeight - 1;

  for (let y = 0; y < dstHeight; y += 1) {
    const py = y + 0.5;
    const rowOff = y * dstWidth * 4;
    const rowU = h1 * py + h2;
    const rowV = h4 * py + h5;
    const rowW = h7 * py + h8;

    for (let x = 0; x < dstWidth; x += 1) {
      const px = x + 0.5;
      const w = h6 * px + rowW;
      if (Math.abs(w) <= EPS) continue;

      const invW = 1 / w;
      const u = (h0 * px + rowU) * invW;
      const v = (h3 * px + rowV) * invW;
      if (u < 0 || u >= 1 || v < 0 || v >= 1) continue;

      const di = rowOff + x * 4;
      if (!isSmooth) {
        const sx = clamp(Math.floor(u * srcWidth), 0, maxSx);
        const sy = clamp(Math.floor(v * srcHeight), 0, maxSy);
        const si = (sy * srcWidth + sx) * 4;
        out[di] = source[si];
        out[di + 1] = source[si + 1];
        out[di + 2] = source[si + 2];
        out[di + 3] = source[si + 3];
      } else {
        const fx = u * srcWidth - 0.5;
        const fy = v * srcHeight - 0.5;
        const x0 = Math.floor(fx);
        const y0 = Math.floor(fy);
        const tx = fx - x0;
        const ty = fy - y0;
        const cx0 = clamp(x0, 0, maxSx);
        const cx1 = clamp(x0 + 1, 0, maxSx);
        const cy0 = clamp(y0, 0, maxSy);
        const cy1 = clamp(y0 + 1, 0, maxSy);

        const w00 = (1 - tx) * (1 - ty);
        const w10 = tx * (1 - ty);
        const w01 = (1 - tx) * ty;
        const w11 = tx * ty;

        const i00 = (cy0 * srcWidth + cx0) * 4;
        const i10 = (cy0 * srcWidth + cx1) * 4;
        const i01 = (cy1 * srcWidth + cx0) * 4;
        const i11 = (cy1 * srcWidth + cx1) * 4;

        const a00 = source[i00 + 3] * w00;
        const a10 = source[i10 + 3] * w10;
        const a01 = source[i01 + 3] * w01;
        const a11 = source[i11 + 3] * w11;
        const aSum = a00 + a10 + a01 + a11;

        if (aSum <= 0) continue;
        out[di] = Math.round((source[i00] * a00 + source[i10] * a10 + source[i01] * a01 + source[i11] * a11) / aSum);
        out[di + 1] = Math.round((source[i00 + 1] * a00 + source[i10 + 1] * a10 + source[i01 + 1] * a01 + source[i11 + 1] * a11) / aSum);
        out[di + 2] = Math.round((source[i00 + 2] * a00 + source[i10 + 2] * a10 + source[i01 + 2] * a01 + source[i11 + 2] * a11) / aSum);
        out[di + 3] = Math.round(aSum);
      }
    }
  }

  return { data: out, width: dstWidth, height: dstHeight };
}

/**
 * Bake a sequence of Tilt-Spin frames into a single RGBA sprite sheet (capped at 2048x2048).
 * Accepts `frameCount` (or `frames`), `squash` (or `tilt`), `tiltDirection`, `centre`, `sampling`.
 */
export function bakeTiltSpinSheet({
  source,
  srcWidth,
  srcHeight,
  frameWidth = srcWidth,
  frameHeight = srcHeight,
  frames,
  frameCount = 16,
  squash,
  tilt,
  tiltDirection = TILT_SPIN_DEFAULTS.tiltDirection,
  centre = TILT_SPIN_DEFAULTS.centre,
  spinStart = 0,
  spinEnd = 360,
  sampling = TILT_SPIN_DEFAULTS.sampling,
  fit = TILT_SPIN_DEFAULTS.fit,
  maxSheetSize = TILT_SPIN_MAX_SHEET_SIZE,
}) {
  const count = frameCount ?? frames ?? 16;
  const layout = tiltSpinSheetLayout({ frameWidth, frameHeight, frames: count, maxSheetSize });
  const { cols, frameWidth: fw, frameHeight: fh, sheetWidth, sheetHeight } = layout;
  const s = resolveSquash({ squash, tilt });
  const c = resolveCentre(centre);

  const spins = [];
  for (let f = 0; f < layout.frames; f += 1) {
    spins.push(spinStart + (spinEnd - spinStart) * (f / layout.frames));
  }

  const fitScale = fit === 'contain'
    ? tiltSpinContainScale({
      srcWidth, srcHeight, dstWidth: fw, dstHeight: fh, squash: s, tiltDirection, centre: c, spins,
    })
    : 1;

  const sheetData = new Uint8ClampedArray(sheetWidth * sheetHeight * 4);
  const frameBuf = new Uint8ClampedArray(fw * fh * 4);

  for (let f = 0; f < layout.frames; f += 1) {
    renderTiltSpinFrame({
      source,
      srcWidth,
      srcHeight,
      dstWidth: fw,
      dstHeight: fh,
      target: frameBuf,
      squash: s,
      tiltDirection,
      centre: c,
      spin: spins[f],
      sampling,
      fit,
      fitScale,
    });

    const col = f % cols;
    const row = Math.floor(f / cols);
    const dstX = col * fw;
    const dstY = row * fh;
    const rowBytes = fw * 4;
    for (let y = 0; y < fh; y += 1) {
      const srcOff = y * rowBytes;
      const dstOff = ((dstY + y) * sheetWidth + dstX) * 4;
      sheetData.set(frameBuf.subarray(srcOff, srcOff + rowBytes), dstOff);
    }
  }

  return {
    data: sheetData,
    width: sheetWidth,
    height: sheetHeight,
    cols: layout.cols,
    rows: layout.rows,
    frames: layout.frames,
    frameWidth: fw,
    frameHeight: fh,
  };
}
