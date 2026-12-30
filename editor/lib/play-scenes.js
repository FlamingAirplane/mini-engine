// The scene set that Play gives the game, so game.loadScene(id) can switch between the project's scenes; the scene being played is the open one.
// Pure data, no DOM. A project with one scene (or none open) keeps the one-scene Play.

import { createSceneSet } from '../../runtime/scenes.js';

/**
 * @param {{ list: { start: string | null }, data: Record<string, object> } | null | undefined} project the open project model (see project-model.js)
 * @param {object} scene the scene being played; it replaces the stored copy of the open scene, so unsaved edits play
 * @returns {object | null} a scene set for createPlayer({ scenes }), or null when there is only one scene
 */
export function playSceneSet(project, scene) {
  const stored = project?.data ?? {};
  if (Object.keys(stored).length < 2) return null;
  const open = project.current ?? project.list.start;
  return createSceneSet({ start: open, scenes: { ...stored, [open]: scene } });
}
