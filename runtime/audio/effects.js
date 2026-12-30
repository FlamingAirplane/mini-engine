// Mini Engine sound effects: filter, echo, a generated reverb and the master limiter.
// Plain ES module, no dependencies, Web Audio built-ins only (docs/design/audio-dsp.md, section 3).
//
// This file is the export part mini-engine.audio-effects.js: core/audio-parts.js asks for it only
// when a scene really uses an effect or the limiter, so an empty export does not grow.
// One chain is made per playing sound, and every node it made is disconnected by its dispose().

const FILTER = { type: 'lowpass', frequency: 1000, q: 1, gain: 0 };
// With no q given, a lowpass or highpass is 1 dB (10^(1/20) = 1.12202 as a ratio), as old scenes had it.
// Other types keep the ratio 1. Scripts, blocks and ray cutoffs that omit q therefore sound as before.
const FILTER_Q_DB1 = 1.12202;
// The largest q: 30 dB as a ratio (10^(30/20)). The same number is in core/schema.js (FILTER_Q_MAX).
const FILTER_Q_MAX = 31.6228;
const ECHO = { delay: 0.25, feedback: 0.3, mix: 0.25 };
const REVERB = { mix: 0.3, seconds: 1.5, decay: 2 };
const LIMIT_MAKEUP = 0.6745; // takes back the compressor's own make-up gain (1.4825, +3.4 dB, at -6 dB and 20:1)
const BASS_MONO = { crossover: 100 };
// Web Audio reads the Q of a lowpass or highpass in dB (linear = 10^(dB/20)). Two Butterworth stages
// (linear Q 0.7071) in series make a 4th-order Linkwitz-Riley split: low and high add up to all-pass.
const BASS_STAGE_Q_DB = 20 * Math.log10(Math.SQRT1_2); // about -3.01 dB
const TAP_LIMITS = { minDelay: 0.001, maxDelay: 0.02, capGain: 10 ** (-10 / 20), floorGain: 10 ** (-60 / 20), total: 0.5 };
// A value that changes while a sound plays glides to its new value (this time constant, in seconds), so it does not step.
const GLIDE_TAU = 0.012;

const clamp = (value, fallback, min, max) => {
  const n = typeof value === 'number' && Number.isFinite(value) ? value : fallback;
  return n < min ? min : n > max ? max : n;
};

// A small deterministic noise so the same impulse settings give the same reverb.
function noise(seed) {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return (state / 4294967296) * 2 - 1;
  };
}

/**
 * How much of a left-only sound at `hz` stays in the side (left minus right) after the bass-mono
 * stage, as a gain between 0 and 1. It is the magnitude of the 4th-order high-pass: 1/2 (-6 dB) at the
 * crossover, near 0 below it, so the low notes stay in the middle.
 */
export function bassMonoGain(crossover, hz) {
  const fc = clamp(crossover, BASS_MONO.crossover, 90, 120);
  const r4 = (hz / fc) ** 4;
  return r4 / (1 + r4);
}

/**
 * How much of a left-only sound at `hz` reaches the right ear after the bass-mono stage (the low
 * part of the mid, half of the left). The high part is not in the right ear at all, and that is
 * what keeps a sound panned hard left out of the right.
 */
export function bassMonoLeak(crossover, hz) {
  const fc = clamp(crossover, BASS_MONO.crossover, 90, 120);
  const r4 = (hz / fc) ** 4;
  return 0.5 / (1 + r4);
}

/**
 * The effects of one AudioContext: chains for the playing sounds, the master limiter and a
 * cache of reverb impulses shared by every sound of the same settings.
 * @param {BaseAudioContext} context
 */
export function createAudioEffects(context) {
  const reverbs = new Map(); // "seconds|decay|sampleRate" -> AudioBuffer

  /** A short noise burst that fades away: the room, made instead of loaded from a file. */
  function reverbImpulse(seconds, decay) {
    const rate = context.sampleRate || 44100;
    const key = `${seconds}|${decay}|${rate}`;
    const cached = reverbs.get(key);
    if (cached) return cached;
    const length = Math.max(1, Math.floor(seconds * rate));
    const buffer = context.createBuffer(2, length, rate);
    for (let channel = 0; channel < buffer.numberOfChannels; channel++) {
      const data = buffer.getChannelData(channel);
      const random = noise(0x9e3779b9 + channel * 0x85ebca6b);
      for (let i = 0; i < length; i++) data[i] = random() * Math.pow(1 - i / length, decay);
    }
    reverbs.set(key, buffer);
    return buffer;
  }

  /** The effects that are on in a stored spec: an echo or reverb with mix 0 makes no nodes. */
  function onEffects(spec) {
    return {
      filter: spec?.filter ?? null,
      echo: spec?.echo && clamp(spec.echo.mix, ECHO.mix, 0, 1) > 0 ? spec.echo : null,
      reverb: spec?.reverb && clamp(spec.reverb.mix, REVERB.mix, 0, 1) > 0 ? spec.reverb : null,
      taps: Array.isArray(spec?.taps) && spec.taps.length > 0 ? spec.taps.slice(0, 4) : null,
    };
  }

  /** Each early-reflection tap: a delay and a gain, with the same limits whatever the spec says. */
  function tapValues(tap) {
    return {
      delay: clamp(tap.delay, TAP_LIMITS.minDelay, TAP_LIMITS.minDelay, TAP_LIMITS.maxDelay),
      gain: clamp(tap.gain, 0, 0, TAP_LIMITS.capGain),
    };
  }

  /** How long the repeats and the room can still be heard after the sound itself ends. */
  function tailOf(wanted) {
    let time = 0;
    if (wanted.echo) {
      const feedback = clamp(wanted.echo.feedback, ECHO.feedback, 0, 0.95);
      const repeats = feedback > 0 ? Math.min(20, Math.ceil(Math.log(0.01) / Math.log(feedback))) : 1;
      time += clamp(wanted.echo.delay, ECHO.delay, 0.001, 5) * repeats;
    }
    if (wanted.reverb) time += clamp(wanted.reverb.seconds, REVERB.seconds, 0.1, 10);
    return time;
  }

  // A value set at once when the chain is made, or glided to when the sound is already playing (glide).
  function setParam(param, value, glide) {
    if (glide) param.setTargetAtTime(value, context.currentTime, GLIDE_TAU);
    else param.value = value;
  }

  /**
   * The numbers of a filter, set on a new or a playing one. `q` is a plain ratio for every type. Web Audio
   * reads Q in dB for lowpass and highpass only, so those get 20 * log10(q); the other types get q as it is.
   */
  function setFilter(node, spec, glide) {
    node.type = spec.type ?? FILTER.type;
    setParam(node.frequency, clamp(spec.frequency, FILTER.frequency, 20, 20000), glide);
    const dbType = node.type === 'lowpass' || node.type === 'highpass';
    const q = clamp(spec.q, dbType ? FILTER_Q_DB1 : FILTER.q, 0.0001, FILTER_Q_MAX);
    node.Q.value = dbType ? 20 * Math.log10(q) : q;
    node.gain.value = clamp(spec.gain, FILTER.gain, -40, 40);
  }

  function setEcho(nodes, spec, glide) {
    setParam(nodes.delay.delayTime, clamp(spec.delay, ECHO.delay, 0.001, 5), glide);
    setParam(nodes.feedback.gain, clamp(spec.feedback, ECHO.feedback, 0, 0.95), glide);
    setParam(nodes.wet.gain, clamp(spec.mix, ECHO.mix, 0, 1), glide);
  }

  // The impulse (the room's length and decay) is set only when the chain is made: a change of it is a new chain.
  const reverbKey = (spec) => `${clamp(spec.seconds, REVERB.seconds, 0.1, 10)}|${clamp(spec.decay, REVERB.decay, 0.1, 10)}`;

  function setReverb(nodes, spec, glide) {
    setParam(nodes.wet.gain, clamp(spec.mix, REVERB.mix, 0, 1), glide);
    if (!glide) nodes.convolver.buffer = reverbImpulse(clamp(spec.seconds, REVERB.seconds, 0.1, 10), clamp(spec.decay, REVERB.decay, 0.1, 10));
    nodes.key = reverbKey(spec);
  }

  function setTaps(taps, spec, glide) {
    spec.forEach((tap, i) => {
      const { delay, gain } = tapValues(tap);
      setParam(taps[i].delay.delayTime, delay, glide);
      setParam(taps[i].gain.gain, gain, glide);
    });
  }

  /**
   * source -> filter -> early taps (dry + short delays, no feedback) -> echo (dry + delay) -> reverb
   * (dry + send) -> out, or null when nothing is on. An echo or reverb with mix 0 makes no nodes at all.
   * The chain's update(spec) changes the numbers in place and returns the chain, or returns null
   * when another kind of effect is on now, so the caller makes a new chain.
   * @param {{filter?: object, echo?: object, reverb?: object, taps?: Array<{delay: number, gain: number}>}} [spec] the stored effects
   * @returns {{input: AudioNode, output: AudioNode, update(spec?: object): object | null, dispose(): void} | null}
   */
  function createChain(spec) {
    if (!spec) return null;
    const first = onEffects(spec);
    if (!first.filter && !first.echo && !first.reverb && !first.taps) return null;

    const nodes = [];
    const node = (made) => {
      nodes.push(made);
      return made;
    };
    const input = node(context.createGain());
    let tail = input;

    let filterNode = null;
    if (first.filter) {
      filterNode = node(context.createBiquadFilter());
      setFilter(filterNode, first.filter, false);
      tail.connect(filterNode);
      tail = filterNode;
    }

    let tapNodes = null;
    if (first.taps) {
      const sum = node(context.createGain());
      tapNodes = first.taps.map(() => {
        const delay = node(context.createDelay(TAP_LIMITS.maxDelay));
        const gain = node(context.createGain());
        tail.connect(delay);
        delay.connect(gain);
        gain.connect(sum);
        return { delay, gain };
      });
      tail.connect(sum); // the direct sound, then the taps summed into it
      setTaps(tapNodes, first.taps, false);
      tail = sum;
    }

    let echoNodes = null;
    if (first.echo) {
      const mix = node(context.createGain());
      const delay = node(context.createDelay(5));
      const feedback = node(context.createGain());
      const wet = node(context.createGain());
      echoNodes = { delay, feedback, wet };
      setEcho(echoNodes, first.echo, false);
      tail.connect(mix); // the dry sound
      tail.connect(delay);
      delay.connect(feedback);
      feedback.connect(delay); // the repeats
      delay.connect(wet);
      wet.connect(mix);
      tail = mix;
    }

    let reverbNodes = null;
    if (first.reverb) {
      const mix = node(context.createGain());
      const convolver = node(context.createConvolver());
      const wet = node(context.createGain());
      reverbNodes = { convolver, wet };
      setReverb(reverbNodes, first.reverb, false);
      tail.connect(mix); // the dry sound
      tail.connect(convolver);
      convolver.connect(wet); // the room
      wet.connect(mix);
      tail = mix;
    }

    const chain = {
      input,
      output: tail,
      tail: tailOf(first),
      update(next) {
        const wanted = onEffects(next);
        if (Boolean(wanted.filter) !== Boolean(filterNode) || Boolean(wanted.echo) !== Boolean(echoNodes)
          || Boolean(wanted.reverb) !== Boolean(reverbNodes) || (wanted.taps?.length ?? 0) !== (tapNodes?.length ?? 0)) return null;
        // A different room (impulse) is a different chain: the caller crossfades to it rather than swapping the buffer.
        if (reverbNodes && wanted.reverb && reverbKey(wanted.reverb) !== reverbNodes.key) return null;
        if (filterNode) setFilter(filterNode, wanted.filter, true);
        if (tapNodes) setTaps(tapNodes, wanted.taps, true);
        if (echoNodes) setEcho(echoNodes, wanted.echo, true);
        if (reverbNodes) setReverb(reverbNodes, wanted.reverb, true);
        chain.tail = tailOf(wanted);
        return chain;
      },
      dispose() {
        for (let i = nodes.length - 1; i >= 0; i--) {
          const made = nodes[i];
          if (made.kind !== undefined && made.buffer !== undefined) made.buffer = null; // a convolver lets the impulse go
          made.disconnect();
        }
        nodes.length = 0;
      },
    };
    return chain;
  }

  /**
   * Gives one playing sound another set of effects without starting it again. The chain is
   * changed in place (glided) when the same kinds stay on. Otherwise a new chain is made and
   * `swap(voice, before, chain)` (audio.js) crossfades the sound from the old chain to the new one.
   * @param {{record: object, assetId: string, chain: object | null}} voice
   * @param {{filter?: object, echo?: object, reverb?: object}} [spec]
   * @param {(voice: object, before: object | null, chain: object | null) => void} swap
   */
  function retune(voice, spec, swap) {
    const before = voice.chain;
    let chain = before ? before.update(spec) : null;
    if (!chain) chain = createChain(spec);
    if (chain === before) return;
    voice.chain = chain;
    swap(voice, before, chain);
  }

  /** Gives every playing voice of one object and sound another set of effects. */
  function setEffects(record, assetId, spec, voices, swap) {
    for (const voice of voices) if (voice.record === record && voice.assetId === assetId) retune(voice, spec, swap);
  }

  /**
   * The bass-mono stage on the master bus: the side (left minus right) is high-passed at the crossover,
   * so the low notes come out the same in both ears. Mid = (L+R)/2, side = (L-R)/2, out L = M+S, R = M-S.
   * One stage per context, made once while the setting is on.
   * @returns {{input: AudioNode, output: AudioNode, disconnect(): void}}
   */
  function createBassMono(crossover) {
    // out L = LP(mid) + HP(L), out R = LP(mid) + HP(R), mid = (L + R) / 2. The low-pass and high-pass are
    // the same 4th-order pair at the crossover, so their sum has no gap and no phase gap: a sound panned
    // hard left has nothing high in the right ear, and the bass is the same in both.
    const fc = clamp(crossover, BASS_MONO.crossover, 90, 120);
    const split = context.createChannelSplitter(2);
    const merge = context.createChannelMerger(2);
    const input = context.createGain();
    input.channelCount = 2;
    input.channelCountMode = 'explicit';
    const mid = context.createGain();
    mid.gain.value = 0.5; // both channels into it: (L + R) / 2
    const outL = context.createGain();
    const outR = context.createGain();
    const makeStages = (type) => [0, 1].map(() => {
      const stage = context.createBiquadFilter();
      stage.type = type;
      stage.frequency.value = fc;
      stage.Q.value = BASS_STAGE_Q_DB;
      return stage;
    });
    const lowStages = makeStages('lowpass'); // the mid, low part
    const highL = makeStages('highpass'); // the left, high part
    const highR = makeStages('highpass'); // the right, high part
    const all = [input, split, merge, mid, outL, outR, ...lowStages, ...highL, ...highR];
    input.connect(split);
    split.connect(mid, 0);
    split.connect(mid, 1);
    split.connect(highL[0], 0);
    highL[0].connect(highL[1]);
    highL[1].connect(outL);
    split.connect(highR[0], 1);
    highR[0].connect(highR[1]);
    highR[1].connect(outR);
    mid.connect(lowStages[0]);
    lowStages[0].connect(lowStages[1]);
    lowStages[1].connect(outL);
    lowStages[1].connect(outR);
    outL.connect(merge, 0, 0);
    outR.connect(merge, 0, 1);
    return {
      input,
      output: merge,
      disconnect() {
        for (const made of all) made.disconnect();
      },
    };
  }

  /** The master limiter: a compressor and the gain that takes back its own make-up gain. */
  function createLimiter() {
    const compressor = context.createDynamicsCompressor();
    compressor.threshold.value = -6;
    compressor.knee.value = 0;
    compressor.ratio.value = 20;
    compressor.attack.value = 0.003;
    compressor.release.value = 0.25;
    const gain = context.createGain();
    gain.gain.value = LIMIT_MAKEUP;
    compressor.connect(gain);
    return {
      input: compressor,
      output: gain,
      disconnect() {
        compressor.disconnect();
        gain.disconnect();
      },
    };
  }

  /** Forget the impulses: with the scene, and on dispose. */
  function clear() {
    reverbs.clear();
  }

  function dispose() {
    clear();
  }

  return { createChain, retune, setEffects, createLimiter, createBassMono, reverbImpulse, clear, dispose };
}
