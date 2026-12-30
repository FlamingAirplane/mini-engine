// Mini Engine audio: sounds that come from where their object is.
// Plain ES module, no dependencies. It owns the AudioContext (decision D12).
//
// Browsers stay silent until the user taps or clicks, so call unlock() directly
// inside that click handler (the Play button, or the first tap of an exported game).
// Before unlock() nothing is created, loaded or heard.
//
// Order: loader.setScene(scene) (the caller's job), then start(scene), with unlock()
// before or after. Every frame: setListener(...) and setSourcePosition(...).
//
// What play() does when the sound is already playing:
//   one-shot sounds OVERLAP (8 per object, 32 in total; the oldest one is cut off),
//   a looping sound that is already playing keeps playing (no second copy).

import { audioEffects } from './import-effects.js';
import { audioRays } from './import-rays.js';

const MAX_ONE_SHOTS_PER_ENTITY = 8;
// A filter above this is off: a sound with nothing in its way is not filtered (rays.js, OPEN_HZ).
const OPEN_HZ = 20000;
// The filter a script's filter gets when it does not say a frequency (effects.js, FILTER).
const FILTER_HZ = 1000;
const MAX_ONE_SHOTS = 32;
// A sound starts and stops over these few milliseconds instead of jumping (seconds). A new effects chain
// fades in as the old one fades out, over CROSSFADE.
const FADE_IN = 0.02;
const FADE_OUT = 0.02;
const CROSSFADE = 0.03;
// A gain or ray change glides to its new value over this time constant (seconds), so it does not step.
const GLIDE_TAU = 0.012;

// Full volume up to this many metres from the camera, half volume at twice that.
const REF_DISTANCE = 10;

function defaultCreateContext() {
  const Context = globalThis.AudioContext || globalThis.webkitAudioContext;
  if (!Context) throw new Error('this browser has no Web Audio');
  return new Context();
}

function numberIn(value, fallback, min, max) {
  const n = typeof value === 'number' && Number.isFinite(value) ? value : fallback;
  return n < min ? min : n > max ? max : n;
}

// Vectors may be three.js Vector3 objects or [x, y, z] arrays. Nothing is allocated.
const vx = (v) => (v.x !== undefined ? v.x : v[0]);
const vy = (v) => (v.y !== undefined ? v.y : v[1]);
const vz = (v) => (v.z !== undefined ? v.z : v[2]);

// Never let a data: URI (possibly megabytes) reach a message (decision D7).
function shortReason(error) {
  const text = String((error && error.message) || error || 'unknown error');
  return text.replace(/(data|blob):[^\s"')]+/g, '$1:...').slice(0, 160);
}

// World position of an entity from the saved scene (parents applied: scale, then
// Euler XYZ rotation in degrees, then position). Used only until the player sends
// live positions.
function worldPosition(entity, byId) {
  const start = entity.transform?.position ?? [0, 0, 0];
  let x = start[0];
  let y = start[1];
  let z = start[2];
  const seen = new Set([entity.id]);
  let parent = byId.get(entity.parent);
  while (parent && !seen.has(parent.id)) {
    seen.add(parent.id);
    const t = parent.transform ?? {};
    const s = t.scale ?? [1, 1, 1];
    const r = t.rotation ?? [0, 0, 0];
    const p = t.position ?? [0, 0, 0];
    x *= s[0];
    y *= s[1];
    z *= s[2];
    // three.js 'XYZ' order applies Z first, then Y, then X to a point.
    for (let axis = 2; axis >= 0; axis--) {
      const a = (r[axis] * Math.PI) / 180;
      const c = Math.cos(a);
      const n = Math.sin(a);
      if (axis === 2) [x, y] = [x * c - y * n, x * n + y * c];
      else if (axis === 1) [z, x] = [z * c - x * n, z * n + x * c];
      else [y, z] = [y * c - z * n, y * n + z * c];
    }
    x += p[0];
    y += p[1];
    z += p[2];
    parent = byId.get(parent.parent);
  }
  return [x, y, z];
}

// Seconds on the clock the ray tracing reads (tests give their own).
const defaultNow = () => (globalThis.performance?.now?.() ?? Date.now()) / 1000;

// Phones and tablets trace less (design, section 7). A scene can name its own quality.
const pickRayQuality = (sceneData) => {
  const named = sceneData?.settings?.audio?.raysQuality;
  if (named === 'low' || named === 'high') return named;
  return globalThis.matchMedia?.('(pointer: coarse)')?.matches ? 'low' : 'high';
};

export function createAudioSystem({ loader, createContext = defaultCreateContext, onWarning, now = defaultNow } = {}) {
  let context = null;
  let master = null;
  let storyOn = false; // a story hold asked for the game's sound to be muted; kept until the context exists
  let effects = null; // the sound effects part of this context, or null
  let limiter = null; // the master limiter node while it is on
  let limiterWanted = false; // settings.audio.limiter of the running scene
  let bassMono = null; // the bass-mono stage on the master bus while it is on
  let bassWanted = false; // settings.audio.bassMono is not switched off
  let bassCrossover; // settings.audio.bassMono.crossover of the running scene, or undefined for the default
  let rays = null; // the ray tracer of the running scene while settings.audio.rays is on, else null
  let rayClock = null; // time of the last ray pass, in seconds
  let rayTraceCount = 0; // traces made so far (for tests and the editor)
  let raysScene = null; // the running scene, so a script can switch tracing on later
  let disposed = false;
  let paused = false;
  let assetIds = null; // ids in scene.assets.audio, or null when the scene lists none
  const records = new Map(); // entity id -> { id, audio, x, y, z, panner }
  const voices = []; // oldest first; a voice without a source is waiting
  const buffers = new Map(); // asset id -> { buffer, failed, waiting }
  const warned = new Set();
  // Listener: position, forward, up.
  const listener = new Float64Array([0, 0, 0, 0, 0, -1, 0, 1, 0]);

  function warn(key, message) {
    if (warned.has(key)) return;
    warned.add(key);
    const text = `Sound: ${message}`;
    try {
      if (onWarning) onWarning(text);
      else console.warn(text);
    } catch {
      // A broken warning handler must not stop the game.
    }
  }

  function placePanner(panner, x, y, z) {
    if (panner.positionX) {
      panner.positionX.value = x;
      panner.positionY.value = y;
      panner.positionZ.value = z;
    } else {
      panner.setPosition(x, y, z);
    }
  }

  // Where a sound seems to come from: its object, or the doorway the ray trace found for it.
  const spotOf = (record) => record.ray?.at ?? [record.x, record.y, record.z];

  // A sound's effects: the script's own (or the object's), with the ray trace's muffling and room on top.
  // A script's value is never taken away: a filter can only get lower, and a reverb the script set stays.
  function effectsFor(record, assetId) {
    const base = record.effects?.[assetId] ?? record.audio?.effects;
    const fx = record.ray?.fx;
    if (!fx) return base;
    const out = { ...base };
    if (fx.cutoff !== null) {
      const filter = base?.filter;
      const scripted = filter ? filter.frequency ?? FILTER_HZ : OPEN_HZ;
      out.filter = { type: 'lowpass', gain: 0, ...filter, frequency: Math.min(scripted, fx.cutoff) };
    }
    if (fx.reverb && !base?.reverb) out.reverb = fx.reverb;
    if (fx.taps?.length) out.taps = fx.taps; // the early reflections, after the filter
    return out;
  }

  // Hands every playing sound of one object its effects again (after a script or a ray pass changed them).
  function applyEffects(record) {
    if (!effects) return;
    const done = new Set();
    for (const voice of voices) {
      if (voice.record !== record || done.has(voice.assetId)) continue;
      done.add(voice.assetId);
      effects.setEffects(record, voice.assetId, effectsFor(record, voice.assetId), voices, swapChain);
    }
  }

  // Gain and position of one object's sounds, from its ray state (1 and its own place when rays are off).
  // A playing sound glides to the new gain, so a step in the ray trace does not click.
  function placeRay(record) {
    const gain = record.ray?.gain ?? 1;
    for (const voice of voices) {
      if (voice.record !== record || !voice.gain) continue;
      const target = voice.volume * gain;
      if (voice.lane && context) voice.gain.gain.setTargetAtTime(target, context.currentTime, GLIDE_TAU);
      else voice.gain.gain.value = target;
    }
    if (record.panner) placePanner(record.panner, ...spotOf(record));
  }

  // One pass per frame: trace the sounds that play and whose shapes, source or listener changed, then glide them.
  function traceRays() {
    if (!rays || disposed || paused) return;
    const time = now();
    const dt = rayClock === null ? 0 : time - rayClock;
    rayClock = time;
    const listenerAt = [listener[0], listener[1], listener[2]];
    let budget = rays.limits.sounds;
    const objects = new Set();
    for (const voice of voices) objects.add(voice.record);
    for (const record of objects) {
      if (record.audio?.rays === false) continue;
      record.ray ??= rays.newState();
      const source = [record.x, record.y, record.z];
      if (budget > 0 && rays.due(record.ray, source, listenerAt, time)) {
        budget--;
        rayTraceCount++;
        if (rays.trace(record.ray, source, listenerAt, time)) applyEffects(record);
      }
      if (rays.follow(record.ray, dt)) placeRay(record);
    }
  }

  function applyListener() {
    if (!context) return;
    const l = context.listener;
    if (l.positionX) {
      l.positionX.value = listener[0];
      l.positionY.value = listener[1];
      l.positionZ.value = listener[2];
      l.forwardX.value = listener[3];
      l.forwardY.value = listener[4];
      l.forwardZ.value = listener[5];
      l.upX.value = listener[6];
      l.upY.value = listener[7];
      l.upZ.value = listener[8];
    } else {
      // Firefox only has the older methods.
      l.setPosition(listener[0], listener[1], listener[2]);
      l.setOrientation(listener[3], listener[4], listener[5], listener[6], listener[7], listener[8]);
    }
  }

  // The object's sound settings on its one panner. Every default is what the code used before 1.3.
  function configurePanner(panner, audio) {
    const a = audio ?? {};
    panner.panningModel = a.panningModel === 'HRTF' ? 'HRTF' : 'equalpower'; // equalpower is cheap enough for phones
    panner.distanceModel = a.distanceModel === 'linear' || a.distanceModel === 'exponential' ? a.distanceModel : 'inverse';
    panner.refDistance = numberIn(a.refDistance, REF_DISTANCE, 0.01, 1000);
    panner.maxDistance = numberIn(a.maxDistance, 10000, 1, 100000);
    panner.rolloffFactor = numberIn(a.rolloff, 1, 0, 100);
  }

  function pannerFor(record) {
    if (record.panner) {
      configurePanner(record.panner, record.audio);
      return record.panner;
    }
    const panner = context.createPanner();
    configurePanner(panner, record.audio);
    placePanner(panner, ...spotOf(record));
    panner.connect(master);
    record.panner = panner;
    return panner;
  }

  function disconnectPanner(record) {
    if (!record.panner) return;
    record.panner.disconnect();
    record.panner = null;
  }

  // The master bus: master volume -> bass mono (stereo, unless switched off) -> limiter (when the scene asks) -> speakers.
  // Each stage sits there only while it is wanted, and the bus is rebuilt only when one of them changes.
  function applyBus() {
    if (!context || !master) return;
    const wantLimit = Boolean(limiterWanted && effects);
    const wantBass = Boolean(bassWanted && effects && (context.destination?.maxChannelCount ?? 2) >= 2);
    if (wantLimit === Boolean(limiter) && wantBass === Boolean(bassMono)) return;
    master.disconnect();
    limiter?.disconnect();
    limiter = null;
    bassMono?.disconnect();
    bassMono = null;
    let from = master;
    if (wantBass) {
      try {
        bassMono = effects.createBassMono(bassCrossover);
        from.connect(bassMono.input);
        from = bassMono.output;
      } catch (error) {
        bassMono = null; // the mono bass is left out; the sound goes on
        warn('bassMono', `the bass-mono stage could not be made (${shortReason(error)}). The game goes on without it.`);
      }
    }
    if (wantLimit) {
      try {
        limiter = effects.createLimiter();
        from.connect(limiter.input);
        from = limiter.output; // the limiter goes last, so it also sees the bass stage
      } catch (error) {
        limiter = null; // the direct path is still there
        warn('limiter', `the limiter could not be made (${shortReason(error)}). The game goes on without it.`);
      }
    }
    from.connect(context.destination);
  }

  // A filter, echo or reverb chain for one voice, or null when the sound has none that is on.
  function makeChain(voice) {
    if (!effects) return null;
    try {
      return effects.createChain(effectsFor(voice.record, voice.assetId));
    } catch (error) {
      warn(`effects:${voice.assetId}`, `the sound effects of "${voice.assetId}" could not be made (${shortReason(error)}).`);
      return null;
    }
  }

  // A lane is one way the source reaches the voice's gain: source -> chain (or straight) -> path -> gain.
  // The path's own gain is what fades, so a chain can be faded in or out without a click.
  function openLane(voice, chain) {
    const path = context.createGain();
    path.gain.value = 0;
    const entry = chain ? chain.input : path;
    voice.source.connect(entry);
    if (chain) chain.output.connect(path);
    path.connect(voice.gain);
    const lane = { chain, entry, path };
    voice.lanes.push(lane);
    voice.lane = lane;
    return lane;
  }

  // Gain of a lane's path glides to `to` over `seconds`, from where it is now.
  function fadeLane(lane, to, seconds) {
    const param = lane.path.gain;
    const now = context.currentTime;
    param.cancelScheduledValues(now);
    param.setValueAtTime(param.value, now);
    param.linearRampToValueAtTime(to, now + seconds);
  }

  // Takes a lane out and frees its chain; the source stops reaching it.
  function closeLane(voice, lane) {
    const at = voice.lanes.indexOf(lane);
    if (at >= 0) voice.lanes.splice(at, 1);
    if (voice.lane === lane) voice.lane = null;
    try {
      voice.source?.disconnect(lane.entry);
    } catch {
      // Already gone.
    }
    try {
      lane.chain?.dispose();
    } catch {
      // Disconnecting is best effort.
    }
    lane.path.disconnect();
  }

  // The effects chain of a playing sound changes: the new chain fades in while the old one fades out.
  // A sound that has not started yet has nothing wired, so its new chain is simply dropped and startVoice makes one.
  function swapChain(voice, before, chain) {
    if (!voice.source || !voice.gain) {
      try {
        before?.dispose();
        chain?.dispose();
      } catch {
        // Disconnecting is best effort.
      }
      voice.chain = null;
      return;
    }
    const from = voice.lane;
    voice.chain = chain;
    const to = openLane(voice, chain);
    fadeLane(to, 1, CROSSFADE);
    if (from) {
      fadeLane(from, 0, CROSSFADE);
      setTimeout(() => closeLane(voice, from), CROSSFADE * 1e3 + 10).unref?.();
    }
  }

  function kill(voice) {
    if (voice.dead) return;
    voice.dead = true;
    const index = voices.indexOf(voice);
    if (index >= 0) voices.splice(index, 1);
    // A slow or stalled file must not collect cancelled voices.
    const waiting = buffers.get(voice.assetId)?.waiting;
    const queued = waiting ? waiting.indexOf(voice) : -1;
    if (queued >= 0) waiting.splice(queued, 1);
    const source = voice.source;
    const lanes = voice.lanes.slice();
    const current = voice.lane;
    if (source) {
      source.onended = null;
      voice.source = null;
      // A running sound fades out over FADE_OUT before it stops; a paused one (frozen context) stops at once.
      const fade = Boolean(current && context && !paused && voice.gain);
      if (fade) {
        fadeLane(current, 0, FADE_OUT);
        try {
          source.stop(context.currentTime + FADE_OUT);
        } catch {
          // Already stopped.
        }
        setTimeout(() => {
          for (const lane of lanes) closeLane(voice, lane);
          try {
            source.disconnect();
          } catch {
            // Already gone.
          }
        }, FADE_OUT * 1e3 + 10).unref?.();
      } else {
        try {
          source.stop();
        } catch {
          // Already stopped.
        }
        for (const lane of lanes) closeLane(voice, lane);
        source.disconnect();
      }
    }
    voice.chain = null;
    if (voice.panNode) {
      voice.panNode.disconnect();
      voice.panNode = null;
    }
    if (voice.gain) {
      const gainNode = voice.gain;
      voice.gain = null;
      if (source && current && context) setTimeout(() => gainNode.disconnect(), FADE_OUT * 1e3 + 10).unref?.();
      else gainNode.disconnect();
    }
    if (voice.record.removed && !voices.some((other) => other.record === voice.record)) {
      voice.record.effects = null;
      disconnectPanner(voice.record);
    }
  }

  function startVoice(voice, buffer) {
    try {
      const source = context.createBufferSource();
      voice.source = source;
      source.buffer = buffer;
      source.loop = voice.loop;
      if (source.playbackRate) source.playbackRate.value = voice.rate;
      if (source.detune) source.detune.value = voice.detune;

      const gain = context.createGain();
      voice.gain = gain;
      gain.gain.value = voice.volume * (voice.record.ray?.gain ?? 1);

      // The first lane fades in from silence, so the sound does not start with a step.
      const lane = openLane(voice, makeChain(voice));
      voice.chain = lane.chain;
      fadeLane(lane, 1, FADE_IN);

      let tail = gain;
      // The gain feeds the rest of the path: the lane's path is already wired to it.
      if (voice.pan !== 0) {
        const pan = context.createStereoPanner();
        pan.pan.value = voice.pan;
        tail.connect(pan);
        tail = pan;
        voice.panNode = pan;
      }
      // A story voice line goes straight to the speakers, past the muted game bus, so it also skips the bass-mono
      // and limiter stage on master. A 2D sound skips the panner.
      if (voice.story) tail.connect(context.destination);
      else if (voice.record.audio?.spatial !== false) tail.connect(pannerFor(voice.record));
      else tail.connect(master);

      source.onended = () => {
        // Pausing does not stop this timer: a tail that runs out while paused is cut.
        const tail = (voice.chain?.tail ?? 0) * 1e3;
        if (tail) setTimeout(() => kill(voice), tail).unref?.();
        else kill(voice);
      };
      source.start();
    } catch (error) {
      warn(`play:${voice.assetId}`, `"${voice.assetId}" could not be played (${shortReason(error)}).`);
      kill(voice);
    }
  }

  // reason is null when the asset loader has already reported the problem itself.
  function fail(assetId, entry, reason) {
    entry.failed = true;
    if (reason !== null) {
      warn(`load:${assetId}`, `"${assetId}" could not be loaded (${reason}). The game goes on without it.`);
    }
    for (const voice of entry.waiting.splice(0)) kill(voice);
  }

  function load(assetId) {
    let entry = buffers.get(assetId);
    if (entry) return entry;
    entry = { buffer: null, failed: false, waiting: [] };
    buffers.set(assetId, entry);
    if (assetIds && !assetIds.has(assetId)) {
      fail(assetId, entry, 'the scene has no sound with this name');
      return entry;
    }
    // A load that finishes after stop, restart or dispose must change nothing.
    const current = () => !disposed && buffers.get(assetId) === entry;
    const onError = (error) => {
      // One warning per broken sound: runtime/assets.js reports its own AssetError.
      if (current()) fail(assetId, entry, error?.name === 'AssetError' ? null : shortReason(error));
    };
    try {
      Promise.resolve(loader.loadAudio(assetId, context)).then((buffer) => {
        if (!current()) return;
        if (!buffer) return fail(assetId, entry, 'the file is empty or missing');
        entry.buffer = buffer;
        for (const voice of entry.waiting.splice(0)) if (!voice.dead) startVoice(voice, buffer);
      }, onError);
    } catch (error) {
      onError(error);
    }
    return entry;
  }

  // Give a waiting voice its sound, now or when the file has arrived.
  function launch(voice) {
    const entry = load(voice.assetId);
    if (entry.failed) kill(voice);
    else if (entry.buffer) startVoice(voice, entry.buffer);
    else entry.waiting.push(voice);
  }

  // Cut off the oldest one-shot when there are too many. Loops are never cut.
  function makeRoom(record) {
    let total = 0;
    let own = 0;
    let oldest = null;
    let oldestOwn = null;
    for (const voice of voices) {
      if (voice.loop) continue;
      total++;
      oldest ??= voice;
      if (voice.record === record) {
        own++;
        oldestOwn ??= voice;
      }
    }
    if (own >= MAX_ONE_SHOTS_PER_ENTITY) kill(oldestOwn);
    else if (total >= MAX_ONE_SHOTS) kill(oldest);
  }

  // options may set rate, detune or pan for this one sound; otherwise the object's settings apply.
  function addVoice(record, assetId, volume, loop, options) {
    if (loop) {
      for (const voice of voices) {
        if (voice.loop && voice.record === record && voice.assetId === assetId) return;
      }
    } else {
      makeRoom(record);
    }
    const audio = record.audio ?? {};
    const voice = {
      record,
      assetId,
      volume,
      loop,
      story: Boolean(options?.story),
      rate: numberIn(options?.rate ?? audio.playbackRate, 1, 0.25, 4),
      detune: numberIn(options?.detune ?? audio.detune, 0, -2400, 2400),
      pan: numberIn(options?.pan ?? audio.pan, 0, -1, 1),
      source: null,
      gain: null,
      panNode: null,
      chain: null,
      lanes: [], // the ways the source reaches the gain (more than one while a chain crossfades)
      lane: null, // the lane that is current
      dead: false,
    };
    voices.push(voice);
    if (context) launch(voice);
  }

  function playOnStart(record) {
    const audio = record.audio;
    if (audio?.playOnStart && audio.sound) {
      addVoice(record, audio.sound, numberIn(audio.volume, 1, 0, 1), Boolean(audio.loop));
    }
  }

  function preload() {
    if (assetIds) for (const id of assetIds) load(id);
    else for (const record of records.values()) if (record.audio?.sound) load(record.audio.sound);
  }

  function makeRecord(entity, position) {
    return {
      id: entity.id,
      audio: entity.components?.audio ?? null,
      x: vx(position),
      y: vy(position),
      z: vz(position),
      panner: null,
    };
  }

  function stopAll() {
    while (voices.length) kill(voices[voices.length - 1]);
    for (const entry of buffers.values()) entry.waiting.length = 0;
    for (const record of records.values()) {
      record.effects = null;
      disconnectPanner(record);
    }
  }

  // Forget the current scene, including its decoded sounds and made reverb impulses.
  function clearScene() {
    stopAll();
    rays = null;
    rayClock = null;
    records.clear();
    const ids = [...buffers.keys()];
    buffers.clear();
    warned.clear();
    effects?.clear();
    assetIds = null;
    for (const id of ids) {
      try {
        loader?.release?.('audio', id);
      } catch {
        // Releasing is only housekeeping.
      }
    }
  }

  function start(sceneData) {
    if (disposed) return;
    clearScene();
    limiterWanted = sceneData?.settings?.audio?.limiter === true;
    bassWanted = sceneData?.settings?.audio?.bassMono?.enabled !== false;
    bassCrossover = sceneData?.settings?.audio?.bassMono?.crossover;
    applyBus();
    raysScene = sceneData;
    setRays(sceneData?.settings?.audio?.rays === true);
    const library = sceneData?.assets?.audio;
    assetIds = library ? new Set(Object.keys(library)) : null;

    const entities = sceneData?.entities ?? [];
    const byId = new Map(entities.map((entity) => [entity.id, entity]));
    for (const entity of entities) {
      records.set(entity.id, makeRecord(entity, worldPosition(entity, byId)));
    }

    // Until the player sends the live camera, listen from the scene's game camera.
    const camera = sceneData?.settings?.camera;
    if (camera?.position && camera?.target) {
      const fx = camera.target[0] - camera.position[0];
      const fy = camera.target[1] - camera.position[1];
      const fz = camera.target[2] - camera.position[2];
      const length = Math.hypot(fx, fy, fz) || 1;
      listener.set([...camera.position, fx / length, fy / length, fz / length, 0, 1, 0]);
      applyListener();
    }

    for (const record of records.values()) playOnStart(record);
    if (context) preload();
  }

  // Switches ray-traced sound for the running scene. Rays need their part; a page exported without it
  // plays the scene as before. Off gives every sound its own place, volume and effects back.
  function setRays(on) {
    if (disposed || !audioRays || Boolean(on) === (rays !== null)) return;
    if (on) {
      rays = audioRays.createRayTracer(raysScene, pickRayQuality(raysScene));
      return;
    }
    rays = null;
    rayClock = null;
    for (const record of records.values()) {
      if (!record.ray) continue;
      record.ray = null;
      applyEffects(record);
      placeRay(record);
    }
  }

  // Call from a click or tap. Safe to call again. Resolves true when sound can be heard.
  function unlock() {
    if (disposed) return Promise.resolve(false);
    const first = !context;
    if (first) {
      try {
        context = createContext();
        effects = audioEffects?.createAudioEffects(context) ?? null;
        master = context.createGain();
        master.gain.value = storyOn ? 0 : 1;
        master.connect(context.destination);
      } catch (error) {
        context = null;
        effects = null;
        master = null;
        warn('context', `audio is not available (${shortReason(error)}). The game goes on without it.`);
        return Promise.resolve(false);
      }
      applyBus();
      applyListener();
    }
    let resumed;
    try {
      resumed = paused ? undefined : context.resume?.();
    } catch {
      resumed = undefined;
    }
    if (first) {
      preload();
      for (const voice of voices.slice()) if (!voice.dead) launch(voice);
    }
    return Promise.resolve(resumed).then(
      () => !disposed && context?.state === 'running',
      () => false,
    );
  }

  // play(entityId) plays the object's own sound.
  // options: { sound: 'assetId', volume: 0..1, loop: true|false }.
  // The object's volume and loop settings belong to its own sound only: another
  // sound named here plays once at full volume unless the options say otherwise.
  // Returns true when the sound was accepted.
  function play(id, options) {
    if (disposed) return false;
    const record = records.get(id);
    if (!record) {
      warn(`entity:${id}`, `there is no object "${id}" to play from.`);
      return false;
    }
    const assetId = options?.sound ?? record.audio?.sound;
    if (!assetId) {
      warn(`nosound:${id}`, `object "${id}" has no sound set.`);
      return false;
    }
    const own = assetId === record.audio?.sound ? record.audio : null;
    const loop = Boolean(options?.loop ?? own?.loop);
    // Before the first tap a short effect is dropped, so they do not all burst out later.
    // A loop is remembered and starts with unlock().
    if (!context && !loop) return false;
    if (buffers.get(assetId)?.failed) return false;
    addVoice(record, assetId, numberIn(options?.volume ?? own?.volume, 1, 0, 1), loop, options);
    return !buffers.get(assetId)?.failed;
  }

  // stop(entityId) stops every sound of that object;
  // stop(entityId, 'assetId') or stop(entityId, { sound }) only that one.
  function stop(id, options) {
    const only = typeof options === 'string' ? options : options?.sound;
    for (let i = voices.length - 1; i >= 0; i--) {
      const voice = voices[i];
      if (voice.record.id !== id) continue;
      if (only && voice.assetId !== only) continue;
      kill(voice);
    }
    // Nothing of that object is left, so its panner is not kept either.
    const record = records.get(id);
    if (record && !voices.some((voice) => voice.record.id === id)) disconnectPanner(record);
  }

  // Another filter, echo or reverb for one sound; null turns one off.
  function setEffects(id, assetId, changes) {
    const record = records.get(id);
    if (!record || !changes) return;
    const saved = (record.effects ??= {});
    saved[assetId] = { ...(saved[assetId] ?? record.audio?.effects), ...changes };
    effects?.setEffects(record, assetId, effectsFor(record, assetId), voices, swapChain);
  }

  function setListener(position, forward, up) {
    if (disposed) return;
    let changed = false;
    for (let part = 0; part < 3; part++) {
      const vector = part === 0 ? position : part === 1 ? forward : up;
      if (!vector) continue;
      const x = vx(vector);
      const y = vy(vector);
      const z = vz(vector);
      if (!(Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z))) continue;
      const at = part * 3;
      if (listener[at] === x && listener[at + 1] === y && listener[at + 2] === z) continue;
      listener[at] = x;
      listener[at + 1] = y;
      listener[at + 2] = z;
      changed = true;
    }
    if (changed) applyListener();
    // The player calls this every frame, so the ray trace runs here too (it skips work that did not change).
    traceRays();
  }

  function setSourcePosition(id, position) {
    const record = records.get(id);
    if (!record || !position) return;
    const x = vx(position);
    const y = vy(position);
    const z = vz(position);
    if (!(Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z))) return;
    if (record.x === x && record.y === y && record.z === z) return;
    record.x = x;
    record.y = y;
    record.z = z;
    if (record.panner) placePanner(record.panner, ...spotOf(record));
  }

  // For objects created while the game runs (game.spawn). position is in world space.
  function addEntity(entity, position) {
    if (disposed || !entity?.id) return;
    removeEntity(entity.id);
    const record = makeRecord(entity, position ?? entity.transform?.position ?? [0, 0, 0]);
    records.set(entity.id, record);
    playOnStart(record);
  }

  // For destroyed objects: stops their sounds and frees their nodes.
  // With { letFinish: true }, looping sounds stop at once while one-shots finish at the last place.
  function removeEntity(id, options) {
    const record = records.get(id);
    if (!record) return;
    if (options?.letFinish) {
      record.removed = true;
      for (let i = voices.length - 1; i >= 0; i--) {
        const voice = voices[i];
        if (voice.record === record && voice.loop) kill(voice);
      }
      if (!voices.some((voice) => voice.record === record)) {
        record.effects = null;
        disconnectPanner(record);
      }
      records.delete(id);
      return;
    }
    stop(id);
    record.effects = null;
    disconnectPanner(record);
    records.delete(id);
  }

  // Freeze and continue all sounds together with the game's Pause button.
  function setPaused(value) {
    paused = Boolean(value);
    if (!context) return;
    try {
      const result = paused ? context.suspend?.() : context.resume?.();
      result?.catch?.(() => {});
    } catch {
      // Not every context can pause; the game goes on.
    }
  }

  // Mutes the game's own sound while a story conversation holds the game. The context keeps running, so
  // the story's voice lines are heard. Game music keeps its place silently; it does not freeze as a pause does.
  function setStory(value) {
    storyOn = Boolean(value);
    if (master) master.gain.value = storyOn ? 0 : 1;
  }

  function dispose() {
    if (disposed) return;
    clearScene();
    disposed = true;
    if (!context) return;
    limiter?.disconnect();
    limiter = null;
    bassMono?.disconnect();
    bassMono = null;
    master.disconnect();
    effects?.dispose();
    effects = null;
    try {
      context.close?.()?.catch?.(() => {});
    } catch {
      // Already closed.
    }
    master = null;
    context = null;
  }

  return {
    unlock,
    start,
    play,
    stop,
    stopAll,
    setListener,
    setSourcePosition,
    setEffects,
    setRays,
    addEntity,
    removeEntity,
    setPaused,
    setStory,
    dispose,
    rayTraceCount: () => rayTraceCount,
  };
}
