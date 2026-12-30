// The "light" part of the look: surroundings (environment.js) and reflection probes (reflections.js).

import { createEnvironment } from './environment.js';
import { createReflections } from './reflections.js';

/**
 * update() is for a mood that changed scene.settings.environment in place; a new object there is
 * followed without it.
 */
export async function start({ viewport, sceneView, loader, scene, quality, warn }) {
  const reflections = createReflections({ viewport, sceneView, scene, quality });
  const environment = createEnvironment({ viewport, scene, loader, quality, warn });
  await environment.ready;
  reflections.start(); // the pictures show the surroundings, so they come after
  return {
    update: environment.update,
    setQuality(level) {
      environment.setQuality(level);
      reflections.setQuality(level);
    },
    dispose() {
      reflections.dispose();
      environment.dispose();
    },
  };
}
