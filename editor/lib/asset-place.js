// Putting a drawer item into the scene: one pure function returns the core commands.
// Run them together (one history.execute call) and the whole placement is one undo step.
import { scriptRefs } from '../../core/index.js';
import { tidy } from './dom.js';

const ENV_KEYS = ['uri', 'light', 'sky', 'ground', 'strength', 'credit'];
const KIND_FIELD = { models: 'models', textures: 'textures', references: 'references', audio: 'audio', videos: 'videos', environments: 'environments' };

/** The file is added to the scene first, unless the scene has it already (then it is used again). */
function bring(scene, kind, asset) {
  if (Object.hasOwn(scene.assets[kind] ?? {}, asset.id)) return [];
  if (kind === 'environments') {
    const values = Object.fromEntries(ENV_KEYS.filter((key) => asset[key] !== undefined).map((key) => [key, asset[key]]));
    return [{ type: 'asset.add', kind, id: asset.id, ...values }];
  }
  return [{ type: 'asset.add', kind, id: asset.id, uri: asset.uri, name: asset.name || asset.id }];
}

/** The scene's own entry for a payload, or the library's. Nothing else counts. */
function lookup(scene, { source, kind, id }, library) {
  if (source === 'scene') {
    if (kind === 'scripts') return scene.scripts?.[id] ? { id, name: scene.scripts[id].name, source: undefined, inScene: true } : null;
    if (!KIND_FIELD[kind]) return null;
    const asset = scene.assets[kind]?.[id];
    return asset ? { id, ...asset, inScene: true } : null;
  }
  if (source === 'library') {
    const entry = (library[kind] ?? []).find((item) => item.id === id);
    return entry ? { ...entry, inScene: Boolean(kind !== 'scripts' ? scene.assets[kind]?.[id] : scene.scripts?.[id]) } : null;
  }
  return null;
}

/**
 * What a drop does. `payload` is `{ source: 'scene' | 'library', kind, id }`, looked up here so a forged
 * or stale one does nothing. `targetId` is the object under the pointer, `point` the world point.
 * `library` is `{ materials, environments, scripts }`, each entry `{ id, name?, ...values }`.
 * Returns `{ commands, message }`: no commands means nothing changes and `message` says why.
 */
export function placeCommands(scene, payload, { targetId, point = [0, 0, 0], library = {}, ratio = 1 } = {}) {
  const item = payload && typeof payload === 'object' ? lookup(scene, payload, library) : null;
  if (!item) return { commands: [], message: 'That file is no longer here.' };
  const target = targetId ? scene.get(targetId) : null;
  if (targetId && !target) return { commands: [], message: 'That object is gone.' };
  const { kind } = payload;
  const nameOf = (wanted) => scene.entities.some((e) => e.name === wanted) ? `${wanted} 2` : wanted;

  if (kind === 'references') return { commands: [], message: 'Reference pictures are for viewing only.' };

  if (kind === 'models') {
    const id = scene.nextId();
    const name = nameOf(item.name || item.id);
    const commands = [...bring(scene, 'models', item), {
      type: 'entity.add', kind: 'glb', id, src: item.uri, asset: item.id, assetName: item.name || item.id, name,
      pos: [...point], scale: [1, 1, 1],
    }];
    return { commands, message: `Added ${name}.` };
  }

  if (kind === 'textures') {
    if (target?.components.mesh) {
      const screen = target.components.screen;
      if (screen && screen.show && screen.show !== 'off') {
        const value = { ...screen, show: 'picture', asset: item.id };
        delete value.effects;
        return { commands: [...bring(scene, 'textures', item), { type: 'entity.set', id: target.id, path: 'components.screen', value }], message: `${target.name} now shows ${item.name || item.id}.` };
      }
      const material = { ...(target.components.material ?? {}), color: '#ffffff', texture: item.id };
      return { commands: [...bring(scene, 'textures', item), { type: 'entity.set', id: target.id, path: 'components.material', value: material }], message: `Put ${item.name || item.id} on ${target.name}.` };
    }
    const id = scene.nextId();
    const width = ratio >= 1 ? 1.6 : tidy(1.6 * ratio);
    const height = tidy(width / ratio);
    const commands = [...bring(scene, 'textures', item), {
      type: 'entity.add', kind: 'plane', id, name: nameOf(item.name || item.id), pos: [point[0], tidy(height / 2 + 0.6), point[2]], rot: [90, 0, 0], scale: [width, 1, height],
    }, { type: 'entity.set', id, path: 'components.material', value: { color: '#ffffff', texture: item.id, roughness: 0.9 } }];
    return { commands, message: `Added ${item.name || item.id} as a picture.` };
  }

  if (kind === 'audio') {
    if (target) {
      return { commands: [...bring(scene, 'audio', item), { type: 'entity.set', id: target.id, path: 'components.audio', value: { ...(target.components.audio ?? {}), sound: item.id } }], message: `${target.name} now has the sound ${item.name || item.id}.` };
    }
    const id = scene.nextId();
    const name = nameOf(item.name || item.id);
    return {
      commands: [...bring(scene, 'audio', item), { type: 'entity.add', kind: 'empty', id, name, pos: [...point] }, { type: 'entity.set', id, path: 'components.audio', value: { sound: item.id } }],
      message: `Added the sound ${item.name || item.id} to ${name}.`,
    };
  }

  if (kind === 'videos') {
    if (target?.components.mesh) {
      const value = { ...(target.components.screen ?? {}), show: 'video', asset: item.id };
      delete value.effects;
      return { commands: [...bring(scene, 'videos', item), { type: 'entity.set', id: target.id, path: 'components.screen', value }], message: `${target.name} now shows ${item.name || item.id}.` };
    }
    const id = scene.nextId();
    const width = ratio >= 1 ? 1.6 : tidy(1.6 * ratio);
    const height = tidy(width / ratio);
    const commands = [...bring(scene, 'videos', item), {
      type: 'entity.add', kind: 'cube', id, name: nameOf(item.name || item.id), color: '#15161a', pos: [point[0], tidy(height / 2 + 0.6), point[2]], scale: [width, height, 0.06],
    }, { type: 'entity.set', id, path: 'components.screen', value: { show: 'video', asset: item.id } }];
    return { commands, message: `Added a screen showing ${item.name || item.id}.` };
  }

  if (kind === 'environments') {
    const current = scene.settings.environment ?? {};
    const value = { ...current, asset: item.id, show: true, light: current.light || 1 };
    if (JSON.stringify(value) === JSON.stringify(current)) return { commands: [], message: 'These surroundings are the sky already.' };
    return {
      commands: [...bring(scene, 'environments', item), { type: 'scene.set', path: 'settings.environment', value }],
      message: `${item.name || item.id} is now the sky.`,
    };
  }

  if (kind === 'materials') {
    if (!target?.components.mesh) return { commands: [], message: 'Drop a material on an object.' };
    const value = { ...(target.components.material ?? {}), ...item.values };
    return { commands: [{ type: 'entity.set', id: target.id, path: 'components.material', value }], message: `Put ${item.name || item.id} on ${target.name}.` };
  }

  if (kind === 'scripts') {
    if (!target) return { commands: [], message: 'Drop a script on an object.' };
    if (scriptRefs(target).some((ref) => ref.src === item.id)) return { commands: [], message: `${target.name} has ${item.name || item.id} already.` };
    // A library script brings its text along; a script already in the scene is only attached.
    const attach = { type: 'script.attach', id: target.id, src: item.id, add: true };
    if (!item.inScene) Object.assign(attach, { source: item.source ?? '', name: item.name || item.id });
    return { commands: [attach], message: `Attached ${item.name || item.id} to ${target.name}.` };
  }

  return { commands: [], message: 'That kind of file cannot be placed.' };
}
