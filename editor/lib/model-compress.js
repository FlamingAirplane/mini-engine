// Smaller .glb models on import. Positions, normals and texture coordinates are stored in fewer
// bits (KHR_mesh_quantization, which three.js reads without a decoder, so the page needs nothing
// extra). Only static meshes are changed: a skinned model or one with morph targets, or one already
// compressed (Draco, meshopt), is kept as it was. Measured in tests/editor/model-compress.test.mjs.
// The optimizer is loaded only when a model is imported, so the editor starts as before.

const SKIP_EXTENSIONS = ['KHR_draco_mesh_compression', 'EXT_meshopt_compression', 'KHR_meshopt_compression', 'KHR_texture_basisu'];

let toolsPromise = null;
const tools = () => {
  toolsPromise ??= import('../../vendor/gltf-transform/gltf-transform.mjs');
  return toolsPromise;
};

/** extensionsUsed from the JSON chunk of a .glb (the first chunk after the 12-byte header). */
function glbExtensionsUsed(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.byteLength < 20 || view.getUint32(0, true) !== 0x46546c67) throw new Error('not a .glb file');
  const length = view.getUint32(12, true);
  if (view.getUint32(16, true) !== 0x4e4f534a) throw new Error('the first .glb chunk is not JSON');
  const json = JSON.parse(new TextDecoder().decode(bytes.subarray(20, 20 + length)));
  return json.extensionsUsed ?? [];
}

/**
 * -> { bytes, changed, reason }. `bytes` is the new .glb (Uint8Array) when it is smaller, else the
 * original. `reason` says why a model was left alone, or is null when it was made smaller.
 */
export async function compressModelBytes(bytes) {
  const lib = await tools();
  // Read the raw JSON first: the optimizer drops any extension it does not register (e.g. MSFT_lod),
  // so a file that uses one is left exactly as it is.
  const used = glbExtensionsUsed(bytes);
  if (used.some((name) => SKIP_EXTENSIONS.includes(name))) return { bytes, changed: false, reason: 'already compressed' };
  const known = lib.KHRONOS_EXTENSIONS.map((extension) => extension.EXTENSION_NAME);
  if (used.some((name) => !known.includes(name))) return { bytes, changed: false, reason: 'unknown extension' };
  const io = new lib.WebIO().registerExtensions(lib.KHRONOS_EXTENSIONS);
  const doc = await io.readBinary(bytes);
  const root = doc.getRoot();
  if (root.listSkins().length > 0) return { bytes, changed: false, reason: 'skinned' };
  if (root.listMeshes().some((mesh) => mesh.listPrimitives().some((primitive) => primitive.listTargets().length > 0))) {
    return { bytes, changed: false, reason: 'morph targets' };
  }
  await doc.transform(lib.quantize({ quantizePosition: 14, quantizeNormal: 8, quantizeTexcoord: 12 }));
  const out = await io.writeBinary(doc);
  if (out.byteLength >= bytes.byteLength) return { bytes, changed: false, reason: 'no smaller' };
  return { bytes: out, changed: true, reason: null };
}

/** A .glb File -> a smaller File with the same name, or the file itself. */
export async function compressModelFile(file) {
  if (!/\.glb$/i.test(file.name)) return file;
  try {
    const { bytes, changed } = await compressModelBytes(new Uint8Array(await file.arrayBuffer()));
    return changed ? new File([bytes], file.name, { type: 'model/gltf-binary' }) : file;
  } catch {
    return file; // the optimizer could not read it: the model is imported as it is, and the loader reports real faults
  }
}
