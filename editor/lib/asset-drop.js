// Dragging a Files tile onto the 3D view or onto the Details panel. The drag carries only where the
// file comes from, its kind and its id. The drop looks it up again (placeCommands in asset-place.js),
// so a forged or stale drag does nothing. Dragging a file from the computer is not handled here.

export const DRAG_TYPE = 'application/x-mini-engine-file';
const SOURCES = new Set(['scene', 'library']);

/** Whether a drag carries one of our Files tiles. */
export function hasDrag(dataTransfer) {
  return [...(dataTransfer?.types ?? [])].includes(DRAG_TYPE);
}

/** Puts the tile's source, kind and id on the drag. Nothing else goes with it. */
export function writeDrag(dataTransfer, { source, kind, id }) {
  dataTransfer.effectAllowed = 'copy';
  dataTransfer.setData(DRAG_TYPE, JSON.stringify({ source, kind, id }));
}

/** The `{ source, kind, id }` on a drop, or null when it is not ours or is malformed. */
export function readDrag(dataTransfer) {
  if (!hasDrag(dataTransfer)) return null;
  const text = dataTransfer.getData(DRAG_TYPE);
  if (typeof text !== 'string' || text.length === 0 || text.length > 400) return null;
  let data;
  try { data = JSON.parse(text); } catch { return null; }
  if (!data || typeof data !== 'object') return null;
  const { source, kind, id } = data;
  if (!SOURCES.has(source) || typeof kind !== 'string' || typeof id !== 'string') return null;
  if (kind.length > 40 || id.length === 0 || id.length > 200) return null;
  return { source, kind, id };
}

/**
 * Wires the drops. `place(args)` runs the asset.place action; `stage.dropSpot(x, y)` says what is
 * under the pointer; `editor` gives the chosen object (a drop on Details uses it).
 */
export function mountDrops({ canvas, inspector, stage, editor, place, setStatus }) {
  let hinted = null;

  const hint = (event) => {
    const spot = stage.dropSpot(event.clientX, event.clientY) ?? {};
    const name = spot.targetId ? editor.scene.get(spot.targetId)?.name : null; // a stage without a 3D view gives none
    const text = name ? `Drop on ${name}` : 'Drop on empty floor';
    if (text !== hinted) { hinted = text; setStatus(text); }
  };

  canvas.addEventListener('dragover', (event) => {
    if (!hasDrag(event.dataTransfer)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'copy';
    hint(event);
  });
  // Leaving the canvas for a child element keeps the hint; leaving it for another panel clears it.
  canvas.addEventListener('dragleave', (event) => {
    if (!canvas.contains(event.relatedTarget) && hinted) { hinted = null; setStatus(''); }
  });
  canvas.addEventListener('drop', (event) => {
    const payload = readDrag(event.dataTransfer);
    if (!payload) return;
    event.preventDefault();
    hinted = null;
    const spot = stage.dropSpot(event.clientX, event.clientY) ?? {};
    place({ ...payload, targetId: spot.targetId, point: spot.point });
  });

  inspector.addEventListener('dragover', (event) => {
    if (!hasDrag(event.dataTransfer)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'copy';
  });
  inspector.addEventListener('drop', (event) => {
    const payload = readDrag(event.dataTransfer);
    if (!payload) return;
    event.preventDefault();
    place({ ...payload, targetId: editor.selectedId ?? null, point: null });
  });
}
