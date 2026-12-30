// Play mode. Runs a copy of the scene: input, scripts, physics, collisions, animation,
// sound, camera, picture, in this order. Stop puts the edited scene back exactly.
//
//   const player = createPlayer({ canvas, viewport, sceneView, loader });
//   player.on('script-error', ({ entityId, scriptId, line, message }) => {});
//   await player.start(sceneData);   // call it directly in the Play click, so sound may start
//   player.pause(true); player.step(); player.pause(false); player.stop();
//
// Events: 'start', 'stop', 'pause' { paused }, 'log' { level, message, entityId, scriptId },
// 'script-error' { entityId, scriptId, line, message }. Show texts with textContent only.

import * as THREE from '../vendor/three/three.module.js';
import { lookParts, normalizeScene, upgradeFilterQ, needsPhysics, needsParticles, needsOcclusion } from '../core/index.js';
import { createAnimationSystem } from './animation/animation.js';
import { createAudioSystem } from './audio/audio.js';
import { createInput } from './input.js';
import { createLook, loadLookPart } from './look/load.js';
import { startLivePart } from './scripting/live-part.js';
import { Moods } from './scripting/moods.js';
import { World } from './scripting/world.js';
import { createUserEdits } from './scripting/user-edits.js';
import { ScriptRunner } from './scripting/runner.js';
import { GameCamera, createGame, xyz } from './scripting/game.js';
import { createPanelController } from './ui/panel-controller.js';
import { panelView } from './ui/import-panel.js';
import { storyModule } from './story/import-story.js';
import { createMenuView } from './ui/menu.js';
import { withKeptObjects, withCarriedAssets, normalizeMenu, missingScripts } from './scenes.js';
import { PANEL_DEFAULTS, normalizePanelOverride } from '../core/panel-schema.js';
import {
  PIXEL_RATIO_CAP, createQualityController, normalizeQuality, readRetroChoice, writeQualityChoice, writeRetroChoice,
} from './quality.js';

const STEP = 1 / 60;
const MODEL_TIMEOUT = 15000; // after the files are there; only a picture that never appears waits this long
const EVENT_HANDLERS = {
  collisionstart: 'onCollision',
  collisionend: 'onCollisionEnd',
  triggerenter: 'onTriggerEnter',
  triggerexit: 'onTriggerExit',
};

const DEFAULT_PARTS = {
  createPhysics: async (options) => (globalThis.__miniEnginePhysics ?? await import('./physics/physics.js')).createPhysics(options),
  loadWalk: async () => globalThis.__miniEngineWalk ?? await import('./walk.js'),
  loadParticles: async () => globalThis.__miniEngineParticles?.() ?? await import('./particles/particles.js'),
  loadOcclusion: async () => globalThis.__miniEngineOcclusion?.() ?? await import('./render/occlusion.js'),
  createAnimationSystem,
  createAudioSystem,
  createInput,
  createLook,
  createRunner: (options) => new ScriptRunner(options),
};

/** Models that objects of the scene show. */
function usedModels(scene) {
  const ids = new Set();
  for (const { components } of scene.entities) {
    const id = components.mesh?.model;
    if (id && Object.hasOwn(scene.assets.models, id)) ids.add(id);
  }
  return ids;
}

/**
 * @param {object} options
 * @param {HTMLCanvasElement} options.canvas
 * @param {object} options.viewport from createViewport()
 * @param {object} options.sceneView
 * @param {object} options.loader from createAssetLoader()
 * @param {number} [options.seed] makes game.random() repeat, for tests
 * @param {boolean} [options.rememberQuality] save manual quality changes on this device (default true)
 * @param {boolean} [options.rememberRetro] save retro look changes on this device (defaults to rememberQuality)
 * @param {string|null} [options.qualityOverride] explicit mode override (e.g. from ?quality=)
 * @param {boolean|null} [options.retroOverride] explicit retro look override (e.g. from ?retro=)
 * @param {boolean} [options.debug] lets a watcher add code-line hooks in debug Play (the editor); false in exports
 * @param {object|null} [options.scenes] the project's scenes from createSceneSet(); game.loadScene needs it
 * @param {object} [options.parts] replacements for tests
 */
export function createPlayer({
  canvas, viewport, sceneView, loader, seed, debug = false,
  rememberQuality = true, rememberRetro = rememberQuality, qualityOverride, retroOverride, scenes = null, parts,
}) {
  // collisionWireframe: the overlay class, passed only by the editor. Exports leave it out, so they carry none of it.
  const make = { collisionWireframe: null, ...DEFAULT_PARTS, ...parts };
  const listeners = new Map();
  let session = null;
  let disposed = false;
  let pendingOverride = qualityOverride;
  let pendingRetroOverride = retroOverride;
  let profiler = null; // set by setProfiler; only then is anything timed
  let lastEdits = null; // the log of the last Play, kept after Stop until the next Play starts

  const raycaster = new THREE.Raycaster();
  const screenPoint = new THREE.Vector2();
  const forward = new THREE.Vector3();
  const up = new THREE.Vector3();

  function on(event, fn) {
    let set = listeners.get(event);
    if (!set) listeners.set(event, set = new Set());
    set.add(fn);
    return () => set.delete(fn);
  }

  function emit(event, data) {
    for (const fn of listeners.get(event) ?? []) {
      try {
        fn(data);
      } catch (error) {
        console.error(error); // a broken listener must not stop the game
      }
    }
  }

  const tell = (event, data) => (session && !session.started ? session.early.push([event, data]) : emit(event, data));

  /** Puts one readable line in the log, for example from the asset loader's onError. */
  function warn(message, record = null) {
    tell('log', { level: 'warn', message, entityId: record?.id ?? null, scriptId: null });
  }

  function syncPleria(s) {
    const p = s.parts?.pleria;
    if (!p) return;
    p.setUpstream?.(s.parts.picture?.pipeline ?? null);
    if (p.pipeline) viewport.setPipeline?.(p.pipeline);
  }

  function applyQuality(s, level, info = {}) {
    if (session !== s) return;
    viewport.setPixelRatioCap?.(PIXEL_RATIO_CAP[level]);
    sceneView.effects?.setQuality(level);
    viewport.setResolutionScale?.(s.quality.scale);
    for (const part of Object.values(s.parts ?? {})) {
      try {
        part?.setQuality?.(level);
      } catch (error) {
        warn(`Quality could not be updated for part of the look. ${error?.message ?? ''}`.trim());
      }
    }
    syncPleria(s);
    emit('quality', {
      level, mode: info.mode ?? s.quality.mode, reason: info.reason ?? 'manual', scale: s.quality.scale,
    });
  }

  function setQuality(value) {
    if (session) return session.quality.setMode(value, { persist: rememberQuality });
    const clean = normalizeQuality(value);
    if (!clean) throw new TypeError(`Quality must be 'auto', 'high', 'medium' or 'low', got ${JSON.stringify(value)}`);
    pendingOverride = clean;
    if (rememberQuality) writeQualityChoice(clean);
    return clean === 'auto' ? 'high' : clean;
  }

  function setRetroLook(on) {
    if (typeof on !== 'boolean') {
      throw new TypeError(`Retro look must be true or false, got ${JSON.stringify(on)}`);
    }
    if (rememberRetro) writeRetroChoice(on);
    if (session) {
      if (on !== session.retroLook) {
        session.retroLook = on;
        session.parts.picture?.setRetroLook?.(on);
        syncPleria(session);
        emit('retro-look', { on });
      }
    } else {
      pendingRetroOverride = on;
    }
    return on;
  }

  // --- start ---------------------------------------------------------------

  /**
   * Resolves true when the game runs, false when it was stopped while loading.
   * Rejects with a readable message, with everything put back, when it cannot run at all.
   */
  // carry is set only by a scene switch: the game variables, quality and retro look of the scene being left.
  async function launch(sceneData, carry, options = {}) {
    if (disposed) throw new Error('This player has been closed');
    if (session) stop();
    lastEdits = null; // the log of the last Play, kept after Stop until the next Play starts
    const fresh = normalizeScene(upgradeFilterQ(typeof sceneData?.toJSON === 'function' ? sceneData.toJSON() : sceneData));
    // Objects the script marked with game.keep come along from the scene being left.
    let plain = withKeptObjects(fresh, carry?.kept ?? [], carry?.oldAssets ?? {}, carry?.oldScripts ?? {});
    // A story still going keeps its clips and pictures from the scene it is leaving (a voice line later may use them).
    if (carry?.story) plain = withCarriedAssets(plain, carry.oldAssets);
    const moods = plain.moods ? new Moods(plain, sceneView, viewport.scene) : null;
    const scene = moods?.scene ?? plain; // as the start mood shows it
    const sceneId = options.sceneId ?? (carry ? carry.sceneId : (scenes?.startId ?? null));
    const s = {
      original: sceneData,
      scene, // our own deep copy
      sceneId,
      userEdits: createUserEdits({
        scene,
        sceneId,
        live: (id, field, value) => s.world?.setUserValue(id, field, value),
      }),
      moods,
      lookNames: lookParts(plain), // of every mood: the start mood may lack what a later one shows
      started: false,
      paused: false,
      early: [], // events from before 'start'
      nextScene: null, // a game.loadScene id, switched at the end of the frame
      kept: new Set(), // ids game.keep marked; they go to the next scene
      carriedStory: carry?.story ?? null, // a story still going from the scene before
      menu: null, // the open game.showMenu menu, or null
      menuView: null,
      menuPausedGame: false, // the menu paused a game that was running
      variables: carry?.variables ?? Object.create(null), // game.state: kept across a scene switch
      held: [], // models we keep in the loader's memory
      parts: {},
      quality: null,
      retroLook: carry ? carry.retroLook : (pendingRetroOverride ?? (rememberRetro ? readRetroChoice() : null) ?? true),
      savedCap: viewport.pixelRatioCap,
      lastFrameNow: null,
      eventTypes: [], eventA: [], eventB: [], eventCount: 0,
      finishedIds: [], finishedClips: [], finishedCount: 0,
    };
    s.quality = createQualityController({
      authorSetting: plain.settings?.quality,
      override: carry ? carry.quality : pendingOverride,
      remember: rememberQuality,
      onChange: (level, info) => applyQuality(s, level, info),
    });
    session = s;
    viewport.setPixelRatioCap?.(PIXEL_RATIO_CAP[s.quality.level]);
    viewport.setResolutionScale?.(s.quality.scale);
    try {
      // Everything up to the first await still counts as part of the Play click.
      loader.setScene(scene);
      s.input = make.createInput({ canvas, onGesture: () => unlockSound(s) });
      s.input.focus();
      if (Object.keys(scene.assets.audio).length > 0) {
        s.audio = make.createAudioSystem({ loader, onWarning: warn });
        if (globalThis.navigator?.userActivation?.isActive !== false) unlockSound(s);
      }
      sceneView.clearHeights?.(); // a restart begins with the scene's own heights
      sceneView.setMode('play');
      sceneView.sync(scene);
      moods?.show();
      await prepare(s);
      if (session !== s) return false;
      begin(s);
      // The player's pause goes on into the next scene; the new session starts running otherwise.
      if (carry?.playerPaused && session === s) pause(true);
      return session === s;
    } catch (error) {
      try {
        if (session === s) stop();
      } catch (second) {
        console.error(second); // the first problem is the one to show
      }
      throw error;
    }
  }

  function start(sceneData, options) {
    return launch(sceneData, null, options);
  }

  async function prepare(s) {
    const { scene } = s;
    const parts = s.parts; // the look parts that run, for moods and quality
    const load = async (name) => {
      const { start: startPart } = await loadLookPart(name);
      const isScreen = name === 'screens' || name === 'youtube';
      const isHidden = () => s.paused || globalThis.document?.hidden === true;
      return {
        start: async (options) => {
          const opts = isScreen
            ? { ...options, scene: s.world.screenScene(), isHidden, quality: s.quality.level }
            : { ...options, quality: s.quality.level, get retroLook() { return s.retroLook; } };
          return (parts[name] = await (!isScreen && s.moods ? startLivePart(startPart, opts) : startPart(opts)));
        },
      };
    };
    s.look = make.createLook({ names: s.lookNames, load, viewport, sceneView, loader, scene, warn });
    const walkNeeded = scene.settings.walk?.enabled === true;
    // The editor's view already has its effects; a game page makes them here, before the first object is shown.
    // The headless script tests use a stand-in view that draws nothing.
    const effectsNeeded = typeof sceneView.setEffects === 'function' && !sceneView.effects && needsParticles(scene);
    // Hidden-object culling joins the same wait; the scene's walls are checked when it arrives (DetailLayer.enableOcclusion).
    const occlusionNeeded = typeof sceneView.detail?.enableOcclusion === 'function' && needsOcclusion(scene);
    const [missing, physics, , walkModule, particles, occlusion] = await Promise.all([
      loadModels(s),
      makePhysics(s),
      s.look.load(),
      walkNeeded ? make.loadWalk() : null,
      effectsNeeded ? make.loadParticles() : null,
      occlusionNeeded ? make.loadOcclusion() : null,
      storyModule?.load(s, loader, make, warn),
    ]);
    if (session !== s) {
      physics?.dispose();
      return;
    }
    s.physics = physics;
    if (particles) sceneView.setEffects((s.ownEffects = particles.createParticles()));
    if (occlusion) sceneView.detail.enableOcclusion(occlusion);
    sceneView.effects?.warm(sceneView.root);
    sceneView.effects?.setQuality(s.quality.level);
    s.walkModule = walkModule;
    s.world = new World({ scene, sceneView, physics, warn });
    s.moods?.join(s.world, parts);
    s.world.audio = s.audio;
    s.world.animation = s.animation = make.createAnimationSystem();
    s.animation.onFinished((id, clip) => {
      s.finishedIds[s.finishedCount] = id;
      s.finishedClips[s.finishedCount] = clip;
      s.finishedCount += 1;
    });
    await showModels(s, missing);
    if (session !== s) return;
    await s.look.start();
    if (session !== s) return;
    s.world.addBodies();
    for (const record of s.world.waitingBodies) {
      warn(`"${record.data.name}" cannot be touched: its collider needs a model, and the model is not there`, record);
    }

    s.runner = make.createRunner({
      world: s.world,
      debug: debug === true,
      onError: (error) => tell('script-error', error),
    });
    await s.runner.compileAll();
  }

  // Files first. The loader reports its own errors, so only unknown ones are written here.
  async function loadModels(s) {
    const missing = new Set();
    await Promise.all([...usedModels(s.scene)].map(async (id) => {
      s.held.push(id);
      try {
        await loader.loadModel(id, s.scene.assets.models[id].uri);
      } catch (error) {
        missing.add(id);
        if (session === s && error?.name !== 'AssetError') warn(`Model "${s.scene.assets.models[id].name ?? id}" could not be loaded`);
      }
    }));
    return missing;
  }

  async function makePhysics(s) {
    if (!needsPhysics(s.scene)) return null;
    try {
      return await make.createPhysics({ gravity: s.scene.settings.gravity, geometryFor: (id) => sceneView.geometryFor(id) });
    } catch (error) {
      throw new Error('This scene needs physics, but the physics part could not be loaded', { cause: error });
    }
  }

  // Then wait until every object shows its model, so onStart can already use its animations.
  function showModels(s, missing) {
    const waiting = new Set();
    for (const { id, components } of s.scene.entities) {
      const model = components.mesh?.model;
      if (model && Object.hasOwn(s.scene.assets.models, model) && !missing.has(model)) waiting.add(id);
    }
    return new Promise((resolve) => {
      const timer = waiting.size > 0 ? setTimeout(() => {
        if (session === s) warn(`${waiting.size} model(s) did not appear in time. The game starts without them`);
        resolve();
      }, MODEL_TIMEOUT) : null;
      s.giveUp = () => { // Stop during loading must not leave this hanging
        clearTimeout(timer);
        resolve();
      };
      s.offModels = sceneView.onModelReady(({ id, object, animations }) => {
        s.world.modelReady(id, object, animations);
        if (waiting.delete(id) && waiting.size === 0) s.giveUp();
      });
      if (waiting.size === 0) s.giveUp();
    });
  }

  function begin(s) {
    const { position, target, fov } = s.scene.settings.camera;
    s.camera = new THREE.PerspectiveCamera(fov, 1, 0.05, 1000);
    s.camera.position.fromArray(position);
    s.camera.lookAt(...target);
    s.camera.updateMatrixWorld();
    viewport.setCamera(s.camera);
    viewport.setControlsEnabled(false);
    viewport.setContinuous(!s.paused);

    s.gameCamera = new GameCamera(s.camera, s.world);
    // First-person walking, only when the scene asks for it (settings.walk.enabled): the camera becomes the eye.
    if (s.walkModule) {
      const { speed = 3, eye = 1.6 } = s.scene.settings.walk;
      s.walk = s.walkModule.createWalkerFor(s.scene, s.camera, { speed, eye, onArrive: (id) => arrive(s, id) });
    }
    // The side panels: one entry for each entity with a panel. The drawer is drawn only when the page has the UI part.
    const hotspots = s.scene.entities.filter((entity) => entity.components?.panel).map((entity) => {
      const panel = { ...PANEL_DEFAULTS, ...entity.components.panel };
      return { id: entity.id, label: panel.label ?? entity.name ?? entity.id, panel };
    });
    s.hotspotIds = new Set(hotspots.map((hotspot) => hotspot.id));
    s.panels = createPanelController({
      hotspots,
      clickEntity: (id, press) => clickHotspot(s, id, press),
      pauseGame: (value) => pause(value),
      isPaused: () => s.paused,
      validate: normalizePanelOverride,
    });
    s.world.panels = {
      openPanel: (id, override) => s.panels.openPanel(id, override),
      closePanel: () => s.panels.closePanel(),
      announce: (text) => s.panels.announce(text),
      arriveAt: (id) => s.panels.onArrival(id),
    };
    // No page, no drawer: the tests run without a DOM, and the panel still works through the script calls.
    const createView = panelView?.createPanelView;
    const root = canvas.parentElement ?? globalThis.document?.body ?? null;
    if (root?.ownerDocument?.createElement) {
      if (createView) s.panelView = createView({ root, controller: s.panels });
      s.menuView = createMenuView({ root, onChoose: (index) => chooseMenu(s, index) });
    }
    s.story = storyModule?.init(s, loader, root, requestScene, (value) => pause(value, 'story'), warn, s.carriedStory ?? null);

    s.runner.game = createGame({
      world: s.world,
      runner: s.runner,
      input: s.input.api,
      camera: s.gameCamera,
      seed: seed ?? Math.floor(Math.random() * 2 ** 31),
      onLog: (event) => emit('log', event),
      getQuality: () => s.quality.level,
      setQuality,
      getRetroLook: () => s.retroLook,
      setRetroLook,
      variables: s.variables,
      onLoadScene: (id) => requestScene(s, id),
      onKeep: (id) => keepObject(s, id),
      onShowMenu: (options) => showMenu(s, options),
      onCloseMenu: () => closeMenu(s),
      story: s.story?.runner,
    });

    s.started = true;
    s.quality.start(globalThis.performance?.now?.() ?? 0);
    emit('start');
    for (const [event, data] of s.early.splice(0)) if (session === s) emit(event, data);
    if (session !== s) return;
    profiler?.attach(profileTargets(s));
    s.input.dropPending(); // the click on Play is not for the game
    s.audio?.start(s.scene);
    s.runner.attachAll();
    if (session === s) { s.runner.startNew(); s.story?.start(); }
    if (session !== s) return;
    finishFrame(s, 0);
    s.slowMo = 1; // slow motion: the game's time runs at this share of the real time
    s.wireframe = null; // look inside: made when first switched on
    s.offFrame = viewport.addFrameCallback((dt, now) => {
      if (session !== s) return;
      const t = Number.isFinite(now) ? now : (globalThis.performance?.now?.() ?? 0);
      const frameMs = s.lastFrameNow === null ? null : t - s.lastFrameNow;
      s.lastFrameNow = t;
      if (frameMs !== null) {
        s.quality.recordFrame(frameMs, { now: t, hidden: globalThis.document?.hidden === true, paused: s.paused, loading: !s.started });
      }
      if (!s.paused && dt > 0) frame(s, dt * s.slowMo);
      afterFrame(s);
      refreshLookInside(s);
    });
  }

  function unlockSound(s) {
    if (s.soundOn || !s.audio) return;
    s.soundFailed = false; // a retry on a tap: the voice queue waits for this answer
    s.audio.unlock().then((on) => {
      if (on) s.soundOn = true;
      else s.soundFailed = true;
    }, () => { s.soundFailed = true; });
  }

  // --- one frame -----------------------------------------------------------

  function frame(s, dt) {
    const { world, runner, physics, animation, input } = s;
    world.dt = dt;

    input.beginFrame();
    if (input.clickCount > 0) sendClicks(s);
    if (session !== s) return;
    if (s.walk) walkStep(s, dt);

    if (s.moods?.seconds > 0) {
      s.moods.update(dt);
      syncPleria(s);
    }
    world.updateTweens(dt); // before scripts, so onUpdate reads this frame's values
    runner.startNew();
    runner.update(dt);
    runner.deliver();
    if (session !== s) return;
    world.flushDestroyed();

    if (physics) {
      world.flushPhysics();
      physics.step(dt);
      s.eventCount = 0;
      physics.drainEvents(s.takeEvent ??= takeEvent.bind(null, s));
      world.readPhysics();
      if (s.eventCount > 0) {
        sendCollisions(s);
        if (session !== s) return;
        runner.deliver();
        if (session !== s) return;
        world.flushDestroyed();
      }
    }

    animation.update(dt);
    if (s.finishedCount > 0) {
      sendFinished(s);
      if (session !== s) return;
      world.flushDestroyed();
    }
    if (session === s) finishFrame(s, dt);
  }

  // Everything has moved: camera, ears, picture.
  function finishFrame(s, dt) {
    const { camera, world, audio } = s;
    GameCamera.update(s.gameCamera, dt);
    sceneView.effects?.advance(dt);
    if (audio) {
      camera.getWorldDirection(forward);
      up.setFromMatrixColumn(camera.matrixWorld, 1);
      audio.setListener(camera.position, forward, up);
      world.updateSounds();
    }
    world.flushView();
  }

  function sendClicks(s) {
    const { input, runner, world, camera } = s;
    const panels = s.hotspotIds?.size > 0;
    const walking = !!s.walk;
    for (let i = 0; i < input.clickCount && (runner.clickHandlers > 0 || panels || s.story || walking); i++) {
      const { nx, ny } = input.clicks[i];
      raycaster.setFromCamera(screenPoint.set(nx, ny), camera);
      const hit = sceneView.pick(raycaster);
      const record = hit && world.records.get(hit.id);
      if (!record) continue;
      const press = {
        point: xyz(hit.point),
        normal: hit.normal ? xyz(hit.normal) : null,
        distance: hit.distance,
      };
      // The object hit, or the nearest parent with a side panel: that panel opens, as a press on its label does.
      let hotspot = null;
      if (panels) for (let r = record; r && !hotspot; r = r.parent) if (s.hotspotIds.has(r.id)) hotspot = r;
      // With walking on, a click walks there first. A hotspot is clicked on arrival (its script and its panel),
      // unless the walk is cancelled; a floor point is walked to. A drag never reaches here (input.js drops it).
      if (hotspot) {
        if (walking && s.walk.walkTo(hit.point, hotspot.id) && s.walk.walking) s.pendingArrival = { id: hotspot.id, record, hit: press };
        else { s.pendingArrival = null; s.panels.activateHotspot(hotspot.id, { record, hit: press }); s.story?.trigger(hotspot.id, 'click'); }
      } else if (!s.story?.click(record, press)) {
        if (walking && hit.normal?.y > 0.7 && s.walk.walkTo(hit.point)) s.pendingArrival = null;
        runner.click(record, press);
      }
      if (session !== s) return;
    }
    input.clearClicks();
  }

  /** The keys and the drag for the walker, then one step of walking. */
  function walkStep(s, dt) {
    const { input } = s;
    const key = input.api.key;
    const forward = (key('w') || key('arrowup') ? 1 : 0) - (key('s') || key('arrowdown') ? 1 : 0);
    const strafe = (key('d') || key('arrowright') ? 1 : 0) - (key('a') || key('arrowleft') ? 1 : 0);
    s.walk.update(dt, { forward, strafe, pointer: input.api.pointer });
    // Keys, a stopped walk or an arrival all end the walk: nothing is left to click on arrival.
    if (!s.walk.walking) s.pendingArrival = null;
  }

  /** The walker reached a point: a hotspot clicked on the way there is now activated, as a click would. */
  function arrive(s, id) {
    const pending = s.pendingArrival;
    s.pendingArrival = null;
    if (pending?.id === id) {
      if (pending.storyOnly) s.runner.click(pending.record, pending.hit);
      else s.panels.activateHotspot(id, { record: pending.record, hit: pending.hit });
    } else if (s.hotspotIds?.has(id)) s.panels?.onArrival(id);
    s.story?.trigger(id, 'arrive');
  }

  /** The click that a press on a hotspot label makes: the same as a 3D click on that object. */
  function clickHotspot(s, id, press) {
    const record = press?.record ?? s.world.records.get(id);
    if (!record) return;
    s.runner.click(record, press?.hit ?? { point: xyz(record.position), normal: null, distance: 0 });
  }

  function takeEvent(s, event) {
    const i = s.eventCount++;
    s.eventTypes[i] = event.type;
    s.eventA[i] = event.a;
    s.eventB[i] = event.b;
  }

  function sendCollisions(s) {
    const { runner, world } = s;
    for (let i = 0; i < s.eventCount; i++) {
      const handler = EVENT_HANDLERS[s.eventTypes[i]];
      const a = world.records.get(s.eventA[i]);
      const b = world.records.get(s.eventB[i]);
      if (!a || !b) continue; // one of them has just been destroyed
      runner.callRecord(a, handler, b.api);
      runner.callRecord(b, handler, a.api);
      if (session !== s) return;
    }
  }

  function sendFinished(s) {
    for (let i = 0; i < s.finishedCount; i++) {
      s.runner.callRecord(s.world.records.get(s.finishedIds[i]), 'onAnimationFinished', s.finishedClips[i]);
      if (session !== s) return;
    }
    s.finishedCount = 0;
  }

  // --- scenes --------------------------------------------------------------

  /** game.loadScene(id): remembers the scene; the switch happens at the end of this frame. The last request wins. */
  function requestScene(s, id) {
    if (!scenes) {
      warn('game.loadScene needs a project with several scenes. This game has only one scene.');
      return;
    }
    if (!scenes.has(id)) {
      warn(`game.loadScene: scene "${id}" is not in this project. The game stays in this scene.`);
      return;
    }
    s.nextScene = id;
  }

  function afterFrame(s) {
    if (session === s && s.nextScene !== null) switchScene(s);
  }

  /** game.keep(entity): the object goes to the next scene when the scene switches. */
  function keepObject(s, id) {
    const record = s.world?.records.get(id);
    if (!record?.alive) {
      warn(`game.keep: there is no object "${id}" in the game.`);
      return;
    }
    s.kept.add(id);
  }

  /**
   * The objects to carry: the kept ones, with the parents they stand in and their children, in parent-first order.
   * Objects made by a script (spawn) are not carried; the warning says so.
   */
  function keptObjects(s, target) {
    if (s.kept.size === 0 || !s.world) return [];
    const sceneIds = new Set(s.scene.entities.map((entity) => entity.id));
    const targetIds = new Set((target?.entities ?? []).map((entity) => entity.id));
    const chosen = new Map(); // id -> { record, replace }
    // replace: the object and its old children replace same-id objects in the next scene. A parent carried only for its place does not.
    const add = (record, replace) => {
      if (!record?.alive || !sceneIds.has(record.id)) return false;
      const was = chosen.get(record.id);
      chosen.set(record.id, { record, replace: replace || was?.replace === true });
      return true;
    };
    const takeTree = (record) => {
      if (!add(record, true)) return;
      for (const child of record.children) takeTree(child);
    };
    for (const id of s.kept) {
      const record = s.world.records.get(id);
      if (!record) continue;
      if (!sceneIds.has(id)) {
        warn(`game.keep: "${record.data?.name ?? id}" was made during Play and does not go to the next scene.`);
        continue;
      }
      // The parents it stands in: carried only when the next scene lacks them. If it has them, the kept object hangs under them.
      for (let p = record.parent; p && !targetIds.has(p.id); p = p.parent) add(p, false);
      takeTree(record);
    }
    // A script the scene being left has comes along with the object, so only one that neither scene has is missing.
    const known = { ...(s.scene.scripts ?? {}), ...(target?.scripts ?? {}) };
    for (const { record } of chosen.values()) {
      const gone = missingScripts(record.data, known);
      if (gone.length > 0) {
        warn(`game.keep: "${record.data?.name ?? record.id}" goes to the next scene without script${gone.length > 1 ? 's' : ''} "${[...new Set(gone)].join('", "')}", which that scene does not have.`);
      }
    }
    const xyz = (v) => [v.x, v.y, v.z];
    return [...chosen.values()]
      .sort((a, b) => a.record.depth - b.record.depth)
      .map(({ record, replace }) => ({
        data: record.data,
        parentId: record.parent ? record.parent.id : null,
        position: xyz(record.position),
        rotation: xyz(record.rotation),
        scale: xyz(record.scale),
        replace,
      }));
  }

  /** Ends the scene being played and starts the requested one, keeping game.state, quality and retro look. */
  function switchScene(s) {
    const id = s.nextScene;
    s.nextScene = null;
    // A story still going (its card and voice queue) moves on into the new scene; the others end here.
    const story = s.story?.runner?.active ? s.story : null;
    const carry = {
      sceneId: id,
      variables: s.variables,
      quality: s.quality.mode,
      retroLook: s.retroLook,
      kept: keptObjects(s, scenes.get(id)),
      oldAssets: s.scene.assets,
      oldScripts: s.scene.scripts,
      story,
      playerPaused: s.playerPaused === true,
    };
    const from = s.sceneId;
    s.keepStory = story !== null;
    closeSession(true);
    emit('scene', { id, from });
    launch(scenes.get(id), carry).catch((error) => {
      warn(`Scene "${id}" could not start. ${error?.message ?? ''}`.trim());
      // A failure before the new session took the story (launch threw early) must not leave it running.
      if (story && session?.carriedStory !== story && session?.story !== story) story.dispose();
    });
  }

  // --- menus: game.showMenu, the menu or pause screen ----------------------

  /** game.showMenu({ title, items }): lays a menu over the game and pauses it until a choice is made. */
  function showMenu(s, options) {
    const menu = normalizeMenu(options); // throws a plain TypeError, which the game reports
    if (s.menu) closeMenu(s); // one menu at a time
    s.menu = menu;
    s.menuPausedGame = !s.paused;
    if (s.menuPausedGame) pause(true, 'menu');
    s.menuView?.show(menu);
    emit('menu', { open: true, title: menu.title, items: menu.items.map((item) => item.label) });
  }

  /** Closes the menu. The game runs again only if the menu paused it. */
  function closeMenu(s) {
    if (!s.menu) return;
    s.menu = null;
    s.menuView?.hide();
    const resume = s.menuPausedGame;
    s.menuPausedGame = false;
    if (resume && session === s && s.paused) pause(false, 'menu'); // lifts only the menu's own hold
    emit('menu', { open: false });
  }

  /** A choice from the menu: a scene switches (at the end of the next frame), a resume item closes the menu. */
  function chooseMenu(s, index) {
    if (session !== s || !s.menu) return;
    const item = s.menu.items[index];
    if (!item) return;
    if (item.resume === true) {
      closeMenu(s);
      return;
    }
    closeMenu(s);
    if (s.storyHeld) pause(false, 'story'); // a switch ends the conversation's hold, as the scene is leaving
    requestScene(s, item.scene);
    // A paused game runs no frames, so the switch cannot wait for one. The player's pause is not lifted: it goes on into the new scene.
    if (s.paused) afterFrame(s);
  }

  // --- pause, step, stop ---------------------------------------------------

  // The player's pause, a story's hold ('story': a conversation) and a menu's pause ('menu') are kept apart:
  // each lifts only its own. A story hold mutes the game's own sound and keeps its voice lines audible (audio.setStory).
  function pause(paused = true, hold = 'player') {
    const s = session;
    if (!s) return;
    if (hold === 'story') {
      s.storyHeld = Boolean(paused);
      s.audio?.setStory(s.storyHeld);
    } else if (hold === 'menu') {
      s.menuHeld = Boolean(paused);
    } else {
      s.playerPaused = Boolean(paused);
      s.audio?.setPaused(s.playerPaused);
    }
    const next = Boolean(s.playerPaused || s.storyHeld || s.menuHeld);
    if (s.paused === next) return;
    s.paused = next;
    s.lastFrameNow = null;
    if (s.paused) s.quality?.pause();
    else s.quality?.resume();
    s.input?.setEnabled(!s.paused);
    if (s.started) viewport.setContinuous(!s.paused);
    if (!s.paused) s.input.focus();
    emit('pause', { paused: s.paused });
  }

  /**
   * A change the user makes during Play, such as moving an object in the editor. It changes the running game
   * at once and is logged. Throws a readable message when it cannot be made.
   */
  function userEdit(op) {
    const s = session;
    if (!s?.started) throw new Error('Changes during Play need the game to be running');
    const record = s.userEdits.apply(op);
    emit('user-edit', record);
    return record;
  }

  /** The user's edits of the current Play, or of the last one until the next Play starts. Oldest first. */
  function userEdits() {
    return (session ?? { userEdits: lastEdits })?.userEdits?.list() ?? [];
  }

  /** Pauses if needed and moves the game forward by 1/60 of a second. */
  function step() {
    const s = session;
    if (!s?.started) return;
    pause(true);
    frame(s, STEP);
    afterFrame(s);
    viewport.requestRender();
  }

  function stop() {
    closeSession(false);
  }

  /**
   * Look inside: draws each collider's shape as a wireframe, on or off. It starts off on each Play, changes only
   * the overlay (never the scene, physics or scripts) and needs the overlay part. Returns the new state.
   */
  function setLookInside(on) {
    const s = session;
    if (!s?.started || !make.collisionWireframe) return false;
    const want = Boolean(on);
    if (want && !s.wireframe) {
      s.wireframe = new make.collisionWireframe();
      viewport.scene.add(s.wireframe.object);
    }
    if (!s.wireframe) return false;
    s.wireframe.setVisible(want);
    refreshLookInside(s);
    viewport.requestRender?.();
    return s.wireframe.visible;
  }

  // The parts of a running game that the profiler (runtime/profiler.js) puts its timers around.
  function profileTargets(s) {
    const { world, runner, physics, animation, moods, walk } = s;
    return {
      world, runner, physics, animation, moods, walk, viewport, sceneView, canvas,
      AnimationMixer: THREE.AnimationMixer, paused: () => s.paused, quality: () => s.quality.level,
      // Read by the profiler only on a slow frame, with the same readers the headless report uses.
      input: s.input, panels: s.panels, inspect: inspectEntities, retroLook: () => s.retroLook,
      panel: () => s.panels?.state?.open?.id ?? null,
      character: () => (s.walk ? { position: s.walk.position, yaw: s.walk.yaw, source: 'walk' }
        : { position: s.camera.position, yaw: s.camera.rotation.y, source: 'camera' }),
    };
  }

  /** Records frame times with createProfiler(), or stops with null. It stays on across Stop, Play and scene changes. */
  function setProfiler(next) {
    profiler?.detach();
    profiler = next ?? null;
    if (session?.started) profiler?.attach(profileTargets(session));
  }

  // Feeds the shapes from the physics solver. Lines are set before the overlay shows, so it never draws empty.
  function refreshLookInside(s) {
    if (!s.wireframe?.visible) return;
    s.wireframe.update(s.physics ? s.physics.debugLines() : null);
  }

  /** Slow motion: 1 is normal, 0.05 to 1 slows the game (scripts, physics and animation alike). Returns the value used. */
  function setSlowMotion(factor) {
    const s = session;
    if (!Number.isFinite(factor)) throw new TypeError('Slow motion needs a number from 0.05 to 1');
    const value = Math.min(1, Math.max(0.05, factor));
    if (s) s.slowMo = value;
    return value;
  }

  /** What Look inside shows of each live object: id, name and world position. Empty when the game is not running. */
  function inspectEntities() {
    const s = session;
    if (!s?.started) return [];
    const position = new THREE.Vector3();
    return s.world.live.filter((record) => s.world.usable(record)).map((record) => {
      s.world.worldPosition(record, position);
      return { id: record.id, name: record.data.name ?? record.id, position: position.toArray() };
    });
  }

  // quiet: a scene switch ends the old scene without an end-of-Play event; the new one starts at once.
  function closeSession(quiet) {
    const s = session;
    if (!s) return;
    session = null;
    lastEdits = s.userEdits;
    if (s.world) s.world.running = false;
    s.world?.cancelTweens(); // Stop and a scene change end open tweens where they are
    s.runner?.stop();
    s.giveUp?.();
    // One part that fails to close must not keep the others open or the scene changed.
    const jobs = [
      () => profiler?.detach(), // first: it reads what was drawn
      // A story that goes on is handed to the next scene (detached until it adopts it). Any other ends here,
      // and one never adopted (Stop or a failed load during the switch) ends with the session that carried it.
      () => {
        if (s.keepStory) s.story?.detach();
        else if (s.story) s.story.dispose();
        else s.carriedStory?.dispose();
      },
      () => s.panelView?.dispose(),
      () => { s.menu = null; s.menuView?.dispose(); },
      () => s.offFrame?.(),
      () => { s.wireframe?.dispose(); s.wireframe = null; },
      () => s.offModels?.(),
      () => s.animation?.dispose(), // puts models back in their rest pose
      () => s.physics?.dispose(),
      () => s.audio?.dispose(),
      () => s.input?.dispose(),
      () => s.look?.dispose(),
      () => viewport.setCamera(null),
      () => viewport.setControlsEnabled(true),
      () => viewport.setContinuous(false),
      () => viewport.setPixelRatioCap?.(s.savedCap),
      () => viewport.setResolutionScale?.(1),
      () => sceneView.clearHeights?.(), // a height a script set stays in the view until it is cleared
      () => sceneView.setMode('edit'),
      () => { if (s.ownEffects) sceneView.setEffects(null); },
      () => loader.setScene(s.original),
      () => sceneView.sync(s.original),
      () => s.moods?.drawAir(s.original.settings),
      () => { for (const id of s.held) loader.release('models', id); },
      () => viewport.requestRender(),
    ];
    let failure = null;
    for (const job of jobs) {
      try {
        job();
      } catch (error) {
        failure ??= error;
      }
    }
    if (!quiet) emit('stop');
    if (failure) throw failure;
  }

  function dispose() {
    if (disposed) return;
    try {
      stop();
    } finally {
      disposed = true;
      listeners.clear();
    }
  }

  return {
    start,
    stop,
    pause,
    step,
    userEdit,
    userEdits,
    /** Picks an item of the open menu by its position (0 is the first), as a click or Escape would. */
    chooseMenu: (index) => { if (session) chooseMenu(session, index); },
    on,
    setQuality,
    setRetroLook,
    setLookInside,
    setProfiler,
    setSlowMotion,
    inspectEntities,
    warn: (message) => warn(String(message)),
    dispose,
    /** True from start() to stop(), also while models load. */
    get isRunning() { return session !== null; },
    get isPaused() { return session?.paused ?? false; },
    get quality() { return session?.quality?.level ?? null; },
    get qualityMode() { return session?.quality?.mode ?? null; },
    get retroLook() { return session?.retroLook ?? null; },
    get slowMotion() { return session?.slowMo ?? 1; },
    get lookInside() { return session?.wireframe?.visible ?? false; },
  };
}
