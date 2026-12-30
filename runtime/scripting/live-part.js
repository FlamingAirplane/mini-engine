// A look part (runtime/look/load.js) that a mood can change while the game runs.
//
// The part reads scene.settings when it starts. For another mood the settings there change first, then
// change() is called. A part may give, beside dispose() and pipeline, one of these:
//   set(settings)   the scene's settings now (look, environment). False: it cannot show them in place, so
//                   the part is started again.
//   update()        the same for a part that reads scene.settings itself and can always show them.
// Such a part is asked in every frame of the change, so its numbers glide. It should give the method also
// when it draws nothing yet. A part with neither is started again, once for each mood.

/**
 * @param {(options: object) => object} start of the part; it may give a promise
 * @param {object} options what the part gets, from createLook()
 */
export async function startLivePart(start, options) {
  const { scene, viewport, warn } = options;
  let part = await start(options);
  let closed = false;
  let starting = false; // a part that loads something; only one at a time
  let again = false; // the settings have changed meanwhile
  let mood = 0;
  let failedIn = -1; // the mood that could not be shown: not tried again in every frame

  function fail(error, tried) {
    failedIn = tried;
    warn(`The look of this mood could not be shown. ${error?.message ?? ''}`.trim());
  }

  function use(next) {
    if (closed) {
      next?.dispose();
      return;
    }
    if (next?.pipeline) next.pipeline.failed ??= (error) => warn(`The look could not be drawn, so the plain picture is shown. ${error?.message ?? ''}`.trim());
    try {
      if (part?.pipeline || next?.pipeline) viewport.setPipeline?.(next?.pipeline ?? null);
    } catch (error) {
      next.dispose(); // the old one stays
      throw error;
    }
    // The new one is there first, so that no plain picture flashes in between.
    const old = part;
    part = next;
    viewport.requestRender();
    old?.dispose();
  }

  function change() {
    if (closed || failedIn === mood) return;
    if (starting) {
      again = true;
      return;
    }
    const tried = mood;
    try {
      if (part?.set) {
        if (part.set(scene.settings) !== false) return;
      } else if (part?.update) {
        part.update();
        return;
      }
      const next = start(options);
      if (typeof next?.then !== 'function') {
        use(next);
        return;
      }
      starting = true;
      next.then(use).catch((error) => fail(error, tried)).then(() => {
        starting = false;
        if (!again) return;
        again = false;
        change();
      });
    } catch (error) {
      fail(error, tried);
    }
  }

  return {
    get pipeline() { return part?.pipeline; },
    /** Can it show values between two moods? */
    get glides() { return Boolean(part?.set ?? part?.update); },
    /** Another mood: what failed before may work now. */
    nextMood() { mood += 1; },
    change,
    setQuality(level) { part?.setQuality?.(level); },
    setRetroLook(on) { part?.setRetroLook?.(on); },
    setUpstream(upstream) { part?.setUpstream?.(upstream); },
    dispose() {
      closed = true;
      part?.dispose();
    },
  };
}
