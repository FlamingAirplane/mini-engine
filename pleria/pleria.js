// Pleria for pictures (plain JavaScript, no GPU needed). Two looks:
//  - 'follow' (default): true rectangular pieces, laid in rows that run along the picture's
//    contours. No piece covers a strong edge, so edges stay sharp. Raised pieces are lit from the top left.
//  - 'square': the step 1 square tiles, a port of the Mini Engine shader.
(function (global) {
  'use strict';

  var DARK = [12, 13, 16];
  var EDGE_SUM = 90;           // strong picture edge: sum of colour steps around a pixel (0..1530)

  var PRESETS = {
    fine: { size: 4, gaps: 'flat', variety: 0.5, minShape: 0 },
    standard: { size: 6, gaps: 'flat', variety: 0.5, minShape: 0 },
    chunky: { size: 12, gaps: 'flat', variety: 0.5, minShape: 0 }
  };

  function clamp(v, lo, hi) { return v < lo ? lo : (v > hi ? hi : v); }
  function fract(x) { return x - Math.floor(x); }
  function num(v, fallback) { v = Number(v); return isFinite(v) ? v : fallback; }

  // Same hash as the Mini Engine shader's hash12.
  function hash12(x, y) {
    var px = fract(x * 0.1031), py = fract(y * 0.1031), pz = px;
    var d = px * (py + 33.33) + py * (pz + 33.33) + pz * (px + 33.33);
    px += d; py += d; pz += d;
    return fract((px + py) * pz);
  }

  // Piece size in pixels for a picture of this height (the size number is per 800 px of height).
  function cellSize(size, height) {
    return Math.max(2, clamp(num(size, 6), 2, 32) * (height / 800));
  }

  function normOpts(opts) {
    opts = opts || {};
    var look = opts.look === 'square' ? 'square' : 'follow';
    return {
      look: look,
      size: clamp(num(opts.size, 6), 2, 32),
      gaps: opts.gaps === 'dark' || opts.gaps === 'sharp' ? opts.gaps : 'flat',
      variety: clamp(num(opts.variety, 0.5), 0, 2),
      minShape: clamp(num(opts.minShape, 0), 0, 1),
      style: opts.style === 'lively' ? 'lively' : 'calm',
      // Follow shapes is raised by default (as before). Square tiles stay flat unless asked, so old calls give the same output.
      raised: opts.raised === undefined ? look === 'follow' : opts.raised !== false,
      lineDarkness: clamp(num(opts.lineDarkness, 0.35), 0, 1)
    };
  }

  // Light from the top left, same direction as the Follow look.
  var LIGHT = (function () {
    var x = -0.45, y = -0.55, z = 0.7, l = Math.sqrt(x * x + y * y + z * z);
    return { x: x / l, y: y / l };
  })();

  // ---------- square tiles (step 1) ----------
  function renderSquare(src, width, height, o, out) {
    var cell = cellSize(o.size, height);
    var cols = Math.ceil(width / cell), rows = Math.ceil(height / cell), n = cols * rows;
    var avgR = new Float32Array(n), avgG = new Float32Array(n), avgB = new Float32Array(n);
    var coverageOf = new Float32Array(n);
    for (var iy = 0; iy < rows; iy++) for (var ix = 0; ix < cols; ix++) {
      var ox = ix * cell, oy = iy * cell, r = 0, g = 0, b = 0, minL = 1, maxL = 0;
      for (var j = 0; j < 3; j++) for (var i = 0; i < 3; i++) {
        var tx = clamp(Math.floor(ox + (i + 0.5) * cell / 3), 0, width - 1);
        var ty = clamp(Math.floor(oy + (j + 0.5) * cell / 3), 0, height - 1);
        var p = (ty * width + tx) * 4;
        r += src[p]; g += src[p + 1]; b += src[p + 2];
        var lum = (0.2126 * src[p] + 0.7152 * src[p + 1] + 0.0722 * src[p + 2]) / 255;
        if (lum < minL) minL = lum;
        if (lum > maxL) maxL = lum;
      }
      var k = iy * cols + ix;
      avgR[k] = r / 9; avgG[k] = g / 9; avgB[k] = b / 9;
      var factor = clamp(hash12(ix, iy) * 0.75 + (maxL - minL) * o.variety, 0, 1);
      coverageOf[k] = clamp(o.minShape + (1 - o.minShape) * factor, 0, 1);
    }
    // Raised tiles: bevel on the tile's own edges, lit from the top left (same rule as the Follow look).
    var bevel = Math.max(1.5, cell * 0.47);  // bevel width in px: the same share of the piece as the Follow look (about 0.47 of a cell)
    for (var y = 0; y < height; y++) {
      var fy = (y + 0.5) / cell, cy = Math.floor(fy), uy = fy - cy - 0.5, dy = Math.abs(uy);
      for (var x = 0; x < width; x++) {
        var fx = (x + 0.5) / cell, cx = Math.floor(fx), kk = cy * cols + cx, c = coverageOf[kk];
        var ux = fx - cx - 0.5, dx = Math.abs(ux), dd = Math.max(dx, dy), q = (y * width + x) * 4;
        if (c > 0.02 && dd <= 0.5 * c) {
          var pr = avgR[kk], pg = avgG[kk], pb = avgB[kk];
          if (o.raised) {
            var distPx = (0.5 * c - dd) * cell, t = clamp(distPx / bevel, 0, 1), slope = (1 - t) * 0.6;
            var nx = 0, ny = 0;
            if (dx >= dy) nx = ux >= 0 ? 1 : -1; else ny = uy >= 0 ? 1 : -1;
            var shade = 1 + 0.32 * (nx * LIGHT.x + ny * LIGHT.y) * slope;
            pr *= shade; pg *= shade; pb *= shade;
          }
          out[q] = clamp(Math.round(pr), 0, 255); out[q + 1] = clamp(Math.round(pg), 0, 255); out[q + 2] = clamp(Math.round(pb), 0, 255);
        } else gap(out, src, q, o.gaps, avgR[kk], avgG[kk], avgB[kk], 0.72);
        out[q + 3] = 255;
      }
    }
    return out;
  }

  function gap(out, src, q, mode, r, g, b, shade) {
    if (mode === 'dark') { out[q] = DARK[0]; out[q + 1] = DARK[1]; out[q + 2] = DARK[2]; }
    else if (mode === 'sharp') { out[q] = src[q]; out[q + 1] = src[q + 1]; out[q + 2] = src[q + 2]; }
    else { out[q] = Math.round(r * shade); out[q + 1] = Math.round(g * shade); out[q + 2] = Math.round(b * shade); }
  }

  // Colour copy with a 5 x 5 box blur (two passes), used only to find edges.
  function blurForEdges(src, W, H) {
    // Running sums (one add and one subtract per pixel), so the cost stays low for large pictures.
    var n = W * H, R = 2, tmp = new Float32Array(n * 4), out = new Float32Array(n * 4), x, y, c;
    for (y = 0; y < H; y++) for (c = 0; c < 3; c++) {
      var acc = 0, row = y * W;
      for (x = -R; x <= R; x++) if (x >= 0 && x < W) acc += src[(row + x) * 4 + c];
      for (x = 0; x < W; x++) {
        tmp[(row + x) * 4 + c] = acc / (Math.min(W - 1, x + R) - Math.max(0, x - R) + 1);
        var add = x + R + 1, sub = x - R;
        if (add < W) acc += src[(row + add) * 4 + c];
        if (sub >= 0) acc -= src[(row + sub) * 4 + c];
      }
    }
    for (x = 0; x < W; x++) for (c = 0; c < 3; c++) {
      var acc2 = 0;
      for (y = -R; y <= R; y++) if (y >= 0 && y < H) acc2 += tmp[(y * W + x) * 4 + c];
      for (y = 0; y < H; y++) {
        out[(y * W + x) * 4 + c] = acc2 / (Math.min(H - 1, y + R) - Math.max(0, y - R) + 1);
        var add2 = y + R + 1, sub2 = y - R;
        if (add2 < H) acc2 += tmp[(add2 * W + x) * 4 + c];
        if (sub2 >= 0) acc2 -= tmp[(sub2 * W + x) * 4 + c];
      }
    }
    return out;
  }

  // ---------- follow the shapes: rectangles in rows along the contours ----------
  // Steps: 1) strong edges, 2) distance to the nearest edge, 3) regions between edges,
  // 4) rectangles placed in rows from the edges inward, each one wholly inside one region,
  // 5) per-pixel output: piece colour with grout and raised lighting, edges as lines.
  function renderFollow(src, W, H, o, out) {
    var n = W * H, x, y, i, q;

    // 1) Edges from colour steps, one pixel wide. The picture border is NOT an edge: treating it
    // as one drew nested rings of rows around the frame.
    // Edges are read from a lightly blurred copy, so grain (noise) in photos does not make edges.
    var sm = blurForEdges(src, W, H);
    var edge = new Uint8Array(n);
    for (y = 0; y < H; y++) for (x = 0; x < W; x++) {
      i = y * W + x; q = i * 4;
      if (x === 0 || y === 0 || x === W - 1 || y === H - 1) continue;
      var d = 0;
      for (var c = 0; c < 3; c++) {
        d += Math.abs(sm[q + 4 + c] - sm[q - 4 + c]) + Math.abs(sm[q + W * 4 + c] - sm[q - W * 4 + c]);
      }
      if (d > EDGE_SUM) edge[i] = 1;
    }

    // 2) Distance (in pixels, chamfer) to the nearest edge.
    var dist = new Float32Array(n);
    for (i = 0; i < n; i++) dist[i] = edge[i] ? 0 : 1e6;
    var k2 = Math.SQRT2;
    for (y = 0; y < H; y++) for (x = 0; x < W; x++) {
      i = y * W + x; if (dist[i] === 0) continue;
      if (x > 0) dist[i] = Math.min(dist[i], dist[i - 1] + 1);
      if (y > 0) {
        dist[i] = Math.min(dist[i], dist[i - W] + 1);
        if (x > 0) dist[i] = Math.min(dist[i], dist[i - W - 1] + k2);
        if (x < W - 1) dist[i] = Math.min(dist[i], dist[i - W + 1] + k2);
      }
    }
    for (y = H - 1; y >= 0; y--) for (x = W - 1; x >= 0; x--) {
      i = y * W + x; if (dist[i] === 0) continue;
      if (x < W - 1) dist[i] = Math.min(dist[i], dist[i + 1] + 1);
      if (y < H - 1) {
        dist[i] = Math.min(dist[i], dist[i + W] + 1);
        if (x < W - 1) dist[i] = Math.min(dist[i], dist[i + W + 1] + k2);
        if (x > 0) dist[i] = Math.min(dist[i], dist[i + W - 1] + k2);
      }
    }

    // 3) Regions: connected areas without edges.
    var region = new Int32Array(n).fill(-1), areaList = [], stack = new Int32Array(n);
    for (var s = 0; s < n; s++) {
      if (edge[s] || region[s] >= 0) continue;
      var id = areaList.length, cnt = 0, sp = 0;
      region[s] = id; stack[sp++] = s;
      while (sp) {
        var cur = stack[--sp]; cnt++;
        var cx0 = cur % W;
        var nb = [cx0 > 0 ? cur - 1 : -1, cx0 < W - 1 ? cur + 1 : -1, cur - W, cur + W];
        for (var t = 0; t < 4; t++) {
          var j = nb[t];
          if (j >= 0 && j < n && !edge[j] && region[j] < 0) { region[j] = id; stack[sp++] = j; }
        }
      }
      areaList.push(cnt);
    }
    var regionCount = areaList.length;
    var sumR = new Float64Array(regionCount), sumG = new Float64Array(regionCount), sumB = new Float64Array(regionCount);
    for (i = 0; i < n; i++) if (region[i] >= 0) {
      q = i * 4; var rr = region[i];
      sumR[rr] += src[q]; sumG[rr] += src[q + 1]; sumB[rr] += src[q + 2];
    }

    // Piece size per region: bigger areas get bigger pieces, as in the owner's examples.
    var base = cellSize(o.size, H) * 2.1;
    var classH = [Math.max(3, Math.round(base * 0.75)), Math.max(3, Math.round(base)), Math.max(3, Math.round(base * 1.3))];
    var regionClass = new Uint8Array(regionCount);
    for (var rg = 0; rg < regionCount; rg++) {
      var a = areaList[rg];
      regionClass[rg] = a < 1500 ? 0 : (a < 9000 ? 1 : 2);
    }

    // 4) Buckets of non-edge pixels by distance (half-pixel steps), to visit each row level quickly.
    var maxD = 0;
    for (i = 0; i < n; i++) if (!edge[i] && dist[i] < 1e5 && dist[i] > maxD) maxD = dist[i];
    var nb2 = Math.floor(maxD * 2) + 2, bucketCount = new Int32Array(nb2 + 1);
    for (i = 0; i < n; i++) if (!edge[i] && dist[i] < 1e5) bucketCount[Math.floor(dist[i] * 2) + 1]++;
    for (var bi = 1; bi <= nb2; bi++) bucketCount[bi] += bucketCount[bi - 1];
    var bucketPix = new Int32Array(bucketCount[nb2]), fillAt = bucketCount.slice();
    for (i = 0; i < n; i++) if (!edge[i] && dist[i] < 1e5) bucketPix[fillAt[Math.floor(dist[i] * 2)]++] = i;

    var used = new Uint8Array(n);
    var pid = new Int32Array(n).fill(-1);
    var pieces = [];                 // {x, y, a, w, h, r, g, b, shade}

    // Places one rectangle if every pixel inside it is free, non-edge and in the same region.
    function tryPlace(x0, y0, w, h, a, reg) {
      var ca = Math.cos(a), sa = Math.sin(a);
      var ext = Math.abs(w / 2 * ca) + Math.abs(h / 2 * sa) + 1, extY = Math.abs(w / 2 * sa) + Math.abs(h / 2 * ca) + 1;
      var xa = Math.max(0, Math.floor(x0 - ext)), xb = Math.min(W - 1, Math.ceil(x0 + ext));
      var ya = Math.max(0, Math.floor(y0 - extY)), yb = Math.min(H - 1, Math.ceil(y0 + extY));
      var hw = w / 2, hh = h / 2, sumr = 0, sumg = 0, sumb = 0, pc = 0;
      var px, py;
      for (py = ya; py <= yb; py++) for (px = xa; px <= xb; px++) {
        var dx = px - x0, dy = py - y0;
        var u = dx * ca + dy * sa, v = -dx * sa + dy * ca;
        if (u < -hw - 0.5 || u > hw + 0.5 || v < -hh - 0.5 || v > hh + 0.5) continue;
        if (u < -hw || u > hw || v < -hh || v > hh) continue;     // only pixels whose centre is inside
        var j2 = py * W + px;
        if (used[j2] || edge[j2] || region[j2] !== reg) return false;
        var q2 = j2 * 4;
        sumr += src[q2]; sumg += src[q2 + 1]; sumb += src[q2 + 2]; pc++;
      }
      // Reject slivers: a piece must cover most of its own rectangle (no thin tilted leftovers).
      if (pc < 4 || pc < 0.8 * w * h) return false;
      // Mark the pixels: all pixels whose centres are inside, now owned by this piece.
      var pieceId = pieces.length;
      for (py = ya; py <= yb; py++) for (px = xa; px <= xb; px++) {
        var dx2 = px - x0, dy2 = py - y0;
        var u2 = dx2 * ca + dy2 * sa, v2 = -dx2 * sa + dy2 * ca;
        if (u2 < -hw || u2 > hw || v2 < -hh || v2 > hh) continue;
        var j3 = py * W + px; used[j3] = 1; pid[j3] = pieceId;
      }
      // Piece-to-piece change: brightness about +/-12% and a small tint change at variety 0.5.
      var hB = hash12(x0 * 0.73, y0 * 1.31), hR = hash12(x0 * 1.7 + 3.1, y0 * 0.9 + 1.3), hBl = hash12(x0 * 0.41 + 5.5, y0 * 1.9 + 0.2);
      var bright = 1 + (hB - 0.5) * 0.5 * o.variety;
      var tintR = 1 + (hR - 0.5) * 0.14 * o.variety, tintB = 1 + (hBl - 0.5) * 0.14 * o.variety;
      pieces.push({ x: x0, y: y0, a: a, w: w, h: h, ca: ca, sa: sa,
        r: sumr / pc * bright * tintR, g: sumg / pc * bright, b: sumb / pc * bright * tintB });
      return true;
    }

    // Row passes: full-size pieces first, then smaller ones to pack the gaps between them.
    var minH = Math.min(classH[0], classH[1], classH[2]);
    function placeRows(scale) {
      var rowsN = Math.ceil(maxD / (minH * scale * 0.6)) + 3;
      for (var row = 0; row < rowsN; row++) {
        for (var cls = 0; cls < 3; cls++) {
          var hh0 = Math.max(2, classH[cls] * scale);
          var level = hh0 / 2 + 0.3 + row * (hh0 + 0.45);
          if (level > maxD + 1) continue;
          var b0 = Math.max(0, Math.floor((level - 0.8) * 2)), b1 = Math.min(nb2, Math.ceil((level + 0.8) * 2));
          for (var bk = b0; bk <= b1; bk++) {
            for (var pk = bucketCount[bk]; pk < bucketCount[bk + 1]; pk++) {
              var p0 = bucketPix[pk];
              if (used[p0] || Math.abs(dist[p0] - level) > 0.8) continue;
              var reg0 = region[p0];
              if (regionClass[reg0] !== cls) continue;
              var py0 = Math.floor(p0 / W), px0 = p0 - py0 * W;
              // Rows follow the contour: near an edge the row runs along the edge (tangent of the
              // distance field, over a wider stencil so chamfer steps do not tilt pieces).
              // Far from edges the rows are square.
              var ang = 0;
              if (dist[p0] < hh0 * 3) {
                var st = Math.max(2, Math.round(hh0 / 2));
                var lx = Math.max(0, px0 - st), rx = Math.min(W - 1, px0 + st);
                var uy = Math.max(0, py0 - st), dy1 = Math.min(H - 1, py0 + st);
                var gx = dist[py0 * W + rx] - dist[py0 * W + lx];
                var gy = dist[dy1 * W + px0] - dist[uy * W + px0];
                if (Math.hypot(gx, gy) > 0.5) ang = Math.atan2(gy, gx) + Math.PI / 2;
              }
              // Pieces about 2:1 along the row (a little varied), like the owner's example.
              var lenMul = 1.9 + hash12(px0 * 0.37, py0 * 0.91) * 0.4;
              var wid = hh0 * lenMul;
              if (!tryPlace(px0 + 0.5, py0 + 0.5, wid, hh0, ang, reg0)) tryPlace(px0 + 0.5, py0 + 0.5, hh0 * 1.2, hh0, ang, reg0);
            }
          }
        }
      }
    }
    // Flat areas with no edge anywhere (distance is unknown): plain grid of pieces, no row seeds from the border.
    function placeGrid(scale) {
      for (var cls2 = 0; cls2 < 3; cls2++) {
        var gh = Math.max(2, classH[cls2] * scale);
        for (var gy = 0; gy < H; gy += gh) for (var gx = 0; gx < W; gx += gh * 2) {
          var pg = gy * W + gx;
          if (used[pg] || edge[pg] || dist[pg] < 1e5 || regionClass[region[pg]] !== cls2) continue;
          if (!tryPlace(gx + gh, gy + gh / 2, gh * 2, gh, 0, region[pg])) tryPlace(gx + gh / 2, gy + gh / 2, gh, gh, 0, region[pg]);
        }
      }
    }
    placeRows(1);
    placeRows(0.7);
    placeRows(0.5);
    placeGrid(1);
    placeGrid(0.5);

    // Pixels no piece covers (thin slivers): take the colour of the nearest piece, so no dark holes.
    // The fill spreads inside one region only, never across an edge.
    var colOf = new Float32Array(n * 3), known = new Uint8Array(n), fillQ = new Int32Array(n), fq0 = 0, fq1 = 0;
    for (i = 0; i < n; i++) if (pid[i] >= 0) {
      var PP = pieces[pid[i]];
      colOf[i * 3] = PP.r; colOf[i * 3 + 1] = PP.g; colOf[i * 3 + 2] = PP.b;
      known[i] = 1; fillQ[fq1++] = i;
    }
    while (fq0 < fq1) {
      var cu = fillQ[fq0++], cx1 = cu % W, nbs = [cx1 > 0 ? cu - 1 : -1, cx1 < W - 1 ? cu + 1 : -1, cu - W, cu + W];
      for (var nt = 0; nt < 4; nt++) {
        var nj = nbs[nt];
        if (nj < 0 || nj >= n || known[nj] || edge[nj]) continue;
        known[nj] = 1; colOf[nj * 3] = colOf[cu * 3]; colOf[nj * 3 + 1] = colOf[cu * 3 + 1]; colOf[nj * 3 + 2] = colOf[cu * 3 + 2];
        fillQ[fq1++] = nj;
      }
    }

    // 5) Output.
    var gw = Math.max(1, minH * 0.12 * (0.5 + o.lineDarkness));    // grout width from a piece edge, px
    var bw = Math.max(1.5, minH * 0.3);                              // bevel width, px
    var Lx = -0.45, Ly = -0.55, Lz = 0.7, Ll = Math.sqrt(Lx * Lx + Ly * Ly + Lz * Lz); Lx /= Ll; Ly /= Ll;
    var kLine = o.lineDarkness * 0.85;
    for (y = 0; y < H; y++) for (x = 0; x < W; x++) {
      i = y * W + x; q = i * 4;
      var pc2 = pid[i];
      if (pc2 < 0) {
        // Not inside a piece: a strong edge (dark line) or a gap in the flat region.
        if (edge[i]) {
          if (o.gaps === 'sharp') { out[q] = src[q]; out[q + 1] = src[q + 1]; out[q + 2] = src[q + 2]; }
          else { var kk1 = o.gaps === 'dark' ? 1 : kLine; out[q] = Math.round(src[q] * (1 - kk1) + DARK[0] * kk1); out[q + 1] = Math.round(src[q + 1] * (1 - kk1) + DARK[1] * kk1); out[q + 2] = Math.round(src[q + 2] * (1 - kk1) + DARK[2] * kk1); }
        } else {
          // Leftover pixels no piece covers are filled with grout (60% of nearest piece colour).
          if (known[i]) { out[q] = Math.round(colOf[i * 3] * 0.6); out[q + 1] = Math.round(colOf[i * 3 + 1] * 0.6); out[q + 2] = Math.round(colOf[i * 3 + 2] * 0.6); }
          else { out[q] = src[q]; out[q + 1] = src[q + 1]; out[q + 2] = src[q + 2]; }
        }
        out[q + 3] = 255;
        continue;
      }
      var P = pieces[pc2];
      var dxp = x - P.x, dyp = y - P.y;
      var uu = dxp * P.ca + dyp * P.sa, vv = -dxp * P.sa + dyp * P.ca;
      var ew = P.w / 2 - Math.abs(uu), eh = P.h / 2 - Math.abs(vv);
      var dEdge = Math.min(ew, eh);
      var gwP = Math.min(gw, Math.max(0.5, 0.2 * Math.min(P.w, P.h)));   // never more than a fifth of a small piece
      if (dEdge < gwP) {
        // grout around the piece
        var mR = P.r, mG = P.g, mB = P.b;
        if (o.gaps === 'sharp') { out[q] = src[q]; out[q + 1] = src[q + 1]; out[q + 2] = src[q + 2]; }
        else if (o.gaps === 'dark') { out[q] = DARK[0]; out[q + 1] = DARK[1]; out[q + 2] = DARK[2]; }
        else { out[q] = Math.round(mR * 0.6); out[q + 1] = Math.round(mG * 0.6); out[q + 2] = Math.round(mB * 0.6); }
        out[q + 3] = 255;
        continue;
      }
      var shade = 1;
      if (o.raised) {
        // The bevel tilts toward the nearest side; sides facing the top left light are brighter.
        var t = clamp((dEdge - gwP) / bw, 0, 1), slope = (1 - t) * 0.6;
        var nxl, nyl;
        if (ew < eh) { nxl = uu >= 0 ? 1 : -1; nyl = 0; } else { nxl = 0; nyl = vv >= 0 ? 1 : -1; }
        var lxl = Lx * P.ca + Ly * P.sa, lyl = -Lx * P.sa + Ly * P.ca;
        var diff = (nxl * lxl + nyl * lyl) * slope;
        shade = 1 + 0.32 * diff;
      }
      out[q] = clamp(Math.round(P.r * shade), 0, 255);
      out[q + 1] = clamp(Math.round(P.g * shade), 0, 255);
      out[q + 2] = clamp(Math.round(P.b * shade), 0, 255);
      out[q + 3] = 255;
    }
    return out;
  }

  // Pleria render entry point. src: RGBA bytes (width x height x 4). Returns out (RGBA bytes).
  function render(src, width, height, opts, out) {
    var o = normOpts(opts);
    out = out || new Uint8ClampedArray(src.length);
    return o.look === 'square' ? renderSquare(src, width, height, o, out) : renderFollow(src, width, height, o, out);
  }

  var api = { render: render, cellSize: cellSize, hash12: hash12, normOpts: normOpts, PRESETS: PRESETS, DARK: DARK };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else global.Pleria = api;
})(typeof self !== 'undefined' ? self : this);
