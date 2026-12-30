// Mini Engine core: which model loaders a game has to carry.
// Plain ES module, no DOM.

import { isPlainObject } from './schema.js';

const GLB_MAGIC = 0x46546c67;
const DATA_URI = /^data:/i;
const BASE64_URI = /;base64\s*(?:,|$)/i;

/** Sniff a model's format from its first bytes: 'glb', 'fbx', 'gltf' or null when it cannot be told. */
export function sniffFormat(buffer) {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  const head = bytes.subarray(0, Math.min(64, bytes.byteLength));
  if (bytes.byteLength >= 12 && new DataView(bytes.buffer, bytes.byteOffset).getUint32(0, true) === GLB_MAGIC) return 'glb';
  const text = new TextDecoder().decode(head);
  if (text.startsWith('Kaydara FBX Binary') || /^\s*;\s*FBX/.test(text)) return 'fbx';
  if (/^\uFEFF?\s*\{/.test(text)) return 'gltf';
  return null;
}

// The extension of a URI, lowercased, or null: strip query and fragment first.
function uriExtension(uri) {
  const file = uri.split('?')[0].split('#')[0];
  const slash = file.lastIndexOf('/');
  const name = slash >= 0 ? file.slice(slash + 1) : file;
  const dot = name.lastIndexOf('.');
  return dot > 0 ? name.slice(dot).toLowerCase() : null;
}

// Turn a base64 data: body into bytes, in Node and in a browser.
function base64ToBytes(text) {
  if (typeof Buffer !== 'undefined') return Buffer.from(text, 'base64');
  const binary = atob(text);
  return Uint8Array.from(binary, (char) => char.charCodeAt(0));
}

// The format of one model asset: a data: URI is sniffed from its first bytes, a
// file is recognised by its ending, anything else cannot be told.
function formatOf(uri) {
  if (typeof uri !== 'string' || uri.length === 0) return null;
  if (DATA_URI.test(uri)) {
    const comma = uri.indexOf(',');
    if (comma === -1) return null;
    const head = uri.slice(comma + 1);
    const bytes = BASE64_URI.test(uri.slice(0, comma)) ? base64ToBytes(head) : new TextEncoder().encode(head);
    const sniffed = sniffFormat(bytes);
    return sniffed === 'glb' ? 'gltf' : sniffed;
  }
  const ext = uriExtension(uri);
  if (ext === '.glb' || ext === '.gltf') return 'gltf';
  if (ext === '.fbx') return 'fbx';
  return null;
}

/**
 * The model loader parts a scene needs: 'gltf' when it has a glTF or GLB model,
 * 'fbx' when it has an FBX model, in that order; both when a model's format
 * cannot be told from its URI. Every entry of assets.models counts, used or not
 * (a script may spawn it).
 * @param {object} sceneData a Scene or plain scene data
 * @returns {Array<'gltf'|'fbx'>}
 */
export function modelParts(sceneData) {
  const models = isPlainObject(sceneData?.assets?.models) ? sceneData.assets.models : {};
  let gltf = false;
  let fbx = false;
  for (const entry of Object.values(models)) {
    const format = entry && typeof entry === 'object' ? formatOf(entry.uri) : null;
    if (format === 'fbx') fbx = true;
    else if (format === 'gltf') gltf = true;
    else {
      gltf = true;
      fbx = true;
    }
  }
  const parts = [];
  if (gltf) parts.push('gltf');
  if (fbx) parts.push('fbx');
  return parts;
}
