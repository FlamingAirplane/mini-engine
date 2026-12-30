// The glTF model part: gives the glTF loader that reads .glb/.gltf models.
// It imports no three.js of its own; the three.js names it needs come from
// globalThis.__miniEngineThree, which the runtime hands out (tools/build-runtime.mjs).
import { GLTFLoader } from '../../vendor/three/loaders/GLTFLoader.js';

export { GLTFLoader };
