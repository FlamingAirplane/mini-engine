// Pure commands for the sound of an object: the whole audio component,
// and one effect of it (filter, echo, reverb). The inspector sends them.

import { AUDIO_EFFECT_DEFAULTS } from '../../core/index.js';

/** The whole sound component with `patch` in it, as the CLI's "audio" command writes it. */
export function soundCommand(scene, id, patch) {
  return { type: 'entity.set', id, path: 'components.audio', value: { ...scene.get(id).components.audio, ...patch } };
}

/** Turns an effect on or changes it; null takes it out. An empty effects list is removed. */
export function effectCommand(scene, id, name, patch) {
  const effects = { ...scene.get(id).components.audio.effects };
  if (patch) effects[name] = { ...AUDIO_EFFECT_DEFAULTS[name], ...effects[name], ...patch };
  else delete effects[name];
  const command = soundCommand(scene, id, { effects });
  if (!Object.keys(effects).length) delete command.value.effects;
  return command;
}
