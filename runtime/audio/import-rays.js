// Gets the ray-traced sound part, for the editor and the engine. In a file of its own because an
// exported page has the part inside, so tools/build-runtime.mjs leaves this out and the page's
// mini-engine.audio-rays.js sets globalThis.__miniEngineAudio.rays before the runtime runs.

import * as rays from './rays.js';

/** @type {{createRayTracer: Function} | null} */
export const audioRays = rays;
