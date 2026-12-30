// Commands for the ray-traced sound controls (docs/design/ray-sound.md, section 9): the scene's bass
// switch, a surface's sound (absorb, acoustic preset), and the sound lines the preview overlay draws.
// Pure: the panels send the results. Nothing here touches the DOM or the audio engine.

import { buildRayModel, directPath, openingPaths } from '../../core/audio-rays.js';
import { ACOUSTIC_SURFACES } from '../../core/schema.js';

/** The bass-to-mono stage's settings when none are saved (core/schema.js allows these two fields). */
export const BASS_MONO_DEFAULT = Object.freeze({ enabled: true, crossover: 100 });
export const BASS_MONO_RANGE = Object.freeze({ min: 90, max: 120 });

/** The whole bass-to-mono setting with `patch` in it, the crossover kept inside its range. */
export function bassMonoValue(current, patch) {
  const next = { ...BASS_MONO_DEFAULT, ...(current ?? {}), ...patch };
  const crossover = Math.min(BASS_MONO_RANGE.max, Math.max(BASS_MONO_RANGE.min, Number(next.crossover) || BASS_MONO_DEFAULT.crossover));
  return { enabled: Boolean(next.enabled), crossover };
}

/** The sound of a surface, with `patch` applied. A null or undefined value takes the key out, so the PBR values count again. */
export function materialSoundCommand(scene, id, patch) {
  const material = { ...scene.get(id).components.material };
  for (const [key, value] of Object.entries(patch)) {
    if (value === null || value === undefined) delete material[key];
    else material[key] = key === 'absorb' ? Math.min(1, Math.max(0, Number(value))) : value;
  }
  return { type: 'entity.set', id, path: 'components.material', value: material };
}

const ACOUSTIC_NAMES = Object.freeze({
  stone: 'Stone or concrete', brick: 'Brick', wood: 'Wood', drywall: 'Drywall', glass: 'Glass', cloth: 'Cloth or carpet',
});

/** The choices of the acoustic surface menu: the empty choice first, then each named surface. */
export const ACOUSTIC_CHOICES = Object.freeze([
  ['', 'From material (default)'],
  ...ACOUSTIC_SURFACES.map((name) => [name, ACOUSTIC_NAMES[name] ?? name]),
]);

/**
 * The lines the preview draws for one sound: the direct path (clear or blocked) and each way round through a
 * wall opening, with the opening's point. Positions are [x, y, z] in metres, as the scene stores them.
 * @returns {{lines: Array<{from: number[], to: number[], colour: 'clear'|'blocked'|'round'}>, doorways: number[][]}}
 */
export function soundRayLines(sceneData, source, listener) {
  const model = buildRayModel(sceneData);
  const direct = directPath(model, source, listener);
  const lines = [{ from: source, to: listener, colour: direct.clear ? 'clear' : 'blocked' }];
  const doorways = openingPaths(model, source, listener).map((path) => path.point);
  for (const point of doorways) lines.push({ from: source, to: point, colour: 'round' }, { from: point, to: listener, colour: 'round' });
  return { lines, doorways };
}
