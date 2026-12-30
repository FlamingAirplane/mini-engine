// Fetches a look part as a file, for the editor. In a file of its own because an exported page
// has its parts inside, so tools/build-runtime.mjs leaves this out.

/** @param {'light'|'picture'|'screens'|'youtube'} name */
export const importPart = (name) => import(`./part-${name}.js`);
