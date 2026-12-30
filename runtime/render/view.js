// SceneView: draws a Mini Engine scene with three.js and keeps it in step with the data.
//
// Every entity has a Group (its transform node). Everything visible is a "part": one mesh
// with one geometry. Parts that look alike are drawn together (instancing.js), and in play
// mode the static rest is merged (merging.js); the part's own mesh is then switched off but
// stays in place, so it can come back at any time.
//
// All of that happens in update(), which three.js calls through root.updateMatrixWorld()
// before each render. Code may therefore write to an entity's transform node directly.
//
// Works in Node without a DOM. Depends on the scene format only, not on core/.

import {
  AmbientLight, DirectionalLight, DoubleSide, FrontSide, Group, HemisphereLight, Matrix3, Matrix4, Mesh, NormalBlending, Object3D,
  PointLight, Quaternion, Sphere, SpotLight, Vector3,
} from '../../vendor/three/three.module.js';
import { BatchLayer, Family, SHADOW_LAYER, instanceSphere } from './instancing.js';
import { DetailLayer } from './detail.js';
import { MaterialPool, extraOf } from './materials.js';
import { buildMerges, mergeSignature } from './merging.js';
import { SelectionOutline } from './outline.js';
import { bakeHeights, picturePixels } from './height-bake.js';
import { createPrimitiveGeometry, createSizedPrimitiveGeometry } from './primitives.js';
import { blockOutCopies, blockOutGeometry } from './block-out.js';
import { SkinTracker, cloneModel as cloneSource } from './skinning.js';
import { isBatchableMatrix } from './spatial.js';

const DEG2RAD = Math.PI / 180;
const ZERO = [0, 0, 0];
const ONE = [1, 1, 1];
const NO_TAGS = Object.freeze([]);
const TRS = 10; // position, quaternion, scale
// Marks objects this file created, so the per-frame walk can skip them.
const SKIP = 1; // never needs its own update
const FOLLOW = 2; // needs an update only when its parent moved
const BATCH_MATERIALS = new Set([
  'MeshStandardMaterial', 'MeshPhysicalMaterial', 'MeshBasicMaterial', 'MeshLambertMaterial', 'MeshPhongMaterial', 'MeshToonMaterial',
]);
const SHADOW_ONLY = 1 << SHADOW_LAYER; // only shadow cameras draw what is on this layer alone

const _matrix = new Matrix4();
const _normalMatrix = new Matrix3();
const _vector = new Vector3();
const _scale = new Vector3();
const _position = new Vector3();
const _quaternion = new Quaternion();
const _hits = [];

const isVec3 = (v) => Array.isArray(v) && v.length === 3
  && Number.isFinite(v[0]) && Number.isFinite(v[1]) && Number.isFinite(v[2]);

const sourceOf = (model) => model?.scene ?? model;

const BLOCKOUT_DEFAULTS = { width: 1, height: 1, depth: 0.2 };

/** The scene component with its defaults filled: the builder reads a complete spec. */
function blockOutSpecOf(blockout) {
  return {
    width: blockout.width ?? BLOCKOUT_DEFAULTS.width,
    height: blockout.height ?? BLOCKOUT_DEFAULTS.height,
    depth: blockout.depth ?? BLOCKOUT_DEFAULTS.depth,
    holes: blockout.holes ?? [],
    repeat: blockout.repeat ?? null,
  };
}

/** Everything that changes the built wall or its UVs; also the shared geometry cache key. */
function blockOutShapeKey(spec, tileSize, worldScale) {
  const holes = Array.isArray(spec.holes)
    ? spec.holes.map((hole) => [hole?.x, hole?.y, hole?.width, hole?.height])
    : spec.holes;
  const repeat = spec.repeat === null || spec.repeat === undefined
    ? null
    : spec.repeat.row !== undefined ? ['row', spec.repeat.row?.count, spec.repeat.row?.spacing]
      : spec.repeat.ring !== undefined ? ['ring', spec.repeat.ring?.count, spec.repeat.ring?.radius]
        : spec.repeat;
  return `blockout|${JSON.stringify([spec.width, spec.height, spec.depth, holes, repeat, tileSize, worldScale])}`;
}

/** Error text that is safe to show: short, and without imported file data. */
function shortMessage(error) {
  return String(error?.message ?? error).replace(/(data|blob):[^\s"')]*/gi, '$1:…').slice(0, 200);
}

/** One drawable mesh of an entity. */
class Part {
  constructor(record, mesh, base) {
    this.record = record;
    this.mesh = mesh;
    this.elements = mesh.matrixWorld.elements;
    this.geometry = mesh.geometry;
    this.base = base; // the model's own material(s); null for built-in shapes
    this.side = FrontSide;
    this.entry = null; // MaterialPool entry of the mesh's own material
    this.entries = null; // the same for a mesh with several materials
    this.probe = null; // what it reflects instead of the surroundings
    this.stale = false; // own material is out of date while drawn in a batch
    this.regular = true; // world matrix can be instanced
    this.uneven = false; // an animation once bent the matrix, so it stays on its own
    this.alone = false; // never batched or merged
    this.morphs = null; // weights of the mesh's morph targets (for example a smile)
    this.morphSum = NaN; // changes when a weight changes
    this.drawn = mesh.visible; // false when the model file hides it
    this.shown = mesh.visible; // the mesh's visibility as the view set it (drawn alone and not hidden by the detail layer)
    this.lodSource = null; // detail layer: the geometry as loaded, and the copies made from it
    this.lodChain = null;
    this.lodLevel = 0; // which copy the mesh draws now
    this.lodVersion = -1;
    this.unseen = false; // fully see-through: not drawn, but still picked and still casts its shadow
    this.layerMask = mesh.layers.mask;
    this.last = null; // last world matrix, only for models with animations
    this.skin = null;
    this.queued = false;
    this.removed = false;
    this.family = null;
    this.familyIndex = -1;
    this.batch = null;
    this.batchIndex = -1;
    this.merge = null;
    this.mergeStart = 0;
    this.mergeCount = 0;
    this.reach = 0; // lights whose shadow area this part touched when it last moved, one bit each
    this.reachStamp = 0; // reach counts only while this equals the view's reachStamp
  }
}

/** What the view knows about one entity. The look fields double as a material spec. */
class Record {
  constructor(id, slot) {
    this.id = id;
    this.slot = slot; // place in the transform store
    this.group = new Group();
    this.group.miniEngine = SKIP;
    this.group.userData.entityId = id;
    this.stamp = 0;
    this.name = null;
    this.parentId = null;
    this.parentRecord = null;
    this.mark = 0;
    this.moved = true;
    this.shown = null;
    // mesh
    this.primitive = null;
    this.blockout = null; // the block-out spec (defaults filled), null when the entity has none
    this.blockoutShapeKey = null; // spec, tile size and world scale: the shared geometry key
    this.shapeKey = null; // what the baked displacement was made from (picture, tiling, offset, ready)
    this.displacedKey = null; // the shared baked geometry this record uses
    this.modelId = null;
    this.modelEntry = null;
    this.model = null;
    this.skeletons = null;
    this.live = false; // the model has clips, so its inner nodes may move
    this.parts = [];
    this.cast = true;
    this.receive = true;
    // look; null keeps the model's own value
    this.color = null;
    this.roughness = null;
    this.metalness = null;
    this.emissive = null;
    this.opacity = null;
    this.texture = null;
    this.extra = null; // the newer material fields, null when none is used
    // light
    this.light = null;
    this.lightType = null;
    this.lightTarget = null;
    this.shadowArea = null; // where its shadow picture can show something
    this.lightDirty = false;
    // behaviour
    this.fixed = true; // nothing on the entity itself is expected to move it (a script may)
    this.steady = true; // no clip and no moving body on it; a script on it or a parent is allowed
    this.still = true; // the same, including its parents
    this.spawned = false;
  }
}

export class SceneView {
  /**
   * @param {object} [options]
   * @param {Object3D} [options.root] parent object (defaults to a new Group)
   * @param {object} [options.loader] asset loader from runtime/assets.js; it owns models and textures
   * @param {(assetId: string, uri: string) => Promise<object>} [options.loadModel] used when there is no loader
   * @param {(assetId: string) => Texture | null} [options.getTexture] used when there is no loader
   * @param {(model: Object3D) => Object3D} [options.cloneModel]
   * @param {(message: string) => void} [options.warn]
   * @param {() => void} [options.requestRender] called when something visible changed
   * @param {boolean} [options.batching] false draws every object on its own (for comparison)
   */
  constructor(options = {}) {
    this.root = options.root ?? new Group();
    this.root.name ||= 'MiniEngineRoot';
    this.root.miniEngineWorld = true; // for runtime/look/frame.js
    this.loader = options.loader ?? null;
    this.loadModel = options.loadModel ?? null;
    this.cloneModel = options.cloneModel ?? cloneSource;
    this.onWarn = options.warn ?? ((message) => console.warn(`[Mini Engine] ${message}`));
    /** Assignable: called after every change that needs a new frame. */
    this.requestRender = options.requestRender ?? null;
    this.batching = options.batching !== false;
    this.mode = 'edit';
    this.disposed = false;
    this.warned = new Set();

    this.records = new Map();
    this.order = []; // records, parents before children
    this.orderDirty = false;
    this.stamp = 0;
    this.trs = new Float64Array(TRS * 64).fill(NaN);
    this.freeSlots = [];
    this.slots = 0;
    this.rootWorld = new Float64Array(16).fill(NaN);
    this.rootPlain = false;

    const textureOf = options.getTexture ?? null;
    this.hasTextures = Boolean(this.loader?.getTexture || textureOf);
    this.pool = new MaterialPool((id) => (this.loader?.getTexture ? this.loader.getTexture(id) : textureOf?.(id)) ?? null);
    this.stopTextures = this.loader?.onTextureChange?.((id, texture) => {
      if (this.pool.setTexture(id, texture)) this.changed();
      this.refreshDisplaced(id);
    }) ?? null;
    this.geometries = new Map();
    this.displaced = new Map(); // shared baked displacement geometry, by shape key, with its users
    this.sizedUsers = new Map(); // sized geometry key -> meshes using it, freed at zero

    this.assets = null;
    this.models = new Map();
    this.dropped = []; // model entries to give back at the end of the sync
    this.loading = 0;
    this.readyListeners = new Set();
    this.removedListeners = new Set();
    this.readyQueue = [];
    this.busy = 0; // more than 0 while sync() or upsertEntity() runs

    this.families = new Map();
    this.detail = new DetailLayer(); // level of detail and hidden-object culling for the main picture
    this.layer = new BatchLayer(this.families, this.detail);
    this.layer.name = 'MiniEngineBatches';
    this.layer.miniEngine = SKIP;
    this.pending = [];
    this.dirtyFamilies = [];
    this.merges = [];
    this.mergeWanted = false;
    this.findProbe = null; // see setProbes()
    this.looks = 0; // changes by setLook(), for the pictures of reflection probes
    this.colorSwap = null; // a look may show other colours; the records keep the real ones
    this.swapCopies = new Map(); // a model's own material -> the copy the look shows instead
    this.draw = (part, batched) => this.drawTogether(part, batched);
    this.openLook = (family) => this.openFamilyLook(family);
    this.closeLook = (family) => {
      this.pool.release(family.entry);
      family.entry = null;
      family.material = null;
    };

    this.effects = null; // particle emitters, when the scene has any (setEffects)
    this.lights = [];
    this.shadowAreas = []; // what the shadow pictures of this frame cover
    this.shadowDirty = true; // draw all of them again
    this.movedCasters = []; // or only those that one of these parts has left, entered or crossed
    this.reachStamp = 1; // goes up when the lights change
    this.selection = new Set();
    this.outline = null;
    this.outlineDirty = false;

    this.root.updateMatrixWorld = () => this.update();
  }

  // ---------------------------------------------------------------- small helpers

  warnOnce(message) {
    if (this.warned.has(message)) return;
    this.warned.add(message);
    this.onWarn(message);
  }

  changed() {
    if (this.requestRender) this.requestRender();
  }

  /** The shared geometry of a built-in shape. */
  getGeometry(primitive, sized = null, scale = null, tileSize = 0, dense = false) {
    const base = dense ? `${primitive}|dense` : primitive;
    const key = sized ? `sized|${base}|${sized}` : base;
    let geometry = this.geometries.get(key);
    if (!geometry) {
      geometry = sized
        ? createSizedPrimitiveGeometry(primitive, scale[0], scale[1], scale[2], tileSize, dense)
        : createPrimitiveGeometry(primitive, dense);
      if (!geometry) return null;
      this.geometries.set(key, geometry);
    }
    return geometry;
  }

  /** Scale of the whole chain from the root to this entity (a parent's scale applies to its children). */
  worldScaleOf(record) {
    const s = [1, 1, 1];
    for (let r = record; r; r = r.parentRecord) {
      s[0] *= r.group.scale.x;
      s[1] *= r.group.scale.y;
      s[2] *= r.group.scale.z;
    }
    return s;
  }

  /** Rebuilds a sized mesh when the world scale changed (a parent was scaled, for example). */
  resizeSized(record) {
    const ws = this.worldScaleOf(record);
    const sized = `${ws.join(',')}|${record.tileSize}`;
    if (sized === record.sized) return;
    record.sized = sized;
    record.worldScale = ws;
    this.removeMesh(record);
    this.addPrimitive(record);
  }

  /** Rebuilds a block-out when the entity's world scale changed: its UVs are in world metres. */
  resizeBlockout(record) {
    if (!record.blockout) return;
    const ws = this.worldScaleOf(record);
    const key = blockOutShapeKey(record.blockout, record.tileSize ?? 1, ws);
    if (key === record.blockoutShapeKey) return;
    record.worldScale = ws;
    record.blockoutShapeKey = key;
    this.removeMesh(record);
    this.addBlockout(record);
  }

  /** The entity's transform node, also when its mesh is drawn in a batch. */
  objectForEntity(id) {
    return this.records.get(id)?.group ?? null;
  }

  // ---------------------------------------------------------------- scene data in

  /**
   * Match the scene data. Safe and cheap after every edit. Also puts back anything that
   * scripts, physics or animation changed since: transform, colour, visibility.
   */
  sync(scene) {
    if (this.disposed) throw new Error('SceneView has been disposed');
    const entities = Array.isArray(scene?.entities) ? scene.entities : [];
    this.assets = scene?.assets ?? null;
    const stamp = ++this.stamp;
    let touched = false;
    let seen = 0;
    this.busy += 1;
    try {
      for (let i = 0; i < entities.length; i++) {
        const entity = entities[i];
        if (!entity || typeof entity.id !== 'string') continue;
        let record = this.records.get(entity.id);
        if (!record) record = this.addRecord(entity.id);
        if (record.stamp !== stamp) {
          record.stamp = stamp;
          seen += 1;
        }
        record.spawned = false;
        if (this.updateRecord(record, entity)) touched = true;
      }
      if (seen !== this.records.size) {
        for (const record of this.records.values()) if (record.stamp !== stamp) this.removeRecord(record);
        touched = true;
      }
      for (const entry of this.models.values()) if (!this.assets?.models?.[entry.id]?.uri) this.dropModel(entry);
      if (this.orderDirty) this.resolveOrder();
      if (!this.loader && this.pool.waiting > 0 && this.pool.retryTextures()) touched = true;
    } finally {
      this.endChange();
    }
    if (touched) this.changed();
    return this;
  }

  /** Add or replace one entity without a full sync (play mode: game.spawn). */
  upsertEntity(entity) {
    if (this.disposed || !entity || typeof entity.id !== 'string') return null;
    this.busy += 1;
    this.stamp += 1;
    let record = this.records.get(entity.id);
    try {
      if (!record) {
        record = this.addRecord(entity.id);
        record.spawned = true;
      }
      record.stamp = this.stamp;
      this.updateRecord(record, entity);
      if (this.orderDirty) this.resolveOrder();
    } finally {
      this.endChange();
    }
    this.changed();
    return record.group;
  }

  /** Remove one entity and everything under it. */
  removeEntity(id) {
    const record = this.records.get(id);
    if (!record) return false;
    if (this.orderDirty) this.resolveOrder();
    // Parents come first in the list, so one pass finds all descendants.
    const mark = ++this.stamp;
    const doomed = [];
    for (const other of this.order) {
      if (other !== record && other.parentRecord?.mark !== mark) continue;
      other.mark = mark;
      doomed.push(other);
    }
    for (let i = doomed.length - 1; i >= 0; i--) this.removeRecord(doomed[i]);
    this.resolveOrder();
    this.changed();
    return true;
  }

  /** Remove every entity but keep shared shapes, for loading another scene. */
  clear() {
    for (const record of this.records.values()) this.removeRecord(record);
    this.resolveOrder();
    for (const entry of this.models.values()) this.dropModel(entry);
    this.releaseDropped();
    this.assets = null;
    this.selection.clear();
    this.outlineDirty = true;
    this.changed();
    return this;
  }

  endChange() {
    this.busy -= 1;
    if (this.busy > 0) return;
    this.releaseDropped();
    while (this.readyQueue.length) this.announce(this.readyQueue.shift());
  }

  addRecord(id) {
    const slot = this.freeSlots.length ? this.freeSlots.pop() : this.slots++;
    if ((slot + 1) * TRS > this.trs.length) {
      const bigger = new Float64Array(this.trs.length * 2).fill(NaN);
      bigger.set(this.trs);
      this.trs = bigger;
    }
    const record = new Record(id, slot);
    this.trs[slot * TRS] = NaN;
    this.records.set(id, record);
    this.orderDirty = true;
    return record;
  }

  /** Make the next update treat this entity as moved. */
  touch(record) {
    if (record) this.trs[record.slot * TRS] = NaN;
    else this.rootWorld[0] = NaN;
  }

  /** Returns true when something changed. Compares only; builds no text unless it has to. */
  updateRecord(record, entity) {
    const { group } = record;
    let touched = false;

    const parentId = typeof entity.parent === 'string' ? entity.parent : null;
    if (parentId !== record.parentId) {
      record.parentId = parentId;
      this.orderDirty = true;
      touched = true;
    }
    const name = entity.name || entity.id;
    if (record.name !== name) {
      record.name = name;
      group.name = name;
      if (record.light) record.light.name = `${name}:light`;
      if (record.primitive && record.parts.length) record.parts[0].mesh.name = `${name}:mesh`;
      else if (record.blockout && record.parts.length) {
        record.parts.forEach((part, i) => { part.mesh.name = i === 0 ? `${name}:mesh` : `${name}:mesh:${i}`; });
      }
    }
    group.userData.tags = entity.tags ?? NO_TAGS;
    if (!group.visible) {
      group.visible = true;
      touched = true;
    }

    const transform = entity.transform;
    const p = isVec3(transform?.position) ? transform.position : ZERO;
    const r = isVec3(transform?.rotation) ? transform.rotation : ZERO;
    const s = isVec3(transform?.scale) ? transform.scale : ONE;
    if (group.position.x !== p[0] || group.position.y !== p[1] || group.position.z !== p[2]) {
      group.position.set(p[0], p[1], p[2]);
      touched = true;
    }
    const rx = r[0] * DEG2RAD;
    const ry = r[1] * DEG2RAD;
    const rz = r[2] * DEG2RAD;
    if (group.rotation.x !== rx || group.rotation.y !== ry || group.rotation.z !== rz) {
      group.rotation.set(rx, ry, rz);
      touched = true;
    }
    if (group.scale.x !== s[0] || group.scale.y !== s[1] || group.scale.z !== s[2]) {
      group.scale.set(s[0], s[1], s[2]);
      touched = true;
    }

    const components = entity.components;
    const body = components?.rigidbody;
    record.steady = !components?.animator && (!body || body.type === 'static');
    record.fixed = record.steady && !components?.script;

    if (this.updateMesh(record, components?.mesh ?? null, components?.material ?? null, components?.blockout ?? null)) touched = true;
    if (this.updateLight(record, components?.light ?? null)) touched = true;
    if (this.updateEffect(record, components?.particles ?? null)) touched = true;
    return touched;
  }

  // ---------------------------------------------------------------- visual effects

  /** Takes the particle host of runtime/particles/particles.js, or null to drop the effects. */
  setEffects(host) {
    if (host === this.effects) return;
    this.effects?.dispose();
    this.effects = host;
    for (const record of this.records.values()) {
      record.effectKey = null;
      this.updateEffect(record, record.effectSpec);
    }
    host?.setPlaying(this.mode === 'play');
    this.changed();
  }

  updateEffect(record, spec) {
    record.effectSpec = spec;
    if (!this.effects) return false;
    const key = spec ? JSON.stringify(spec) : null;
    if (key === (record.effectKey ?? null)) return false;
    record.effectKey = key;
    if (spec) this.effects.create(record.id, spec, record.group);
    else this.effects.remove(record.id);
    return true;
  }

  // ---------------------------------------------------------------- meshes and looks

  updateMesh(record, mesh, material, blockout = record.lookBlockout ?? null) {
    record.lookMesh = mesh;
    record.lookMaterial = material;
    record.lookBlockout = blockout;
    const hasBlockout = blockout !== null && typeof blockout === 'object' && !Array.isArray(blockout);
    const blockoutSpec = hasBlockout ? blockOutSpecOf(blockout) : null;
    const primitive = blockoutSpec ? null : typeof mesh?.primitive === 'string' ? mesh.primitive : null;
    const modelId = !blockoutSpec && !primitive && typeof mesh?.model === 'string' ? mesh.model : null;
    const cast = mesh?.castShadow !== false;
    const receive = mesh?.receiveShadow !== false;
    const plain = primitive !== null || blockoutSpec !== null; // built-in shapes and block-outs have defaults; models keep their own look
    const color = material?.color ?? (plain || material ? '#cccccc' : null);
    const roughness = material?.roughness ?? (plain || material ? 0.7 : null);
    const metalness = material?.metalness ?? (plain || material ? 0 : null);
    const emissive = material?.emissive ?? (plain || material ? '#000000' : null);
    const opacity = material?.opacity ?? (plain || material ? 1 : null);
    const texture = material?.texture ?? null;
    // A height set by a script (setHeight) wins over the material until it is cleared.
    const override = record.heightOverride;
    const extra = extraOf(override ? { ...material, heightMap: override.map, heightStrength: override.strength, heightMode: override.mode } : material, primitive === 'plane');
    // Real-world picture size (metres per repeat). Off (null) keeps the shape's own UVs.
    // The UVs depend on the object's scale, so the key holds the scale too.
    const tileSize = primitive && typeof material?.tileSize === 'number' ? material.tileSize : null;
    const blockoutTile = blockoutSpec
      ? (typeof material?.tileSize === 'number' && Number.isFinite(material.tileSize) && material.tileSize > 0 ? material.tileSize : 1)
      : null;
    const ws = blockoutSpec ? this.worldScaleOf(record) : tileSize === null || !primitive ? null : this.worldScaleOf(record);
    const sized = blockoutSpec || ws === null ? null : `${ws.join(',')}|${tileSize}`;
    const blockoutShapeKey = blockoutSpec ? blockOutShapeKey(blockoutSpec, blockoutTile, ws) : null;

    const recolored = color !== record.color;
    const reglowed = emissive !== record.emissive;
    const relooked = roughness !== record.roughness || metalness !== record.metalness
      || opacity !== record.opacity || texture !== record.texture || extra?.key !== record.extra?.key;
    const reshaded = cast !== record.cast || receive !== record.receive;
    const wasTinted = record.color !== null;
    record.color = color;
    record.roughness = roughness;
    record.metalness = metalness;
    record.emissive = emissive;
    record.opacity = opacity;
    record.texture = texture;
    record.extra = extra;
    record.cast = cast;
    record.receive = receive;
    // Only a built-in shape moved by a height picture (displacement mode, strength above 0) needs the dense geometry.
    const dense = primitive !== null && Boolean(extra?.heightMap) && extra.heightMode === 'displacement' && extra.heightStrength > 0;
    const shape = dense ? this.shapeKeyFor(primitive, extra, sized) : null;
    const reshaped = dense !== Boolean(record.dense) || shape !== record.shapeKey;
    record.dense = dense;

    const entry = modelId === null ? null : this.modelFor(modelId);
    const resized = sized !== (record.sized ?? null);
    const reshapedBlockout = blockoutShapeKey !== (record.blockoutShapeKey ?? null);
    record.sized = sized;
    record.blockout = blockoutSpec;
    record.blockoutShapeKey = blockoutShapeKey;
    record.worldScale = ws;
    record.tileSize = blockoutSpec ? blockoutTile : tileSize;
    if (primitive !== record.primitive || modelId !== record.modelId || entry !== record.modelEntry
      || resized || reshaped || reshapedBlockout) {
      this.removeMesh(record);
      record.primitive = primitive;
      record.modelId = modelId;
      record.modelEntry = entry;
      if (blockoutSpec) this.addBlockout(record);
      else if (primitive) this.addPrimitive(record);
      else if (entry?.state === 'ready') this.addModel(record, entry);
      return true;
    }
    if (!blockoutSpec && mesh && !primitive && !modelId) this.warnOnce(`Mesh on "${record.id}" has neither a valid primitive nor a model; skipped.`);
    if (texture && !this.hasTextures) this.warnOnce(`Texture "${texture}" is not loaded; using a plain colour.`);
    if (!recolored && !reglowed && !relooked && !reshaded) return false;
    if (reshaded) {
      for (const part of record.parts) {
        part.mesh.castShadow = cast;
        part.mesh.receiveShadow = receive;
        this.queue(part);
      }
      this.shadowDirty = true;
    }
    if (recolored || reglowed || relooked) this.updateLook(record, !relooked && wasTinted === (color !== null), reglowed);
    return true;
  }

  /** What a baked displacement is made from: the shape, the picture, its tiling and offset, and whether the picture is read yet. */
  shapeKeyFor(primitive, extra, sized = null) {
    const { heightMap, tiling, offset } = extra;
    const texture = this.pool.getTexture(heightMap);
    const ready = picturePixels(texture?.image) !== null ? 'ready' : 'waiting';
    return `${primitive}|${sized}|${heightMap}|${tiling}|${offset}|${ready}`;
  }

  /** The shared baked geometry for a record; users of the same key share it. */
  acquireDisplaced(record) {
    const key = this.shapeKeyFor(record.primitive, record.extra, record.sized);
    let shared = this.displaced.get(key);
    if (!shared) {
      // The plain (uncached) dense shape, sized like the mesh: the baked copy keeps its own data.
      const base = record.sized
        ? createSizedPrimitiveGeometry(record.primitive, ...record.worldScale, record.tileSize ?? 0, true)
        : createPrimitiveGeometry(record.primitive, true);
      const texture = this.pool.getTexture(record.extra.heightMap);
      const geometry = base ? bakeHeights(base, picturePixels(texture?.image), {
        tiling: record.extra.tiling,
        offset: record.extra.offset,
        flipY: texture?.flipY !== false,
      }) : null;
      base?.dispose();
      shared = { geometry, users: new Set() };
      this.displaced.set(key, shared);
    }
    shared.users.add(record);
    record.displacedKey = key;
    record.shapeKey = key;
    return shared.geometry;
  }

  /** Lets go of the baked geometry; the last user frees it. */
  releaseDisplaced(record) {
    const key = record.displacedKey;
    record.displacedKey = null;
    record.shapeKey = null;
    if (key === null) return;
    const shared = this.displaced.get(key);
    if (!shared) return;
    shared.users.delete(record);
    if (shared.users.size === 0) {
      shared.geometry?.dispose();
      this.displaced.delete(key);
    }
  }

  /** A picture arrived: the baked shapes that wait for it are made again. */
  refreshDisplaced(id) {
    for (const record of this.records.values()) {
      if (!record.dense || record.extra?.heightMap !== id || !record.primitive) continue;
      if (this.shapeKeyFor(record.primitive, record.extra, record.sized) === record.shapeKey) continue;
      this.removeMesh(record);
      this.addPrimitive(record);
    }
  }

  addPrimitive(record) {
    const geometry = record.dense
      ? this.acquireDisplaced(record)
      : this.getGeometry(record.primitive, record.sized, record.worldScale ?? [1, 1, 1], record.tileSize ?? 0);
    if (!geometry) {
      this.releaseDisplaced(record);
      this.warnOnce(`Mesh on "${record.id}" has neither a valid primitive nor a model; skipped.`);
      return;
    }
    if (record.sized && !record.dense) {
      record.geometryKey = `sized|${record.primitive}|${record.sized}`;
      this.sizedUsers.set(record.geometryKey, (this.sizedUsers.get(record.geometryKey) ?? 0) + 1);
    }
    const mesh = new Mesh(geometry);
    mesh.name = `${record.name}:mesh`;
    mesh.miniEngine = SKIP;
    // The mesh sits exactly on its entity, so both use one world matrix.
    mesh.matrixAutoUpdate = false;
    mesh.matrixWorldAutoUpdate = false;
    mesh.matrixWorld = record.group.matrixWorld;
    record.group.add(mesh);
    this.addPart(record, mesh, null, record.primitive === 'plane' ? DoubleSide : FrontSide);
  }

  /** Shared geometry for a block-out wall; every runtime repeat copy uses it. */
  blockoutGeometryFor(record) {
    const key = record.blockoutShapeKey;
    let geometry = this.geometries.get(key);
    if (!geometry) {
      geometry = blockOutGeometry(record.blockout, {
        tileSize: record.tileSize ?? 1,
        worldScale: record.worldScale ?? ONE,
      });
      this.geometries.set(key, geometry);
    }
    return geometry;
  }

  /** One mesh per runtime copy of a block-out, each at its copy offset and yaw. */
  addBlockout(record) {
    let copies;
    let geometry;
    try {
      copies = blockOutCopies(record.blockout);
      geometry = this.blockoutGeometryFor(record);
    } catch (error) {
      this.warnOnce(`Block-out on "${record.id}" is refused: ${shortMessage(error)}`);
      return;
    }
    record.geometryKey = record.blockoutShapeKey;
    this.sizedUsers.set(record.geometryKey, (this.sizedUsers.get(record.geometryKey) ?? 0) + 1);
    for (let i = 0; i < copies.length; i++) {
      const copy = copies[i];
      const mesh = new Mesh(geometry);
      mesh.name = i === 0 ? `${record.name}:mesh` : `${record.name}:mesh:${i}`;
      mesh.miniEngine = FOLLOW; // local copy matrix: follows the entity's matrix
      mesh.matrixAutoUpdate = false;
      mesh.matrix.makeRotationY(copy.angle);
      mesh.matrix.setPosition(copy.x, copy.y, copy.z);
      mesh.matrixWorldNeedsUpdate = true;
      record.group.add(mesh);
      this.addPart(record, mesh, null, FrontSide);
    }
    this.touch(record); // compose the copy world matrices on the next walk
  }

  addPart(record, mesh, base, side) {
    const part = new Part(record, mesh, base);
    part.side = side;
    mesh.userData.entityId = record.id;
    mesh.castShadow = record.cast;
    mesh.receiveShadow = record.receive;
    const { geometry } = mesh;
    part.alone = Array.isArray(base) || mesh.isSkinnedMesh === true || mesh.isInstancedMesh === true || mesh.isBatchedMesh === true
      || mesh.renderOrder !== 0
      || !geometry.attributes.position || geometry.drawRange.count !== Infinity
      || record.dense === true // baked heights are per mesh: drawn alone so its own scale applies
      || (base !== null && !BATCH_MATERIALS.has(base.type))
      || this.detail.wantsAlone(geometry); // heavy shapes stay on their own so that their copies can be drawn
    if (Object.keys(geometry.morphAttributes).length > 0) part.morphs = mesh.morphTargetInfluences ?? NO_TAGS;
    record.parts.push(part);
    this.detail.add(part);
    this.applyMaterial(part);
    this.queue(part);
    this.shadowDirty = true;
    this.outlineDirty = true;
    return part;
  }

  /** Give the part's own mesh the material it needs when it is drawn alone. */
  applyMaterial(part) {
    this.giveMaterial(part);
    const unseen = isUnseen(part.mesh.material);
    if (unseen === part.unseen) return;
    part.unseen = unseen;
    if (part.batch === null && part.merge === null) this.setMeshDrawn(part, true);
  }

  giveMaterial(part) {
    const { record, mesh, base, side } = part;
    const { probe } = part;
    const own = record.primitive !== null || record.color !== null || probe !== null;
    const shown = this.displayRecord(record);
    const looked = this.baseLook(base);
    part.stale = false;
    if (Array.isArray(base)) {
      const old = part.entries;
      part.entries = own ? looked.map((material) => this.pool.acquire(shown, side, material, false, false, probe)) : null;
      mesh.material = own ? part.entries.map((entry) => entry.material) : looked;
      if (old) for (const entry of old) this.pool.release(entry);
      return;
    }
    const old = part.entry;
    part.entry = own ? this.pool.acquire(shown, side, looked, false, false, probe) : null;
    mesh.material = own ? part.entry.material : looked;
    this.pool.release(old);
  }

  /**
   * A model's own material as the look shows it: the material itself, or a copy whose colour
   * or glow is swapped (one copy per material, shared by every part that uses it). The
   * material of the model never changes, because the editor and other scenes share it.
   */
  baseLook(base) {
    if (base === null || this.colorSwap === null) return base;
    if (Array.isArray(base)) return base.map((one) => this.baseLook(one));
    const cached = this.swapCopies.get(base);
    if (cached !== undefined) return cached;
    const realColor = base.color ? `#${base.color.getHexString()}` : null;
    const realEmissive = base.emissive ? `#${base.emissive.getHexString()}` : null;
    const color = realColor === null ? null : this.displayColour(realColor);
    const emissive = realEmissive === null ? null : this.displayColour(realEmissive);
    const swapColor = color !== null && color !== realColor;
    const swapEmissive = emissive !== null && emissive !== realEmissive;
    if (!swapColor && !swapEmissive) return base;
    const copy = base.clone();
    if (swapColor) copy.color.set(color);
    if (swapEmissive) copy.emissive.set(emissive);
    this.swapCopies.set(base, copy);
    return copy;
  }

  /** Free the swapped copies; they are made again when a look needs them. */
  clearSwapCopies() {
    for (const copy of this.swapCopies.values()) copy.dispose();
    this.swapCopies.clear();
  }

  /**
   * @param {boolean} colorOnly only the colour or the glow differs, and there was one before
   * @param {boolean} glow the glow differs; a batch has one glow, so the part must change batches
   */
  updateLook(record, colorOnly, glow = false) {
    const shown = this.displayRecord(record);
    for (const part of record.parts) {
      if (colorOnly && !glow && part.batch) {
        part.batch.writeColor(part);
        part.stale = true;
        continue;
      }
      if (part.batch || part.merge) part.stale = true;
      // Black means "its own glow" on a model, so that one is made again from the model's material.
      else if (colorOnly && part.entry && !(glow && part.base && shown.emissive === '#000000')
        && this.pool.recolor(part.entry, shown, part.side, this.baseLook(part.base), part.probe)) {
        if (glow) part.entry.material.emissive?.set(shown.emissive);
      } else this.applyMaterial(part);
      if (!colorOnly || glow || part.merge) this.queue(part);
    }
  }

  setMeshDrawn(part, on) {
    const { mesh } = part;
    // A fully see-through surface is left to the shadow cameras: it would cost a full drawing and show nothing.
    const mask = part.unseen ? SHADOW_ONLY : part.layerMask;
    // Hiding a mesh hides its children too, so meshes with children leave the layers instead.
    if (mesh.children.length > 0) mesh.layers.mask = on ? mask : 0;
    else {
      part.shown = on && part.drawn;
      mesh.visible = part.shown;
      mesh.layers.mask = mask;
    }
  }

  removeMesh(record) {
    if (record.geometryKey) {
      // A sized geometry belongs to its meshes; the last one out frees it.
      const key = record.geometryKey;
      record.geometryKey = null;
      const left = (this.sizedUsers.get(key) ?? 1) - 1;
      if (left > 0) this.sizedUsers.set(key, left);
      else {
        this.sizedUsers.delete(key);
        this.geometries.get(key)?.dispose();
        this.geometries.delete(key);
      }
    }
    if (record.model) {
      for (const fn of this.removedListeners) callSafely(fn, { id: record.id, object: record.model });
    }
    this.releaseDisplaced(record);
    for (const part of record.parts) {
      part.removed = true;
      this.detail.remove(part);
      this.leaveFamily(part);
      this.evict(part);
      this.pool.release(part.entry);
      if (part.entries) for (const entry of part.entries) this.pool.release(entry);
      if (part.mesh.parent === record.group) record.group.remove(part.mesh);
      part.entry = null;
      part.entries = null;
    }
    if (record.parts.length) {
      record.parts = [];
      this.shadowDirty = true;
      this.outlineDirty = true;
    }
    if (record.model) {
      record.group.remove(record.model);
      record.model = null;
      record.live = false;
      if (record.skeletons) for (const skeleton of record.skeletons) skeleton.dispose();
      record.skeletons = null;
    }
  }

  removeRecord(record) {
    this.removeMesh(record);
    this.removeLight(record);
    if (record.effectKey) this.effects?.remove(record.id);
    record.effectKey = null;
    record.modelEntry = null;
    record.group.parent?.remove(record.group);
    this.records.delete(record.id);
    this.freeSlots.push(record.slot);
    this.trs[record.slot * TRS] = NaN;
    this.orderDirty = true;
  }

  // ---------------------------------------------------------------- models

  /** The entry for a model asset; loads it the first time. Null when the asset is missing. */
  modelFor(assetId) {
    let entry = this.models.get(assetId);
    if (entry && entry.stamp === this.stamp) return entry;
    const uri = this.assets?.models?.[assetId]?.uri;
    // One comparison per asset per sync. Afterwards both sides are the same string object,
    // so comparing many megabytes again costs nothing.
    if (entry && uri && entry.uri === uri) {
      entry.uri = uri;
      entry.stamp = this.stamp;
      return entry;
    }
    if (entry) this.dropModel(entry);
    if (!uri) {
      this.warnOnce(`Model asset "${assetId}" is missing from scene.assets.models.`);
      return null;
    }
    if (!this.loader && !this.loadModel) {
      this.warnOnce(`No model loader is configured; "${assetId}" was not loaded.`);
      return null;
    }
    entry = { id: assetId, uri, stamp: this.stamp, state: 'loading', source: null, animations: NO_TAGS, dropped: false };
    this.models.set(assetId, entry);
    this.loading += 1;
    let promise;
    try {
      promise = Promise.resolve(this.loader ? this.loader.loadModel(assetId, uri) : this.loadModel(assetId, uri));
    } catch (error) {
      promise = Promise.reject(error);
    }
    promise.then((model) => {
      this.loading -= 1;
      if (entry.dropped) {
        if (!this.loader) disposeSource(sourceOf(model));
        return;
      }
      const source = sourceOf(model);
      if (!source?.isObject3D) throw new Error('it contains nothing to show');
      entry.state = 'ready';
      entry.source = source;
      entry.animations = model.animations ?? NO_TAGS;
      this.busy += 1;
      try {
        for (const record of this.records.values()) if (record.modelEntry === entry) this.addModel(record, entry);
      } finally {
        this.endChange();
      }
      if (this.mode === 'play') this.mergeWanted = true;
      this.changed();
    }, (error) => {
      this.loading -= 1;
      throw error;
    }).catch((error) => {
      if (entry.dropped) return;
      entry.state = 'failed';
      // The asset loader reports its own failures; a second message would only repeat it.
      if (!this.loader || !error?.assetId) this.warnOnce(`Model "${assetId}" failed to load: ${shortMessage(error)}`);
    });
    return entry;
  }

  dropModel(entry) {
    if (entry.dropped) return;
    entry.dropped = true;
    this.models.delete(entry.id);
    this.dropped.push(entry);
  }

  /** Runs after the clones are gone. */
  releaseDropped() {
    for (const entry of this.dropped) {
      if (this.loader) this.loader.release?.('models', entry.id);
      else if (entry.source) disposeSource(entry.source);
      entry.source = null;
    }
    this.dropped.length = 0;
  }

  addModel(record, entry) {
    const model = this.cloneModel(entry.source);
    record.model = model;
    record.live = entry.animations.length > 0;
    if (!record.live) {
      model.miniEngine = FOLLOW;
      // Nothing moves inside this model, so its nodes need no work per frame.
      model.traverse((node) => {
        node.updateMatrix();
        node.matrixAutoUpdate = false;
      });
    }
    record.group.add(model);
    const meshes = [];
    model.traverse((node) => { if (node.isMesh) meshes.push(node); });
    for (const mesh of meshes) {
      const part = this.addPart(record, mesh, mesh.material, FrontSide);
      if (mesh.isSkinnedMesh && mesh.skeleton) {
        part.skin = new SkinTracker(mesh);
        record.skeletons ??= new Set();
        record.skeletons.add(mesh.skeleton);
      } else if (record.live) part.last = new Float32Array(16).fill(NaN);
    }
    this.touch(record);
    this.readyQueue.push(record);
  }

  announce(record) {
    if (!record.model) return;
    const event = { id: record.id, object: record.model, animations: record.modelEntry.animations };
    for (const fn of this.readyListeners) callSafely(fn, event);
  }

  /** True while a model of this entity, or of one that hangs on it, is still on its way. */
  isModelLoading(id) {
    const record = this.records.get(id);
    if (!record) return false;
    for (const other of this.records.values()) {
      if (other.modelEntry?.state !== 'loading') continue;
      for (let up = other; up; up = up.parentRecord) if (up === record) return true;
    }
    return false;
  }

  /** fn({ id, object, animations }) for each loaded model, also at once for those already here. */
  onModelReady(fn) {
    this.readyListeners.add(fn);
    for (const record of this.records.values()) {
      if (record.model && !this.readyQueue.includes(record)) {
        fn({ id: record.id, object: record.model, animations: record.modelEntry.animations });
      }
    }
    return () => this.readyListeners.delete(fn);
  }

  /** fn({ id, object }) just before a model's object is taken away. */
  onModelRemoved(fn) {
    this.removedListeners.add(fn);
    return () => this.removedListeners.delete(fn);
  }

  // ---------------------------------------------------------------- lights

  updateLight(record, spec) {
    const type = spec?.type ?? null;
    if (type !== record.lightType) {
      this.removeLight(record);
      if (type === null) return true;
      record.lightType = type;
      const light = type === 'ambient' ? new AmbientLight()
        : type === 'point' ? new PointLight()
          : type === 'directional' ? new DirectionalLight()
            : type === 'spot' ? new SpotLight()
              : type === 'hemisphere' ? new HemisphereLight() : null;
      if (!light) return true;
      light.name = `${record.name}:light`;
      light.userData.entityId = record.id;
      light.miniEngine = FOLLOW;
      if (type === 'hemisphere') {
        // three.js takes "up" from the place of the light. The sky is above, wherever the entity is.
        light.miniEngine = SKIP;
        light.matrixAutoUpdate = false;
        light.matrixWorldAutoUpdate = false;
        light.matrixWorld.setPosition(0, 1, 0);
      }
      record.light = light;
      record.group.add(light);
      if (light.target) {
        const target = new Object3D();
        target.name = 'MiniEngineLightTarget';
        target.miniEngine = FOLLOW;
        light.target = target;
        record.lightTarget = target;
        if (type === 'spot') {
          light.position.set(0, 0, 0); // three.js puts new spot lights one unit up
          target.position.set(0, -1, 0); // shines along the entity's own "down"
          record.group.add(target);
        } else {
          light.position.set(0, 0, 0);
          // Shines toward its parent's centre, whatever the parent's rotation is.
          (record.parentRecord?.group ?? this.root).add(target);
        }
      }
      this.lights.push(record);
      this.touch(record);
      this.touch(record.parentRecord);
      this.outlineDirty = true;
    } else if (!record.light) return false;

    const { light } = record;
    const color = spec.color ?? '#ffffff';
    const intensity = spec.intensity ?? 1;
    const distance = spec.distance ?? 0;
    const cast = spec.castShadow === true && type !== 'ambient' && type !== 'hemisphere';
    let recolored = false; // colour and strength do not change a shadow
    let touched = false;
    if (light.userData.color !== color) {
      light.userData.color = color;
      light.color.set(color);
      recolored = true;
    }
    if (light.intensity !== intensity) {
      light.intensity = intensity;
      recolored = true;
    }
    if (type === 'hemisphere') {
      const ground = spec.ground ?? '#444444';
      if (light.userData.ground !== ground) {
        light.userData.ground = ground;
        light.groundColor.set(ground);
        recolored = true;
      }
    }
    if (type === 'point' || type === 'spot') {
      const decay = spec.decay ?? 2;
      if (light.distance !== distance || light.decay !== decay) {
        light.distance = distance;
        light.decay = decay;
        touched = true;
      }
    }
    if (type === 'spot') {
      const angle = (spec.angle ?? 45) * DEG2RAD;
      const penumbra = spec.penumbra ?? 0.2;
      if (light.angle !== angle || light.penumbra !== penumbra) {
        light.angle = angle;
        light.penumbra = penumbra;
        touched = true;
      }
    }
    if (light.castShadow !== cast) {
      light.castShadow = cast;
      if (cast) setUpShadow(light);
      else if (light.shadow) {
        light.shadow.dispose();
        light.shadow.map = null;
      }
      touched = true;
    }
    if (touched) record.lightDirty = true;
    return touched || recolored;
  }

  removeLight(record) {
    record.lightType = null;
    if (!record.light) return;
    record.lightTarget?.parent?.remove(record.lightTarget);
    record.group.remove(record.light);
    record.light.dispose();
    record.light = null;
    record.lightTarget = null;
    this.lights.splice(this.lights.indexOf(record), 1);
    this.reachStamp += 1; // the others have new numbers
    this.outlineDirty = true;
  }

  /** Draw all shadows again in the next frame, for changes this view cannot see. */
  invalidateShadows() {
    this.shadowDirty = true;
    this.changed();
  }

  // ---------------------------------------------------------------- hierarchy

  /** Rebuild the parents-first list. An entity whose parents form a loop hangs on the root. */
  resolveOrder() {
    this.orderDirty = false;
    this.outlineDirty = true;
    const { order } = this;
    order.length = 0;
    const done = ++this.stamp;
    const path = [];
    for (const start of this.records.values()) {
      let record = start;
      while (record && record.mark !== done) {
        const loop = path.indexOf(record);
        if (loop >= 0) {
          for (let i = loop; i < path.length; i++) path[i].parentRecord = null;
          break;
        }
        path.push(record);
        record.parentRecord = record.parentId === null || record.parentId === record.id
          ? null : this.records.get(record.parentId) ?? null;
        record = record.parentRecord;
      }
      for (let i = path.length - 1; i >= 0; i--) {
        const next = path[i];
        next.mark = done;
        order.push(next);
        const parent = next.parentRecord?.group ?? this.root;
        if (next.group.parent !== parent) {
          parent.add(next.group);
          this.touch(next);
        }
        if (next.lightType === 'directional' && next.lightTarget.parent !== parent) {
          parent.add(next.lightTarget);
          this.touch(next.parentRecord);
          this.touch(next);
        }
      }
      path.length = 0;
    }
  }

  // ---------------------------------------------------------------- direct changes (play mode, gizmo)

  /** Each argument may be null (unchanged), a three.js object or an array. Values are copied. */
  setLocalTransform(id, position, quaternion, scale) {
    const group = this.records.get(id)?.group;
    if (!group) return false;
    if (position) copyVector(group.position, position);
    if (quaternion) copyQuaternion(group.quaternion, quaternion);
    if (scale) copyVector(group.scale, scale);
    this.changed();
    return true;
  }

  /** Place an entity by world position and rotation; its scale stays. */
  setWorldTransform(id, position, quaternion) {
    const record = this.records.get(id);
    if (!record) return false;
    const { group } = record;
    if (record.parentRecord === null && this.rootPlain) {
      if (position) copyVector(group.position, position);
      if (quaternion) copyQuaternion(group.quaternion, quaternion);
    } else {
      const parent = group.parent;
      parent.updateWorldMatrix(true, false);
      if (position) {
        copyVector(_position, position);
        group.position.copy(_position.applyMatrix4(_matrix.copy(parent.matrixWorld).invert()));
      }
      if (quaternion) {
        copyQuaternion(_quaternion, quaternion);
        parent.matrixWorld.decompose(_vector, group.quaternion, _scale);
        group.quaternion.invert().multiply(_quaternion);
      }
    }
    this.changed();
    return true;
  }

  /** Show or hide an entity with everything under it, until the next sync. */
  setVisible(id, visible) {
    const group = this.records.get(id)?.group;
    if (!group) return false;
    const on = visible === true;
    if (group.visible !== on) {
      group.visible = on;
      this.changed();
    }
    return true;
  }

  /**
   * The colour a look shows instead of the real one: the real value when nothing is swapped.
   * record.color and record.emissive themselves never change.
   */
  displayColour(colour) {
    if (colour === null || colour === undefined || this.colorSwap === null) return colour;
    return this.colorSwap.get(String(colour).toLowerCase()) ?? colour;
  }

  /** A record as the material should show it (only made when a swap matches). */
  displayRecord(record) {
    if (this.colorSwap === null) return record;
    const color = this.displayColour(record.color);
    const emissive = this.displayColour(record.emissive);
    if (color === record.color && emissive === record.emissive) return record;
    return { ...record, color, emissive };
  }

  /**
   * What a look wants shown instead of the real colours: a Map from #rrggbb to #rrggbb, or null.
   * Materials, batches and merges are made again both ways; the picture without a look is
   * exactly the one from before.
   */
  setColorSwap(swap = null) {
    const next = swap ?? null;
    if (next === this.colorSwap) return;
    const old = this.swapCopies;
    this.swapCopies = new Map();
    this.colorSwap = next;
    this.refreshColours();
    // The parts were queued, so nothing draws with these before the next update.
    for (const copy of old.values()) copy.dispose();
    this.changed();
  }

  /** Makes every drawn colour again with the present swap: materials, batches and merges. */
  refreshColours() {
    for (const family of this.families.values()) {
      family.dissolve(this.draw); // shows the parts again, so none stays hidden if it is too small now
      this.markFamily(family);
    }
    if (this.merges.length > 0) {
      this.dropMerges();
      if (this.mode === 'play' && this.batching) this.mergeWanted = true;
    }
    for (const record of this.order) {
      for (const part of record.parts) {
        if (part.batch) continue;
        part.stale = true;
        this.queue(part);
      }
    }
  }

  /**
   * Reflection probes (runtime/look/reflections.js). `find(centre)` gets the middle of an object in
   * the world and says what it reflects: {key, texture, strength}, or null for the surroundings.
   * It must give the same object for the same probe. null turns probes off.
   */
  setProbes(find = null) {
    if (find === this.findProbe) return;
    this.findProbe = find;
    for (const record of this.order) {
      for (const part of record.parts) {
        if (!find && part.probe !== null) {
          part.probe = null;
          part.stale = true;
        }
        this.queue(part); // settle() asks for its probe; batches and merges follow
      }
    }
    if (this.mode === 'play' && this.batching) this.mergeWanted = true;
    this.changed();
  }

  probeFor(part) {
    const { geometry } = part;
    if (!geometry.boundingSphere) geometry.computeBoundingSphere();
    return this.findProbe(_vector.copy(geometry.boundingSphere.center).applyMatrix4(part.mesh.matrixWorld));
  }

  /**
   * A script sets the height of an entity: { mode, strength, map }. It stays through later syncs and
   * material updates until clearHeight() or clearHeights() (Stop) removes it.
   */
  setHeight(id, { mode = 'parallax', strength = 1, map = null } = {}) {
    const record = this.records.get(id);
    if (!record) return false;
    record.heightOverride = {
      mode: mode === 'displacement' ? 'displacement' : 'parallax',
      strength: Number.isFinite(strength) ? Math.min(4, Math.max(0, strength)) : 1,
      map: typeof map === 'string' && map !== '' ? map : null,
    };
    return this.refreshHeight(record);
  }

  /** Puts back the material's own height for one entity. */
  clearHeight(id) {
    const record = this.records.get(id);
    if (!record?.heightOverride) return false;
    record.heightOverride = null;
    return this.refreshHeight(record);
  }

  /** Puts back the material's own height for every entity (called on Stop). */
  clearHeights() {
    for (const record of this.records.values()) if (record.heightOverride) this.clearHeight(record.id);
  }

  refreshHeight(record) {
    if (record.lookMesh !== undefined) this.updateMesh(record, record.lookMesh, record.lookMaterial);
    this.changed();
    return true;
  }

  /** Recolour an entity until the next sync. A model is tinted. */
  setColor(id, color) {
    const record = this.records.get(id);
    if (!record) return false;
    if (record.color === color) return true;
    const had = record.color !== null;
    record.color = color;
    this.updateLook(record, had);
    this.changed();
    return true;
  }

  /**
   * Opacity (0 to 1) for an entity until the next sync. A material that only this entity uses is
   * changed in place, so a fade does not make and cache a material each step. Parts in a batch or
   * merge take their new material when they are drawn alone again.
   */
  setOpacity(id, value) {
    const record = this.records.get(id);
    if (!record) return false;
    const opacity = Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 1;
    if (record.opacity === opacity) return true;
    record.opacity = opacity;
    const shown = this.displayRecord(record);
    for (const part of record.parts) {
      if (part.batch || part.merge) part.stale = true;
      else if (!part.entry || !this.pool.reopacity(part.entry, shown, part.side, this.baseLook(part.base), part.probe)) {
        this.applyMaterial(part);
      }
      this.queue(part);
    }
    this.changed();
    return true;
  }

  /**
   * Another material or light for an entity until the next sync, for moods: { mesh, material } with the
   * entity's own mesh, and { light }. Give only what differs; what stays the same is not made again.
   * `last`: the look stays now, so parts that left their merges for it are merged again.
   */
  setLook(id, { mesh, material, light }, last = false) {
    const record = this.records.get(id);
    if (!record) return false;
    this.looks += 1;
    let touched = false;
    if (mesh) touched = this.updateMesh(record, mesh, material ?? null);
    if (light && this.updateLight(record, light)) touched = true;
    if (last && mesh && this.mode === 'play' && this.batching) this.mergeWanted = true;
    if (touched) this.changed();
    return true;
  }

  /** 'play' also merges static objects; 'edit' shows the selection outline. */
  setMode(mode) {
    const next = mode === 'play' ? 'play' : 'edit';
    if (next === this.mode) return;
    this.mode = next;
    this.outlineDirty = true;
    this.mergeWanted = next === 'play';
    if (next === 'edit') this.dropMerges();
    this.effects?.setPlaying(next === 'play');
    this.changed();
  }

  setSelection(ids) {
    this.selection.clear();
    for (const id of ids ?? []) if (id) this.selection.add(id);
    this.outlineDirty = true;
    this.changed();
  }

  /** Turn automatic batching on or off, for comparisons. */
  setBatching(on) {
    if (on === this.batching) return;
    this.batching = on;
    if (!on) this.dropMerges();
    else if (this.mode === 'play') this.mergeWanted = true;
    for (const record of this.records.values()) this.queueParts(record);
    this.changed();
  }

  // ---------------------------------------------------------------- questions

  /** Nearest visible entity under a raycaster's ray, or null. Not affected by batching. */
  pick(raycaster) {
    if (this.orderDirty) this.resolveOrder();
    this.walk();
    let best = null;
    let bestId = null;
    for (const record of this.order) {
      if (!record.shown) continue;
      for (const part of record.parts) {
        if (!part.drawn) continue;
        part.mesh.raycast(raycaster, _hits);
        for (const hit of _hits) {
          if (best && hit.distance >= best.distance) continue;
          best = hit;
          bestId = record.id;
        }
        _hits.length = 0;
      }
    }
    if (!best) return null;
    const normal = new Vector3(0, 1, 0);
    if (best.face) {
      normal.copy(best.face.normal).applyMatrix3(_normalMatrix.getNormalMatrix(best.object.matrixWorld)).normalize();
      if (normal.dot(raycaster.ray.direction) > 0) normal.negate();
    }
    return { id: bestId, point: best.point, normal, distance: best.distance };
  }

  /**
   * Triangles of an entity in its own space (before its own scale), for colliders.
   * Null when it has no mesh or its model has not arrived.
   */
  geometryFor(id) {
    const record = this.records.get(id);
    if (!record || record.parts.length === 0) return null;
    record.model?.updateWorldMatrix(true, true);
    let vertices = 0;
    let count = 0;
    const usable = record.parts.filter((part) => part.geometry.attributes.position);
    for (const { geometry } of usable) {
      vertices += geometry.attributes.position.count;
      count += geometry.index ? geometry.index.count : geometry.attributes.position.count;
    }
    if (vertices === 0) return null;
    const positions = new Float32Array(vertices * 3);
    const indices = new Uint32Array(count);
    let v0 = 0;
    let i0 = 0;
    for (const { mesh, geometry } of usable) {
      // Multiply local matrices up to the entity, so an entity scaled to zero still works.
      _matrix.identity();
      if (record.model) for (let node = mesh; node !== record.group; node = node.parent) _matrix.premultiply(node.matrix);
      const mirrored = _matrix.determinant() < 0;
      const vertexCount = geometry.attributes.position.count;
      for (let i = 0; i < vertexCount; i++) {
        mesh.getVertexPosition(i, _vector).applyMatrix4(_matrix).toArray(positions, (v0 + i) * 3);
      }
      const n = geometry.index ? geometry.index.count : vertexCount;
      for (let i = 0; i < n; i++) {
        const from = mirrored && i - (i % 3) + 2 < n ? i - (i % 3) + (3 - (i % 3)) % 3 : i;
        indices[i0 + i] = v0 + (geometry.index ? geometry.index.getX(from) : from);
      }
      v0 += vertexCount;
      i0 += n;
    }
    return { positions, indices };
  }

  /** Counts for benchmarks and tests. */
  stats() {
    const out = { entities: this.records.size, parts: 0, alone: 0, instanced: 0, batches: 0, merged: 0, merges: this.merges.length, materials: this.pool.entries.size };
    for (const record of this.records.values()) {
      for (const part of record.parts) {
        out.parts += 1;
        if (part.batch) out.instanced += 1;
        else if (part.merge) out.merged += 1;
        else out.alone += 1;
      }
    }
    for (const family of this.families.values()) out.batches += family.batches.length;
    return out;
  }

  // ---------------------------------------------------------------- every frame

  /** Bring everything up to date. three.js calls this before each render. */
  update() {
    if (this.disposed) return;
    if (this.orderDirty) this.resolveOrder();
    this.walk();
    this.settle();
    if (this.mergeWanted && this.mode === 'play' && this.batching && this.loading === 0) {
      this.mergeWanted = false;
      this.mergeStatic();
    }
    for (const family of this.families.values()) if (family.batches.length > 0) family.updateBounds();
    this.updateShadows();
    if (this.outlineDirty) this.updateOutline();
    this.pool.collect();
  }

  /**
   * Compose world matrices of whatever moved. One flat pass, parents first, that compares
   * each transform with the stored one; entities at rest cost ten comparisons.
   */
  walk() {
    const { root, order, trs } = this;
    if (root.matrixAutoUpdate) root.updateMatrix();
    if (root.parent) root.matrixWorld.multiplyMatrices(root.parent.matrixWorld, root.matrix);
    else root.matrixWorld.copy(root.matrix);
    let rootMoved = false;
    let plain = true;
    const w = root.matrixWorld.elements;
    for (let i = 0; i < 16; i++) {
      if (w[i] !== this.rootWorld[i]) {
        this.rootWorld[i] = w[i];
        rootMoved = true;
      }
      if (w[i] !== (i % 5 === 0 ? 1 : 0)) plain = false;
    }
    this.rootPlain = plain;
    updateChildren(root, rootMoved, false);

    for (let n = 0; n < order.length; n++) {
      const record = order[n];
      const { group, parentRecord } = record;
      const { position: p, quaternion: q, scale: s } = group;
      const o = record.slot * TRS;
      let moved = parentRecord === null ? rootMoved : parentRecord.moved;
      if (moved || trs[o] !== p.x || trs[o + 1] !== p.y || trs[o + 2] !== p.z
        || trs[o + 3] !== q.x || trs[o + 4] !== q.y || trs[o + 5] !== q.z || trs[o + 6] !== q.w
        || trs[o + 7] !== s.x || trs[o + 8] !== s.y || trs[o + 9] !== s.z) {
        moved = true;
        trs[o] = p.x; trs[o + 1] = p.y; trs[o + 2] = p.z;
        trs[o + 3] = q.x; trs[o + 4] = q.y; trs[o + 5] = q.z; trs[o + 6] = q.w;
        trs[o + 7] = s.x; trs[o + 8] = s.y; trs[o + 9] = s.z;
        group.updateMatrix();
        group.matrixWorld.multiplyMatrices(parentRecord === null ? root.matrixWorld : parentRecord.group.matrixWorld, group.matrix);
        group.matrixWorldNeedsUpdate = false;
        if (record.light) record.lightDirty = true;
      }
      record.moved = moved;
      if (moved && record.effectKey) this.effects.get(record.id)?.place();
      if (moved && record.tileSize != null && record.primitive) this.resizeSized(record);
      else if (moved && record.blockout) this.resizeBlockout(record);
      updateChildren(group, moved, record.live);

      const shown = group.visible && (parentRecord === null ? root.visible : parentRecord.shown);
      if (shown !== record.shown) {
        record.shown = shown;
        this.queueParts(record);
        this.outlineDirty = true;
        this.shadowDirty = true;
        if (record.light) record.lightDirty = true;
      }

      if (!moved && !record.live) continue;
      const { parts } = record;
      for (let i = 0; i < parts.length; i++) {
        const part = parts[i];
        if (part.skin !== null) {
          if (part.skin.update() && record.cast && shown) this.shadowDirty = true;
          if (moved && this.findProbe !== null && this.probeFor(part) !== part.probe) this.queue(part);
        } else if (moved || changedMatrix(part)) this.partMoved(part);
        if (part.morphs !== null && changedMorphs(part)) {
          this.queue(part);
          if (record.cast && shown) this.shadowDirty = true;
        }
      }
    }
  }

  partMoved(part) {
    const { record } = part;
    if (record.cast && record.shown) this.movedCasters.push(part);
    else part.reachStamp = 0;
    if (this.findProbe !== null && this.probeFor(part) !== part.probe) this.queue(part);
    if (part.alone) return;
    const regular = !part.uneven && isBatchableMatrix(part.elements);
    if (!regular && part.last !== null) part.uneven = true; // do not switch back and forth while a clip plays
    if (regular !== part.regular) {
      part.regular = regular;
      this.queue(part);
    }
    if (part.batch !== null) {
      if (regular) part.batch.writeMatrix(part);
    } else if (part.merge !== null) {
      this.evict(part);
      this.queue(part);
    }
  }

  queue(part) {
    if (part.queued) return;
    part.queued = true;
    this.pending.push(part);
  }

  queueParts(record) {
    for (let i = 0; i < record.parts.length; i++) this.queue(record.parts[i]);
  }

  // ---------------------------------------------------------------- drawing together

  /** Which family a part belongs to, or null when it has to be drawn on its own. */
  familyKey(part) {
    const { record, base } = part;
    if (!this.batching || part.alone || !part.drawn || !part.regular || !record.shown) return null;
    if (isSeeThrough(record, base) || !atRest(part.morphs)) return null;
    return `${part.geometry.id}|${this.pool.lookKey(record, part.side, base, part.probe)}|${record.color === null ? 'n' : 'c'}${record.cast ? 1 : 0}${record.receive ? 1 : 0}`;
  }

  settle() {
    const { pending, dirtyFamilies } = this;
    for (let i = 0; i < pending.length; i++) {
      const part = pending[i];
      part.queued = false;
      if (part.removed) continue;
      this.evict(part);
      if (this.findProbe !== null) {
        const probe = this.probeFor(part);
        if (probe !== part.probe) {
          part.probe = probe;
          part.stale = true;
        }
      }
      const key = this.familyKey(part);
      if (part.family !== null && part.family.key !== key) this.leaveFamily(part);
      if (key !== null && part.family === null) this.joinFamily(part, key);
      if (part.stale && part.batch === null) this.applyMaterial(part);
    }
    pending.length = 0;
    for (let i = 0; i < dirtyFamilies.length; i++) {
      const family = dirtyFamilies[i];
      family.settle(this.draw);
      if (family.members.length === 0) this.families.delete(family.key);
    }
    dirtyFamilies.length = 0;
  }

  joinFamily(part, key) {
    let family = this.families.get(key);
    if (!family) {
      const { record } = part;
      family = new Family({
        key,
        geometry: part.geometry,
        colored: record.color !== null,
        castShadow: record.cast,
        receiveShadow: record.receive,
        layer: this.layerGroup(),
        openLook: this.openLook,
        closeLook: this.closeLook,
        colorOf: (one) => this.displayColour(one.color),
      });
      this.families.set(key, family);
    }
    family.join(part);
    this.markFamily(family);
  }

  leaveFamily(part) {
    const { family } = part;
    if (family === null) return;
    const wasBatched = part.batch !== null;
    family.leave(part);
    this.markFamily(family);
    if (wasBatched) this.setMeshDrawn(part, true);
  }

  markFamily(family) {
    if (family.dirty) return;
    family.dirty = true;
    this.dirtyFamilies.push(family);
  }

  openFamilyLook(family) {
    const { record, side, base, probe } = family.members[0];
    if (base !== null && record.color === null && probe === null) {
      family.material = this.baseLook(base);
      return;
    }
    // White, because each instance carries its own colour.
    family.entry = this.pool.acquire(this.displayRecord(record), side, this.baseLook(base), record.color !== null, false, probe);
    family.material = family.entry.material;
  }

  drawTogether(part, batched) {
    if (batched) {
      this.evict(part);
      this.setMeshDrawn(part, false);
    } else {
      this.setMeshDrawn(part, true);
      if (part.stale) this.applyMaterial(part);
    }
  }

  layerGroup() {
    if (this.layer.parent !== this.root) {
      // First child: three.js updates it before any mesh, so hidden meshes are skipped in the same frame.
      this.root.add(this.layer);
      this.root.children.splice(this.root.children.indexOf(this.layer), 1);
      this.root.children.unshift(this.layer);
    }
    return this.layer;
  }

  /** Take a part out of its merged mesh and draw it on its own again. */
  evict(part) {
    const { merge } = part;
    if (merge === null) return;
    if (merge.evict(part)) {
      this.merges.splice(this.merges.indexOf(merge), 1);
      merge.dispose();
      this.pool.release(merge.entry);
    }
    this.setMeshDrawn(part, true);
    if (part.stale) this.applyMaterial(part);
  }

  mergeStatic() {
    const groups = new Map();
    for (const record of this.order) {
      // A script may move its own entity, so that one stays on its own. What hangs on it is merged
      // all the same: if the script does move it, partMoved() takes those parts out again.
      record.still = record.steady && !record.spawned && (record.parentRecord === null || record.parentRecord.still);
      if (!record.fixed || !record.still || !record.shown || record.live) continue;
      for (const part of record.parts) {
        if (part.batch !== null || part.merge !== null || part.alone || part.morphs !== null || !part.drawn || isSeeThrough(record, part.base)) continue;
        const signature = mergeSignature(part.geometry);
        if (signature === null || (record.color !== null && part.geometry.attributes.color)) continue;
        // Without a model's own material, roughness and metalness travel per vertex, so objects that
        // differ only in those share one merge. (A model's material keeps them in the key.)
        const perVertex = part.base === null;
        const look = perVertex ? this.pool.lookKey({ ...record, roughness: null, metalness: null }, part.side, part.base, part.probe) : this.pool.lookKey(record, part.side, part.base, part.probe);
        const key = `${perVertex ? 'pv|' : ''}${look}|${record.color === null ? 'n' : 'c'}${record.cast ? 1 : 0}${record.receive ? 1 : 0}|${signature}`;
        if (perVertex) {
          const shown = this.displayRecord(record);
          part.mergeRough = shown.roughness ?? 1;
          part.mergeMetal = shown.metalness ?? 0;
        }
        const list = groups.get(key);
        if (list) list.push(part);
        else groups.set(key, [part]);
      }
    }
    let used = 0;
    for (const merge of this.merges) used += merge.vertices;
    const lookOf = ({ record, side, base, probe }) => {
      const colored = record.color !== null;
      const looked = this.baseLook(base);
      if (base === null) {
        // Roughness and metalness come per vertex, so the material keeps roughness 1 and metalness 1 (identities) and is not the plain one.
        // Uniforms are identities (roughness 1, metalness 1): the shader multiplies them by the per-vertex values.
        const spec = { ...this.displayRecord(record), roughness: 1, metalness: 1 };
        const entry = this.pool.acquire(spec, side, null, colored, colored, probe, true);
        return { entry, material: entry.material, colored, perVertex: true, castShadow: record.cast, receiveShadow: record.receive, layer: this.layerGroup(), colorOf: (one) => this.displayColour(one.color) };
      }
      const entry = colored || probe ? this.pool.acquire(this.displayRecord(record), side, looked, colored, colored, probe) : null;
      return { entry, material: entry ? entry.material : looked, colored, castShadow: record.cast, receiveShadow: record.receive, layer: this.layerGroup(), colorOf: (one) => this.displayColour(one.color) };
    };
    for (const merge of buildMerges(groups, lookOf, used)) {
      this.merges.push(merge);
      for (const part of merge.parts) this.setMeshDrawn(part, false);
    }
  }

  dropMerges() {
    for (const merge of this.merges) {
      const parts = merge.parts.filter((part) => part.merge === merge);
      merge.dispose();
      this.pool.release(merge.entry);
      for (const part of parts) {
        this.setMeshDrawn(part, true);
        if (part.stale) this.applyMaterial(part);
      }
    }
    this.merges.length = 0;
  }

  // ---------------------------------------------------------------- shadows and outline

  /**
   * A shadow map is drawn again only when its light has changed, or when something that casts
   * has changed or moved within its reach.
   */
  updateShadows() {
    const { lights, shadowAreas, movedCasters } = this;
    let lightChanged = false;
    for (let i = 0; i < lights.length; i++) {
      if (!lights[i].lightDirty) continue;
      lightChanged = true;
      if (lights[i].light.castShadow) lights[i].shadowArea = shadowArea(lights[i]);
    }
    if (lightChanged) this.reachStamp += 1;

    let touched = this.shadowDirty ? -1 : 0; // one bit for each light, -1 is all
    for (let i = 0; i < movedCasters.length; i++) {
      const part = movedCasters[i];
      const reach = this.lightsNear(part);
      // Both places count: where it was and where it is. Not known where it was: all lights.
      touched |= part.reachStamp === this.reachStamp ? part.reach | reach : -1;
      part.reach = reach;
      part.reachStamp = this.reachStamp;
    }
    movedCasters.length = 0;
    this.shadowDirty = false;

    shadowAreas.length = 0;
    for (let i = 0; i < lights.length; i++) {
      const record = lights[i];
      const { light } = record;
      if (light.castShadow) {
        if (record.lightDirty || (touched & lightBit(i)) !== 0) light.shadow.needsUpdate = true;
        if (light.shadow.needsUpdate && record.shown) shadowAreas.push(record.shadowArea);
      }
      record.lightDirty = false;
    }
    if (shadowAreas.length === 0) return;
    for (const family of this.families.values()) family.collectCasters(shadowAreas);
  }

  /** The lights whose shadow area a part touches now, one bit each. The test is the one three.js uses. */
  lightsNear(part) {
    if (!part.mesh.frustumCulled) return -1;
    const { geometry, elements } = part;
    if (geometry.boundingSphere === null) geometry.computeBoundingSphere();
    const sphere = instanceSphere(elements, 0, geometry.boundingSphere);
    let reach = 0;
    for (let i = 0; i < this.lights.length; i++) {
      const { light, shadowArea: area } = this.lights[i];
      if (light.castShadow && area.intersectsSphere(sphere)) reach |= lightBit(i);
    }
    return reach;
  }

  updateOutline() {
    this.outlineDirty = false;
    if (this.mode !== 'edit' || this.selection.size === 0) {
      if (this.outline) this.outline.rebuild([], []);
      return;
    }
    const parts = [];
    const points = [];
    const mark = ++this.stamp;
    for (const record of this.order) {
      const chosen = this.selection.has(record.id);
      if (!chosen && record.parentRecord?.mark !== mark) continue;
      record.mark = mark;
      if (!record.shown) continue;
      for (const part of record.parts) if (part.drawn && part.geometry.attributes.position) parts.push(part);
      if (chosen && record.parts.length === 0) points.push(record.group);
    }
    if (!this.outline) {
      this.outline = new SelectionOutline();
      this.outline.group.miniEngine = SKIP;
    }
    if (this.outline.group.parent !== this.root) this.root.add(this.outline.group);
    this.outline.rebuild(parts, points);
  }

  dispose() {
    if (this.disposed) return;
    this.requestRender = null;
    this.clear();
    this.settle();
    this.disposed = true;
    this.stopTextures?.();
    this.outline?.dispose();
    this.effects?.dispose();
    this.effects = null;
    this.clearSwapCopies();
    this.pool.dispose();
    for (const geometry of this.geometries.values()) geometry.dispose();
    this.geometries.clear();
    for (const shared of this.displaced.values()) shared.geometry?.dispose();
    this.displaced.clear();
    this.readyListeners.clear();
    this.removedListeners.clear();
    this.root.remove(this.layer);
    delete this.root.updateMatrixWorld;
    this.root.parent?.remove(this.root);
  }
}

/** Objects made here need an update only when the parent moved; others get the normal one. */
function updateChildren(object, moved, live) {
  const { children } = object;
  for (let i = 0; i < children.length; i++) {
    const child = children[i];
    if (child.miniEngine === SKIP) continue;
    if (moved || live || child.miniEngine !== FOLLOW) child.updateMatrixWorld(moved);
  }
}

/** A listener that throws must not leave the view half updated. */
function callSafely(fn, event) {
  try {
    fn(event);
  } catch (error) {
    console.error(error);
  }
}

/** For parts of models with clips: did an inner node move this part? */
function changedMatrix(part) {
  const { last, elements } = part;
  if (last === null) return false;
  let changed = false;
  for (let i = 0; i < 16; i++) {
    const value = Math.fround(elements[i]);
    if (value === last[i]) continue;
    last[i] = value;
    changed = true;
  }
  return changed;
}

function changedMorphs(part) {
  let sum = 0;
  for (let i = 0; i < part.morphs.length; i++) sum += part.morphs[i] * (1 + i * 0.37);
  if (sum === part.morphSum) return false;
  part.morphSum = sum;
  return true;
}

/** With all weights at zero a mesh has its plain shape, so it can be drawn with others. */
function atRest(morphs) {
  if (morphs === null) return true;
  for (let i = 0; i < morphs.length; i++) if (morphs[i] !== 0) return false;
  return true;
}

/** See-through objects are drawn one by one, so that three.js can sort them. */
function isSeeThrough(record, base) {
  if ((record.opacity !== null && record.opacity < 1) || record.extra?.glass > 0) return true;
  return base !== null && (base.transparent === true || base.transmission > 0);
}

/**
 * True when nothing of a surface can reach the picture: see-through all the way, with the usual
 * blending. (A material that bends light through itself shows even then.)
 */
function isUnseen(material) {
  if (Array.isArray(material)) return material.every(isUnseen);
  return material.transparent === true && material.opacity === 0 && material.blending === NormalBlending
    && !(material.transmission > 0) && BATCH_MATERIALS.has(material.type);
}

/** Lights after the 31st share one bit: more shadows drawn than needed, never fewer. */
function lightBit(index) {
  return 1 << Math.min(index, 30);
}

/** Where a light's shadow picture can show something. It has intersectsSphere(). */
function shadowArea(record) {
  const { light } = record;
  const { shadow } = light;
  if (light.isPointLight) {
    // Six square pictures around the light: their far corners are sqrt(3) times as far away.
    const range = record.shadowArea instanceof Sphere ? record.shadowArea : new Sphere();
    range.center.setFromMatrixPosition(light.matrixWorld);
    range.radius = (light.distance || shadow.camera.far) * Math.sqrt(3);
    return range;
  }
  shadow.updateMatrices(light); // three.js does the same again just before it draws
  return shadow.getFrustum();
}

function setUpShadow(light) {
  const { shadow } = light;
  shadow.camera.layers.enable(SHADOW_LAYER);
  shadow.autoUpdate = false;
  shadow.needsUpdate = true;
  shadow.bias = -0.0005;
  if (light.isDirectionalLight) {
    shadow.mapSize.set(1024, 1024);
    const { camera } = shadow;
    camera.left = -12;
    camera.right = 12;
    camera.top = 12;
    camera.bottom = -12;
    camera.near = 0.1;
    camera.far = 80;
    camera.updateProjectionMatrix();
  } else if (light.isSpotLight) {
    shadow.mapSize.set(1024, 1024);
    shadow.camera.near = 0.1;
    shadow.camera.far = 60; // used when the light has no distance limit
  } else {
    shadow.mapSize.set(512, 512);
    shadow.camera.near = 0.1;
    shadow.camera.far = 60;
  }
}

function copyVector(target, value) {
  if (Array.isArray(value)) target.set(value[0], value[1], value[2]);
  else target.set(value.x, value.y, value.z);
}

function copyQuaternion(target, value) {
  if (Array.isArray(value)) target.set(value[0], value[1], value[2], value[3]);
  else target.set(value.x, value.y, value.z, value.w);
}

/** Free a model that came from options.loadModel. With an asset loader, the loader does this. */
function disposeSource(source) {
  const seen = new Set();
  source?.traverse?.((node) => {
    if (node.geometry) seen.add(node.geometry);
    if (node.skeleton) seen.add(node.skeleton);
    for (const material of Array.isArray(node.material) ? node.material : [node.material]) {
      if (!material) continue;
      seen.add(material);
      for (const value of Object.values(material)) if (value?.isTexture) seen.add(value);
    }
  });
  for (const item of seen) item.dispose?.();
}
