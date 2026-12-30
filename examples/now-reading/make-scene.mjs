// Writes now-reading.json from now-reading.script.js, so the scene and its script never drift apart.
// Run from the mini-engine folder:  node examples/now-reading/make-scene.mjs

import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Scene, createEmptyScene, serializeScene, validateScene } from '../../core/index.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const source = readFileSync(join(HERE, 'now-reading.script.js'), 'utf8').trimEnd();

const data = createEmptyScene({ name: 'Now reading' });
data.settings.sky = { color: '#14161f' };
data.settings.ambient = { color: '#ffffff', intensity: 0.8 };
data.settings.camera = { position: [0, 1.4, 3.6], target: [0, 1.4, 0], fov: 50 };
data.entities = [
  {
    id: 'sun', name: 'Sun', transform: { position: [3, 6, 5] },
    components: { light: { type: 'directional', intensity: 1.2 } },
  },
  {
    id: 'board', name: 'Now reading board', transform: { position: [0, 1.4, 0], scale: [2.56, 1.28, 0.08] },
    components: {
      mesh: { primitive: 'cube' },
      material: { color: '#262a3d' },
      screen: { show: 'drawing', size: [512, 256], face: 'front' },
      script: { src: 'now-reading' },
    },
  },
];
data.scripts = {
  'now-reading': {
    name: 'Now reading',
    source,
    settings: {
      username: {
        type: 'text',
        default: 'your-anilist-name',
        label: 'AniList username',
      },
    },
  },
};

const result = validateScene(data);
if (!result.ok) throw new Error(`The scene is not valid: ${JSON.stringify(result.errors)}`);
const scene = new Scene(data);
writeFileSync(join(HERE, 'now-reading.json'), `${serializeScene(scene)}\n`);
console.log(`Wrote now-reading.json (${source.length} characters of script)`);
