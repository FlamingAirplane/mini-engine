// Wires a story runner, dialogue HUD, tag hooks, and entity components.story into a Play session.
// Bundled inside mini-engine.story.js so scenes without stories carry 0 B of this code.

import { createStoryRunner } from './story-runner.js';
import { createStoryHud } from './story-hud.js';

/**
 * Load compiled Ink JSON for a scene's `story` config.
 */
export async function loadStoryAsset(s, loader, make, warn) {
  const customLoad = make?.loadStory;
  const scene = s.scene;
  const storyCfg = scene.story ?? s.original?.story;
  if (storyCfg && !scene.story) scene.story = storyCfg;
  if (s.original?.assets?.stories && !scene.assets?.stories) (scene.assets ??= {}).stories = s.original.assets.stories;
  if (!storyCfg?.asset) return null;
  const asset = scene.assets?.stories?.[storyCfg.asset];
  if (!asset?.uri) {
    warn(`Story asset "${storyCfg.asset}" is missing from assets.stories`);
    return null;
  }
  if (asset.format === 'ink') {
    warn(`Story asset "${storyCfg.asset}" is raw .ink; compiled Ink JSON (ink-json) is required at runtime`);
    return null;
  }
  try {
    s.storyJson = customLoad ? await customLoad(asset.uri, asset) : await (await globalThis.fetch(loader.resolveUri(asset.uri))).json();
    return s.storyJson;
  } catch (error) {
    warn(`Story "${asset.name ?? storyCfg.asset}" could not be loaded: ${error?.message ?? error}`);
    return null;
  }
}

/**
 * Initialize story runner + HUD + component triggers for a running Play session.
 * @param {object} options
 */
// The length of an audio file in seconds, from its decoded data; null when it cannot be decoded.
async function decodeSeconds(url) {
  const Offline = globalThis.OfflineAudioContext ?? globalThis.webkitOfflineAudioContext;
  if (!Offline || !globalThis.fetch) return null;
  try {
    const bytes = await (await globalThis.fetch(url)).arrayBuffer();
    return (await new Offline(1, 1, 44100).decodeAudioData(bytes)).duration;
  } catch {
    return null;
  }
}

// Pause hooks for the story. A story pause (a conversation) holds the game but keeps the voices playing:
// the player's hold mutes the game's own sound and leaves the story's voice lines audible. The voice queue
// waits while the player pauses, while a scene switch is pending, and until the first tap unlocks sound
// (a line asked for before that would be dropped, not played later).
export function storyPauseHooks(s, hold) {
  let storyPaused = false; // this story's own hold; the player's pause is not counted here
  return {
    pauseGame: (value) => {
      if (Boolean(value) === storyPaused) return;
      storyPaused = Boolean(value);
      hold(storyPaused);
    },
    isPaused: () => storyPaused,
    clipsHeld: () => Boolean(s.playerPaused || s.nextScene || s.storyDetached || (s.audio && !s.soundOn && !s.soundFailed)),
  };
}

// The story's view of the scene it is in. A story that goes on into the next scene keeps its runner,
// dialogue card and voice queue; only what they reach for (world, audio, scene, loader) moves to the new session.
function sessionView(live) {
  return {
    get playerPaused() { return live.s.playerPaused; },
    get nextScene() { return live.s.nextScene; },
    get audio() { return live.s.audio; },
    get soundOn() { return live.s.soundOn; },
    get soundFailed() { return live.s.soundFailed; },
    // Between the old scene closing and the new one adopting the story: the old audio is gone, so nothing plays.
    get storyDetached() { return live.detached === true; },
  };
}

const VOICE_STAND_IN = '__story-voice';

export function initStorySession(s, loader, root, requestScene, hold, warn, carried = null) {
  if (carried) return carried.continueIn(s, loader, requestScene, hold);
  if (!s.storyJson) return null;
  const live = { s, loader, requestScene, hold, resumed: false, detached: false };
  let gone = false; // disposed once, whichever path ends the story first
  const config = s.scene.story;
  let playing = null;
  const standIns = new WeakSet(); // audio systems that already have the voice stand-in
  const pauseHooks = storyPauseHooks(sessionView(live), (value) => live.hold(value));
  const clipLengths = new Map();
  const storyEntityIds = () => new Set(live.s.scene.entities.filter((e) => e.components?.story).map((e) => e.id));

  const storyRunner = createStoryRunner({
    compiledJson: s.storyJson,
    config,
    onWarn: warn,
    hooks: {
      setMood: (id) => {
        try {
          live.s.world.setMood(id);
        } catch (error) {
          warn(error?.message ?? String(error));
        }
      },
      // Returns false when the clip did not start, so the queue moves on at once.
      // target: the entity of the speaker whose line queued the sound; the speaker now shown when it is not given.
      playSound: (id, target = null) => {
        const cur = live.s;
        if (!Object.hasOwn(cur.scene.assets?.audio ?? {}, id)) {
          warn(`The voice clip "${id}" is not in the project's scenes, so its line plays in silence. Add the file to the scene, or to the scene the story starts in.`);
          return false;
        }
        if (!cur.audio) return false;
        // The speaker's object may be in the scene the story left: the voice then comes from an object of this scene.
        const inScene = (entityId) => (entityId && cur.scene.entities.some((entity) => entity.id === entityId) ? entityId : null);
        let targetId = inScene(target) ?? inScene(storyRunner.speaker?.entityId) ?? cur.scene.entities[0]?.id;
        if (!targetId) {
          // A scene with audio but no objects: the voice comes from a silent stand-in placed at the camera.
          if (!cur.audio.addEntity) return false;
          if (!standIns.has(cur.audio)) {
            cur.audio.addEntity({ id: VOICE_STAND_IN, components: {} }, cur.scene.settings?.camera?.position ?? [0, 0, 0]);
            standIns.add(cur.audio);
          }
          targetId = VOICE_STAND_IN;
        }
        playing = { audio: cur.audio, targetId, id };
        return cur.audio.play(targetId, { sound: id, story: true }) !== false;
      },
      stopSound: () => {
        if (playing) playing.audio.stop(playing.targetId, { sound: playing.id });
        playing = null;
      },
      clipSeconds: (id) => {
        const uri = live.s.scene.assets?.audio?.[id]?.uri;
        if (!uri) return null;
        if (!clipLengths.has(uri)) clipLengths.set(uri, decodeSeconds(live.loader.resolveUri(uri)));
        return clipLengths.get(uri);
      },
      loadScene: (id) => live.requestScene(live.s, id),
      setCamera: (target) => {
        const { gameCamera, world } = live.s;
        const parts = String(target).split(',').map((n) => Number(n.trim()));
        if (parts.length === 3 && parts.every(Number.isFinite)) {
          gameCamera.lookAt(parts[0], parts[1], parts[2]);
        } else {
          const ent = world.find(String(target));
          if (ent) gameCamera.lookAt(ent);
        }
      },
      ...pauseHooks,
    },
  });

  const hud = root?.ownerDocument?.createElement
    ? createStoryHud({
      root,
      runner: storyRunner,
      resolvePortrait: (assetId) => {
        const uri = live.s.scene.assets?.textures?.[assetId]?.uri;
        return uri ? live.loader.resolveUri(uri) : null;
      },
    })
    : null;

  function findStoryEntity(record) {
    const ids = storyEntityIds();
    for (let r = record; r; r = r.parent) {
      if (ids.has(r.id)) return r;
    }
    return null;
  }

  function trigger(entityId, mode) {
    const comp = live.s.world.records.get(entityId)?.data?.components?.story;
    if (!comp) return false;
    if (mode === 'click' && comp.onClick === false) return false;
    if (mode === 'arrive' && comp.onArrive === false) return false;
    return storyRunner.triggerComponent(entityId, comp);
  }

  function handleClick(record, press) {
    const storyEntity = findStoryEntity(record);
    if (!storyEntity || storyEntity.data?.components?.story?.onClick === false) return false;
    const cur = live.s;
    const walk = cur.walk;
    if (walk && walk.walkTo(press.point, storyEntity.id)) {
      if (walk.walking) cur.pendingArrival = { id: storyEntity.id, record, hit: press, storyOnly: true };
      else { cur.pendingArrival = null; trigger(storyEntity.id, 'click'); cur.runner.click(record, press); }
    } else {
      trigger(storyEntity.id, 'click');
      cur.runner.click(record, press);
    }
    return true;
  }

  return {
    runner: storyRunner,
    hud,
    findStoryEntity,
    click: handleClick,
    trigger,
    // A story that came from the scene before is already going: it does not start again.
    start: () => { if (!live.resumed && config?.autoStart !== false) storyRunner.start(); },
    // The old scene is closing and the story goes on in the next one: its voice queue holds until continueIn.
    detach() { live.detached = true; },
    dispose() {
      if (gone) return;
      gone = true;
      hud?.dispose();
      storyRunner.stop();
    },
    // The story goes on in the next scene: the same runner, card and voice queue, bound to the new session.
    // A conversation that still holds the game holds it there too.
    continueIn(next, nextLoader, nextRequestScene, nextHold) {
      Object.assign(live, { s: next, loader: nextLoader, requestScene: nextRequestScene, hold: nextHold, resumed: true, detached: false });
      if (pauseHooks.isPaused()) live.hold(true);
      return this;
    },
  };
}
