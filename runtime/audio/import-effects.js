// Gets the sound effects part, for the editor and the engine. In a file of its own because an
// exported page has the part inside, so tools/build-runtime.mjs leaves this out and the page's
// mini-engine.audio-effects.js sets globalThis.__miniEngineAudio.effects before the runtime runs.

import * as effects from './effects.js';

/** @type {{createAudioEffects: Function} | null} */
export const audioEffects = effects;
