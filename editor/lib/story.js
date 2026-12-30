// Stories in the editor: the plan for importing Pen to Ink or Ink files, and the small
// choices the Scene and Details panels show. Pure data: no page, no loading. The core
// commands (asset.add, story.set, story.clear, entity.set) check every value again.
import { STORY_LIMITS, STORY_HUDS, validateStoryAsset } from '../../core/story-schema.js';

export const HUD_CHOICES = Object.freeze([
  ['bottom', 'Text box at the bottom'],
  ['side', 'Text box at the side'],
  ['none', 'No text box'],
]);

/** The knot a new story beat starts at: the story's start knot, or 'start'. */
export const DEFAULT_BEAT_KNOT = 'start';

/** The file types the story import accepts in the picker. */
export const STORY_ACCEPT = '.json,.ink,application/json';

/** Files larger than this are refused before they are read (the story must fit a scene file). */
export const STORY_FILE_MAX = Math.floor(STORY_LIMITS.uriMax * 0.7);

const basename = (name) => String(name).split(/[\\/]/).pop();

/** The name with its story extensions taken off: "story.compile.json" -> "story". */
export function storyStem(name) {
  return basename(name).replace(/\.compile\.json$/i, '').replace(/\.generated\.ink$/i, '').replace(/\.(json|ink)$/i, '');
}

/** A safe asset id from a file name: "Act I.compile.json" -> "act-i". */
export function storyIdOf(name) {
  const id = storyStem(name).toLowerCase().replace(/[^a-z0-9._-]+/g, '-').replace(/^[^a-z0-9]+|[^a-z0-9]+$/g, '').slice(0, 48);
  return id || 'story';
}

/** Compiled Ink JSON: an object with a `root` list (what story.compile.json holds). */
export function isInkJson(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value) && Array.isArray(value.root);
}

/** A Pen to Ink or Mini Engine scene file: an object with `entities` or `assets`. */
export function isSceneJson(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value) && (Array.isArray(value.entities) || typeof value.assets === 'object');
}

/** The text as a data: URI in base64, so the story travels inside the scene file. */
export function textDataUri(text) {
  const bytes = new TextEncoder().encode(text);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return `data:application/json;base64,${btoa(binary)}`;
}

/** The `story` command that makes `id` the scene's story, or changes the file of the story already on. */
export function storyUseCommand(scene, id) {
  if (scene.story) return { type: 'story.set', path: 'asset', value: id };
  return { type: 'story.set', story: { asset: id, startKnot: null, autoStart: true, hud: 'bottom' } };
}

/** A character id the scene does not use yet: character1, character2, ... */
export function newCharacterId(characters = {}) {
  let n = 1;
  while (Object.hasOwn(characters, `character${n}`)) n++;
  return `character${n}`;
}

/** [id, name] for each story file in the scene, plus a first entry for none. */
export function storyChoices(scene) {
  return Object.entries(scene.assets?.stories ?? {}).map(([id, asset]) => [id, asset.name || id]);
}

/**
 * Plans the import of picked files. `files` is [{ name, text }] in the order they were picked.
 * Returns { commands, added, notes, problems }: commands run as one step (undo brings all back);
 * added is [{ id, name }]; notes and problems are plain sentences for the status line.
 *
 * - A compiled story (*.compile.json, or any JSON with a `root` list) becomes assets.stories.
 * - A scene file (Pen to Ink's scene.json) names its story files; those are matched by file name
 *   among the picked files, and its `story` block is set when the scene has no story yet.
 * - A plain .ink file is kept as the source of a compiled story picked with it. Alone it is refused:
 *   only the compiled JSON can play.
 */
export function planStoryImport(scene, files) {
  const commands = [];
  const added = [];
  const notes = [];
  const problems = [];
  const parsed = [];
  for (const file of files) {
    if (file.text.length > STORY_FILE_MAX) {
      problems.push(`${file.name} is too large for a scene file.`);
      continue;
    }
    if (/\.ink$/i.test(file.name)) {
      parsed.push({ file, kind: 'ink' });
      continue;
    }
    let value;
    try { value = JSON.parse(file.text); } catch { problems.push(`${file.name} is not a story or scene file (it is not valid JSON).`); continue; }
    if (isInkJson(value)) parsed.push({ file, kind: 'compiled', value });
    else if (isSceneJson(value)) parsed.push({ file, kind: 'scene', value });
    else problems.push(`${file.name} is not a compiled story (story.compile.json) or a scene file.`);
  }

  const compiled = parsed.filter((p) => p.kind === 'compiled');
  const inks = parsed.filter((p) => p.kind === 'ink');
  const scenes = parsed.filter((p) => p.kind === 'scene');
  const takenIds = new Set(Object.keys(scene.assets?.stories ?? {}));
  const usedCompiled = new Set();
  const usedInk = new Set();
  let storyBlock = null;

  const freeId = (base) => {
    let id = base;
    for (let n = 2; takenIds.has(id); n++) id = `${base}-${n}`.slice(0, 64);
    takenIds.add(id);
    return id;
  };

  // The id each scene-file key got here (a taken id gets a new one), so the story block follows it.
  const idOf = new Map();

  const addStory = (file, { preferred = null, meta = null, ink = null } = {}) => {
    const id = freeId(preferred || storyIdOf(file.name));
    const entry = { uri: textDataUri(file.text), format: 'ink-json', name: (meta?.name && String(meta.name).slice(0, 120)) || storyStem(file.name).slice(0, 120) || id };
    if (meta?.folder) entry.folder = meta.folder;
    if (ink) entry.sourceUri = textDataUri(ink.file.text);
    const errors = [];
    validateStoryAsset(entry, `assets.stories.${id}`, errors);
    if (errors.length) { problems.push(`${file.name}: ${errors[0].message}.`); return null; }
    commands.push({ type: 'asset.add', kind: 'stories', id, ...entry });
    added.push({ id, name: entry.name });
    return id;
  };

  // Scene files first: their story entries say which compiled file (and source) belongs to them.
  for (const { file, value } of scenes) {
    if (value.story && typeof value.story === 'object' && !Array.isArray(value.story)) storyBlock = { ...value.story };
    for (const [key, meta] of Object.entries(value.assets?.stories ?? {})) {
      const uriName = basename(String(meta?.uri ?? ''));
      const match = compiled.find((c) => !usedCompiled.has(c) && basename(c.file.name) === uriName);
      if (!match) { problems.push(`${file.name} names ${uriName || key}: pick that file too.`); continue; }
      usedCompiled.add(match);
      const sourceName = basename(String(meta?.sourceUri ?? ''));
      const ink = sourceName ? inks.find((i) => !usedInk.has(i) && basename(i.file.name) === sourceName) : null;
      if (ink) usedInk.add(ink);
      const id = addStory(match.file, { preferred: key, meta, ink });
      if (id) idOf.set(key, id);
    }
  }
  for (const c of compiled) {
    if (usedCompiled.has(c)) continue;
    usedCompiled.add(c);
    const ink = inks.find((i) => !usedInk.has(i) && storyStem(i.file.name) === storyStem(c.file.name));
    if (ink) usedInk.add(ink);
    addStory(c.file, { ink });
  }
  for (const i of inks) {
    if (!usedInk.has(i) && compiled.length === 0 && scenes.length === 0) {
      problems.push(`${i.file.name} is Ink source. Only the compiled file (story.compile.json) can play: compile it first, or pick it with this file.`);
    } else if (!usedInk.has(i)) {
      notes.push(`${i.file.name} was not used: the compiled file is what plays.`);
    }
  }

  // The story block of a scene file: set only when this scene has no story yet.
  if (storyBlock && added.length) {
    if (scene.story) {
      notes.push('This scene already has a story setting, so its settings are kept. The file is in Files.');
    } else {
      const story = { asset: idOf.get(storyBlock.asset), startKnot: storyBlock.startKnot ?? null, autoStart: storyBlock.autoStart ?? true, hud: STORY_HUDS.includes(storyBlock.hud) ? storyBlock.hud : 'bottom' };
      if (story.asset) {
        const characters = {};
        const textures = new Set(Object.keys(scene.assets?.textures ?? {}));
        const entities = new Set(scene.entities.map((e) => e.id));
        for (const [cid, char] of Object.entries(storyBlock.characters ?? {})) {
          if (!char || typeof char !== 'object' || typeof char.name !== 'string') continue;
          const next = { name: char.name.slice(0, 120) };
          if (typeof char.color === 'string' && /^#[0-9a-fA-F]{6}$/.test(char.color)) next.color = char.color.toLowerCase();
          if (typeof char.portrait === 'string') {
            if (textures.has(char.portrait)) next.portrait = char.portrait;
            else notes.push(`The character ${char.name} has a picture that is not in the scene: add it in Files to show it.`);
          }
          if (typeof char.entityId === 'string') {
            if (entities.has(char.entityId)) next.entityId = char.entityId;
          }
          characters[cid] = next;
        }
        if (Object.keys(characters).length) story.characters = characters;
        commands.push({ type: 'story.set', story });
      } else {
        notes.push('The scene file names no story that was picked, so it is not turned on.');
      }
    }
  }
  return { commands, added, notes, problems };
}
