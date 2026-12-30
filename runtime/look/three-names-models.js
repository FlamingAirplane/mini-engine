// The parts of three.js that the model loaders need, handed out on
// globalThis.__miniEngineThree next to runtime/look/three-names.js, so that no model part
// carries a second three.js (tools/build-runtime.mjs). A model part may import only these
// names from vendor/three; the build stops at any other.
// Every name costs about 40 bytes in every export, so add only what a model part uses.
export {
  AnimationClip, Bone, BufferAttribute, BufferGeometry, ClampToEdgeWrapping, ColorManagement,
  DirectionalLight, FileLoader, FrontSide, Group, ImageBitmapLoader, InstancedMesh,
  InterleavedBuffer, InterleavedBufferAttribute, Interpolant, InterpolateDiscrete,
  InterpolateLinear, Line, LineBasicMaterial, LineLoop, LineSegments, LinearFilter,
  LinearMipmapLinearFilter, LinearMipmapNearestFilter, LinearSRGBColorSpace, Loader,
  LoaderUtils, Material, MathUtils, Matrix4, MeshStandardMaterial, MirroredRepeatWrapping,
  NearestMipmapLinearFilter, NearestMipmapNearestFilter, NumberKeyframeTrack, Object3D,
  OrthographicCamera, PerspectiveCamera, PointLight, Points, PointsMaterial, PropertyBinding,
  Quaternion, QuaternionKeyframeTrack, RepeatWrapping, Skeleton, SkinnedMesh, Sphere,
  SpotLight, Texture, TextureLoader, TriangleFanDrawMode, TriangleStripDrawMode,
  VectorKeyframeTrack, SRGBColorSpace, InstancedBufferAttribute, Float32BufferAttribute,
  TrianglesDrawMode, AnimationMixer, SkeletonHelper,
  // FBX only, beyond the glTF list
  AmbientLight, Euler, Matrix3, MeshLambertMaterial, MeshPhongMaterial, ShapeUtils,
  Uint16BufferAttribute, Vector4, Curve,
} from '../../vendor/three/three.module.js';
