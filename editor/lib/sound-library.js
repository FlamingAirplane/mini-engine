// The starter sounds that the Files drawer lists under Sounds (examples/sounds/library.json).
// The file may be missing (it is not in every build): then the list is simply empty.
// A library sound is added to a scene as a data: URI, like every file, so the saved scene and the
// exported game carry it.
import { blobToDataUri } from './files.js';

const SOUND_LIBRARY_URL = new URL('../../examples/sounds/library.json', import.meta.url);
const SAFE_ID = /^[a-z0-9][a-z0-9-]{0,63}$/;
const SAFE_FILE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,120}\.wav$/i;

/**
 * The usable presets of a library file: `{ id, name, uri, credit? }` each, with the file name
 * relative to the library. An entry with a strange id or a path (a slash, `..`) is dropped.
 */
export function parseSoundLibrary(json) {
  const presets = Array.isArray(json?.presets) ? json.presets : [];
  return presets.flatMap((preset) => {
    if (!preset || typeof preset !== 'object') return [];
    const { id, name, uri, credit } = preset;
    if (typeof id !== 'string' || !SAFE_ID.test(id)) return [];
    if (typeof uri !== 'string' || !SAFE_FILE.test(uri)) return [];
    return [{ id, name: typeof name === 'string' && name ? name.slice(0, 80) : id, uri, ...(typeof credit === 'string' ? { credit: credit.slice(0, 200) } : {}) }];
  });
}

let libraryPromise = null;

/** The sound presets, read once. A missing or broken file gives an empty list, not an error. */
export function loadSoundLibrary() {
  libraryPromise ??= fetch(SOUND_LIBRARY_URL)
    .then((response) => (response.ok ? response.json() : null))
    .then((json) => parseSoundLibrary(json))
    .catch(() => {
      libraryPromise = null; // a network hiccup is tried again next time
      return [];
    });
  return libraryPromise;
}

const dataCache = new Map(); // uri -> Promise<data URI>

/** The preset's sound file as a data: URI, fetched once. Rejects when the file is not there. */
export function soundDataUri(entry) {
  if (!dataCache.has(entry.uri)) {
    const url = new URL(entry.uri, SOUND_LIBRARY_URL);
    const work = fetch(url)
      .then((response) => {
        if (!response.ok) throw new Error(`Missing sound: ${entry.uri}`);
        return response.blob();
      })
      .then((blob) => blobToDataUri(blob, 'audio/wav'))
      .catch((error) => {
        dataCache.delete(entry.uri);
        throw error;
      });
    dataCache.set(entry.uri, work);
  }
  return dataCache.get(entry.uri);
}
