// Gets the side panel view, for the editor and the engine. In a file of its own because an exported page has the
// view inside: tools/build-runtime.mjs leaves this out, and the page's mini-engine.ui.js (only for scenes that need
// it) sets globalThis.__miniEngineUi before the runtime runs. Without it a page has no drawers.

import * as view from './panel.js';

/** @type {{createPanelView: Function} | null} */
export const panelView = view;
