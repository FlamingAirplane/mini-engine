// The "screens" part: an object with a screen component shows a picture, a video or a drawing,
// or is a panorama wall (runtime/look/screens.js, docs/design/look-1.1.md 2.3 and 2.4).
import { createScreens } from './screens.js';

/**
 * @param {object} options what runtime/look/load.js gives a part
 * @param {object} options.viewport the canvas and the renderer
 * @param {object} options.sceneView the world objects
 * @param {object} options.loader the asset loader (pictures and videos)
 * @param {object} options.scene the running scene data
 * @param {(message: string) => void} [options.warn]
 * @param {() => boolean} [options.isHidden] true while the game is paused or the tab is hidden:
 *   videos and drawings stand still
 */
export function start({ viewport, sceneView, loader, scene, warn, isHidden, quality, wallGlass }) {
  return createScreens({ viewport, sceneView, loader, scene, warn, isHidden, quality, wallGlass });
}
