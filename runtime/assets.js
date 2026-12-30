// Asset loader: models, textures, audio and video for Mini Engine.
// Each asset is loaded once and shared. Scene files are untrusted: error messages carry the
// asset name only, never the URI (it can be a data: URI of many megabytes).
//
//   const loader = createAssetLoader({ baseUrl, onError });
//   loader.setScene(sceneData);                       // cheap, call after every change
//   const { scene, animations } = await loader.loadModel(assetId, uri);  // takes one reference
//   loader.release('models', assetId);                // gives it back
//   loader.getTexture(assetId);                       // Texture, or null until it arrives
//   loader.onTextureChange((assetId, textureOrNull) => {});
//   const video = await loader.loadVideo(assetId);     // muted, inline, one per asset
//   loader.release('videos', assetId);                 // at zero uses it stops and frees its source
//
// The models returned are shared sources: clone them (SkeletonUtils.clone) before use.

import * as THREE from '../vendor/three/three.module.js';
import { sniffFormat } from '../core/model-parts.js';
import { importGLTFLoader as defaultImportGLTFLoader, importFBXLoader as defaultImportFBXLoader } from './import-models.js';
import { isAbsoluteUri as isAbsolute, resolveUri } from './resolve-uri.js';

const KINDS = { model: 'models', models: 'models', texture: 'textures', textures: 'textures', audio: 'audio', video: 'videos', videos: 'videos' };
const LABELS = { models: 'Model', textures: 'Texture', audio: 'Sound', videos: 'Video' };
const CLIP_NAME_MAX = 120;
const GLB_MAGIC = 0x46546c67;
const CHUNK_JSON = 0x4e4f534a;
// One white pixel, shown instead of a picture that an imported FBX file cannot reach.
const WHITE_PIXEL = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAC0lEQVR4nGP4DwQACfsD/fteaysAAAAASUVORK5CYII=';

export class AssetError extends Error {
  constructor(message, { kind, assetId, code } = {}) {
    super(message);
    this.name = 'AssetError';
    this.kind = kind;
    this.assetId = assetId;
    this.code = code ?? 'LOAD_FAILED';
  }
}

// A failure whose text is safe to show: written here, never copied from the browser or three.js.
class Reason extends Error {
  constructor(text, code) {
    super(text);
    this.code = code;
  }
}

/** Clip metadata in the shape the scene's `animator.clips` uses. */
export function describeClips(animations) {
  return (animations ?? []).map((clip) => ({
    name: clip.name,
    duration: Math.round(Math.max(0, clip.duration) * 1e6) / 1e6,
    tracks: clip.userData?.tracks ?? clip.tracks.length,
  }));
}

/** Clip names that are non-empty, at most 120 characters and unique. */
export function uniqueClipNames(rawNames) {
  const used = new Set();
  return rawNames.map((raw, index) => {
    let base = typeof raw === 'string' && raw.trim().length > 0 ? raw : `clip_${index + 1}`;
    base = base.slice(0, CLIP_NAME_MAX);
    let name = base;
    for (let n = 2; used.has(name); n++) {
      const suffix = ` ${n}`;
      name = base.slice(0, CLIP_NAME_MAX - suffix.length) + suffix;
    }
    used.add(name);
    return name;
  });
}

const isInline = (uri) => /^(data|blob):/i.test(uri);



function readGltfJson(buffer, format) {
  try {
    if (format === 'gltf') return JSON.parse(new TextDecoder().decode(buffer));
    const view = new DataView(buffer);
    const total = view.getUint32(8, true);
    const length = view.getUint32(12, true);
    if (view.getUint32(4, true) !== 2 || total > buffer.byteLength) throw new Error('bad header');
    if (view.getUint32(16, true) !== CHUNK_JSON || 20 + length > total) throw new Error('bad chunk');
    return JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, 20, length)));
  } catch {
    throw new Reason('the file is damaged or incomplete', 'INVALID_MODEL');
  }
}

function checkSupported(json, inline) {
  if (!json || typeof json !== 'object' || !String(json.asset?.version ?? '').startsWith('2.')) {
    throw new Reason('it is not a glTF 2.0 or GLB model', 'INVALID_MODEL');
  }
  const used = Array.isArray(json.extensionsUsed) ? json.extensionsUsed : [];
  const required = Array.isArray(json.extensionsRequired) ? json.extensionsRequired : [];
  const unsupported = [];
  // three.js refuses Draco even when it is optional; the other two have fallbacks then.
  if (used.includes('KHR_draco_mesh_compression') || required.includes('KHR_draco_mesh_compression')) unsupported.push('Draco');
  if (required.includes('EXT_meshopt_compression') || required.includes('KHR_meshopt_compression')) unsupported.push('meshopt');
  if (required.includes('KHR_texture_basisu')) unsupported.push('KTX2 texture');
  if (unsupported.length > 0) {
    throw new Reason(
      `it uses ${unsupported.join(' and ')} compression, which is not supported. Export it again without compression`,
      'UNSUPPORTED_COMPRESSION',
    );
  }
  if (inline) {
    const external = (list) => Array.isArray(list)
      && list.some((item) => typeof item?.uri === 'string' && !isAbsolute(item.uri));
    if (external(json.buffers)) {
      throw new Reason('it keeps its data in separate files. Import a single .glb file instead', 'EXTERNAL_FILES');
    }
  }
}

// Animation tracks find their target by name, and clones get new uuids, so every
// object needs a name before the model is cloned.
function nameNodes(root, animations) {
  const renamed = new Map();
  let n = 0;
  root.traverse((object) => {
    if (object.name) return;
    object.name = `me_node_${n++}`;
    renamed.set(object.uuid, object.name);
  });
  if (renamed.size === 0) return;
  for (const clip of animations) {
    for (const track of clip.tracks) {
      const dot = track.name.indexOf('.');
      const name = renamed.get(track.name.slice(0, dot));
      if (name) track.name = name + track.name.slice(dot);
    }
  }
}

function destroyModel(model) {
  const geometries = new Set();
  const materials = new Set();
  const textures = new Set();
  const skeletons = new Set();
  model?.scene?.traverse((object) => {
    if (object.geometry) geometries.add(object.geometry);
    if (object.skeleton) skeletons.add(object.skeleton);
    for (const material of [object.material].flat()) {
      if (!material) continue;
      materials.add(material);
      for (const value of Object.values(material)) if (value?.isTexture) textures.add(value);
    }
  });
  for (const item of geometries) item.dispose();
  for (const item of materials) item.dispose();
  for (const item of skeletons) item.dispose();
  for (const item of textures) {
    item.dispose();
    item.image?.close?.();
  }
}

function loadImageElement(url) {
  return new Promise((resolve, reject) => {
    if (typeof Image === 'undefined') {
      reject(new Error('no image support'));
      return;
    }
    const image = new Image();
    if (!isInline(url)) image.crossOrigin = 'anonymous';
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('image failed'));
    image.src = url;
  });
}

function createVideoElement() {
  if (!globalThis.document?.createElement) throw 0;
  return document.createElement('video');
}

// A video for a screen is always silent at first and plays inside its rectangle,
// also on a phone. Sound needs a click, and the screen owner unmutes it then.
function prepareVideo(video) {
  video.muted = video.defaultMuted = video.playsInline = true;
  video.setAttribute?.('playsinline', '');
  video.preload = 'auto';
  return video;
}

// The browser's own words may quote the address, so only the error number is used.
function mediaReason(error) {
  switch (error?.code) {
    case 1: return 'the video was stopped';
    case 2: return 'the download was cut off';
    case 3: return 'this browser cannot play that video format';
    case 4: return 'the file could not be found or its format is not supported';
    default: return 'the video could not be played';
  }
}

function startVideo(video, uri, baseUrl, patience, wanted = () => true) {
  return new Promise((resolve, reject) => {
    let settled = false;
    let quiet = 0;
    // A data: URI is turned into a blob first. That can take more than a second for a big video, and
    // the source is not set until it is done, so the watchdog must not count that time as "let go".
    let decoding = false;
    // Only quiet seconds count: a slow download reports progress, and a page that nobody looks at
    // may not load videos at all.
    const clock = patience > 0 ? setInterval(() => {
      if (!video.src && !decoding) finish(reject, new Reason(mediaReason({ code: 1 }), 'BAD_VIDEO')); // let go in the meantime
      else if (!globalThis.document?.hidden && ++quiet >= patience) finish(reject, new Reason(`it did not answer for ${patience} seconds`, 'VIDEO_TIMEOUT'));
    }, 1000) : null;
    clock?.unref?.(); // Node must not wait for it
    const heard = () => { quiet = 0; };
    const finish = (fn, value) => {
      if (settled) return;
      settled = true;
      clearInterval(clock);
      video.removeEventListener?.('progress', heard);
      video.removeEventListener?.('loadedmetadata', ready);
      video.removeEventListener?.('error', failed);
      fn(value);
    };
    const ready = () => finish(resolve, video);
    const failed = () => finish(reject, new Reason(mediaReason(video.error), 'BAD_VIDEO'));
    video.addEventListener?.('progress', heard);
    video.addEventListener?.('loadedmetadata', ready);
    video.addEventListener?.('error', failed);
    const resolved = resolveUri(uri, baseUrl);
    const setSrc = (s) => { if (!settled) { video.src = s; if (video.readyState >= 1) ready(); } };
    if (!isInline(uri)) video.crossOrigin = 'anonymous';
    // A video let go while it decodes gets no source and no blob URL (nothing would ever revoke it).
    const letGo = () => { finish(reject, new Reason('the video was let go while it loaded', 'LET_GO')); };
    if (resolved.startsWith('data:')) {
      decoding = true;
      fetch(resolved).then((r) => r.blob()).then((b) => {
        decoding = false;
        if (settled) return;
        if (!wanted()) return letGo();
        const url = URL.createObjectURL(b);
        video._b = url;
        setSrc(url);
      }, () => {
        decoding = false;
        if (settled) return;
        if (!wanted()) return letGo();
        setSrc(resolved);
      });
    } else setSrc(resolved);
  });
}

function freeVideo(video) {
  if (!video) return;
  try {
    video.pause?.();
    video.srcObject = null;
    video.removeAttribute ? video.removeAttribute('src') : (video.src = '');
    video.load?.();
    if (video._b) URL.revokeObjectURL(video._b);
  } catch { /* ignore */ }
}

/**
 * @param {object} [options]
 * @param {string} [options.baseUrl] relative URIs are resolved against this
 * @param {(error: AssetError) => void} [options.onError] called once per failed load
 * @param {typeof fetch} [options.fetch] replaceable for tests
 * @param {(url: string) => Promise<object>} [options.loadImage] replaceable for tests
 * @param {() => Promise<{GLTFLoader: Function}>} [options.importGLTFLoader] replaceable for tests
 * @param {() => Promise<{FBXLoader: Function}>} [options.importFBXLoader] replaceable for tests
 * @param {() => object} [options.createVideo] makes the HTMLVideoElement, replaceable for tests
 * @param {number} [options.videoPatience] a video that gives no sign of life for this many seconds has
 *   failed. Without it a load can wait forever, as a game must: a phone may load nothing before the first tap
 */
export function createAssetLoader(options = {}) {
  const { baseUrl, onError } = options;
  const fetchFile = options.fetch ?? ((url) => globalThis.fetch(url));
  const loadImage = options.loadImage ?? loadImageElement;
  const createVideo = options.createVideo ?? createVideoElement;
  const loadGLTFLoader = options.importGLTFLoader ?? defaultImportGLTFLoader;
  const loadFBXLoader = options.importFBXLoader ?? defaultImportFBXLoader;

  const known = { models: new Map(), textures: new Map(), audio: new Map(), videos: new Map() }; // id -> {uri, name}
  const cache = { models: new Map(), textures: new Map(), audio: new Map(), videos: new Map() };
  const errors = { models: new Map(), textures: new Map(), audio: new Map(), videos: new Map() };
  const stale = []; // replaced or failed model entries that still have references
  const staleVideos = []; // the same for videos
  const textureListeners = new Set();
  let disposed = false;

  function labelFor(kind, assetId) {
    const name = known[kind].get(assetId)?.name;
    const text = typeof name === 'string' && name && !isInline(name) ? name : String(assetId);
    return `${LABELS[kind]} "${text.slice(0, 60)}"`;
  }

  function fail(kind, assetId, error) {
    const reason = error instanceof Reason ? error.message : 'the file is damaged or incomplete';
    const failure = new AssetError(`${labelFor(kind, assetId)} could not be loaded: ${reason}.`, {
      kind, assetId, code: error instanceof Reason ? error.code : undefined,
    });
    return failure;
  }

  function report(failure) {
    errors[failure.kind].set(failure.assetId, failure.message);
    try {
      if (onError) onError(failure);
      else console.warn(`[Mini Engine] ${failure.message}`);
    } catch (error) {
      console.error(error);
    }
  }

  async function fetchBytes(uri) {
    let response;
    try {
      response = await fetchFile(resolveUri(uri, baseUrl));
    } catch {
      throw new Reason('the file could not be downloaded', 'NOT_FOUND');
    }
    if (!response.ok) throw new Reason(`the file could not be found (error ${response.status})`, 'NOT_FOUND');
    try {
      return await response.arrayBuffer();
    } catch {
      throw new Reason('the download was cut off', 'NOT_FOUND');
    }
  }

  // ---- models ----

  async function readModel(uri) {
    const buffer = await fetchBytes(uri);
    const format = sniffFormat(buffer);
    const inline = isInline(uri);
    const path = inline ? '' : THREE.LoaderUtils.extractUrlBase(resolveUri(uri, baseUrl));
    if (format === 'fbx') return readFbx(buffer, path, inline);
    if (!format) throw new Reason('it is not a glTF 2.0 or GLB model', 'INVALID_MODEL');

    const json = readGltfJson(buffer, format);
    checkSupported(json, inline);
    const { GLTFLoader } = await loadGLTFLoader();
    if (!GLTFLoader) {
      throw new Reason('glTF models are not supported in this build; the scene needs the glTF model part', 'MODELS_UNAVAILABLE');
    }
    let gltf;
    try {
      gltf = await new GLTFLoader().parseAsync(buffer, path);
    } catch (error) {
      // three.js messages can quote the URI, so they are replaced, not passed on.
      if (/load buffer/i.test(String(error?.message))) {
        throw new Reason('it needs another file that could not be loaded', 'EXTERNAL_FILES');
      }
      throw new Reason('the file is damaged or incomplete', 'INVALID_MODEL');
    }
    if (!gltf.scene) throw new Reason('it has no scene to show', 'INVALID_MODEL');

    const animations = gltf.animations ?? [];
    const names = uniqueClipNames(animations.map((_, i) => json.animations?.[i]?.name));
    animations.forEach((clip, i) => {
      clip.name = names[i];
      // Count tracks as core/glb.js does (one per glTF channel). three.js splits a morph
      // channel into one track for each part of a mesh.
      clip.userData = { ...clip.userData, tracks: json.animations?.[i]?.channels?.length ?? clip.tracks.length };
    });
    nameNodes(gltf.scene, animations);
    // glTF uses upper-left UV origin (flipY = false); mark materials so scene textures match.
    gltf.scene.traverse((object) => {
      for (const material of [object.material].flat()) if (material) material.userData.gltf = true;
    });
    return { scene: gltf.scene, animations };
  }

  async function readFbx(buffer, path, inline) {
    let FBXLoader;
    try {
      ({ FBXLoader } = await loadFBXLoader());
    } catch {
      throw new Reason('FBX files are not supported in this build. Convert it to .glb first', 'FBX_UNAVAILABLE');
    }
    // An FBX file often names picture files that sit next to it. An imported FBX has no
    // "next to it", so those become plain white and the model keeps its own colours.
    const manager = new THREE.LoadingManager();
    if (inline) manager.setURLModifier((url) => (isInline(url) ? url : WHITE_PIXEL));
    let pictures = null;
    manager.onStart = () => {
      pictures ??= new Promise((resolve) => { manager.onLoad = resolve; });
    };
    let object;
    try {
      object = new FBXLoader(manager).parse(buffer, path);
    } catch {
      throw new Reason('this FBX file could not be read. Convert it to .glb first', 'INVALID_MODEL');
    }
    // parse() returns before its pictures arrive; a model that shows up half painted would stay so
    // until something else redraws the view.
    if (pictures) await pictures;
    const animations = object.animations ?? [];
    const names = uniqueClipNames(animations.map((clip) => clip.name));
    animations.forEach((clip, i) => { clip.name = names[i]; });
    nameNodes(object, animations);
    // A wrapper, so that renaming a clone's root never breaks a track that targets the FBX root.
    const scene = new THREE.Group();
    scene.name = 'me_fbx_root';
    scene.add(object);
    return { scene, animations };
  }

  function destroyEntry(entry) {
    if (entry.dead) return;
    entry.dead = true;
    entry.promise.then(destroyModel, () => {});
  }

  // Takes a model out of the cache; it is freed once nobody holds it.
  function retire(assetId) {
    const entry = cache.models.get(assetId);
    if (!entry) return;
    cache.models.delete(assetId);
    if (entry.refs > 0) stale.push(entry);
    else destroyEntry(entry);
  }

  function loadModel(assetId, uri) {
    if (disposed) return Promise.reject(new AssetError('The asset loader has been closed.', { kind: 'models', assetId, code: 'DISPOSED' }));
    const source = uri ?? known.models.get(assetId)?.uri;
    let entry = cache.models.get(assetId);
    if (entry && source !== undefined && entry.uri !== source) {
      retire(assetId);
      entry = undefined;
    }
    if (!entry) {
      if (!source) {
        const failure = new AssetError(`${labelFor('models', assetId)} is not in the scene.`, { kind: 'models', assetId, code: 'NOT_FOUND' });
        report(failure);
        return Promise.reject(failure);
      }
      errors.models.delete(assetId);
      entry = { assetId, uri: source, refs: 0, dead: false, promise: null };
      const created = entry;
      entry.promise = readModel(source).catch((error) => {
        const failure = fail('models', assetId, error);
        const current = cache.models.get(assetId) === created;
        if (current) {
          // Keep its references apart so that a retry starts clean.
          cache.models.delete(assetId);
          if (created.refs > 0) stale.push(created);
        }
        created.uri = null;
        if (!disposed && !created.dead) report(failure);
        throw failure;
      });
      cache.models.set(assetId, entry);
    }
    entry.refs += 1;
    return entry.promise;
  }

  function releaseModel(assetId) {
    const index = stale.findIndex((entry) => entry.assetId === assetId);
    if (index >= 0) {
      const entry = stale[index];
      entry.refs -= 1;
      if (entry.refs <= 0) {
        stale.splice(index, 1);
        destroyEntry(entry);
      }
      return;
    }
    const entry = cache.models.get(assetId);
    if (!entry || entry.refs <= 0) return;
    entry.refs -= 1;
    if (entry.refs > 0) return;
    // Wait one turn: a rebuild releases and loads again at once, which must not re-parse.
    setTimeout(() => {
      if (entry.refs > 0 || cache.models.get(assetId) !== entry) return;
      cache.models.delete(assetId);
      destroyEntry(entry);
    }, 0);
  }

  // ---- textures ----

  function emitTexture(assetId, texture) {
    for (const fn of textureListeners) {
      try {
        fn(assetId, texture);
      } catch (error) {
        console.error(error);
      }
    }
  }

  function dropTexture(assetId) {
    const entry = cache.textures.get(assetId);
    errors.textures.delete(assetId);
    if (!entry) return;
    cache.textures.delete(assetId);
    if (!entry.texture) return;
    emitTexture(assetId, null);
    entry.texture.dispose();
  }

  function textureEntry(assetId) {
    let entry = cache.textures.get(assetId);
    if (entry || disposed) return entry;
    const uri = known.textures.get(assetId)?.uri;
    if (!uri) return undefined;
    entry = { uri, texture: null, promise: null };
    const created = entry;
    cache.textures.set(assetId, entry);
    entry.promise = Promise.resolve()
      .then(() => loadImage(resolveUri(uri, baseUrl)))
      .then((image) => {
        const stillWanted = cache.textures.get(assetId) === created;
        if (!stillWanted) throw new AssetError(`${labelFor('textures', assetId)} was removed while loading.`, { kind: 'textures', assetId, code: 'RELEASED' });
        const texture = new THREE.Texture(image);
        texture.name = assetId;
        texture.colorSpace = THREE.SRGBColorSpace;
        texture.wrapS = THREE.RepeatWrapping;
        texture.wrapT = THREE.RepeatWrapping;
        texture.needsUpdate = true;
        created.texture = texture;
        emitTexture(assetId, texture);
        return texture;
      })
      .catch((error) => {
        if (error instanceof AssetError) throw error;
        const failure = fail('textures', assetId, new Reason('the image could not be read', 'LOAD_FAILED'));
        // The entry stays, so that getTexture does not try again on every frame.
        if (cache.textures.get(assetId) === created) report(failure);
        throw failure;
      });
    entry.promise.catch(() => {});
    return entry;
  }

  // ---- video ----

  function destroyVideoEntry(entry) {
    if (entry.dead) return;
    entry.dead = true;
    const video = entry.video;
    entry.video = null;
    freeVideo(video);
    entry.promise?.catch(() => {});
  }

  // Takes a video out of the cache; it is stopped once nobody holds it.
  function retireVideo(assetId) {
    const entry = cache.videos.get(assetId);
    if (!entry) return;
    cache.videos.delete(assetId);
    if (entry.refs > 0) {
      entry.retired = true;
      staleVideos.push(entry);
    } else {
      destroyVideoEntry(entry);
    }
  }

  function loadVideo(assetId, uri) {
    if (disposed) return Promise.reject(new AssetError('The asset loader has been closed.', { kind: 'videos', assetId, code: 'DISPOSED' }));
    const source = uri ?? known.videos.get(assetId)?.uri;
    let entry = cache.videos.get(assetId);
    if (entry && source !== undefined && entry.uri !== source) {
      retireVideo(assetId);
      entry = undefined;
    }
    if (!entry) {
      if (!source) {
        const failure = new AssetError(`${labelFor('videos', assetId)} is not in the scene.`, { kind: 'videos', assetId, code: 'NOT_FOUND' });
        report(failure);
        return Promise.reject(failure);
      }
      errors.videos.delete(assetId);
      entry = { assetId, uri: source, refs: 0, dead: false, retired: false, video: null, promise: null };
      const created = entry;
      try {
        created.video = prepareVideo(createVideo());
      } catch {
        const failure = fail('videos', assetId, new Reason('this browser cannot show video', 'NO_VIDEO'));
        if (!disposed) report(failure);
        return Promise.reject(failure);
      }
      cache.videos.set(assetId, entry);
      created.promise = startVideo(created.video, source, baseUrl, options.videoPatience, () => !disposed && !created.dead).catch((error) => {
        const failure = fail('videos', assetId, error);
        const current = cache.videos.get(assetId) === created;
        if (current) {
          // Keep its references apart so that a retry starts clean.
          cache.videos.delete(assetId);
          if (created.refs > 0) {
            created.retired = true;
            staleVideos.push(created);
          }
        }
        freeVideo(created.video);
        created.video = null;
        created.uri = null;
        if (current && !disposed) report(failure);
        throw failure;
      });
      // A load nobody is waiting for must not warn as an unhandled rejection.
      created.promise.catch(() => {});
    }
    entry.refs += 1;
    return entry.promise;
  }

  function releaseVideo(assetId) {
    const index = staleVideos.findIndex((entry) => entry.assetId === assetId && !entry.dead);
    if (index >= 0) {
      const entry = staleVideos[index];
      entry.refs -= 1;
      if (entry.refs <= 0) {
        staleVideos.splice(index, 1);
        destroyVideoEntry(entry);
      }
      return;
    }
    const entry = cache.videos.get(assetId);
    if (!entry || entry.refs <= 0) return;
    entry.refs -= 1;
    if (entry.refs > 0) return;
    // At zero uses the picture stops and its source is let go, as the design asks.
    cache.videos.delete(assetId);
    destroyVideoEntry(entry);
  }

  // ---- audio ----

  async function loadAudio(assetId, audioContext) {
    if (disposed) throw new AssetError('The asset loader has been closed.', { kind: 'audio', assetId, code: 'DISPOSED' });
    let entry = cache.audio.get(assetId);
    if (entry) return entry.promise;
    const uri = known.audio.get(assetId)?.uri;
    if (!uri || !audioContext) {
      const why = uri ? 'no audio output was given' : 'it is not in the scene';
      const failure = new AssetError(`${labelFor('audio', assetId)} could not be loaded: ${why}.`, { kind: 'audio', assetId, code: uri ? 'NO_AUDIO' : 'NOT_FOUND' });
      report(failure);
      throw failure;
    }
    errors.audio.delete(assetId);
    entry = { uri, promise: null };
    const created = entry;
    cache.audio.set(assetId, entry);
    entry.promise = fetchBytes(uri)
      .then((bytes) => new Promise((resolve, reject) => {
        const bad = () => reject(new Reason('this browser cannot play that sound format', 'BAD_AUDIO'));
        // Older Safari only calls the callbacks; newer browsers also return a promise.
        audioContext.decodeAudioData(bytes, resolve, bad)?.then?.(resolve, bad);
      }))
      .catch((error) => {
        const failure = fail('audio', assetId, error);
        if (cache.audio.get(assetId) === created) {
          cache.audio.delete(assetId);
          report(failure);
        }
        throw failure;
      });
    return entry.promise;
  }

  // ---- shared ----

  function setScene(sceneData) {
    if (disposed) return;
    for (const kind of ['models', 'textures', 'audio', 'videos']) {
      const next = sceneData?.assets?.[kind] ?? {};
      const map = known[kind];
      for (const [assetId, info] of map) {
        const now = Object.hasOwn(next, assetId) ? next[assetId] : null;
        if (now && now.uri === info.uri) continue;
        map.delete(assetId);
        errors[kind].delete(assetId);
      }
      for (const assetId of Object.keys(next)) {
        const { uri, name } = next[assetId] ?? {};
        const info = map.get(assetId);
        if (info) info.name = name;
        else map.set(assetId, { uri, name });
      }
      for (const [assetId, entry] of cache[kind]) {
        if (map.get(assetId)?.uri === entry.uri) continue;
        if (kind === 'models') retire(assetId);
        else if (kind === 'textures') dropTexture(assetId);
        else if (kind === 'videos') retireVideo(assetId);
        else cache.audio.delete(assetId);
      }
    }
  }

  function release(kind, assetId) {
    switch (KINDS[kind]) {
      case 'models': releaseModel(assetId); break;
      case 'textures': dropTexture(assetId); break;
      case 'audio': cache.audio.delete(assetId); break;
      case 'videos': releaseVideo(assetId); break;
      default: break;
    }
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    for (const entry of cache.models.values()) destroyEntry(entry);
    for (const entry of stale) destroyEntry(entry);
    for (const entry of cache.videos.values()) destroyVideoEntry(entry);
    for (const entry of staleVideos) destroyVideoEntry(entry);
    for (const assetId of [...cache.textures.keys()]) dropTexture(assetId);
    for (const kind of ['models', 'textures', 'audio', 'videos']) {
      cache[kind].clear();
      known[kind].clear();
      errors[kind].clear();
    }
    stale.length = 0;
    staleVideos.length = 0;
    textureListeners.clear();
  }

  return {
    setScene,
    loadModel,
    loadVideo,
    loadAudio,
    release,
    dispose,
    resolveUri: (uri) => resolveUri(uri, baseUrl),
    getTexture(assetId) {
      return textureEntry(assetId)?.texture ?? null;
    },
    loadTexture(assetId) {
      const entry = textureEntry(assetId);
      return entry?.promise ?? Promise.reject(new AssetError(`${labelFor('textures', assetId)} is not in the scene.`, { kind: 'textures', assetId, code: 'NOT_FOUND' }));
    },
    /** fn(assetId, texture) when a texture arrives, fn(assetId, null) when it goes. */
    onTextureChange(fn) {
      textureListeners.add(fn);
      for (const [assetId, entry] of cache.textures) if (entry.texture) fn(assetId, entry.texture);
      return () => textureListeners.delete(fn);
    },
    /** The last load error message for an asset, or null. */
    errorFor(kind, assetId) {
      return errors[KINDS[kind]]?.get(assetId) ?? null;
    },
  };
}
