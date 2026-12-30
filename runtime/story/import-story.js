// Gets the story runtime module, for the editor and unbundled Play.
// In an exported page, tools/build-runtime.mjs leaves this out and mini-engine.story.js
// sets globalThis.__miniEngineStory before the runtime runs (only when needsStory(scene) is true).

import * as story from './story.js';

export const storyModule = story;
