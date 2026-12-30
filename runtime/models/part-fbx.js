// The FBX model part: gives the FBX loader that reads .fbx models.
// It imports no three.js names of its own; the three.js names its dependencies need come
// from globalThis.__miniEngineThree, which the runtime hands out (tools/build-runtime.mjs).
import { FBXLoader } from '../../vendor/three/loaders/FBXLoader.js';

export { FBXLoader };
