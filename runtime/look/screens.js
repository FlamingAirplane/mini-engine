// The "screens" look (release 1.1a, docs/design/look-1.1.md 2.3 and 2.4): an object with a screen
// component shows a picture, a video or a drawing on its faces, or is a panorama wall: a window
// onto the surroundings, with the LED-wall effects (runtime/look/panorama.js).
//
// A screen is a set of flat surfaces in front of the object's faces, not a change of its
// material: the object keeps its own look, nothing has to be put back, and a batched or
// merged object still shows its screen. They cast no shadow, ignore fog and are not lit.
// Each screen draws at its own rate and only while it is in view and the tab is shown.
//
// For a script on the same object, later wiring (docs/handover/rendering.md):
//   this.screen.show = 'video'; this.screen.asset = 'clip';
//   this.screen.draw((ctx, time) => { ctx.fillRect(time * 10 % 100, 10, 20, 20); });
// The same objects are in `screens` (a Map by entity id) of what start() returns, and on
// sceneView.objectForEntity(id).userData.screen.
import {
  Box3, CanvasTexture, ClampToEdgeWrapping, Frustum, Matrix4, Mesh, MeshBasicMaterial, NearestFilter,
  PlaneGeometry, Vector3, VideoTexture,
} from '../../vendor/three/three.module.js';
import {
  changePanorama, createPanoramaGlassMaterial, createPanoramaMaterial, effectsSignature,
  hasPanoramaGlass, loadPanoramaPicture, screenEffects, updatePanorama, usePanoramaWallGlass,
} from './panorama.js';

export const SCREEN_DEFAULTS = Object.freeze({
  size: [320, 180], rate: 8, pixelated: false, glow: 1, face: 'front', loop: true, muted: true,
});

// How often the scene data is compared with what is shown (objects spawned, screens changed).
const RECONCILE_MS = 250;
// Dark glass, the room's own screen colour.
const BLANK = '#05060a';
// The gap between a face and its surface: a part of the object's longest side, and at least 0.1 mm.
// Both are real distances. See layouts().
const GAP = 1e-3;
const SMALLEST_GAP = 1e-4;
const GLASS_OFFSET = 5e-4; // 0.5 mm in front of the panorama pane toward the room
const _probePos = new Vector3();
const _normal = new Vector3();
const _scale = new Vector3();

/** Normalized sprite-sheet settings { cols, rows, frames, rate }, or null when unused. */
export function screenSheet(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const cols = Math.floor(Number(raw.cols));
  const rows = Math.floor(Number(raw.rows));
  if (!Number.isFinite(cols) || !Number.isFinite(rows) || cols < 1 || rows < 1) return null;
  const maxFrames = cols * rows;
  const frames = raw.frames === undefined ? maxFrames : Math.min(maxFrames, Math.max(1, Math.floor(Number(raw.frames) || 1)));
  const rate = raw.rate === undefined ? null : Math.min(60, Math.max(1, Number(raw.rate) || SCREEN_DEFAULTS.rate));
  return { cols, rows, frames, rate };
}

function applySheetFrame(texture, sheet, frame) {
  const { cols, rows } = sheet;
  const col = frame % cols;
  const row = Math.floor(frame / cols);
  texture.repeat.set(1 / cols, 1 / rows);
  texture.offset.set(col / cols, texture.flipY === false ? row / rows : (rows - 1 - row) / rows);
}

/** The screen component with every default filled in. */
export function screenSettings(comp = {}) {
  const size = Array.isArray(comp.size) && comp.size.length === 2 ? [comp.size[0], comp.size[1]] : SCREEN_DEFAULTS.size;
  return {
    show: typeof comp.show === 'string' ? comp.show : 'off',
    asset: typeof comp.asset === 'string' ? comp.asset : null,
    size: [size[0], size[1]],
    rate: Math.min(30, Math.max(1, Number(comp.rate) || SCREEN_DEFAULTS.rate)),
    pixelated: comp.pixelated ?? SCREEN_DEFAULTS.pixelated,
    glow: comp.glow ?? SCREEN_DEFAULTS.glow,
    face: comp.face ?? SCREEN_DEFAULTS.face,
    loop: comp.loop ?? SCREEN_DEFAULTS.loop,
    muted: comp.muted ?? SCREEN_DEFAULTS.muted,
    effects: screenEffects(comp.effects), // null is clean; {} is the LED wall
    sharp: comp.sharp === true, // full size over the retro look (runtime/look/sharp.js)
    sheet: screenSheet(comp.sheet),
  };
}

/** What needs a new surface: a change here rebuilds it; glow, rate, loop and muted do not. */
export function screenKey(comp) {
  const s = screenSettings(comp);
  // The effects only change a panorama wall; other screens keep their surface.
  const effects = s.show === 'panorama' ? `|${effectsSignature(s.effects)}` : '';
  const sheet = s.show === 'picture' && s.sheet ? `|${s.sheet.cols}x${s.sheet.rows}x${s.sheet.frames}` : '';
  return `${s.show}|${s.asset ?? ''}|${s.face}|${s.size[0]}x${s.size[1]}|${s.pixelated}${effects}${sheet}`;
}

/** Every field, to know when the scene data itself changed (not a script's change). */
function sceneSignature(comp) {
  const s = screenSettings(comp);
  const sheetRate = s.sheet?.rate ?? '';
  return `${screenKey(comp)}|${s.rate}|${s.glow}|${s.loop}|${s.muted}|${s.sharp}|${sheetRate}`;
}

/**
 * Where the surfaces go for a box in the object's own space, front first. Each is
 * { position, rotation, size [width, height] } for a plane whose front is +Z.
 * @param {Box3} box
 * @param {number|number[]} [offset] distance in front of the face, against z-fighting; [x, y, z]
 *   when the object's own space is not stretched equally
 */
export function faceLayouts(box, offset = 0) {
  if (!box || box.isEmpty()) return [];
  const { min, max } = box;
  const cx = (min.x + max.x) / 2;
  const cy = (min.y + max.y) / 2;
  const cz = (min.z + max.z) / 2;
  const sx = max.x - min.x;
  const sy = max.y - min.y;
  const sz = max.z - min.z;
  const [ex, ey, ez] = Array.isArray(offset) ? offset : [offset, offset, offset];
  const all = [
    { position: [cx, cy, max.z + ez], rotation: [0, 0, 0], size: [sx, sy] },
    { position: [cx, cy, min.z - ez], rotation: [0, Math.PI, 0], size: [sx, sy] },
    { position: [max.x + ex, cy, cz], rotation: [0, Math.PI / 2, 0], size: [sz, sy] },
    { position: [min.x - ex, cy, cz], rotation: [0, -Math.PI / 2, 0], size: [sz, sy] },
    { position: [cx, max.y + ey, cz], rotation: [-Math.PI / 2, 0, 0], size: [sx, sz] },
    { position: [cx, min.y - ey, cz], rotation: [Math.PI / 2, 0, 0], size: [sx, sz] },
  ];
  return all.filter((one) => one.size[0] > 1e-6 && one.size[1] > 1e-6);
}

/** The layouts for one face choice: 'front' is the +Z face, 'all' every face with a size. */
export function screenLayouts(box, face, offset) {
  const all = faceLayouts(box, offset);
  return face === 'all' ? all : all.slice(0, 1);
}

// The box of each animated model's mesh, measured once, with its matrices up to date. The box the
// mesh keeps may be older: before the first drawing it is wrong by the object's scale.
const skinBoxes = new WeakMap();

function shapeBox(object) {
  if (object.isSkinnedMesh) {
    let box = skinBoxes.get(object);
    if (!box) {
      object.computeBoundingBox();
      skinBoxes.set(object, box = object.boundingBox.clone());
    }
    return box;
  }
  const holder = object.boundingBox === undefined ? object.geometry : object; // instances have a box of their own
  if (!holder.boundingBox) holder.computeBoundingBox();
  return holder.boundingBox;
}

/**
 * The box around an object's shape in the object's own space, whatever way the object is turned
 * or stretched. (A box around the turned object, taken back, would be too big.) Without
 * `withChildren`, objects of the scene that hang on this one do not count.
 */
function ownBox(group, withChildren) {
  const box = new Box3();
  const part = new Box3();
  const add = (object, toOwn) => {
    if (object.geometry) box.union(part.copy(shapeBox(object)).applyMatrix4(toOwn));
    for (const child of object.children) {
      const id = child.userData.entityId;
      if (withChildren || id === undefined || id === group.userData.entityId) add(child, new Matrix4().multiplyMatrices(toOwn, child.matrix));
    }
  };
  add(group, new Matrix4());
  return box;
}

/** A message that is safe to show: no data: or blob: text, at most 160 characters. */
function safeMessage(error) {
  return String(error?.message ?? error ?? '').replace(/(data|blob):[^\s"')]+/g, '$1:...').slice(0, 160);
}

// One object's screen: its surfaces, its texture and the small interface for scripts.
class Screen {
  constructor(host, id, group, comp) {
    this.host = host;
    this.id = id;
    this.group = group;
    this.raw = { ...comp };
    this.settings = screenSettings(comp);
    this.key = screenKey(comp);
    this.signature = sceneSignature(comp);
    this.planes = [];
    this.glassPlanes = [];
    this.geometries = new Map();
    this.material = null;
    this.glassMaterial = null;
    this.glassStrength = 0;
    this.texture = null; // the texture this screen made or cloned; it disposes it
    this.ownsTexture = false;
    this.canvas = null;
    this.ctx = null;
    this.video = null;
    this.videoTexture = null;
    this.videoAsset = null;
    this.paused = false; // a script stopped the video at this picture
    this.soundAt = -Infinity; // when a tap brought the sound back
    this.youtube = null; // a YouTube address; the youtube part shows its player here
    this.drawFn = null;
    this.drawFailed = false;
    this.panoramaKey = null; // a shared material, given back when this screen closes
    this.panoramaFollows = false; // shows the scene's surroundings, not an asset of its own
    this.token = 0; // a late load of an older surface does nothing
    this.time0 = host.now();
    this.lastDraw = -Infinity;
    this.sheetFrame = 0;

    const screen = this;
    this.api = {
      get show() { return screen.settings.show; },
      set show(value) { screen.patch('show', value); },
      get asset() { return screen.settings.asset; },
      set asset(value) { screen.patch('asset', value); },
      get paused() { return screen.paused; },
      set paused(value) { screen.setPaused(value); },
      get youtube() { return screen.youtube; },
      set youtube(value) { screen.setYoutube(value); },
      draw(fn) {
        screen.drawFn = typeof fn === 'function' ? fn : null;
        screen.drawFailed = false;
        return screen.api;
      },
      dispose() { screen.dispose(); },
    };
    this.rebuild();
  }

  /** A script changed one field: keep the rest of the component as it was. */
  patch(name, value) {
    this.raw = { ...this.raw, [name]: value };
    this.apply(this.raw);
  }

  /** A screen that is off needs a dark surface for the YouTube player to be seen through. */
  setYoutube(value) {
    const had = this.youtube !== null;
    this.youtube = typeof value === 'string' && value ? value : null;
    if (had !== (this.youtube !== null) && !this.isShowing()) this.rebuild();
    else this.markSharp();
  }

  /** New component data from the scene. */
  apply(comp) {
    const before = this.settings;
    this.raw = { ...comp };
    this.settings = screenSettings(comp);
    const key = screenKey(comp);
    if (key !== this.key) {
      this.key = key;
      this.paused = false; // another picture starts playing
      this.sheetFrame = 0;
      this.time0 = this.host.now();
      this.rebuild();
      return;
    }
    if (this.settings.glow !== before.glow) {
      // Brightness is part of a shared wall material, so a change picks the right one.
      if (this.settings.show === 'panorama') this.rebuild();
      else this.setGlow();
    }
    if (this.settings.loop !== before.loop || this.settings.muted !== before.muted) this.setVideoSettings();
    if (this.settings.sharp !== before.sharp) this.markSharp();
  }

  // ---------------------------------------------------------------- surfaces

  isShowing() {
    const { show } = this.settings;
    return show === 'picture' || show === 'video' || show === 'drawing' || show === 'panorama';
  }

  rebuild() {
    this.clearSurface();
    if (!this.isShowing() && !this.youtube) return; // off
    if (this.settings.show === 'panorama' && !(this.settings.asset ?? this.host.surroundings())) {
      this.host.say(`The screen on "${this.id}" shows the surroundings, but the scene has none.`);
      return;
    }
    const layouts = this.layouts();
    // Nothing to show yet (a model still loading, or a bad shape): try again on the next look.
    if (layouts.length === 0) {
      this.key = '';
      return;
    }

    // A panorama wall waits for its picture: it is dark glass until then.
    // The offset helps the gap from far away, where the graphics card cannot see such small steps.
    this.material = new MeshBasicMaterial({
      fog: false, color: 0x05060a, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -4,
    });
    this.setGlow();
    for (const one of layouts) this.addPlane(one);
    this.markSharp();

    if (this.settings.show === 'picture') this.startPicture();
    else if (this.settings.show === 'video') this.startVideo();
    else if (this.settings.show === 'panorama') this.startPanorama();
    else if (this.settings.show === 'drawing') this.startDrawing();
  }

  /** The face layouts in the object's own space, or none when it has no shape. */
  layouts() {
    const group = this.group;
    if (!group || this.host.sceneView.objectForEntity(this.id) !== group) return [];
    group.updateWorldMatrix(true, false);
    group.updateMatrixWorld(true); // unlike updateWorldMatrix, this also brings animated models up to date
    let box = ownBox(group, false);
    if (box.isEmpty()) box = ownBox(group, true); // a group shows it on all that hangs on it
    if (box.isEmpty()) {
      if (this.host.sceneView.isModelLoading?.(this.id)) return []; // not a fault: looked at again
      this.host.say(`The screen on "${this.id}" has no shape to show on.`);
      return [];
    }
    // The gap is a real distance, so it is divided by how much the object is stretched each way.
    // In the object's own measures it would shrink with a thin box, which then hides its screen.
    const scale = new Vector3().setFromMatrixScale(group.matrixWorld);
    const size = box.getSize(new Vector3()).multiply(scale);
    const gap = Math.max(SMALLEST_GAP, Math.max(size.x, size.y, size.z) * GAP);
    return screenLayouts(box, this.settings.face, scale.toArray().map((stretch) => gap / (stretch || 1)));
  }

  addPlane(layout) {
    const [w, h] = layout.size;
    const key = `${w.toFixed(4)}x${h.toFixed(4)}`;
    let geometry = this.geometries.get(key);
    if (!geometry) {
      geometry = new PlaneGeometry(w, h);
      this.geometries.set(key, geometry);
    }
    const mesh = new Mesh(geometry, this.material);
    mesh.name = `${this.id}:screen`;
    mesh.userData.screenOf = this.id;
    mesh.position.set(layout.position[0], layout.position[1], layout.position[2]);
    mesh.rotation.set(layout.rotation[0], layout.rotation[1], layout.rotation[2]);
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    _normal.set(0, 0, 1).applyEuler(mesh.rotation);
    _scale.setFromMatrixScale(this.group.matrixWorld);
    const axisScale = Math.hypot(_normal.x * _scale.x, _normal.y * _scale.y, _normal.z * _scale.z) || 1;
    mesh.userData.glassStep = GLASS_OFFSET / axisScale;
    this.group.add(mesh);
    this.planes.push(mesh);
  }

  /**
   * Lists the planes the retro look draws at full size, where it can find them (the three.js
   * scene). Never a panorama wall, and never over a YouTube player.
   */
  markSharp() {
    const scene = this.host.viewport?.scene;
    if (!scene) return;
    const { sharp, show } = this.settings;
    const wanted = sharp && this.youtube === null && (show === 'picture' || show === 'video' || show === 'drawing');
    if (!wanted && !scene.userData.sharpScreens) return;
    const list = (scene.userData.sharpScreens ??= new Set());
    for (const plane of this.planes) {
      if (wanted) list.add(plane);
      else list.delete(plane);
    }
    this.host.viewport.requestRender?.();
  }

  setGlow() {
    if (this.settings.show === 'panorama') {
      // The wall's picture arrives later; its brightness is a field of the shared material.
      if (this.panoramaKey) this.material.uniforms.glow.value = this.settings.glow;
      return;
    }
    this.material?.color.setScalar(this.settings.glow);
  }

  /** Show a texture this screen made or cloned, with the filters the settings ask for. */
  showTexture(texture, owned) {
    this.texture = texture;
    this.ownsTexture = owned;
    if (this.settings.show === 'picture' && this.settings.sheet) {
      applySheetFrame(texture, this.settings.sheet, this.sheetFrame);
    }
    // A picture from the loader is shared: never change its filters behind the other users.
    if (owned && this.settings.pixelated) {
      texture.magFilter = NearestFilter;
      texture.minFilter = NearestFilter;
      texture.generateMipmaps = false;
      texture.needsUpdate = true;
    }
    if (this.material) {
      this.material.map = texture;
      this.material.needsUpdate = true;
    }
  }

  // ---------------------------------------------------------------- pictures

  startPicture() {
    const asset = this.settings.asset;
    if (!asset) {
      this.host.say(`The screen on "${this.id}" shows a picture but has none.`);
      return;
    }
    const load = this.host.loader?.loadTexture;
    if (typeof load !== 'function') {
      this.host.say(`The screen on "${this.id}" cannot load a picture: the asset loader has no loadTexture.`);
      return;
    }
    const token = ++this.token;
    Promise.resolve()
      .then(() => load.call(this.host.loader, asset))
      .then((texture) => {
        if (token !== this.token || !texture) return;
        // The loader's picture repeats, for floors and walls: on a screen its top row would show as
        // a line along the bottom edge. So a screen has a copy that ends at its edges, and hard
        // pixels need own filters. The loader owns the picture, so only the copy is disposed here.
        const own = Boolean(this.settings.sheet) || this.settings.pixelated || texture.wrapS !== ClampToEdgeWrapping || texture.wrapT !== ClampToEdgeWrapping;
        const { source } = texture;
        const version = source?.version;
        const shown = own ? texture.clone() : texture;
        if (own) shown.wrapS = shown.wrapT = ClampToEdgeWrapping;
        this.showTexture(shown, own);
        if (source) source.version = version; // a copy raises it, and the shared picture would go to the graphics card again
      })
      .catch((error) => {
        if (token === this.token) this.host.say(`The picture "${asset}" for the screen on "${this.id}" could not be loaded. ${safeMessage(error)}`.trim());
      });
  }

  // ---------------------------------------------------------------- panorama walls

  startPanorama() {
    // An asset of its own, or else the surroundings of the scene (and of a mood).
    this.panoramaFollows = !this.settings.asset;
    const id = this.settings.asset ?? this.host.surroundings();
    const entry = this.host.environmentEntry(id);
    const token = ++this.token;
    // The surroundings may change while the picture loads (a mood in onStart). Then this late
    // picture is the old one, and the wall must ask again for what follows now.
    const moved = () => (this.panoramaFollows ? this.host.surroundings() : id);
    Promise.resolve()
      .then(() => this.host.loadEnvironment(id, entry))
      .then((texture) => {
        if (token !== this.token || !texture) return;
        const wanted = moved();
        if (wanted && wanted !== id) {
          this.startPanorama();
          return;
        }
        this.showPanorama(id, texture);
      })
      .catch((error) => {
        if (token !== this.token) return;
        const wanted = moved();
        if (wanted && wanted !== id) {
          this.startPanorama();
          return;
        }
        this.host.say(`The surroundings "${id}" for the screen on "${this.id}" could not be loaded. ${safeMessage(error)}`.trim());
      });
  }

  /** Put the shared window material on this screen's planes, in place of the dark glass. */
  showPanorama(id, texture) {
    const effects = this.settings.effects;
    const key = `${this.panoramaFollows ? '' : id}|${effectsSignature(effects)}|${this.settings.glow}|${this.host.baseReducedMotion ? 1 : 0}`;
    const material = this.host.panorama(key, () => createPanoramaMaterial({
      texture, effects, glow: this.settings.glow, reducedMotion: this.host.reducedMotion,
    }));
    this.panoramaKey = key;
    const placeholder = this.material;
    this.material = material;
    for (const plane of this.planes) plane.material = material;
    if (this.host.wallGlass && hasPanoramaGlass(this.raw.effects, effects)) {
      this.glassStrength = effects.glass;
      this.glassMaterial = createPanoramaGlassMaterial(effects);
      for (const plane of this.planes) {
        const glass = new Mesh(plane.geometry, this.glassMaterial);
        glass.name = `${this.id}:screen-glass`;
        glass.userData.screenGlassOf = this.id;
        glass.castShadow = false;
        glass.receiveShadow = false;
        glass.position.copy(plane.position);
        glass.rotation.copy(plane.rotation);
        glass.translateZ(plane.userData.glassStep ?? 0);
        this.group.add(glass);
        this.glassPlanes.push(glass);
      }
      this.updateGlassProbe();
    }
    placeholder?.dispose();
    this.host.viewport.requestRender?.();
  }

  /** Bind the room reflection probe (if one covers this wall) onto the glass pane. */
  updateGlassProbe() {
    const glass = this.glassMaterial;
    if (!glass) return;
    _probePos.setFromMatrixPosition(this.group.matrixWorld);
    const probe = this.host.sceneView?.findProbe?.(_probePos) ?? null;
    const envMap = probe?.texture ?? null;
    const intensity = this.glassStrength * (probe ? probe.strength : 1);
    if (glass.envMap !== envMap || glass.envMapIntensity !== intensity) {
      const had = glass.envMap !== null;
      glass.envMap = envMap;
      glass.envMapIntensity = intensity;
      if (had !== (envMap !== null)) glass.needsUpdate = true;
      this.host.viewport.requestRender?.();
    }
  }

  // ---------------------------------------------------------------- videos

  startVideo() {
    const asset = this.settings.asset;
    if (!asset) {
      this.host.say(`The screen on "${this.id}" shows a video but has none.`);
      return;
    }
    const load = this.host.loader?.loadVideo;
    if (typeof load !== 'function') {
      this.host.say(`The screen on "${this.id}" cannot show a video: the asset loader has no loadVideo.`);
      return;
    }
    const token = ++this.token;
    Promise.resolve()
      .then(() => load.call(this.host.loader, asset))
      .then((video) => {
        if (token !== this.token || !video) {
          // One use came back and nobody shows it.
          this.host.loader.release?.('videos', asset);
          return;
        }
        this.video = video;
        this.videoAsset = asset;
        this.setVideoSettings();
        video.playsInline = true;
        video.autoplay = true;
        const texture = this.host.createVideoTexture(video);
        texture.colorSpace = 'srgb';
        this.videoTexture = texture;
        this.showTexture(texture, true);
        // Shown anew, an ended video starts over. One that another screen also shows keeps its last picture.
        if (video.ended) {
          if (this.host.isShown(video, this)) texture.needsUpdate = true;
          else video.currentTime = 0;
        }
        this.playVideo(true);
      })
      .catch((error) => {
        if (token === this.token) this.host.say(`The video "${asset}" for the screen on "${this.id}" could not be loaded. ${safeMessage(error)}`.trim());
      });
  }

  setPaused(value) {
    // The tap that brings the sound back means only that, so it does not stop the video as well.
    if (value === true && this.host.now() - this.soundAt < 500) return;
    this.paused = value === true;
    this.playVideo(this.seen !== false); // held at once; a video out of view waits for the frame loop
    this.host.viewport.requestRender?.();
  }

  setVideoSettings() {
    const video = this.video;
    if (!video) return;
    video.loop = this.settings.loop !== false;
    video.muted = this.settings.muted !== false || this.host.waitsForClick.has(video);
  }

  playVideo(seen) {
    const video = this.video;
    if (!video) return;
    const wanted = seen && !this.paused;
    if (wanted && video.paused && !video.ended) { // play() would start an ended one again: "Repeat" off
      this.host.play(video);
    } else if (!wanted && !video.paused) {
      try { video.pause?.(); } catch { /* already stopped */ }
    }
  }

  // ---------------------------------------------------------------- drawings

  startDrawing() {
    const [width, height] = this.settings.size;
    const canvas = this.host.createCanvas();
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext?.('2d');
    if (!ctx) {
      this.host.say(`The drawing on "${this.id}" cannot be made: this browser has no 2D canvas.`);
      return;
    }
    this.canvas = canvas;
    this.ctx = ctx;
    const texture = new CanvasTexture(canvas);
    texture.colorSpace = 'srgb';
    this.showTexture(texture, true);
    this.paint(0);
  }

  /** Draw one frame of the drawing: dark glass, then the script's own drawing. */
  paint(time) {
    const { ctx, canvas } = this;
    if (!ctx || !canvas) return;
    ctx.fillStyle = BLANK;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    if (this.drawFn && !this.drawFailed) {
      try {
        this.drawFn(ctx, time);
      } catch (error) {
        this.drawFailed = true;
        this.host.say(`The drawing on "${this.id}" stopped: ${safeMessage(error)}`);
      }
    }
    if (this.texture) this.texture.needsUpdate = true;
  }

  // ---------------------------------------------------------------- every frame

  /** True when the object and its parents are shown. */
  visible() {
    for (let object = this.group; object; object = object.parent) if (object.visible === false) return false;
    return true;
  }

  /** True when at least one surface is inside the camera's view, or when there is no camera. */
  inView() {
    const frustum = this.host.frustum;
    if (!frustum || this.planes.length === 0) return true;
    for (const plane of this.planes) if (frustum.intersectsObject(plane)) return true;
    return false;
  }

  update(now) {
    // Whether this screen is seen. A video may be shared, so frame() decides for all its screens.
    this.seen = this.planes.length > 0 && this.visible() && !this.host.isHidden() && this.inView();
    if (!this.seen) return;
    if (this.panoramaKey) {
      // A shared material gets the same time from each of its walls; that is no work.
      this.material.uniforms.time.value = now / 1000;
      if (this.glassMaterial) this.updateGlassProbe();
      const fading = updatePanorama(this.material, now);
      if (fading || this.material.uniforms.hasEffects.value > 0.5) this.host.viewport.requestRender?.();
      return;
    }
    if (this.settings.sheet && this.settings.show === 'picture' && this.texture) {
      const sheet = this.settings.sheet;
      const rate = Math.min(sheet.rate ?? this.settings.rate, this.host.rateCap());
      const elapsed = Math.max(0, (now - this.time0) / 1000);
      const rawIndex = Math.floor(elapsed * rate);
      const nextFrame = this.settings.loop !== false
        ? rawIndex % sheet.frames
        : Math.min(sheet.frames - 1, rawIndex);
      if (nextFrame !== this.sheetFrame) {
        this.sheetFrame = nextFrame;
        applySheetFrame(this.texture, sheet, nextFrame);
        this.host.viewport.requestRender?.();
      }
      return;
    }
    if (!this.ctx || !this.drawFn || this.drawFailed) return;
    const rate = Math.min(this.settings.rate, this.host.rateCap());
    if (now - this.lastDraw < 1000 / rate) return;
    this.lastDraw = now;
    this.paint((now - this.time0) / 1000);
    this.host.viewport.requestRender?.();
  }

  // ---------------------------------------------------------------- closing

  clearSurface() {
    this.token += 1;
    for (const plane of this.planes) {
      this.group?.remove(plane);
      this.host.viewport?.scene?.userData.sharpScreens?.delete(plane);
    }
    this.planes.length = 0;
    for (const glass of this.glassPlanes) this.group?.remove(glass);
    this.glassPlanes.length = 0;
    this.glassMaterial?.dispose();
    this.glassMaterial = null;
    this.glassStrength = 0;
    for (const geometry of this.geometries.values()) geometry.dispose();
    this.geometries.clear();
    // A panorama wall's material is shared with equal walls: give the use back, do not dispose it.
    if (this.panoramaKey) this.host.releasePanorama(this.panoramaKey);
    else this.material?.dispose();
    this.panoramaKey = null;
    this.panoramaFollows = false;
    this.material = null;
    this.videoTexture?.dispose();
    this.videoTexture = null;
    if (this.video) this.playVideo(false);
    if (this.videoAsset) {
      this.host.loader?.release?.('videos', this.videoAsset);
      this.videoAsset = null;
    }
    this.video = null;
    if (this.texture && this.ownsTexture) this.texture.dispose();
    this.texture = null;
    this.ownsTexture = false;
    this.canvas = null;
    this.ctx = null;
  }

  dispose() {
    this.clearSurface();
    if (this.group?.userData.screen === this.api) delete this.group.userData.screen;
    this.host.remove(this);
  }
}

/**
 * The screens of one running game.
 * @param {object} options
 * @param {object} options.scene the running scene data (entities with a screen component)
 * @param {object} options.sceneView the world objects (objectForEntity)
 * @param {object} options.loader from runtime/assets.js (loadTexture, loadVideo, release)
 * @param {object} options.viewport the canvas (addFrameCallback, requestRender, camera)
 * @param {(message: string) => void} [options.warn]
 * @param {() => HTMLCanvasElement} [options.createCanvas] for drawings; tests give a fake one
 * @param {(video: HTMLVideoElement) => object} [options.createVideoTexture]
 * @param {() => boolean} [options.isHidden] whether the tab is hidden
 * @param {() => number} [options.now] milliseconds
 * @param {boolean} [options.reducedMotion] no dropout, band or glitch on panorama walls;
 *   by default the browser's "reduce motion" setting
 */
export function createScreens({
  scene, sceneView, loader, viewport, warn,
  createCanvas = () => document.createElement('canvas'),
  createVideoTexture = (video) => new VideoTexture(video),
  isHidden = () => typeof document !== 'undefined' && document.hidden === true,
  now = () => performance.now(),
  reducedMotion,
  quality = 'high',
  wallGlass,
} = {}) {
  const entries = new Map();
  const apis = new Map();
  const said = new Set();
  let matrix = null; // the camera's two matrices together; made once, reused
  const frustum = new Frustum();
  let closed = false;
  let lastReconcile = -Infinity;
  const reduced = reducedMotion ?? (typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches);
  let screenQuality = quality === 'medium' || quality === 'low' ? quality : 'high';
  // One material for every wall with equal effects, and one picture for every wall that shows
  // the same surroundings. A material goes when its last wall does; the pictures stay until the
  // game stops (a cross-fade and a change back are then instant).
  const panoramaMaterials = new Map(); // key -> { material, uses }
  const panoramaPictures = new Map(); // environment id -> { texture, owned, promise }
  const waitsForClick = new WeakSet(); // videos with sound that run silently until a click or tap

  const isShown = (video, but) => [...entries.values()].some((entry) => entry !== but && entry.video === video);
  const isWanted = (video) => [...entries.values()].some((entry) => entry.video === video && !entry.paused);

  function play(video) {
    try {
      video.play?.()?.catch?.((error) => {
        // Before a first click or tap the browser refuses a video with sound: it runs silently until then.
        if (error?.name !== 'NotAllowedError' || video.muted || !isWanted(video)) return;
        video.muted = true;
        waitsForClick.add(video);
        play(video);
      });
    } catch { /* a refused play leaves it paused */ }
  }

  /** { texture, owned }: the loader keeps what it loads; a picture read from a URI is ours. */
  function loadEnvironmentPicture(id, entry) {
    if (typeof loader?.loadEnvironment === 'function') {
      return Promise.resolve(loader.loadEnvironment(id)).then((texture) => ({ texture, owned: false }));
    }
    // The loader has no environments yet; the picture is a plain URI in the scene.
    if (entry?.uri) {
      const uri = loader?.resolveUri ? loader.resolveUri(entry.uri) : entry.uri;
      return loadPanoramaPicture(uri).then((texture) => ({ texture, owned: true }));
    }
    if (typeof loader?.loadTexture === 'function') {
      return Promise.resolve(loader.loadTexture(id)).then((texture) => ({ texture, owned: false }));
    }
    return Promise.reject(new Error('the asset loader has no surroundings'));
  }

  function pictureFor(id, entry) {
    let item = panoramaPictures.get(id);
    if (!item) {
      item = { texture: null, owned: false, promise: null };
      item.promise = Promise.resolve()
        .then(() => loadEnvironmentPicture(id, entry))
        .then(({ texture, owned }) => {
          item.texture = texture ?? null;
          item.owned = owned;
          // The game stopped while it loaded: nobody will show it.
          if (closed && owned && texture) texture.dispose?.();
          return texture;
        })
        .catch((error) => {
          panoramaPictures.delete(id); // a later try may work
          throw error;
        });
      panoramaPictures.set(id, item);
    }
    return item.promise;
  }

  const wallGlassEnabled = usePanoramaWallGlass({ wallGlass });
  const host = {
    sceneView, loader, viewport, isHidden, now, createCanvas, createVideoTexture, waitsForClick, play, isShown,
    wallGlass: wallGlassEnabled,
    baseReducedMotion: reduced === true,
    get reducedMotion() { return reduced === true || screenQuality === 'low'; },
    rateCap: () => (screenQuality === 'low' ? 6 : screenQuality === 'medium' ? 12 : Infinity),
    frustum: null,
    surroundings: () => scene?.settings?.environment?.asset ?? null,
    environmentEntry: (id) => scene?.assets?.environments?.[id] ?? null,
    loadEnvironment: (id, entry) => pictureFor(id, entry),
    /** The shared material for a key, made by `make` the first time. */
    panorama(key, make) {
      let item = panoramaMaterials.get(key);
      if (!item) {
        item = { material: make(), uses: 0 };
        panoramaMaterials.set(key, item);
      }
      item.uses += 1;
      return item.material;
    },
    releasePanorama(key) {
      const item = panoramaMaterials.get(key);
      if (!item) return;
      item.uses -= 1;
      if (item.uses > 0) return;
      item.material.dispose();
      panoramaMaterials.delete(key);
    },
    say(message) {
      if (said.has(message)) return;
      said.add(message);
      warn?.(message);
    },
    remove(entry) {
      if (entries.get(entry.id) === entry) entries.delete(entry.id);
      if (apis.get(entry.id) === entry.api) apis.delete(entry.id);
    },
  };

  function reconcile() {
    const wanted = new Map();
    for (const entity of scene?.entities ?? []) {
      const comp = entity?.components?.screen;
      if (comp && typeof comp === 'object') wanted.set(entity.id, comp);
    }
    for (const entry of [...entries.values()]) {
      if (!wanted.has(entry.id) || sceneView?.objectForEntity(entry.id) !== entry.group) entry.dispose();
    }
    for (const [id, comp] of wanted) {
      const group = sceneView?.objectForEntity(id);
      if (!group) continue;
      const entry = entries.get(id);
      if (entry) {
        // Only real scene changes win over what a script set; the same data is not applied again.
        const signature = sceneSignature(comp);
        if (entry.signature !== signature) {
          entry.signature = signature;
          entry.apply(comp);
        } else if (entry.key === '') { // it had no shape yet
          entry.key = screenKey(entry.raw);
          entry.rebuild();
        }
      } else {
        const made = new Screen(host, id, group, comp);
        entries.set(id, made);
        apis.set(id, made.api);
        group.userData.screen = made.api;
      }
    }
  }

  function updateFrustum() {
    const camera = viewport?.camera;
    if (!camera || !camera.isCamera) {
      host.frustum = null;
      return;
    }
    if (!matrix) matrix = camera.projectionMatrix.clone();
    matrix.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    frustum.setFromProjectionMatrix(matrix);
    host.frustum = frustum;
  }

  function frame(_dt, nowMs) {
    if (closed) return;
    if (nowMs - lastReconcile >= RECONCILE_MS) {
      lastReconcile = nowMs;
      reconcile();
    }
    updateFrustum();
    const videos = new Map(); // video -> one screen that shows it: a seen, not paused one if there is one
    const plays = (entry) => (entry?.seen ? (entry.paused ? 1 : 2) : 0);
    for (const entry of entries.values()) {
      entry.update(nowMs);
      if (entry.video && (!videos.has(entry.video) || plays(entry) > plays(videos.get(entry.video)))) videos.set(entry.video, entry);
    }
    for (const [video, entry] of videos) {
      entry.playVideo(entry.seen);
      if (entry.seen && !video.paused) viewport.requestRender?.();
    }
  }

  let onVisibility = null;
  if (typeof document !== 'undefined' && document.addEventListener) {
    onVisibility = () => {
      const hidden = document.hidden === true;
      for (const entry of entries.values()) entry.playVideo(!hidden);
    };
    document.addEventListener('visibilitychange', onVisibility);
  }

  // The events that may count as the first click, tap or key for the browser.
  const gestures = ['pointerdown', 'pointerup', 'touchend', 'keydown', 'click'];
  const onGesture = () => {
    if (globalThis.navigator?.userActivation?.hasBeenActive === false) return; // a finger going down does not count yet
    for (const entry of entries.values()) {
      if (!entry.video || entry.settings.muted !== false || !waitsForClick.delete(entry.video)) continue;
      entry.video.muted = false;
      for (const other of entries.values()) if (other.video === entry.video) other.soundAt = now();
    }
  };
  if (typeof document !== 'undefined' && document.addEventListener) {
    for (const type of gestures) document.addEventListener(type, onGesture, true);
  }

  const offFrame = viewport?.addFrameCallback?.(frame) ?? null;
  reconcile();

  return {
    /** The script interface of every screen, by object id. */
    screens: apis,
    setQuality(nextQuality) {
      const next = nextQuality === 'medium' || nextQuality === 'low' ? nextQuality : 'high';
      if (next === screenQuality) return;
      screenQuality = next;
      const calm = reduced === true || screenQuality === 'low' ? 1 : 0;
      for (const item of panoramaMaterials.values()) {
        if (item.material.uniforms?.reduced) item.material.uniforms.reduced.value = calm;
      }
      viewport.requestRender?.();
    },
    /**
     * The surroundings changed (a mood): every panorama wall that follows them cross-fades to
     * the new picture. A wall with an asset of its own keeps it.
     * @param {string} id an id in assets.environments
     */
    async setSurroundings(id) {
      if (closed) return;
      const entry = host.environmentEntry(id);
      const texture = await pictureFor(id, entry);
      if (closed || !texture) return;
      const changed = new Set();
      for (const screenEntry of entries.values()) {
        if (!screenEntry.panoramaFollows || !screenEntry.panoramaKey) continue;
        if (changed.has(screenEntry.material)) continue;
        changed.add(screenEntry.material);
        changePanorama(screenEntry.material, texture, now());
      }
    },
    dispose() {
      if (closed) return;
      closed = true;
      offFrame?.();
      if (onVisibility) {
        document.removeEventListener('visibilitychange', onVisibility);
        for (const type of gestures) document.removeEventListener(type, onGesture, true);
      }
      for (const entry of [...entries.values()]) entry.dispose();
      entries.clear();
      apis.clear();
      for (const item of panoramaMaterials.values()) item.material.dispose();
      panoramaMaterials.clear();
      const freed = new Set(); // two ids may name one picture
      for (const item of panoramaPictures.values()) {
        if (!item.owned || !item.texture || freed.has(item.texture)) continue;
        freed.add(item.texture);
        item.texture.dispose();
      }
      panoramaPictures.clear();
    },
  };
}
