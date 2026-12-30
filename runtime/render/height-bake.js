// Displacement that cannot tear. A closed built-in shape has copies of its corners and edges (one per
// face, one per UV seam), and each copy would move by its own picture sample and its own normal, so the
// surface splits open. Here every copy at one position gets the same height (the mean of their samples)
// and the same direction (the mean of their normals), so they move together.
// The heights are read from the picture's pixels on the CPU, so exported files work offline.
import { BufferAttribute } from '../../vendor/three/three.module.js';

const READS = new WeakMap();

/**
 * Grey values of a picture as { width, height, data, channels }, or null while it cannot be read.
 * A picture that is not decoded yet is not cached, so it is read again later.
 * @param {object} image an image element, an ImageBitmap, or { data, width, height } of a data texture
 */
export function picturePixels(image) {
  if (!image || !image.width || !image.height) return null;
  if (READS.has(image)) return READS.get(image);
  if (image.complete === false) return null;
  let pixels = null;
  if (image.data) {
    pixels = { width: image.width, height: image.height, data: image.data, channels: image.data.length / (image.width * image.height) };
  } else if (typeof document !== 'undefined') {
    try {
      const canvas = document.createElement('canvas');
      canvas.width = image.width;
      canvas.height = image.height;
      const pen = canvas.getContext('2d', { willReadFrequently: true });
      pen.drawImage(image, 0, 0);
      pixels = { width: image.width, height: image.height, data: pen.getImageData(0, 0, image.width, image.height).data, channels: 4 };
    } catch {
      pixels = null; // a picture from another site may refuse to be read
    }
  }
  READS.set(image, pixels);
  return pixels;
}

/** The grey value (0 to 1) at a UV position, bilinear, repeating. The first channel is the height. */
export function greyAt(pixels, u, v, flipY = true) {
  const { width, height, data, channels } = pixels;
  const su = u - Math.floor(u);
  const sv = v - Math.floor(v);
  const x = su * width - 0.5;
  const y = (flipY ? 1 - sv : sv) * height - 0.5;
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const fx = x - x0;
  const fy = y - y0;
  const scale = data instanceof Float32Array || data instanceof Float64Array ? 1 : 1 / 255;
  const at = (i, j) => {
    const xi = ((x0 + i) % width + width) % width;
    const yi = ((y0 + j) % height + height) % height;
    return data[(yi * width + xi) * channels] * scale;
  };
  const top = at(0, 0) * (1 - fx) + at(1, 0) * fx;
  const bottom = at(0, 1) * (1 - fx) + at(1, 1) * fx;
  return top * (1 - fy) + bottom * fy;
}

const KEY = (value) => Math.round(value * 1e4);

/**
 * A copy of a shape with two attributes: heightValue (0 to 1, the welded height, 0.5 = no move) and
 * heightDir (the welded direction, unit length). Coincident vertices get identical values.
 * @param {object} base the shape's geometry; it is not changed
 * @param {object|null} pixels from picturePixels(); null gives a flat result (0.5 everywhere)
 * @param {{tiling?: number[], offset?: number[], flipY?: boolean}} [picture] how the picture is laid on the shape
 */
export function bakeHeights(base, pixels, { tiling = [1, 1], offset = [0, 0], flipY = true } = {}) {
  const geometry = base.clone();
  const { position, normal, uv } = geometry.attributes;
  const count = position.count;
  const sums = new Map();
  const keys = new Array(count);
  const heights = new Float32Array(count);
  for (let i = 0; i < count; i += 1) {
    const h = pixels && uv
      ? greyAt(pixels, uv.getX(i) * tiling[0] + offset[0], uv.getY(i) * tiling[1] + offset[1], flipY)
      : 0.5;
    heights[i] = h;
    const key = `${KEY(position.getX(i))},${KEY(position.getY(i))},${KEY(position.getZ(i))}`;
    keys[i] = key;
    let sum = sums.get(key);
    if (!sum) sums.set(key, (sum = { h: 0, n: 0, x: 0, y: 0, z: 0, c: 0 }));
    sum.h += h;
    sum.c += 1;
    if (normal) {
      sum.x += normal.getX(i);
      sum.y += normal.getY(i);
      sum.z += normal.getZ(i);
    }
  }
  const value = new Float32Array(count);
  const dir = new Float32Array(count * 3);
  for (let i = 0; i < count; i += 1) {
    const sum = sums.get(keys[i]);
    value[i] = sum.h / sum.c;
    let x = sum.x;
    let y = sum.y;
    let z = sum.z;
    let length = Math.hypot(x, y, z);
    if (length < 1e-9 && normal) {
      x = normal.getX(i);
      y = normal.getY(i);
      z = normal.getZ(i);
      length = Math.hypot(x, y, z) || 1;
    } else if (length < 1e-9) {
      length = 1;
    }
    dir[i * 3] = x / length;
    dir[i * 3 + 1] = y / length;
    dir[i * 3 + 2] = z / length;
  }
  geometry.setAttribute('heightValue', new BufferAttribute(value, 1));
  geometry.setAttribute('heightDir', new BufferAttribute(dir, 3));
  return geometry;
}
