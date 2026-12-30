// Surroundings (settings.environment): the sky picture all round, and the light and reflections
// that come from it (docs/design/1.1b-render.md 5). Part of the "light" part of the look.
//
// An entry of assets.environments has a picture to look at (`uri`) and a small HDR file to light
// with (`light`). Without a light file, or when it cannot be read, the light comes from the picture:
// flatter, but shiny things are not black. On Low quality the entry's sky and ground colours give a
// plain light from above and below instead (no reflections).
//
// The part looks at scene.settings.environment in every frame and follows a new object there (a
// mood puts one). After changing fields in place, call update().

import {
  CanvasTexture, Color, DataTexture, EquirectangularReflectionMapping, HalfFloatType, HemisphereLight,
  LinearFilter, PMREMGenerator,
} from '../../vendor/three/three.module.js';
import { resolveUri } from '../resolve-uri.js';

/** A lighting picture is made from at most this many pixels across; larger files are shrunk first. */
const LIGHT_WIDTH = 256;
/** Pictures kept for a change back (a mood); the ones in use are never dropped. */
const KEEP = 4;

// ---- the HDR file ----

/**
 * A Radiance .hdr (RGBE) file as plain light, top row first.
 * @param {Uint8Array} bytes
 * @returns {{width: number, height: number, data: Float32Array}} three numbers per pixel
 */
export function decodeHdr(bytes) {
  let at = 0;
  const line = () => {
    let text = '';
    while (at < bytes.length && bytes[at] !== 10 && text.length < 512) text += String.fromCharCode(bytes[at++]);
    at += 1;
    return text;
  };
  const damaged = () => new Error('the light file is damaged, or not a .hdr file');
  if (!line().startsWith('#?')) throw damaged();
  while (line() !== '') if (at >= bytes.length) throw damaged();
  const size = /^-Y (\d+) \+X (\d+)$/.exec(line());
  if (!size) throw damaged();
  const height = Number(size[1]);
  const width = Number(size[2]);
  if (width < 1 || height < 1 || width > 8192 || height > 4096) throw new Error('the light file is too large');
  const data = new Float32Array(width * height * 3);
  const row = new Uint8Array(width * 4); // all red, then all green, blue and the shared exponent
  for (let y = 0; y < height; y++) {
    const packed = width >= 8 && bytes[at] === 2 && bytes[at + 1] === 2 && ((bytes[at + 2] << 8) | bytes[at + 3]) === width;
    if (packed) {
      at += 4;
      for (let plane = 0; plane < 4; plane++) {
        const end = (plane + 1) * width;
        for (let x = plane * width; x < end;) {
          let count = bytes[at++];
          const run = count > 128;
          if (run) count -= 128;
          if (!count || x + count > end || at >= bytes.length) throw damaged();
          if (run) row.fill(bytes[at++], x, x += count);
          else for (let i = 0; i < count; i++) row[x++] = bytes[at++];
        }
      }
    } else {
      if (at + width * 4 > bytes.length) throw damaged();
      for (let x = 0; x < width; x++) for (let c = 0; c < 4; c++) row[c * width + x] = bytes[at++];
    }
    for (let x = 0, o = y * width * 3; x < width; x++) {
      const e = row[3 * width + x];
      const k = e ? 2 ** (e - 136) : 0;
      for (let c = 0; c < 3; c++) data[o++] = row[c * width + x] * k;
    }
  }
  return { width, height, data };
}

/** Half the size, as often as needed to be no wider than `most`. */
export function shrink(picture, most = LIGHT_WIDTH) {
  let { width, height, data } = picture;
  while (width > most && height > 1) {
    const w = width >> 1;
    const h = height >> 1;
    const out = new Float32Array(w * h * 3);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        for (let c = 0; c < 3; c++) {
          const i = (2 * y * width + 2 * x) * 3 + c;
          out[(y * w + x) * 3 + c] = (data[i] + data[i + 3] + data[i + width * 3] + data[i + width * 3 + 3]) / 4;
        }
      }
    }
    width = w;
    height = h;
    data = out;
  }
  return { width, height, data };
}

/** One soft step along a line of `count` pixels, `step` numbers apart, into `out`. */
function soften(data, out, first, step, count, radius, wraps) {
  const index = (i) => first + step * (wraps ? (i + count) % count : Math.min(count - 1, Math.max(0, i)));
  for (let c = 0; c < 3; c++) {
    let sum = 0;
    for (let i = -radius; i <= radius; i++) sum += data[index(i) + c];
    for (let i = 0; i < count; i++) {
      out[first + step * i + c] = sum / (2 * radius + 1);
      sum += data[index(i + radius + 1) + c] - data[index(i - radius) + c];
    }
  }
}

/** A copy, `blur` (0 to 1) softer. A row near a pole covers less of the sphere, so it is softened further. */
export function blurPicture({ width, height, data }, blur) {
  const radius = Math.round((blur * width) / 8);
  if (radius < 1) return { width, height, data };
  let from = Float32Array.from(data);
  let to = new Float32Array(data.length);
  for (let pass = 0; pass < 3; pass++) {
    for (let y = 0; y < height; y++) {
      const wide = Math.round(radius / Math.sin((Math.PI * (y + 0.5)) / height));
      soften(from, to, y * width * 3, 3, width, Math.min((width - 1) >> 1, wide), true);
    }
    for (let x = 0; x < width; x++) soften(to, from, x * 3, width * 3, height, radius, false);
  }
  return { width, height, data: from };
}

const float = new Float32Array(1);
const bits = new Uint32Array(float.buffer);

/** A number of 0 or more as a 16-bit float. */
export function halfFloat(value) {
  float[0] = value < 65000 ? value : 65000;
  const x = bits[0];
  const e = (x >>> 23) - 112;
  if (e <= 0) return e < -10 ? 0 : ((x & 0x7fffff) | 0x800000) >> (14 - e);
  return (e << 10) | ((x & 0x7fffff) >> 13);
}

/** The pixels for the graphics card: tinted, four half floats each, bottom row first. */
export function lightPixels({ width, height, data }, tint) {
  const out = new Uint16Array(width * height * 4);
  const scale = [tint.r, tint.g, tint.b];
  for (let y = 0, o = 0; y < height; y++) {
    for (let x = 0, i = (height - 1 - y) * width * 3; x < width; x++, o += 4) {
      for (let c = 0; c < 3; c++) out[o + c] = halfFloat(data[i++] * scale[c]);
      out[o + 3] = 0x3c00; // 1
    }
  }
  return out;
}

// ---- reading files ----

async function readBytes(uri) {
  if (/^data:/i.test(uri)) {
    // No request: an exported page stays offline and quiet.
    const comma = uri.indexOf(',');
    const text = uri.slice(comma + 1);
    const plain = /;base64$/i.test(uri.slice(0, comma)) ? atob(text) : decodeURIComponent(text);
    return Uint8Array.from(plain, (c) => c.charCodeAt(0));
  }
  const response = await fetch(uri);
  if (!response.ok) throw new Error('the light file is missing');
  return new Uint8Array(await response.arrayBuffer());
}

function readImage(uri) {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('the picture could not be read'));
    if (!/^(data|blob):/i.test(uri)) image.crossOrigin = 'anonymous';
    image.src = uri;
  });
}

function drawn(image, width, height, tint) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  context.drawImage(image, 0, 0, width, height);
  if (tint) {
    // Multiplying screen colours is the same as multiplying light, as closely as anybody sees.
    context.globalCompositeOperation = 'multiply';
    context.fillStyle = tint;
    context.fillRect(0, 0, width, height);
  }
  return { canvas, context };
}

/** The picture to look at, as plain light, for surroundings without a readable light file. */
function lightFromImage(image) {
  const width = Math.min(LIGHT_WIDTH, image.width);
  const height = Math.max(1, Math.round(width / 2));
  const pixels = drawn(image, width, height).context.getImageData(0, 0, width, height).data;
  const data = new Float32Array(width * height * 3);
  for (let i = 0, o = 0; i < pixels.length; i += 4) {
    for (let c = 0; c < 3; c++) {
      const v = pixels[i + c] / 255;
      data[o++] = v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
    }
  }
  return { width, height, data };
}

// ---- what is drawn ----

/**
 * While `picture` is given, the scene shows it as background. A colour written meanwhile (a mood
 * fading the plain sky) is kept for later and does not push the picture away.
 */
function holdBackground(scene) {
  let shown = scene.background;
  let plain = shown;
  let sky = null;
  Object.defineProperty(scene, 'background', {
    configurable: true,
    enumerable: true,
    get: () => shown,
    set: (value) => {
      if (sky && value?.isColor) plain = value;
      else {
        shown = value;
        if (!sky) plain = value;
      }
    },
  });
  return {
    show(picture) {
      if (!sky && !picture) return;
      sky = picture;
      shown = picture ?? plain;
    },
    release() {
      const value = shown && shown === sky ? plain : shown;
      Object.defineProperty(scene, 'background', { configurable: true, enumerable: true, writable: true, value });
    },
  };
}

/**
 * The surroundings of one running game.
 * @param {object} options
 * @param {object} options.viewport the canvas and the renderer
 * @param {object} options.scene the running scene data (settings.environment, assets.environments)
 * @param {(message: string) => void} [options.warn]
 * @returns {{ready: Promise<void>, update(): Promise<void>, dispose(): void}}
 */
export function createEnvironment({ viewport, scene, loader, baseUrl, quality, warn = () => {} }) {
  const { renderer } = viewport;
  const world = viewport.scene;
  const resolve = (uri) => (loader?.resolveUri ? loader.resolveUri(uri) : resolveUri(uri, baseUrl));
  let low = (quality ?? scene.settings?.quality) === 'low';
  const before = {
    environment: world.environment,
    intensity: world.environmentIntensity,
    turn: world.environmentRotation.y,
    skyTurn: world.backgroundRotation.y,
    blur: world.backgroundBlurriness,
  };
  const images = new Map(); // uri -> promise of an image
  const pictures = new Map(); // id -> promise of the plain light of it
  const skies = new Map(); // id|tint -> texture
  const lights = new Map(); // id|tint|blur -> render target
  let maker = null;
  let background = null;
  let hemisphere = null;
  let lighting = null; // the render target in use
  let sky = null; // the texture in use
  let asked; // the settings object last followed
  let latest = 0;
  let closed = false;
  const said = new Set();
  const say = (message) => {
    if (!said.has(message)) warn(message);
    said.add(message);
  };

  const once = (cache, key, make) => {
    let value = cache.get(key);
    if (!value) {
      value = make();
      cache.set(key, value);
      value.catch?.(() => cache.delete(key));
    }
    return value;
  };
  const imageOf = (uri) => {
    const resolved = resolve(uri);
    return once(images, resolved, () => readImage(resolved));
  };

  /** The entry's light as numbers: from the light file, else from the picture. */
  function pictureOf(id, entry, name) {
    return once(pictures, id, async () => {
      if (entry.light) {
        try {
          return shrink(decodeHdr(await readBytes(resolve(entry.light))));
        } catch (error) {
          say(`The light of the surroundings "${name}" is taken from their picture, so it is flatter: ${error.message}.`);
        }
      }
      return lightFromImage(await imageOf(entry.uri));
    });
  }

  /** Keeps the newest `KEEP`; the one in use stays. */
  function trim(cache, used) {
    for (const [key, value] of cache) {
      if (cache.size <= KEEP) return;
      if (value === used) continue;
      value.dispose();
      cache.delete(key);
    }
  }

  function makeLighting(key, picture, tint, blur) {
    let target = lights.get(key);
    if (target) return target;
    const soft = blurPicture(picture, blur);
    const texture = new DataTexture(lightPixels(soft, new Color(tint)), soft.width, soft.height);
    texture.type = HalfFloatType;
    texture.mapping = EquirectangularReflectionMapping;
    texture.magFilter = texture.minFilter = LinearFilter;
    texture.needsUpdate = true;
    maker ??= new PMREMGenerator(renderer);
    target = maker.fromEquirectangular(texture);
    texture.dispose();
    lights.set(key, target);
    return target;
  }

  function makeSky(key, image, tint) {
    let texture = skies.get(key);
    if (texture) return texture;
    texture = new CanvasTexture(tint === '#ffffff' ? image : drawn(image, image.width, image.height, tint).canvas);
    texture.colorSpace = 'srgb';
    texture.mapping = EquirectangularReflectionMapping;
    skies.set(key, texture);
    return texture;
  }

  /** Put what the settings ask for into the three.js scene. Only the newest request arrives. */
  async function apply(settings) {
    const ticket = ++latest;
    const id = settings?.asset;
    const entry = id === undefined ? null : scene.assets?.environments?.[id];
    const show = entry ? settings.show === true : false;
    const power = entry ? (settings.light ?? 0) * (entry.strength ?? 1) : 0;
    const turn = ((settings?.turn ?? 0) * Math.PI) / 180;
    const blur = settings?.blur ?? 0;
    const tint = settings?.tint ?? '#ffffff';
    const name = entry?.name ?? id;
    const late = () => closed || ticket !== latest;

    let image = null;
    let picture = null;
    if (show) {
      try {
        image = await imageOf(entry.uri);
      } catch (error) {
        say(`The sky of the surroundings "${name}" cannot be shown: ${error.message}.`);
      }
    }
    if (power > 0 && !low) {
      try {
        picture = await pictureOf(id, entry, name);
      } catch (error) {
        say(`The surroundings "${name}" give no light: ${error.message}.`);
      }
    }
    if (late()) return;

    lighting = picture ? makeLighting(`${id}|${tint}|${blur}`, picture, tint, blur) : null;
    world.environment = lighting ? lighting.texture : before.environment;
    world.environmentIntensity = lighting ? power : before.intensity;
    world.environmentRotation.y = lighting ? turn : before.turn;

    if (low && power > 0) {
      if (!hemisphere) {
        hemisphere = new HemisphereLight();
        world.add(hemisphere);
      }
      const colour = new Color(tint);
      hemisphere.color.set(entry.sky ?? '#8fa8d0').multiply(colour);
      hemisphere.groundColor.set(entry.ground ?? '#6b6458').multiply(colour);
      hemisphere.intensity = Math.PI * power; // as bright as surroundings of that colour
    } else if (hemisphere) {
      world.remove(hemisphere);
      hemisphere = null;
    }

    sky = image ? makeSky(`${id}|${tint}`, image, tint) : null;
    if (sky) {
      background ??= holdBackground(world);
      world.backgroundBlurriness = blur;
      world.backgroundRotation.y = turn;
    } else {
      world.backgroundBlurriness = before.blur;
      world.backgroundRotation.y = before.skyTurn;
    }
    background?.show(sky);
    trim(lights, lighting);
    trim(skies, sky);
    viewport.requestRender?.();
  }

  function update() {
    asked = scene.settings?.environment;
    return apply(asked).catch((error) => say(`The surroundings could not be drawn. ${error.message}`));
  }

  // The lighting pictures were drawn by the graphics card and are empty after it was lost.
  function restore() {
    for (const target of lights.values()) target.dispose();
    lights.clear();
    maker = null;
    update();
  }
  renderer.domElement?.addEventListener('webglcontextrestored', restore);
  const offFrame = viewport.addFrameCallback?.(() => {
    if (scene.settings?.environment !== asked) update();
  });

  return {
    ready: update(),
    update,
    setQuality(nextQuality) {
      const nextLow = nextQuality === 'low';
      if (nextLow === low) return;
      low = nextLow;
      update();
    },
    dispose() {
      if (closed) return;
      closed = true;
      offFrame?.();
      renderer.domElement?.removeEventListener('webglcontextrestored', restore);
      // Put back only what is still this game's: a new one may have set its own already.
      if (lighting && world.environment === lighting.texture) {
        world.environment = before.environment;
        world.environmentIntensity = before.intensity;
        world.environmentRotation.y = before.turn;
      }
      if (sky && world.background === sky) {
        world.backgroundBlurriness = before.blur;
        world.backgroundRotation.y = before.skyTurn;
      }
      background?.release();
      if (hemisphere) world.remove(hemisphere);
      for (const target of lights.values()) target.dispose();
      for (const texture of skies.values()) texture.dispose();
      lights.clear();
      skies.clear();
      pictures.clear();
      images.clear();
      maker?.dispose();
      viewport.requestRender?.();
    },
  };
}
