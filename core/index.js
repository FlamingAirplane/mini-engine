// Mini Engine core entry point. Plain ES module, zero dependencies, browser and Node.
// Contract: docs/CORE_API.md. Scene schema: docs/scene.schema.json (version 1).

export {
  SCHEMA_VERSION,
  PRIMITIVES,
  COMPONENT_NAMES,
  PARTICLE_EFFECTS,
  PARTICLE_RANGES,
  ASSET_KINDS,
  LIGHT_TYPES,
  SCREEN_SHOWS,
  SCREEN_FACES,
  SCREEN_ASSET_KINDS,
  SCREEN_STYLES,
  COLLIDER_SHAPES,
  RIGIDBODY_TYPES,
  LOOP_MODES,
  AUDIO_PANNING_MODELS,
  AUDIO_DISTANCE_MODELS,
  AUDIO_FILTER_TYPES,
  AUDIO_EFFECT_DEFAULTS,
  ENTITY_ID_RE,
  SLUG_RE,
  COLOR_RE,
  GRAPH_VERSION,
  GRAPH_ID_RE,
  GRAPH_PORT_RE,
  LIMITS,
  DEFAULTS,
  validateScene,
  assertValidScene,
  normalizeScene,
  upgradeFilterQ,
  FILTER_Q_MAX,
  normalizeEntity,
  normalizeComponent,
  validateEntityInScene,
  assertEntityValid,
  cloneJson,
  scriptRefs,
  effectiveSettings,
} from './schema.js';

export { validateGraph } from './graph-format.js';

export { EngineError, ValidationError } from './errors.js';

export { Scene, createEmptyScene } from './scene.js';

export { defineCommand, getCommand, COMMAND_TYPES, assetUsers } from './commands.js';


export { History } from './history.js';

export { parseScene, serializeScene, buildStandaloneHtml, needsPhysics, isDataUri, pagePartsOf } from './io.js';

export { PHYSICS_WORDS, LOOK_WORDS, AUDIO_WORDS, UI_WORDS, PARTICLE_WORDS } from './script-words.js';

export { lookParts } from './look-parts.js';

export { audioParts } from './audio-parts.js';

export { modelParts, sniffFormat } from './model-parts.js';

export { needsUi } from './ui-parts.js';
export { needsWalk } from './walk-parts.js';
export { needsParticles, NEW_EFFECTS } from './particle-parts.js';
export { needsOcclusion } from './occlusion-parts.js';
export { needsStory } from './story-parts.js';
export { STORY_WORDS } from './story-words.js';
export {
  STORY_DEFAULTS,
  STORY_COMPONENT_DEFAULTS,
  STORY_HUDS,
  STORY_FORMATS,
  STORY_LIMITS,
  STORY_ASSET_KEYS,
  STORY_CONFIG_KEYS,
  STORY_CHARACTER_KEYS,
  STORY_COMPONENT_KEYS,
  isSafeStoryUri,
  validateStoryAsset,
  validateStoryConfig,
  normalizeStoryConfig,
  validateStoryComponent,
  normalizeStoryComponent,
} from './story-schema.js';

export {
  PANEL_DEFAULTS,
  PANEL_LIMITS,
  PANEL_KEYS,
  PANEL_ITEM_KEYS,
  isSafePanelUrl,
  validatePanelOverride,
  normalizePanelOverride,
} from './panel-schema.js';

export { withMood, moodHidden } from './moods.js';

export { inspectModel } from './glb.js';

export { runBenchmark, buildBenchScene } from './bench.js';
export { buildProfileReport, summarizeTimes, PROFILE_PARTS, PROFILE_VERSION } from './profile-report.js';

export { NAVMESH_DEFAULTS, buildNavMesh, isWalkable, nearestWalkable, findPath, clampMove } from './navmesh.js';
export { BLOCKOUT_DEFAULTS, BLOCKOUT_LIMITS, BLOCKOUT_REPEAT_KINDS, validateBlockout, normalizeBlockout } from './blockout-format.js';
export { buildBlockOut, repeatCopies, BLOCK_OUT_LIMITS, BlockOutError } from './block-out.js';
export { buildPrefabInstance, overrideKeyForPath } from './prefab.js';
export { isPrefabOverrideKey, validatePrefabTable, normalizePrefabs } from './schema.js';
export {
  PROJECT_VERSION, PROJECT_LIMITS, isProjectFilePath, validateProject, normalizeProject, parseProject, serializeProject,
  createEmptyProject, addProjectScene, removeProjectScene, setProjectStart,
} from './project.js';
