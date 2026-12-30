// Mini Engine core: load, save and standalone HTML export. Pure string work, no DOM or fs.

import { EngineError, ValidationError } from './errors.js';
import { Scene } from './scene.js';
import { validateScene, normalizeScene, upgradeFilterQ, cloneJson, isPlainObject } from './schema.js';
import { PHYSICS_WORDS } from './script-words.js';
import { scriptsMention } from './script-text.js';
import { lookParts } from './look-parts.js';
import { audioParts } from './audio-parts.js';
import { modelParts } from './model-parts.js';
import { needsUi } from './ui-parts.js';
import { needsWalk } from './walk-parts.js';
import { needsParticles } from './particle-parts.js';
import { needsOcclusion } from './occlusion-parts.js';
import { needsStory } from './story-parts.js';

/**
 * Parse a scene from JSON text or plain data. Returns a validated Scene.
 * @param {string|object} input
 * @returns {Scene}
 */
export function parseScene(input) {
  if (input instanceof Scene) return input;
  let data = input;
  if (typeof input === 'string') {
    try {
      data = JSON.parse(input);
    } catch (err) {
      throw new EngineError('INVALID_JSON', `Scene file is not valid JSON: ${err.message}`);
    }
  }
  return new Scene(data);
}

/**
 * Serialize a Scene or plain scene data to JSON text ending in a newline.
 * @param {Scene|object} sceneOrData
 * @param {{pretty?: boolean}} [options]
 */
export function serializeScene(sceneOrData, { pretty = true } = {}) {
  let data;
  if (sceneOrData instanceof Scene) {
    data = sceneOrData.toJSON();
  } else {
    const result = validateScene(sceneOrData);
    if (!result.ok) throw new ValidationError(result.errors);
    data = normalizeScene(upgradeFilterQ(sceneOrData));
  }
  return `${JSON.stringify(data, null, pretty ? 2 : 0)}\n`;
}

function escapeHtml(text) {
  return String(text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function sceneDataOf(sceneOrData) {
  if (sceneOrData instanceof Scene) return sceneOrData.toJSON();
  const result = validateScene(sceneOrData);
  if (!result.ok) throw new ValidationError(result.errors);
  return normalizeScene(upgradeFilterQ(sceneOrData));
}

// Script API calls and words that mean a script may use physics (decision D13).
const PHYSICS_IN_SCRIPT = new RegExp(PHYSICS_WORDS.join('|'), 'i');

/** A body that physics has to move, or a sensor that it has to watch. */
function movesOrSenses(entity) {
  const { rigidbody, collider } = entity?.components ?? {};
  return Boolean(rigidbody && rigidbody.type !== 'static') || Boolean(collider?.isTrigger);
}

/**
 * True when physics can change something at play time: the scene has a body that is not static,
 * or a sensor, or a script that may use physics. Solids that physics never moves (a collider with no
 * rigidbody, or with a static one) do not count: among themselves they never report a touch.
 * Errs on the side of true: a word in a string counts, and so does a comment in a script that
 * cannot be read with certainty.
 * @param {Scene|object} sceneData
 */
export function needsPhysics(sceneData) {
  const entities = Array.isArray(sceneData?.entities) ? sceneData.entities : [];
  return entities.some(movesOrSenses) || scriptsMention(sceneData, PHYSICS_IN_SCRIPT);
}

/**
 * Build one self-contained HTML document for a scene.
 *
 * The page embeds the scene JSON in <script id="mini-engine-scene" type="application/json">
 * and, when runtimeSource is given, inlines it as the last script. The runtime
 * bundle must boot itself after the document loads, read the scene from that
 * element's textContent and mount into #mini-engine-root.
 *
 * @param {Scene|object} sceneOrData
 * @param {object} [options]
 * @param {string} [options.title]
 * @param {string} [options.runtimeSource] single-file runtime bundle source
 * @param {string} [options.physicsSource] physics bundle, inlined before the runtime only when needsPhysics(scene)
 * @param {{light?: string, picture?: string, screens?: string, youtube?: string}} [options.lookSources] the look part files;
 *   only those that lookParts(scene) names are inlined, before the runtime
 * @param {{effects?: string}} [options.audioSources] the sound part files; only those that
 *   audioParts(scene) names are inlined, after the look parts
 * @param {{gltf?: string, fbx?: string}} [options.modelSources] the model part files; only
 *   those that modelParts(scene) names are inlined, after the sound parts
 * @param {string} [options.uiSource] UI panel bundle, inlined before the runtime only when needsUi(scene)
 * @param {string} [options.walkSource] first-person walking bundle, inlined before the runtime only when needsWalk(scene)
 * @param {string} [options.particleSource] particle bundle, inlined before the runtime only when needsParticles(scene)
 * @param {string} [options.occlusionSource] hidden-object culling bundle, inlined before the runtime only when needsOcclusion(scene)
 * @param {string} [options.profileSource] frame timer bundle, inlined before the runtime when given
 * @param {'module'|'classic'} [options.runtimeType]
 * @param {string} [options.runtimeCss]
 * @param {{start: string, scenes: object}} [options.sceneSet] a project with several scenes: `start` is the id of
 *   sceneOrData, and `scenes` maps every scene id (the start one included) to its scene. The page then carries the
 *   other scenes in #mini-engine-scenes, and the parts and sources are those that every scene needs.
 * @param {{models?: object, textures?: object, audio?: object, videos?: object, environments?: object}} [options.assetOverrides] id -> data: URI
 * @param {string[]} [options.inlineAssets]
 * @returns {string}
 */
/** The parts one page needs, as the union over every scene it carries (a project's scenes share one page). */
export function pagePartsOf(datas) {
  const union = (lists) => [...new Set(lists.flat())];
  return {
    physics: datas.some((d) => needsPhysics(d)),
    look: union(datas.map((d) => lookParts(d))),
    audio: union(datas.map((d) => audioParts(d))),
    models: union(datas.map((d) => modelParts(d))),
    ui: datas.some((d) => needsUi(d)),
    walk: datas.some((d) => needsWalk(d)),
    particles: datas.some((d) => needsParticles(d)),
    occlusion: datas.some((d) => needsOcclusion(d)),
    story: datas.some((d) => needsStory(d)),
  };
}

/** The other scenes of a scene set, as [id, scene] pairs. Throws when `start` is not a scene of the set. */
function otherScenesOf(sceneSet) {
  if (!isPlainObject(sceneSet) || typeof sceneSet.start !== 'string' || !isPlainObject(sceneSet.scenes)
    || !Object.prototype.hasOwnProperty.call(sceneSet.scenes, sceneSet.start)) {
    throw new EngineError('INVALID_ARGUMENT', 'sceneSet needs "start" (the id of the scene given) and "scenes", which must hold that start scene too.');
  }
  return Object.entries(sceneSet.scenes).filter(([id]) => id !== sceneSet.start);
}

export function buildStandaloneHtml(sceneOrData, options = {}) {
  const opts = isPlainObject(options) ? options : {};
  const others = isPlainObject(opts.sceneSet) ? otherScenesOf(opts.sceneSet) : [];
  // Every scene of the page is prepared the same way. The first one is the start scene.
  const datas = [sceneDataOf(sceneOrData), ...others.map(([, scene]) => sceneDataOf(scene))];
  for (const data of datas) {
    // The blocks of a visual script stay at home: a game runs the text built from them.
    for (const script of Object.values(data.scripts)) delete script.graph;
    // Saved views and reference pictures are for editing only and never leave with a game.
    delete data.bookmarks;
    delete data.assets.references;
    // Story source (.ink) is for editor/CLI inspection only and never leaves with a game.
    for (const entry of Object.values(data.assets.stories ?? {})) {
      if (isPlainObject(entry)) delete entry.sourceUri;
    }
  }
  const parts = pagePartsOf(datas);
  const data = datas[0];
  for (const scene of datas) {
    // The small light file of surroundings goes only with a game that has the light part and uses it.
    const usedEnvironments = new Set();
    if (typeof scene.settings?.environment?.asset === 'string') usedEnvironments.add(scene.settings.environment.asset);
    for (const mood of Object.values(scene.moods ?? {})) {
      const asset = mood?.settings?.environment?.asset;
      if (typeof asset === 'string') usedEnvironments.add(asset);
    }
    const lightPart = parts.look.includes('light');
    for (const [id, entry] of Object.entries(scene.assets.environments ?? {})) {
      if (!lightPart || !usedEnvironments.has(id)) delete entry.light;
    }
  }

  const inlineAssets = Array.isArray(opts.inlineAssets) ? opts.inlineAssets : ['models', 'textures', 'audio', 'videos', 'environments', 'stories'];
  if (isPlainObject(opts.assetOverrides)) {
    for (const scene of datas) {
      for (const kind of inlineAssets) {
        const overrides = opts.assetOverrides[kind];
        if (!isPlainObject(overrides)) continue;
        for (const id of Object.keys(overrides)) {
          if (scene.assets[kind] && Object.prototype.hasOwnProperty.call(scene.assets[kind], id) && typeof overrides[id] === 'string') {
            scene.assets[kind][id].uri = overrides[id];
          }
        }
      }
    }
  }

  const title = typeof opts.title === 'string' && opts.title.trim().length > 0 ? opts.title : data.name || 'Mini Engine scene';
  const escapeJson = (text) => text.replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
  const sceneJson = escapeJson(JSON.stringify(data));
  // The other scenes of a project: the page reads them as #mini-engine-scenes, with the start scene's id.
  const scenesJson = others.length > 0
    ? escapeJson(JSON.stringify({ start: opts.sceneSet.start, scenes: Object.fromEntries(others.map(([id], i) => [id, datas[i + 1]])) }))
    : null;
  const runtimeSource = typeof opts.runtimeSource === 'string' ? opts.runtimeSource : '';
  const hasRuntime = runtimeSource.trim().length > 0;
  const isClassic = opts.runtimeType === 'classic';
  const customCss = typeof opts.runtimeCss === 'string' && opts.runtimeCss.trim().length > 0
    ? `\n${opts.runtimeCss.trim()}\n`
    : '';

  const baseCss = [
    'html,body{margin:0;width:100%;height:100%;overflow:hidden;background:#0b0e14;color:#e8eefc;font-family:system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}',
    '#mini-engine-root{position:fixed;inset:0}',
    '#mini-engine-root canvas{display:block;width:100%;height:100%}',
  ].join('\n');
  const fallbackCss = hasRuntime
    ? ''
    : [
        '.mini-engine-fallback{box-sizing:border-box;height:100%;display:flex;flex-direction:column;justify-content:center;gap:.75rem;max-width:38rem;margin:0 auto;padding:2rem 1.25rem}',
        '.mini-engine-fallback h1{margin:0;font-size:clamp(1.5rem,4vw,2.25rem);line-height:1.15}',
        '.mini-engine-fallback p{margin:0;line-height:1.55;color:#b9c6dc}',
      ].join('\n');

  const fallback = hasRuntime
    ? ''
    : `\n<main class="mini-engine-fallback" role="status">\n  <h1>${escapeHtml(title)}</h1>\n  <p>This scene was exported without the Mini Engine runtime bundle, so it cannot play here yet.</p>\n  <p>The scene data is embedded in this file (${data.entities.length} ${data.entities.length === 1 ? 'entity' : 'entities'}). Re-export with <code>--runtime &lt;bundle.js&gt;</code> to make it playable.</p>\n</main>`;

  const inlineScript = (source) => {
    const safeSource = source.replace(/<\/script/gi, '<\\/script');
    return isClassic ? `\n<script>\n${safeSource}\n<\/script>` : `\n<script type=module>\n${safeSource}\n<\/script>`;
  };
  let scriptTag = '';
  if (hasRuntime) {
    if (parts.physics) {
      const physicsSource = typeof opts.physicsSource === 'string' ? opts.physicsSource : '';
      if (physicsSource.trim().length === 0) {
        throw new EngineError('PHYSICS_UNAVAILABLE', 'This scene needs physics, but no physics bundle was given (physicsSource). The export would not play correctly.');
      }
      scriptTag += inlineScript(physicsSource);
    }
    for (const part of parts.look) {
      const source = typeof opts.lookSources?.[part] === 'string' ? opts.lookSources[part] : '';
      if (source.trim().length === 0) {
        throw new EngineError('LOOK_UNAVAILABLE', `This scene needs the "${part}" part of the look, but it was not given (lookSources.${part}). The export would not look as it should.`);
      }
      scriptTag += inlineScript(source);
    }
    for (const part of parts.audio) {
      const source = typeof opts.audioSources?.[part] === 'string' ? opts.audioSources[part] : '';
      if (source.trim().length === 0) {
        throw new EngineError('AUDIO_UNAVAILABLE', `This scene needs the "${part}" part of the sound, but it was not given (audioSources.${part}). The export would not sound as it should.`);
      }
      scriptTag += inlineScript(source);
    }
    for (const part of parts.models) {
      const source = typeof opts.modelSources?.[part] === 'string' ? opts.modelSources[part] : '';
      if (source.trim().length === 0) {
        throw new EngineError('MODELS_UNAVAILABLE', `This scene needs the "${part}" part of the models, but it was not given (modelSources.${part}). The export would not show its models.`);
      }
      scriptTag += inlineScript(source);
    }
    if (parts.ui) {
      const uiSource = typeof opts.uiSource === 'string' ? opts.uiSource : '';
      if (uiSource.trim().length === 0) {
        throw new EngineError('UI_UNAVAILABLE', 'This scene needs the UI panel part, but no UI bundle was given (uiSource). The export would not show its panels.');
      }
      scriptTag += inlineScript(uiSource);
    }
    if (parts.particles) {
      const particleSource = typeof opts.particleSource === 'string' ? opts.particleSource : '';
      if (particleSource.trim().length === 0) {
        throw new EngineError('PARTICLES_UNAVAILABLE', 'This scene has visual effects, but no particle bundle was given (particleSource). The export would not show them.');
      }
      scriptTag += inlineScript(particleSource);
    }
    // Culling is a speed part only: without its bundle the page draws the same picture, so nothing is required here.
    if (parts.occlusion && typeof opts.occlusionSource === 'string' && opts.occlusionSource.trim().length > 0) {
      scriptTag += inlineScript(opts.occlusionSource);
    }
    if (parts.walk) {
      const walkSource = typeof opts.walkSource === 'string' ? opts.walkSource : '';
      if (walkSource.trim().length === 0) {
        throw new EngineError('WALK_UNAVAILABLE', 'This scene turns on first-person walking, but no walk bundle was given (walkSource). The export would not walk as it should.');
      }
      scriptTag += inlineScript(walkSource);
    }
    if (parts.story) {
      const storySource = typeof opts.storySource === 'string' ? opts.storySource : '';
      if (storySource.trim().length === 0) {
        throw new EngineError('STORY_UNAVAILABLE', 'This scene uses an interactive story, but no story bundle was given (storySource). The export would not play the story.');
      }
      scriptTag += inlineScript(storySource);
    }
    // The frame timer, only when the export asks for it (export --profiler).
    if (typeof opts.profileSource === 'string') scriptTag += inlineScript(opts.profileSource);
    scriptTag += inlineScript(runtimeSource);
  }

  // Size trim (the empty page must stay under its gzip limit): the HTML spec lets the head, body and html tags be left out,
  // and attribute quotes can go where HTML allows it. The page renders the same.
  return [
    '<!doctype html>',
    '<html lang=en>',
    '<meta charset=utf-8>',
    '<meta name=viewport content="width=device-width,initial-scale=1">',
    `<title>${escapeHtml(title)}</title>`,
    `<style>\n${baseCss}${fallbackCss ? `\n${fallbackCss}` : ''}${customCss}</style>`,
    `<div id=mini-engine-root>${fallback}</div>`,
    `<script id="mini-engine-scene" type="application/json">${sceneJson}<\/script>`,
    ...(scenesJson === null ? [] : [`<script id="mini-engine-scenes" type="application/json">${scenesJson}<\/script>`]),
    `${scriptTag}`,
  ].join('\n');
}

/** True when a URI can be used as-is in an exported page (data: URI). */
export function isDataUri(uri) {
  return typeof uri === 'string' && /^data:/i.test(uri);
}

/** Deep copy of scene data with no validation, used internally by CLI helpers. */
export function cloneSceneData(sceneOrData) {
  const data = sceneOrData instanceof Scene ? sceneOrData.toJSON() : sceneOrData;
  return cloneJson(data);
}
