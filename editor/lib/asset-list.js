// The rows of the Files drawer: what the scene holds and what the libraries offer, with folders and search.
// Pure data: no page, no loading. The panel draws the rows; the actions decide what a click does.
import { assetUsers, scriptRefs } from '../../core/index.js';

/** Folders in the order the drawer shows them. `id` is what a folder filter is called. */
export const FOLDERS = Object.freeze([
  { id: 'models', name: 'Models' },
  { id: 'pictures', name: 'Pictures' },
  { id: 'sounds', name: 'Sounds' },
  { id: 'videos', name: 'Videos' },
  { id: 'materials', name: 'Materials' },
  { id: 'surroundings', name: 'Surroundings' },
  { id: 'scripts', name: 'Scripts' },
  { id: 'stories', name: 'Stories' },
]);

/** What each kind is called in the drawer, its folder, and where it can come from. */
export const KINDS = Object.freeze({
  models: { name: 'Model', folder: 'models' },
  textures: { name: 'Picture', folder: 'pictures' },
  references: { name: 'Reference picture', folder: 'pictures' },
  audio: { name: 'Sound', folder: 'sounds' },
  videos: { name: 'Video', folder: 'videos' },
  materials: { name: 'Material', folder: 'materials' },
  environments: { name: 'Surroundings', folder: 'surroundings' },
  scripts: { name: 'Script', folder: 'scripts' },
  stories: { name: 'Story', folder: 'stories' },
});

/** Lower case, no accents: so "cafe" finds "Café". */
export const fold = (text) => String(text).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

/**
 * Every row the drawer can show.
 * `library` lists what can be added but is not in the scene yet: `{ materials, environments, scripts }`,
 * each an array of `{ id, name?, ...entry }`. A library entry that is already in the scene is not listed twice.
 */
export function assetRows(scene, library = {}) {
  const rows = [];
  const add = (kind, id, name, extra) => rows.push({ source: 'scene', kind, id, name: name || id, folder: KINDS[kind].folder, ...extra });

  for (const kind of ['models', 'textures', 'references', 'audio', 'videos', 'environments', 'stories']) {
    for (const [id, asset] of Object.entries(scene.assets[kind] ?? {})) {
      const uses = assetUsers(scene, kind, id).length;
      add(kind, id, asset.name, { uri: asset.uri, uses, state: kind === 'references' ? 'view' : uses > 0 ? 'used' : 'unused' });
    }
  }
  for (const [id, def] of Object.entries(scene.scripts ?? {})) {
    const uses = scene.entities.filter((entity) => scriptRefs(entity).some((ref) => ref.src === id)).length;
    add('scripts', id, def.name, { uses, state: uses > 0 ? 'used' : 'unused' });
  }

  const inScene = (kind, id) => kind === 'scripts' ? Object.hasOwn(scene.scripts ?? {}, id)
    : Object.hasOwn(scene.assets[kind] ?? {}, id);
  for (const kind of ['materials', 'environments', 'scripts', 'audio']) {
    for (const entry of library[kind] ?? []) {
      if (inScene(kind, entry.id)) continue;
      rows.push({ source: 'library', kind, id: entry.id, name: entry.name || entry.id, folder: KINDS[kind].folder, uses: 0, state: 'library', entry });
    }
  }
  return rows;
}

/** Kinds that can be added from the library with the Add button. Materials and surroundings still use their own pickers. */
const LIBRARY_ADDABLE = new Set(['audio', 'scripts']);
/** Kinds that take a place on an object: "Use on <name>" is offered for them. */
const USE_ON = new Set(['textures', 'videos', 'audio', 'materials', 'scripts']);

/** Whether the row can be added to the scene with "Add to the scene". Reference pictures are for viewing only. */
export function canAdd(row) {
  if (row.kind === 'references' || row.kind === 'stories') return false; // a story plays through the scene's story setting, not as an object
  if (row.source === 'library') return LIBRARY_ADDABLE.has(row.kind);
  return true;
}

/** Whether "Use on <name>" is offered for this row, given a chosen object (the caller checks there is one). */
export function canUseOn(row) {
  return canAdd(row) && USE_ON.has(row.kind);
}

/** Kinds that only mean something on an object: a script is attached to one, a material goes on one. */
const NEEDS_OBJECT = new Set(['scripts', 'materials']);

/** Whether "Add to the scene" is offered: the kind can stand on its own. Otherwise the row needs "Use on <name>". */
export function canAddToScene(row) {
  return canAdd(row) && !NEEDS_OBJECT.has(row.kind);
}

/**
 * What the panel last drew, as one string: it is drawn again only when this changes. `target` is the
 * chosen object (or null), so a rename or a new pick redraws the "Use on" button and the rows.
 */
export function panelSignature({ rows, folder, query, selected, target, libraryCount, counts, problemOf = () => null }) {
  return JSON.stringify([
    folder, query, selected, libraryCount,
    target ? [target.id, target.name] : null,
    rows.map((row) => [row.source, row.kind, row.id, row.state, row.uses, row.name, problemOf(row)]),
    counts,
  ]);
}

/** The text a search looks at: name, kind and folder. */
const haystack = (row) => fold([row.name, KINDS[row.kind].name, FOLDERS.find((f) => f.id === row.folder)?.name].join(' '));

/**
 * The drawer's list: `folder` is 'all' or a folder id, `query` is the search text (every word must match).
 * `counts` count the scene's own rows per folder, as the drawer shows; library rows are not counted.
 */
export function listAssets(scene, { library = {}, folder = 'all', query = '' } = {}) {
  const rows = assetRows(scene, library);
  const words = fold(query).trim().split(/\s+/).filter(Boolean);
  const shown = rows.filter((row) => (folder === 'all' || row.folder === folder) && words.every((word) => haystack(row).includes(word)));
  const counts = { all: rows.filter((row) => row.source === 'scene').length };
  for (const { id } of FOLDERS) counts[id] = rows.filter((row) => row.source === 'scene' && row.folder === id).length;
  const message = words.length > 0 && shown.length === 0 ? 'No files match. Clear the search, or add a file.' : '';
  return { rows: shown, counts, message };
}

/** The status text a row shows under its name. */
export function rowStatus(row) {
  if (row.state === 'library') return 'library';
  if (row.state === 'view') return 'view picture';
  if (row.state === 'unused') return 'not used';
  return `used ${row.uses} ${row.uses === 1 ? 'time' : 'times'}`;
}

/**
 * Where the arrow keys take focus in the drawer's tiles: `index` is the tile now, `count` how many
 * there are, `columns` how many fit a row. Null for a key that does not move (the caller lets it pass).
 */
export function gridStep(key, index, count, columns) {
  if (count <= 0) return null;
  const last = count - 1;
  const width = Math.max(1, columns);
  switch (key) {
    case 'ArrowRight': return Math.min(last, index + 1);
    case 'ArrowLeft': return Math.max(0, index - 1);
    case 'ArrowDown': return Math.min(last, index + width);
    case 'ArrowUp': return Math.max(0, index - width);
    case 'Home': return 0;
    case 'End': return last;
    default: return null;
  }
}
