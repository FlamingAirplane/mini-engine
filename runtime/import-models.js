// Gets the model loaders, for the editor and the engine. In a file of its own because an
// exported page carries the model parts inside, so tools/build-runtime.mjs leaves this file
// out and the page's mini-engine.models-*.js set globalThis.__miniEngineModels before the
// runtime runs (like runtime/audio/import-effects.js for sound).

import { GLTFLoader } from '../vendor/three/loaders/GLTFLoader.js';

/** Gives the glTF loader module: `new GLTFLoader().parseAsync(buffer, path)`. */
export const importGLTFLoader = async () => ({ GLTFLoader });

/** Gives the FBX loader module: `new FBXLoader(manager).parse(buffer, path)`. */
export const importFBXLoader = async () => {
  const { FBXLoader } = await import('../vendor/three/loaders/FBXLoader.js');
  return { FBXLoader };
};
