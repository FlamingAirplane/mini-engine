// The parts of three.js that the runtime hands to the look parts of an exported page, on
// globalThis.__miniEngineThree, so that no part carries a second three.js (tools/build-runtime.mjs).
// A look part may import only these names from vendor/three; the build stops at any other.
// Every name costs about 40 bytes in every export, so add only what a part uses.
export {
  HemisphereLight, LightProbe, WebGLCubeRenderTarget, CubeCamera, PMREMGenerator, VideoTexture, CanvasTexture,
  MeshPhysicalMaterial, MeshStandardMaterial, WebGLRenderTarget, ShaderMaterial, FogExp2, Data3DTexture, DataTexture, DepthTexture,
  Mesh, PlaneGeometry, Scene, Camera, Vector2, Vector3, Color, HalfFloatType, FloatType, NearestFilter,
  NoToneMapping, EquirectangularReflectionMapping, MeshBasicMaterial, Box3, Frustum,
  BufferGeometry, BufferAttribute, Sphere, NormalBlending,
  DoubleSide, LinearFilter, ClampToEdgeWrapping, Matrix4, NoBlending, AdditiveBlending,
} from '../../vendor/three/three.module.js';
