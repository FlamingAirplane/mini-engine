// The state and actions of the room's side panels and hotspot labels. No DOM here: the view
// (panel.js) draws this state and calls these actions, so either can change without the other.
// A hotspot is { id, label, panel } where panel is the scene's components.panel (validated by core).

/**
 * @param {object} options
 * @param {Array<{id: string, label: string, panel: object|null}>} options.hotspots
 * @param {(id: string) => void} options.clickEntity runs the same click path as a 3D click on the object
 * @param {(paused: boolean) => void} options.pauseGame pauses or resumes Play
 * @param {() => boolean} options.isPaused whether Play is paused now
 * @param {(state: object) => void} [options.onChange] called after every change
 * @param {(text: string) => void} [options.onAnnounce] called for every announcement
 * @param {(override: object) => object} [options.validate] checks an openPanel override (the same rules as components.panel)
 */
export function createPanelController({ hotspots, clickEntity, pauseGame, isPaused, onChange = () => {}, onAnnounce = () => {}, validate = (o) => o }) {
  const byId = new Map();
  for (const hotspot of hotspots) {
    if (byId.has(hotspot.id)) throw new Error(`Two hotspots have the id "${hotspot.id}"`);
    byId.set(hotspot.id, { id: hotspot.id, label: hotspot.label, panel: hotspot.panel ?? null });
  }
  let open = null; // { id, panel } while a panel is open
  let pausedByPanel = false; // true when the panel itself paused Play, so closing resumes it
  let announcement = '';
  const listeners = new Set();

  const state = () => ({
    open: open ? { id: open.id, panel: open.panel } : null,
    paused: isPaused(),
    announcement,
    hotspots: [...byId.values()].map(({ id, label }) => ({ id, label })),
  });
  const changed = () => {
    const now = state();
    onChange(now);
    for (const listener of listeners) listener(now);
  };

  function need(id) {
    const hotspot = byId.get(id);
    if (!hotspot) throw new Error(`The scene has no hotspot called "${id}"`);
    return hotspot;
  }

  return {
    get state() { return state(); },

    /** The view listens here: called with the state after every change. Returns a function that stops it. */
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },

    /** A visitor pressed a hotspot: the same click path as a 3D click, then the drawer if it opens on click. */
    activateHotspot(id, press) {
      const hotspot = need(id);
      clickEntity(id, press);
      if (hotspot.panel && hotspot.panel.openOnClick !== false) this.openPanel(id);
      else changed();
    },

    /** Opens the drawer of a hotspot. An override changes what it shows, checked like components.panel. */
    openPanel(id, override) {
      const hotspot = need(id);
      const base = hotspot.panel ?? {};
      const merged = override === undefined ? base : { ...base, ...validate(override) };
      if (hotspot.panel === null && merged.title === undefined && merged.text === undefined && merged.items === undefined) {
        throw new Error(`"${hotspot.label}" has no side panel: give openPanel a title, text or items`);
      }
      if (open?.id !== id) closeQuietly();
      open = { id, panel: merged };
      if (merged.pause === true && !isPaused()) {
        pauseGame(true);
        pausedByPanel = true;
      }
      announcement = `Opened ${hotspot.label} panel`;
      onAnnounce(announcement);
      changed();
    },

    closePanel() {
      if (!open) return;
      closeQuietly();
      changed();
    },

    /** The Pause / Resume button. A pause the panel made ends with the panel's close. */
    togglePause() {
      pausedByPanel = false;
      pauseGame(!isPaused());
      changed();
    },

    /** A short message for screen readers, such as "Lights on.". */
    announce(text) {
      announcement = String(text).slice(0, 200);
      onAnnounce(announcement);
      changed();
    },

    /** First-person walking reached a hotspot: open its drawer, as a click would. */
    onArrival(id) {
      const hotspot = need(id);
      if (hotspot.panel && hotspot.panel.openOnClick !== false) this.openPanel(id);
    },
  };

  function closeQuietly() {
    if (pausedByPanel && isPaused()) pauseGame(false);
    pausedByPanel = false;
    open = null;
  }
}
