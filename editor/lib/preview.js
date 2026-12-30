// What screens, the surroundings and the look settings will show in the game, drawn in the editor.
// It uses the same code as Play (runtime/look/), stands aside while the game plays, and never edits
// the scene.
//
// Screens stand still unless "Show movement" is on, so the editor keeps drawing only on change
// (docs/design/look-1.1.md, section 4). Videos are always silent here.

import { lookParts } from '../../core/index.js';

const SCREENS_URL = '../../runtime/look/screens.js';
const REFLECTIONS_URL = '../../runtime/look/reflections.js';
const LOOK_URL = '../../runtime/look/load.js';
const SURROUNDINGS_URL = '../../runtime/look/environment.js';
const QUALITY_URL = '../../runtime/quality.js';

const hasLook = (settings) => Object.keys(settings.look ?? {}).length > 0;

export function createPreview({ editor, warn, mood }) {
  // With a mood on show, its sky, look and surroundings are what is previewed.
  const toDraw = () => mood?.scene() ?? editor.scene;
  let moving = false;
  let lookShown = true;
  let paused = true; // nothing to show: during Play and while another scene is opened

  let screens = null; // { dispose } from screens.js
  let screensKey = '';
  let reflections = null; // { start, setQuality, dispose, captureAll } from reflections.js
  let reflectionsKey = '';
  let look = null; // the running look parts ('picture', 'pleria')
  let lookKey = '';
  let surroundings = null; // { update, dispose } from environment.js
  let surroundingsKey = '';
  let surroundingsQuality; // it is read once, at the start: another quality needs a new start
  let resolveQuality = (setting) => (setting === 'medium' || setting === 'low' ? setting : 'high');
  import(QUALITY_URL).then((mod) => {
    resolveQuality = mod.resolveQuality;
    if (!paused) update();
  }).catch(() => {});
  let wanted = 0; // a late load of an older state does nothing
  let offFrame = null;
  let drawn = '';

  function stopScreens() {
    screens?.dispose();
    screens = null;
    screensKey = '';
    offFrame?.();
    offFrame = null;
    drawn = '';
    editor.viewport?.requestRender();
  }

  function stopLook() {
    look?.dispose();
    look = null;
    lookKey = '';
    editor.viewport?.requestRender();
  }

  function stopSurroundings() {
    surroundings?.dispose();
    surroundings = null;
    surroundingsKey = '';
  }

  function stopReflections() {
    reflections?.dispose();
    reflections = null;
  }

  /** Pictures and first video frames arrive later, and nothing else asks for a new drawing then. */
  function watchScreens(scene, sceneView) {
    let now = '';
    for (const entity of scene.entities) {
      if (!entity.components.screen) continue;
      for (const child of sceneView.objectForEntity(entity.id)?.children ?? []) {
        if (!child.userData.screenOf) continue;
        const { uuid, map, color } = child.material;
        const video = map?.isVideoTexture ? map.image : null;
        if (video && video.paused && video.readyState >= 2 && !now.includes(map.uuid)) {
          const frame = `${video.currentTime}:${video.readyState}`;
          if (map.userData.previewFrame !== frame) {
            map.userData.previewFrame = frame;
            map.needsUpdate = true;
          }
        }
        now += `${uuid}:${map?.uuid}:${color?.getHex()}:${video?.readyState};`;
      }
    }
    if (now === drawn) return;
    drawn = now;
    editor.viewport.requestRender();
  }

  async function startScreens(key) {
    const { sceneView, loader, viewport } = editor;
    const scene = toDraw();
    const turn = ++wanted;
    const { createScreens } = await import(SCREENS_URL);
    if (turn !== wanted || paused || toDraw() !== scene || key !== screensKey) return;
    // The scene as it is now, every time it is read, but silent.
    const silent = {
      get entities() {
        return scene.entities.map((entity) => (entity.components.screen
          ? { id: entity.id, components: { screen: { ...entity.components.screen, muted: true } } }
          : entity));
      },
      get settings() { return scene.settings; },
      get assets() { return scene.assets; },
    };
    screens?.dispose();
    screens = createScreens({ scene: silent, sceneView, loader, viewport, warn, quality: resolveQuality(scene.settings.quality), isHidden: () => !moving || document.hidden });
    offFrame ??= viewport.addFrameCallback(() => watchScreens(scene, sceneView));
    viewport.requestRender();
  }

  async function startLook(key) {
    const { sceneView, loader, viewport } = editor;
    const scene = toDraw();
    const { createLook } = await import(LOOK_URL);
    if (paused || toDraw() !== scene || key !== lookKey) return;
    look?.dispose(); // first: a new look puts back the pipeline it finds, and that must be none
    const next = createLook({
      names: lookParts({ settings: { look: scene.settings.look } }), viewport, sceneView, loader, warn,
      scene: { settings: structuredClone({ ...scene.settings, quality: resolveQuality(scene.settings.quality) }) },
    });
    look = next;
    await next.load();
    if (look !== next) return;
    await next.start();
    viewport.requestRender();
  }

  async function startSurroundings() {
    const { viewport, loader } = editor;
    const scene = toDraw();
    const { createEnvironment } = await import(SURROUNDINGS_URL);
    if (paused || surroundings || toDraw() !== scene || !surroundingsKey) return;
    surroundings = createEnvironment({ viewport, scene, loader, quality: resolveQuality(scene.settings.quality), warn });
  }

  /** Brings the preview in step with the scene. Cheap when nothing that matters has changed. */
  function update() {
    if (paused || !editor.viewport || !editor.scene) return;
    const scene = toDraw();
    // A screen follows its own settings by itself; another shape needs new surfaces.
    const shapes = scene.entities.filter((entity) => entity.components.screen).map((entity) => [entity.id, entity.components.mesh]);
    const nextScreens = shapes.length ? JSON.stringify(shapes) : '';
    if (nextScreens !== screensKey) {
      stopScreens();
      screensKey = nextScreens;
      if (nextScreens) startScreens(nextScreens).catch((error) => warn(`The screens cannot be shown here. ${error.message}`));
    }
    const quality = resolveQuality(scene.settings.quality);
    const nextLook = lookShown && hasLook(scene.settings) ? JSON.stringify([scene.settings.look, quality]) : '';
    if (nextLook !== lookKey) {
      if (!nextLook) stopLook();
      else {
        lookKey = nextLook;
        startLook(nextLook).catch((error) => warn(`The look cannot be shown here. ${error.message}`));
      }
    }
    const { environment } = scene.settings;
    const nextSurroundings = environment ? JSON.stringify([environment, quality]) : '';
    if (nextSurroundings !== surroundingsKey) {
      if (!nextSurroundings || quality !== surroundingsQuality) stopSurroundings();
      surroundingsKey = nextSurroundings;
      surroundingsQuality = quality;
      if (surroundings) surroundings.update();
      else if (nextSurroundings) startSurroundings().catch((error) => warn(`The surroundings cannot be shown here. ${error.message}`));
    }
    screens?.setQuality?.(quality);
    const points = scene.entities.filter((entity) => entity.components.reflection).map((entity) => {
      const r = entity.components.reflection;
      return [entity.id, r.size, r.detail, r.strength];
    });
    const nextReflections = points.length ? JSON.stringify([points, scene.settings.quality]) : '';
    if (nextReflections !== reflectionsKey) {
      reflectionsKey = nextReflections;
      stopReflections();
      if (nextReflections) startReflections(nextReflections).catch((error) => warn(`The reflection points cannot be shown here. ${error.message}`));
    }
  }

  async function startReflections(key) {
    const { sceneView, viewport } = editor;
    const scene = toDraw();
    const quality = resolveQuality(scene.settings.quality);
    const { createReflections } = await import(REFLECTIONS_URL);
    // A stale start must not repaint over a newer key: check paused, scene and key again.
    if (paused || toDraw() !== scene || key !== reflectionsKey) return;
    reflections = createReflections({ viewport, sceneView, scene, quality });
    reflections.start();
    viewport.requestRender?.();
  }

  /** Retakes the pictures of every reflection point, for the Details "Update" button. */
  function captureReflections() {
    reflections?.captureAll?.();
    editor.viewport.requestRender?.();
  }

  return {
    update,
    captureReflections,
    /** Before Play and before another scene: nothing of the preview stays behind. */
    stop() {
      paused = true;
      wanted += 1;
      stopScreens();
      stopLook();
      stopSurroundings();
      stopReflections();
    },
    start() {
      paused = false;
      update();
    },
    /** A model has arrived: its screen can now be put on it. */
    reshape() {
      if (!screensKey) return;
      stopScreens();
      update();
    },
    get moving() { return moving; },
    set moving(value) {
      moving = Boolean(value);
      editor.viewport?.requestRender();
    },
    get lookShown() { return lookShown; },
    set lookShown(value) {
      lookShown = Boolean(value);
      update();
    },
  };
}
