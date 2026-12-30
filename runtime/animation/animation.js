// Animation system: plays skinned, morph-target and node clips on model clones.
//
//   const animation = createAnimationSystem();
//   animation.add(id, object, clips, entity.components.animator);  // starts autoplay
//   animation.play(id, 'Walk', { fade: 0.3, loop: 'repeat', speed: 1 });
//   animation.update(dt);                                          // once per frame
//
// Each instance has its own mixer, so clones of one model animate independently while
// they share the clip data. Removing an instance puts its model back in the rest pose.

import * as THREE from '../../vendor/three/three.module.js';

const LOOPS = {
  repeat: [THREE.LoopRepeat, Infinity],
  once: [THREE.LoopOnce, 1],
  pingpong: [THREE.LoopPingPong, Infinity],
};

const validLoop = (value, fallback) => (Object.hasOwn(LOOPS, value) ? value : fallback);
const validSpeed = (value, fallback) => (Number.isFinite(value) && value >= 0 ? value : fallback);
const positive = (value) => (Number.isFinite(value) && value > 0 ? value : 0);

export function createAnimationSystem() {
  const instances = new Map();
  const list = []; // same instances, so update() needs no iterator
  const listeners = new Set();
  // Finished clips are announced after the update loop, so a listener may call play or remove.
  const finishedIds = [];
  const finishedClips = [];
  let updating = false;

  function add(id, object, clips = [], animatorSpec = null) {
    remove(id);
    if (!object) return false;
    const instance = {
      id,
      object,
      mixer: new THREE.AnimationMixer(object),
      clips: new Map(),
      defaultClip: animatorSpec?.defaultClip ?? null,
      loop: validLoop(animatorSpec?.loop, 'repeat'),
      speed: validSpeed(animatorSpec?.speed, 1),
      current: null, // action
      currentLoop: 'repeat',
      currentSpeed: 1, // kept here: three.js reports 0 for a paused or finished action
      paused: false,
      finished: false,
      fading: [], // actions on their way out
      skins: [],
      onMixerFinished: null,
    };
    for (const clip of clips ?? []) if (!instance.clips.has(clip.name)) instance.clips.set(clip.name, clip);

    instance.onMixerFinished = (event) => {
      if (event.action !== instance.current) return;
      instance.finished = true;
      finishedIds.push(instance.id);
      finishedClips.push(event.action.getClip().name);
      if (!updating) announce();
    };
    instance.mixer.addEventListener('finished', instance.onMixerFinished);

    if (instance.clips.size > 0) widenSkinBounds(instance);
    instances.set(id, instance);
    list.push(instance);

    if (animatorSpec && animatorSpec.autoplay !== false && instance.defaultClip !== null) {
      play(id, instance.defaultClip);
    }
    return true;
  }

  // three.js culls a skinned mesh with the sphere of the first pose it saw. Give it room
  // to move, so a swinging limb does not make the whole character vanish.
  function widenSkinBounds(instance) {
    let updated = false;
    instance.object.traverse((child) => {
      if (!child.isSkinnedMesh) return;
      if (!updated) {
        instance.object.updateMatrixWorld(true);
        updated = true;
      }
      const previous = child.boundingSphere;
      child.computeBoundingSphere();
      child.boundingSphere.radius *= 1.6;
      instance.skins.push({ mesh: child, previous });
    });
  }

  function remove(id) {
    const instance = instances.get(id);
    if (!instance) return false;
    instance.mixer.removeEventListener('finished', instance.onMixerFinished);
    instance.mixer.stopAllAction(); // restores every animated property
    instance.mixer.uncacheRoot(instance.object);
    for (const { mesh, previous } of instance.skins) mesh.boundingSphere = previous;
    instances.delete(id);
    list.splice(list.indexOf(instance), 1);
    return true;
  }

  function actionFor(instance, name) {
    const clip = instance.clips.get(name);
    return clip ? instance.mixer.clipAction(clip) : null;
  }

  function stopAction(instance, action) {
    action.stop();
    const index = instance.fading.indexOf(action);
    if (index >= 0) instance.fading.splice(index, 1);
  }

  function fadeAway(instance, action, fade) {
    if (fade > 0) {
      action.fadeOut(fade);
      if (!instance.fading.includes(action)) instance.fading.push(action);
    } else {
      stopAction(instance, action);
    }
  }

  /**
   * Plays a clip. With no name: the current clip, else the default, else the first.
   * Asking for the clip that is already running only updates loop and speed, so a
   * script may call this every frame.
   */
  function play(id, clipName, options = {}) {
    const instance = instances.get(id);
    if (!instance) return false;
    const name = clipName
      ?? instance.current?.getClip().name
      ?? instance.defaultClip
      ?? instance.clips.keys().next().value;
    const action = actionFor(instance, name);
    if (!action) return false;

    const sameClip = instance.current === action;
    const loop = validLoop(options.loop, sameClip ? instance.currentLoop : instance.loop);
    const speed = validSpeed(options.speed, sameClip ? instance.currentSpeed : instance.speed);
    const fade = positive(options.fade);
    const [mode, repetitions] = LOOPS[loop];

    if (sameClip && !instance.finished) {
      if (loop !== instance.currentLoop) action.setLoop(mode, repetitions);
      action.clampWhenFinished = loop === 'once';
      action.setEffectiveTimeScale(speed);
      action.paused = false;
      instance.currentSpeed = speed;
      instance.currentLoop = loop;
      instance.paused = false;
      return true;
    }

    const previous = sameClip ? null : instance.current;
    stopAction(instance, action); // it may still be fading out from earlier
    action.setLoop(mode, repetitions);
    action.clampWhenFinished = loop === 'once';
    action.reset();
    action.setEffectiveTimeScale(speed);
    action.setEffectiveWeight(1);
    action.play();
    if (previous) {
      // Fades run on mixer time, which is real seconds whatever the clip speed.
      if (fade > 0) action.fadeIn(fade);
      fadeAway(instance, previous, fade);
    } else if (fade > 0 && !sameClip) {
      action.fadeIn(fade);
    }
    instance.current = action;
    instance.currentSpeed = speed;
    instance.currentLoop = loop;
    instance.paused = false;
    instance.finished = false;
    instance.mixer.update(0); // show the new pose at once
    return true;
  }

  function stop(id, { fade } = {}) {
    const instance = instances.get(id);
    if (!instance) return false;
    const seconds = positive(fade);
    if (seconds > 0 && instance.current && !instance.paused) {
      // A held "once" pose fades out like any other.
      instance.current.paused = false;
      fadeAway(instance, instance.current, seconds);
    } else {
      instance.mixer.stopAllAction();
      instance.fading.length = 0;
    }
    instance.current = null;
    instance.paused = false;
    instance.finished = false;
    return true;
  }

  function pause(id, paused = true) {
    const instance = instances.get(id);
    if (!instance) return false;
    instance.paused = paused === true;
    return true;
  }

  /** Jumps to a time in the current clip. Repeat and ping-pong wrap; once stops at the end. */
  function seek(id, seconds) {
    const instance = instances.get(id);
    const action = instance?.current;
    if (!action || !Number.isFinite(seconds)) return false;
    // A crossfade in progress would blur the requested pose, so end it.
    while (instance.fading.length > 0) stopAction(instance, instance.fading[0]);
    const duration = action.getClip().duration;
    action.stopFading();
    action.setEffectiveWeight(1);
    action.enabled = true;
    action.paused = false;
    action.play();
    let time = Math.max(0, seconds);
    if (duration <= 0) time = 0;
    else if (instance.currentLoop === 'once') time = Math.min(time, duration);
    else if (instance.currentLoop === 'repeat') time = time > duration ? time % duration : time;
    else {
      const phase = time % (duration * 2);
      time = phase > duration ? duration * 2 - phase : phase;
      action._loopCount = -1; // ping-pong direction comes from the loop count: start forward
    }
    action.time = time;
    action.setEffectiveTimeScale(instance.currentSpeed);
    instance.finished = false;
    instance.mixer.update(0);
    return true;
  }

  function isPlaying(id, clipName) {
    const instance = instances.get(id);
    if (!instance?.current || instance.finished) return false;
    return clipName === undefined || clipName === null || instance.current.getClip().name === clipName;
  }

  // On the way back of a ping-pong, three.js keeps counting up in action.time.
  function poseTime(instance, action) {
    const backwards = instance.currentLoop === 'pingpong' && action._loopCount >= 0 && (action._loopCount & 1) === 1;
    return backwards ? action.getClip().duration - action.time : action.time;
  }

  /** Seconds into the current clip (0 when nothing plays). Allocates nothing. */
  function time(id) {
    const instance = instances.get(id);
    return instance?.current ? poseTime(instance, instance.current) : 0;
  }

  /** What the instance is doing, for editor controls. Not meant for per-frame script use. */
  function state(id) {
    const instance = instances.get(id);
    if (!instance) return null;
    const action = instance.current;
    return {
      clip: action ? action.getClip().name : null,
      time: action ? poseTime(instance, action) : 0,
      duration: action ? action.getClip().duration : 0,
      paused: instance.paused,
      finished: instance.finished,
      loop: action ? instance.currentLoop : instance.loop,
      speed: action ? instance.currentSpeed : instance.speed,
    };
  }

  function clips(id) {
    const instance = instances.get(id);
    if (!instance) return [];
    return Array.from(instance.clips.values(), (clip) => ({
      name: clip.name,
      duration: clip.duration,
      tracks: clip.userData?.tracks ?? clip.tracks.length,
    }));
  }

  function announce() {
    for (let i = 0; i < finishedIds.length; i++) {
      for (const fn of listeners) {
        try {
          fn(finishedIds[i], finishedClips[i]);
        } catch (error) {
          console.error(error);
        }
      }
    }
    finishedIds.length = 0;
    finishedClips.length = 0;
  }

  function update(dt) {
    if (!(dt > 0)) return;
    updating = true;
    for (let i = 0; i < list.length; i++) {
      const instance = list[i];
      if (instance.paused) continue;
      const { current, fading } = instance;
      if (current === null && fading.length === 0) continue;
      instance.mixer.update(dt);
      for (let j = fading.length - 1; j >= 0; j--) {
        const action = fading[j];
        // three.js turns an action off once its fade-out reaches zero weight.
        if (!action.enabled || action.getEffectiveWeight() <= 0) {
          action.stop();
          fading.splice(j, 1);
        }
      }
    }
    updating = false;
    if (finishedIds.length > 0) announce();
  }

  return {
    add,
    remove,
    play,
    stop,
    pause,
    seek,
    isPlaying,
    state,
    time,
    clips,
    update,
    has: (id) => instances.has(id),
    onFinished(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    dispose() {
      while (list.length > 0) remove(list[list.length - 1].id);
      listeners.clear();
      finishedIds.length = 0;
      finishedClips.length = 0;
    },
  };
}
