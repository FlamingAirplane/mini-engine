// Starts an exported game. This file is the entry of runtime/dist/mini-engine.runtime.js,
// which the export puts into one HTML page (docs/CORE_API.md, section 8). It also works
// unbundled: <script type="module" src="runtime/standalone.js">.
//
// The page has the start scene as text in #mini-engine-scene and an empty #mini-engine-root.
// A project with several scenes adds #mini-engine-scenes: { "start": id, "scenes": { id: scene, ... } }.
// window.miniEngine = { player, viewport, ready } is there for tests and curious people.

import { createViewport } from './viewport.js';
import { SceneView, applySceneSettings } from './render/index.js';
import { createAssetLoader } from './assets.js';
import { createPlayer } from './player.js';
import { createSceneSet } from './scenes.js';
import { lookParts } from '../core/index.js';
import { readQualityParam, readRetroParam, writeQualityChoice, writeRetroChoice } from './quality.js';
import { renderPanelFallback } from './ui/fallback.js';
import * as threeForLooks from './look/three-names.js';
import * as threeForModels from './look/three-names-models.js';
import { screenOf, fitBox, needsTurn, DEFAULT_KEEP_ASPECT, BUTTON_STYLE, toggleFullscreen } from './screen-fit.js';

const MESSAGE_STYLE = 'position:absolute;inset:0;display:grid;place-items:center;margin:0;padding:24px;box-sizing:border-box;'
  + 'font:16px/1.5 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;text-align:center;color:#e8eefc;background:#0b0e14;';

function showMessage(root, text) {
  const box = document.createElement('p');
  box.setAttribute('role', 'status');
  box.style.cssText = MESSAGE_STYLE;
  box.textContent = text; // never as HTML: names and errors can come from the scene
  root.append(box);
  return box;
}

/** The project's scenes for game.loadScene, or null for a one-scene page. The start scene is the one in #mini-engine-scene. */
function readSceneSet(doc, startScene) {
  const element = doc.getElementById('mini-engine-scenes');
  if (!element) return null;
  const { start, scenes } = JSON.parse(element.textContent);
  return createSceneSet({ start, scenes: { ...scenes, [start]: startScene } });
}

/**
 * Fits the picture to the window as settings.screen says: 'fill' (the default) or 'keep' the shape
 * with bars. Adds the "turn your phone" notice for a wide game on a tall screen, and a full-screen
 * button when asked. Without those settings it adds nothing to the page.
 */
function arrangeScreen(root, canvas, screen) {
  let notice = null;
  const shape = screen.aspect ?? DEFAULT_KEEP_ASPECT;
  if (screen.turnNotice && screen.aspect !== null && screen.aspect > 1) {
    notice = showMessage(root, 'Turn your phone sideways to play this game.');
    notice.style.display = 'none';
  }
  const update = () => {
    const width = root.clientWidth;
    const height = root.clientHeight;
    if (screen.fit === 'keep') {
      const box = fitBox(width, height, shape);
      Object.assign(canvas.style, {
        position: 'absolute', width: `${box.width}px`, height: `${box.height}px`, left: `${box.left}px`, top: `${box.top}px`,
      });
    } else canvas.style.cssText = ''; // the page's own rule: the picture fills the window
    if (notice) notice.style.display = needsTurn(screen.aspect, width, height) ? 'grid' : 'none';
  };
  update();
  window.addEventListener('resize', update);

  if (screen.fullscreen && document.fullscreenEnabled) {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = 'Full screen';
    button.style.cssText = BUTTON_STYLE;
    button.addEventListener('click', () => toggleFullscreen(root, document));
    document.addEventListener('fullscreenchange', () => {
      button.textContent = document.fullscreenElement ? 'Exit full screen' : 'Full screen';
    });
    root.append(button);
  }
}

function hasWebGL() {
  try {
    const context = document.createElement('canvas').getContext('webgl2');
    context?.getExtension('WEBGL_lose_context')?.loseContext();
    return context !== null;
  } catch {
    return false;
  }
}

// The look and model parts in this page have no three.js of their own
// (runtime/look/three-names.js and runtime/look/three-names-models.js).
globalThis.__miniEngineThree = { ...threeForLooks, ...threeForModels };

async function boot() {
  const root = document.getElementById('mini-engine-root') ?? document.body;
  const loading = showMessage(root, 'Loading…');
  let step = 'The scene in this file could not be read.';
  try {
    const scene = JSON.parse(document.getElementById('mini-engine-scene').textContent);
    if (!hasWebGL()) {
      loading.textContent = 'This game needs 3D graphics (WebGL 2), and this browser has them switched off or does not support them.';
      const panels = renderPanelFallback(document, scene); // the text of the side panels still reads
      if (panels) root.append(panels);
      return false;
    }
    step = 'The game could not start.';

    const canvas = document.createElement('canvas');
    canvas.setAttribute('role', 'img');
    canvas.setAttribute('aria-label', scene.name || 'Game');
    root.prepend(canvas);
    arrangeScreen(root, canvas, screenOf(scene.settings));

    const viewport = createViewport({ canvas, helpers: false, controls: false, seeThrough: lookParts(scene).includes('youtube') });
    viewport.setStudioMode?.(false);
    applySceneSettings(viewport.scene, scene.settings);

    let player = null;
    const loader = createAssetLoader({
      baseUrl: document.baseURI,
      onError: (error) => player.warn(error.message),
    });
    const sceneView = new SceneView({
      loader,
      warn: (message) => player.warn(message),
      requestRender: () => viewport.requestRender(),
    });
    viewport.scene.add(sceneView.root);

    const qualityParam = readQualityParam();
    if (qualityParam) writeQualityChoice(qualityParam);
    const retroParam = readRetroParam();
    if (retroParam !== null) writeRetroChoice(retroParam);
    player = createPlayer({
      canvas,
      viewport,
      sceneView,
      loader,
      scenes: readSceneSet(document, scene),
      qualityOverride: qualityParam || undefined,
      retroOverride: retroParam ?? undefined,
    });
    player.on('log', ({ level, message }) => console[level === 'warn' ? 'warn' : 'log'](message));
    player.on('script-error', ({ scriptId, line, message }) => {
      console.error(`Script "${scriptId}"${line ? `, line ${line}` : ''}: ${message}`);
    });
    window.miniEngine.player = player;
    window.miniEngine.viewport = viewport;
    // Only a page exported with --profiler carries it.
    window.miniEngine.profiler = globalThis.__miniEngineProfile?.(player, root) ?? null;

    await player.start(scene);
    loading.remove();
    window.miniEngine.profiler?.mark('sceneReady');
    return true;
  } catch (error) {
    console.error(error);
    loading.textContent = `${step} ${error?.message ?? ''}`.trim();
    return false;
  }
}

if (typeof document !== 'undefined') {
  window.miniEngine = { player: null, viewport: null, ready: null };
  window.miniEngine.ready = new Promise((resolve) => {
    const go = () => resolve(boot());
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', go, { once: true });
    else go();
  });
}
