// Turning files into scene assets. Imported files are kept inside the scene as data: URIs,
// so one saved file is the whole scene (docs/STATUS.md, D7).

import { el } from './dom.js';
import { compressModelFile } from './model-compress.js';

export const MAX_FILE_MB = 40;

const KIND_BY_EXTENSION = {
  glb: 'models', gltf: 'models', fbx: 'models',
  png: 'textures', jpg: 'textures', jpeg: 'textures', webp: 'textures', gif: 'textures', avif: 'textures',
  mp3: 'audio', ogg: 'audio', wav: 'audio', m4a: 'audio', aac: 'audio', flac: 'audio', opus: 'audio', aiff: 'audio', aif: 'audio',
  mp4: 'videos', webm: 'videos', ogv: 'videos', m4v: 'videos',
};
const MIME_BY_EXTENSION = {
  glb: 'model/gltf-binary', gltf: 'model/gltf+json', fbx: 'application/octet-stream',
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif', avif: 'image/avif',
  mp3: 'audio/mpeg', ogg: 'audio/ogg', wav: 'audio/wav', m4a: 'audio/mp4',
  aac: 'audio/aac', flac: 'audio/flac', opus: 'audio/ogg', aiff: 'audio/aiff', aif: 'audio/aiff',
  mp4: 'video/mp4', webm: 'video/webm', ogv: 'video/ogg', m4v: 'video/mp4',
};
export const ACCEPT = {
  models: '.glb,.gltf,.fbx,model/gltf-binary',
  textures: 'image/png,image/jpeg,image/webp,.png,.jpg,.jpeg,.webp',
  audio: 'audio/*,.mp3,.ogg,.wav,.m4a,.aac,.flac,.opus,.aiff,.aif',
  videos: 'video/mp4,video/webm,video/ogg,.mp4,.webm,.ogv,.m4v',
};

const extension = (name) => /\.([a-z0-9]+)(?:[?#]|$)/i.exec(name)?.[1]?.toLowerCase() ?? '';

export const kindOfFile = (file) => (extension(file.name) === 'json' ? 'scene' : KIND_BY_EXTENSION[extension(file.name)] ?? null);

export function blobToDataUri(blob, mime) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(new Error('The file could not be read.'));
    reader.readAsDataURL(mime ? new Blob([blob], { type: mime }) : blob);
  });
}

/** `base`, or "base-2" and so on while that id is taken. */
export function freeId(base, taken) {
  let id = base;
  for (let n = 2; taken(id); n++) id = `${base}-${n}`;
  return id;
}

/** -> { kind, id, name, ratio, uri }. `taken` says whether an asset id is already used. */
export async function readAssetFile(file, taken) {
  const kind = kindOfFile(file);
  if (!kind && /\.(mov|avi|mkv|wmv)$/i.test(file.name)) throw new Error(`“${file.name}” is a kind of video this editor cannot use. Save it as MP4 or WebM and add that.`);
  if (!kind || kind === 'scene') throw new Error(`“${file.name}” is not a model, picture, sound or video this editor can use.`);
  if (file.size > MAX_FILE_MB * 1024 * 1024) throw new Error(`“${file.name}” is larger than ${MAX_FILE_MB} MB. Use a smaller version.`);
  const name = file.name.replace(/\.[^.]+$/, '').slice(0, 120) || 'File';
  const base = name.toLowerCase().replace(/[^a-z0-9_.-]+/g, '-').replace(/^[^a-z0-9]+|-+$/g, '').slice(0, 48) || kind;
  const source = kind === 'models' ? await compressModelFile(file) : file;
  return { kind, id: freeId(base, (id) => taken(kind, id)), name, ratio: file.ratio ?? 1, uri: await blobToDataUri(source, MIME_BY_EXTENSION[extension(file.name)]) };
}

/** An ALAC track says so in its sample entry: the name, six zero bytes and the number 1. */
function isAlac(bytes) {
  const mark = [0x61, 0x6c, 0x61, 0x63, 0, 0, 0, 0, 0, 0, 0, 1];
  for (let at = bytes.indexOf(0x61); at >= 0; at = bytes.indexOf(0x61, at + 1)) {
    if (mark.every((byte, i) => bytes[at + i] === byte)) return true;
  }
  return false;
}

/**
 * What to tell someone about a sound that players may not hear, or null. The browser is asked to
 * decode it, so this is true for this browser; AIFF and ALAC are named even when it can, because
 * Chrome cannot.
 */
export async function soundWarning(uri, baseUrl) {
  let buffer;
  try {
    const response = await fetch(new URL(uri, baseUrl ?? location.href));
    if (!response.ok) return null; // a missing file is reported by the loader
    buffer = await response.arrayBuffer();
  } catch {
    return null;
  }
  const bytes = new Uint8Array(buffer);
  const start = String.fromCharCode(...bytes.subarray(0, 12));
  const kind = /^FORM....AIF[FC]/s.test(start) ? 'AIFF' : start.slice(4, 8) === 'ftyp' && isAlac(bytes) ? 'ALAC' : null;
  let plays = true;
  try {
    await new OfflineAudioContext(1, 1, 44100).decodeAudioData(buffer);
  } catch {
    plays = false;
  }
  if (!plays) return `This browser cannot play ${kind ?? 'this sound format'}. Use WAV or FLAC.`;
  return kind ? `Chrome cannot play ${kind}, so some players will hear nothing. Use WAV or FLAC.` : null;
}

const MAX_PICTURE = 2048;
/** Quality for JPEG pictures turned into WebP. Measured in tests/editor/files-pictures.browser.mjs. */
export const WEBP_QUALITY = 0.9;
/** Worst colour error (0-255) allowed for a JPEG turned into WebP. Hard-edged colour text measured 32: refused. */
export const WEBP_MAX_ERROR = 12;

/**
 * Worst and average colour error (0-255, alpha ignored) between two pictures of the same size.
 * -> { mean, max }
 */
export function pictureError(a, b) {
  let sum = 0;
  let max = 0;
  let count = 0;
  for (let i = 0; i < a.length && i < b.length; i++) {
    if (i % 4 === 3) continue;
    const d = Math.abs(a[i] - b[i]);
    sum += d;
    count++;
    if (d > max) max = d;
  }
  return { mean: count ? sum / count : 0, max };
}

/**
 * Keeps the re-encoded picture only when the browser really wrote WebP (some browsers fall back to
 * PNG for toBlob), it is smaller than the original, and its worst colour error is within WEBP_MAX_ERROR.
 * Otherwise the original stays as it was.
 */
export function keepSmallerPicture(original, encoded, error) {
  if (!encoded || encoded.type !== 'image/webp' || encoded.size >= original.size) return original;
  if (!error || error.max > WEBP_MAX_ERROR) return original;
  return encoded;
}

/**
 * Encodes a canvas in the first of `types` that the browser really writes. Safari, for one, cannot
 * write WebP and gives PNG instead, which can be far larger. -> a Blob, or null if nothing worked.
 */
export async function encodeWithFallback(canvas, types, quality) {
  let other = null;
  for (const type of types) {
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, type, quality));
    if (!blob) continue;
    if (blob.type === type) return blob;
    other ??= blob;
  }
  return other;
}

const pixelsOf = (source) => {
  const canvas = el('canvas');
  canvas.width = source.width;
  canvas.height = source.height;
  const ctx = canvas.getContext('2d');
  ctx.drawImage(source, 0, 0);
  return ctx.getImageData(0, 0, canvas.width, canvas.height).data;
};

/**
 * Phone photos are far larger than a 3D scene needs; a scene full of them would not open on a phone.
 * Caps the longest side at maxSide (default 2048). PNG is never re-encoded unless it is resized.
 */
export async function shrinkPicture(file, maxSide = MAX_PICTURE) {
  let image;
  try {
    image = await createImageBitmap(file);
  } catch {
    throw new Error('The picture is damaged or of a kind this browser cannot read.');
  }
  const { width, height } = image;
  const factor = maxSide / Math.max(width, height);
  let result = file;
  if (factor < 1) {
    // Too big for a scene: resized in the same kind of file, so a normal map or pixel art stays lossless.
    const canvas = el('canvas');
    canvas.width = Math.round(width * factor);
    canvas.height = Math.round(height * factor);
    canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height);
    const types = /png/i.test(file.type) ? ['image/png'] : /webp/i.test(file.type) ? ['image/webp', 'image/png'] : ['image/jpeg', 'image/png'];
    const blob = await encodeWithFallback(canvas, types, 0.92);
    if (blob) result = new File([blob], file.name.replace(/\.[^.]+$/, `.${blob.type.split('/')[1]}`), { type: blob.type });
  } else if (/^image\/jpeg$/i.test(file.type) || /\.jpe?g$/i.test(file.name)) {
    // A JPEG is already lossy; WebP is used only when smaller. PNG is never re-encoded (normal maps, pixel art, text).
    const canvas = el('canvas');
    canvas.width = width;
    canvas.height = height;
    canvas.getContext('2d').drawImage(image, 0, 0);
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/webp', WEBP_QUALITY));
    let error = null;
    if (blob && blob.type === 'image/webp' && blob.size < file.size) {
      const decoded = await createImageBitmap(blob);
      error = pictureError(pixelsOf(image), pixelsOf(decoded));
      decoded.close();
    }
    const kept = keepSmallerPicture(file, blob, error);
    if (kept !== file) result = new File([kept], file.name.replace(/\.[^.]+$/, '.webp'), { type: 'image/webp' });
  }
  image.close();
  result.ratio = width / height;
  return result;
}

/** As a browser reads an address: tabs, line breaks and outer spaces do not count. */
const asRead = (uri) => uri.replace(/[\t\n\r]/g, '').trim();
/** Not beside the scene file. A browser takes \\host for //host, which is another server. */
const isAbsolute = (uri) => /^([a-z][a-z0-9+.-]*:|[\\/]{2})/i.test(asRead(uri));

/**
 * What an <img> may do with a reference picture's address from a scene file.
 * -> { src } to show it, { internet } to ask first, or null to refuse it.
 */
export function pictureAddress(uri, baseUrl) {
  const text = asRead(uri);
  if (/^data:/i.test(text)) return /^data:image\//i.test(text) ? { src: text } : null;
  let url;
  try {
    url = new URL(text, baseUrl);
  } catch {
    return null;
  }
  if (!isAbsolute(text) && url.origin === new URL(baseUrl).origin) return { src: url.href };
  return url.protocol === 'http:' || url.protocol === 'https:' ? { internet: url.href } : null;
}

const EXTERNAL_KINDS = ['models', 'textures', 'audio', 'references', 'videos', 'environments'];
const INLINE_MIME = MIME_BY_EXTENSION;

/**
 * Copy of the scene data with files that sit beside the scene pulled in as data: URIs.
 * -> { data, missing: [asset names] }
 */
export async function inlineAssets(data, baseUrl) {
  const copy = structuredClone(data);
  const missing = [];
  const pull = async (uri) => {
    const response = await fetch(new URL(uri, baseUrl ?? location.href));
    if (!response.ok) throw new Error(String(response.status));
    return blobToDataUri(await response.blob(), INLINE_MIME[extension(uri)]);
  };
  for (const kind of EXTERNAL_KINDS) {
    for (const [id, asset] of Object.entries(copy.assets?.[kind] ?? {})) {
      let failed = false;
      for (const field of kind === 'environments' ? ['uri', 'light'] : ['uri']) {
        if (!asset[field] || isAbsolute(asset[field])) continue;
        try {
          asset[field] = await pull(asset[field]);
        } catch {
          failed = true;
        }
      }
      if (failed) missing.push(asset.name || id);
    }
  }
  return { data: copy, missing };
}

export const hasRelativeAssets = (data) => EXTERNAL_KINDS
  .some((kind) => Object.values(data.assets?.[kind] ?? {}).some((asset) => !isAbsolute(asset.uri) || (kind === 'environments' && Boolean(asset.light) && !isAbsolute(asset.light))));
