// The Action List for the open scene: reads the scene and the visual-script block table and gives the
// rows. Used by the Actions panel and by the Export action, so both show the same list.

import { buildActionList } from '../../core/action-list.js';
import { BLOCKS } from '../../runtime/scripting/graph/blocks.js';
import { loadActionScanner } from '../../runtime/scripting/action-scan.js';

let scanner = null;

/** The reader for class scripts, loaded once per page. */
export function actionScanner() {
  scanner ??= loadActionScanner();
  return scanner;
}

/** The Action List of this scene data (plain data, as Scene.toJSON() gives it). */
export async function actionListFor(data) {
  return buildActionList(data, { blocks: BLOCKS, scanSource: await actionScanner() });
}
