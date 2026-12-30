// Keeps the text of visual scripts equal to their blocks (docs/design/visual-scripting.md, sections 1 and 5).
// Pure. The editor calls syncGraphs when it opens a scene; the CLI before it plays, tests, checks or exports one.

import { TYPES } from './blocks.js';
import { CLASS_NAME, buildGraph } from './build.js';
import { GraphError } from './check.js';
import { placeBlocks } from './layout.js';

/** The text of a script whose blocks cannot be built. It does nothing. */
export const NOT_BUILT = `class ${CLASS_NAME} extends Script {\n  // The blocks of this script have a mistake, so it does nothing.\n}`;

/**
 * The command that stores a visual script: checks the blocks, places those without `at`, and builds the text.
 * @param {string} src the script's id
 * @param {object} graph
 * @param {string} [name] the script's name; without it an existing script keeps its own
 * @param {{ id?: string, add?: boolean }} [attach] with the `id` of an object, the script is also put on it
 *   (script.attach, which makes the script when it is new); without, the script must exist (script.update)
 * @returns {object} a command for history.execute()
 * @throws {GraphError} when the graph cannot be built
 */
export function graphCommand(src, graph, name, attach = {}) {
  const { source } = buildGraph(graph);
  const command = { type: attach.id === undefined ? 'script.update' : 'script.attach', src, source, graph: placeBlocks(graph) };
  if (name !== undefined) command.name = name;
  return { ...command, ...attach };
}

/** Variables of the whole game that two scripts use with different types. */
function clashes(scripts) {
  const first = new Map(); // variable name -> { src, type }
  const warnings = [];
  for (const [src, { graph, name }] of scripts) {
    for (const variable of graph.variables ?? []) {
      if (!variable.shared) continue;
      const other = first.get(variable.name);
      if (!other) first.set(variable.name, { name, type: variable.type });
      else if (other.type !== variable.type) {
        warnings.push({ src, name, message: `The variable '${variable.name}' of the whole game is ${TYPES[variable.type].words} in '${name}', but ${TYPES[other.type].words} in '${other.name}'. Give one of them another name.` });
      }
    }
  }
  return warnings;
}

/**
 * Builds every visual script of a scene again. The blocks are the truth: a text that differs is replaced.
 * @param {object} sceneData as in the file; it does not change
 * @returns {{ sceneData: object, rebuilt: object[], broken: object[], warnings: object[] }}
 *   `sceneData` is the same object when nothing had to change. `rebuilt` has { src, name, source } for each
 *   text that was replaced, and `broken` also { problems } for blocks that cannot be built: such a script does
 *   nothing until it is repaired. `source` is the text from the file, for "Keep the code instead".
 *   `warnings` has { src, name, message }.
 */
export function syncGraphs(sceneData) {
  const scripts = { ...sceneData.scripts };
  const rebuilt = [];
  const broken = [];
  const sound = [];
  for (const [src, script] of Object.entries(scripts)) {
    if (!script || script.graph === undefined) continue;
    const { name = src, source, graph } = script;
    let built;
    try {
      built = buildGraph(graph).source;
      sound.push([src, { graph, name }]);
    } catch (error) {
      if (!(error instanceof GraphError)) throw error;
      built = NOT_BUILT;
      broken.push({ src, name, source, problems: error.problems });
    }
    if (built === source) continue;
    if (built !== NOT_BUILT) rebuilt.push({ src, name, source });
    scripts[src] = { ...script, source: built };
  }
  const changed = Object.entries(scripts).some(([src, script]) => script !== sceneData.scripts[src]);
  return { sceneData: changed ? { ...sceneData, scripts } : sceneData, rebuilt, broken, warnings: clashes(sound) };
}
