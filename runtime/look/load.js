// Loads and runs the look parts that a scene needs (docs/STATUS.md, D26). The names come from
// lookParts(scene) in core: 'light', 'picture', 'screens' and 'youtube'.
//
// A part is the module runtime/look/part-<name>.js. In an exported page it is a script that sets
// globalThis.__miniEngineLook[<name>] to a function giving the same module. It is a function because
// the parts stand before the runtime, which brings the three.js they use.
//
// Every part exports
//   start({ viewport, sceneView, loader, scene, warn })   returns { dispose(), pipeline }, or a promise of it
// pipeline is only for a part that draws the picture itself (runtime/look/frame.js). It is given to the
// viewport here and not by the part, so that a part that is ready too late changes nothing.
//
// For part authors: after Stop and a quick Play the old part's dispose() can run after the new part
// started. So change shared things (scene.environment, renderer settings) only after your last await,
// and dispose() puts back only what is still its own. warn() does nothing once the game is closed.

import { lookParts } from '../../core/index.js';
import { importPart } from './import-part.js';

export async function loadLookPart(name) {
  const inside = globalThis.__miniEngineLook?.[name];
  return inside ? inside() : importPart(name);
}

/**
 * The look of one running game. Call load(), then start() when the objects are there, and dispose().
 * A part that cannot be loaded or started is named in warn(), and the picture is drawn without it.
 */
export function createLook({ names, load = loadLookPart, viewport, scene, warn, ...rest }) {
  names ??= lookParts(scene);
  const before = viewport.pipeline ?? null; // the editor may show a look of its own
  const running = [];
  let modules = [];
  let closed = false;

  const missing = (name, error) => {
    if (!closed) warn(`The "${name}" part of the look could not be used, so the picture is drawn without it. ${error?.message ?? ''}`.trim());
    return null;
  };

  return {
    async load() {
      modules = await Promise.all(names.map((name) => load(name).catch((error) => missing(name, error))));
    },
    async start() {
      for (let i = 0; i < modules.length && !closed; i++) {
        try {
          // A part keeps this warn; after Stop it must not write into the next game's messages.
          const part = await modules[i]?.start({ viewport, scene, warn: (message) => { if (!closed) warn(message); }, ...rest });
          if (closed) part?.dispose();
          else if (part) {
            running.push(part);
            if (part.pipeline) {
              part.pipeline.failed ??= (error) => missing(names[i], error);
              viewport.setPipeline?.(part.pipeline);
            }
          }
        } catch (error) {
          missing(names[i], error);
        }
      }
    },
    dispose() {
      closed = true;
      let failure = null;
      // The pipeline goes back in the same try as the parts: a throw there must not leave them open.
      if (names.length > 0) {
        try {
          viewport.setPipeline?.(before);
        } catch (error) {
          failure ??= error;
          try { viewport.setPipeline?.(null); } catch { /* the first failure is the one to show */ }
        }
      }
      for (const part of running.splice(0).reverse()) {
        try {
          part.dispose();
        } catch (error) {
          failure ??= error; // the others must close too
        }
      }
      if (failure) throw failure;
    },
  };
}
