// Mini Engine core: read animation clip metadata from .glb / .gltf files.
// Zero dependencies: reads the GLB container and the glTF JSON only, no geometry decode.

import { EngineError } from './errors.js';

const GLB_MAGIC = 0x46546c67; // 'glTF' little-endian
const CHUNK_JSON = 0x4e4f534a; // 'JSON'
const CHUNK_BIN = 0x004e4942; // 'BIN\0'
const CLIP_NAME_MAX = 120;

function toBytes(input) {
  if (input instanceof Uint8Array) return input;
  if (input instanceof ArrayBuffer) return new Uint8Array(input);
  if (ArrayBuffer.isView(input)) return new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
  return null;
}

function listLength(value) {
  return Array.isArray(value) ? value.length : 0;
}

function round6(value) {
  return Math.round(value * 1e6) / 1e6;
}

function accessorMax(accessor, bufferView, bin) {
  if (!accessor || typeof accessor !== 'object') return null;
  if (Array.isArray(accessor.max) && typeof accessor.max[0] === 'number' && Number.isFinite(accessor.max[0])) {
    return accessor.max[0];
  }
  // Fallback for GLB files that omit accessor.max: read FLOAT scalar input data.
  if (!bin || !bufferView || accessor.componentType !== 5126) return null;
  if (!Number.isInteger(accessor.count) || accessor.count <= 0) return null;
  if (accessor.sparse) return null;
  const base = (bufferView.byteOffset || 0) + (accessor.byteOffset || 0);
  const stride = bufferView.byteStride && bufferView.byteStride > 0 ? bufferView.byteStride : 4;
  const view = new DataView(bin.buffer, bin.byteOffset, bin.byteLength);
  let max = -Infinity;
  for (let i = 0; i < accessor.count; i++) {
    const pos = base + i * stride;
    if (pos + 4 > bin.byteLength) break;
    const value = view.getFloat32(pos, true);
    if (Number.isFinite(value) && value > max) max = value;
  }
  return max === -Infinity ? null : max;
}

/**
 * Clip names that are not empty, at most 120 characters and unique: a scene refuses anything else, and
 * exporters do write one name twice. The same rule as uniqueClipNames in runtime/assets.js, which has to
 * find these clips again.
 */
function clipNames(animations) {
  const used = new Set();
  return animations.map((anim, index) => {
    const raw = anim?.name;
    const base = (typeof raw === 'string' && raw.trim().length > 0 ? raw : `clip_${index + 1}`).slice(0, CLIP_NAME_MAX);
    let name = base;
    for (let n = 2; used.has(name); n++) {
      const suffix = ` ${n}`;
      name = base.slice(0, CLIP_NAME_MAX - suffix.length) + suffix;
    }
    used.add(name);
    return name;
  });
}

function extractAnimations(gltf, bin) {
  const animations = Array.isArray(gltf.animations) ? gltf.animations : [];
  const accessors = Array.isArray(gltf.accessors) ? gltf.accessors : [];
  const views = Array.isArray(gltf.bufferViews) ? gltf.bufferViews : [];
  const names = clipNames(animations);
  const clips = [];
  for (let i = 0; i < animations.length; i++) {
    const anim = animations[i] || {};
    const name = names[i];
    const channels = Array.isArray(anim.channels) ? anim.channels : [];
    const samplers = Array.isArray(anim.samplers) ? anim.samplers : [];
    let duration = 0;
    for (const channel of channels) {
      if (!channel || !Number.isInteger(channel.sampler)) continue;
      const sampler = samplers[channel.sampler];
      if (!sampler || !Number.isInteger(sampler.input)) continue;
      const accessor = accessors[sampler.input];
      const t = accessorMax(accessor, accessor ? views[accessor.bufferView] : null, bin);
      if (t !== null && t > duration) duration = t;
    }
    clips.push({ name, duration: round6(duration), tracks: channels.length });
  }
  return clips;
}

/**
 * Inspect a glTF 2.0 / GLB model for animation clip metadata.
 * @param {string|Uint8Array|ArrayBuffer} input GLB bytes, or .gltf JSON text / bytes
 * @returns {{format: 'glb'|'gltf', animations: Array<{name: string, duration: number, tracks: number}>, counts: {nodes: number, meshes: number, materials: number, skins: number, animations: number}}}
 */
export function inspectModel(input) {
  let text;
  let bin = null;
  let format;

  if (typeof input === 'string') {
    text = input;
    format = 'gltf';
  } else {
    const bytes = toBytes(input);
    if (!bytes) throw new EngineError('INVALID_MODEL', 'inspectModel expects GLB bytes (Uint8Array or ArrayBuffer) or .gltf JSON text.');
    const isGlb = bytes.byteLength >= 12 && new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(0, true) === GLB_MAGIC;
    if (isGlb) {
      const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      const version = view.getUint32(4, true);
      if (version !== 2) throw new EngineError('INVALID_MODEL', `Unsupported GLB version ${version}; only glTF 2.0 is supported.`);
      const total = view.getUint32(8, true);
      if (total < 20 || total > bytes.byteLength) throw new EngineError('INVALID_MODEL', 'Not a valid GLB file: header length does not match the file size.');
      let offset = 12;
      let jsonChunk = null;
      while (offset + 8 <= total) {
        const length = view.getUint32(offset, true);
        const type = view.getUint32(offset + 4, true);
        const start = offset + 8;
        if (start + length > total) throw new EngineError('INVALID_MODEL', 'Not a valid GLB file: a chunk overruns the file.');
        if (type === CHUNK_JSON && jsonChunk === null) jsonChunk = bytes.subarray(start, start + length);
        else if (type === CHUNK_BIN && bin === null) bin = bytes.subarray(start, start + length);
        offset = start + length;
      }
      if (!jsonChunk) throw new EngineError('INVALID_MODEL', 'Not a valid GLB file: the JSON chunk is missing.');
      text = new TextDecoder('utf-8').decode(jsonChunk);
      format = 'glb';
    } else {
      text = new TextDecoder('utf-8').decode(bytes);
      format = 'gltf';
    }
  }

  let gltf;
  try {
    gltf = JSON.parse(text);
  } catch (err) {
    throw new EngineError('INVALID_MODEL', `Not a valid glTF/GLB file: JSON could not be read (${err.message}).`);
  }
  if (!gltf || typeof gltf !== 'object' || !gltf.asset || typeof gltf.asset.version !== 'string') {
    throw new EngineError('INVALID_MODEL', 'Not a valid glTF/GLB file: missing "asset.version".');
  }
  if (!gltf.asset.version.startsWith('2.')) {
    throw new EngineError('INVALID_MODEL', `Unsupported glTF version ${gltf.asset.version}; only 2.x is supported.`);
  }

  return {
    format,
    animations: extractAnimations(gltf, bin),
    counts: {
      nodes: listLength(gltf.nodes),
      meshes: listLength(gltf.meshes),
      materials: listLength(gltf.materials),
      skins: listLength(gltf.skins),
      animations: listLength(gltf.animations),
    },
  };
}
