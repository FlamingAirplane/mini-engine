// Makes the two sounds of the sound test levels (examples/rays/two-rooms.json and open-area.json).
//   music-box.wav: a soft music box: a short tune of bell tones with inharmonic overtones, 8 s, seamless loop.
//   brook.wav: a small brook: soft, warm running water with gentle bubbles, 8 s, seamless loop.
// Both are 44100 Hz mono 16-bit. They are made by this script from sine waves and filtered noise with a fixed seed,
// so they carry no outside licence: CC0 1.0 (public domain). Run: node examples/rays/make-rays-sounds.mjs
// Every sound is periodic in the loop (a tone or bubble that ends at the loop's end carries on from the start),
// and it starts from silence or a soft level, so a loop never jumps.
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const RATE = 44100;
const SECONDS = 8;
const N = RATE * SECONDS;
const TAIL = Math.round(0.4 * RATE); // the brook runs this much past the loop, then fades into its start (see brook)
const HERE = path.dirname(fileURLToPath(import.meta.url));

// A fixed-seed random number generator (mulberry32): the same files every time.
function random(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Scales a signal so its RMS (loudness) is the target, then caps the peak; returns the signal.
function level(signal, { rmsDb, peakDb }) {
  let sum = 0;
  for (const v of signal) sum += v * v;
  const rms = Math.sqrt(sum / signal.length);
  let gain = 10 ** (rmsDb / 20) / rms;
  let peak = 0;
  for (const v of signal) peak = Math.max(peak, Math.abs(v * gain));
  if (peak > 10 ** (peakDb / 20)) gain *= 10 ** (peakDb / 20) / peak;
  return signal.map((v) => v * gain);
}

// The music box: a short tune in a warm key. Each bell is a fundamental plus three inharmonic overtones (as a real
// metal bell has), struck softly (a 4 ms rise) and fading in about a second. The tune is a loop of 8 s, so a
// bell that rings past the end carries on from the start (periodic), and the start is silent.
function musicBox() {
  const out = new Float64Array(N);
  const tune = [
    [0.25, 523.25], [0.75, 659.25], [1.25, 783.99], [1.75, 880.0], [2.5, 1046.5],
    [3.0, 880.0], [3.5, 783.99], [4.25, 659.25], [4.75, 523.25], [5.5, 783.99],
  ];
  const overtones = [[1, 1, 1], [2.76, 0.3, 0.6], [5.4, 0.1, 0.35], [8.93, 0.03, 0.2]]; // [ratio, loudness, length]
  const TAU = 0.9; // seconds: a bell's length
  for (const [start, freq] of tune) {
    for (const [ratio, amp, length] of overtones) {
      const hz = freq * ratio;
      if (hz > 9000) continue;
      for (let i = 0; i < N; i++) {
        const t = i / RATE;
        const since = (((t - start) % SECONDS) + SECONDS) % SECONDS; // periodic in the loop
        if (since > 6) continue;
        const rise = Math.min(1, since / 0.004);
        out[i] += amp * rise * Math.exp(-since / (TAU * length)) * Math.sin(2 * Math.PI * hz * since);
      }
    }
  }
  return level(out, { rmsDb: -29, peakDb: -19 });
}

// The brook: pinkish running water (noise that is weaker at the top, as water is), softened by a low-pass, with a
// slow swell, and small bubbles that rise in pitch. A bubble that runs past the loop end is heard at its start.
function brook() {
  const rnd = random(0x5eed);
  const out = new Float64Array(N + TAIL);
  // Pink noise from three one-pole filters (Kellet's method), then a gentle low-pass at 6 kHz.
  let b0 = 0; let b1 = 0; let b2 = 0; let lp = 0;
  const lpA = 1 - Math.exp((-2 * Math.PI * 6000) / RATE);
  for (let i = 0; i < N + TAIL; i++) {
    const w = rnd() * 2 - 1;
    b0 = 0.99765 * b0 + w * 0.099046;
    b1 = 0.963 * b1 + w * 0.2965164;
    b2 = 0.57 * b2 + w * 1.0526913;
    const pink = (b0 + b1 + b2 + w * 0.1848) * 0.2;
    lp += lpA * (pink - lp);
    const swell = 0.75 + 0.25 * Math.sin((2 * Math.PI * i) / N);
    out[i] = lp * swell;
  }
  // Bubbles: 40 across the loop, each a short tone rising a little, with a 2 ms rise.
  for (let b = 0; b < 40; b++) {
    const start = rnd() * SECONDS;
    const length = 0.03 + rnd() * 0.03;
    const f0 = 700 + rnd() * 900;
    const amp = 0.02 + rnd() * 0.03;
    const i0 = Math.floor(start * RATE);
    const len = Math.floor(length * 3 * RATE);
    let phase = 0;
    for (let k = 0; k < len; k++) {
      const since = k / RATE;
      const hz = f0 * (1 + 0.4 * (since / length));
      phase += (2 * Math.PI * hz) / RATE;
      const rise = Math.min(1, since / 0.002);
      const env = rise * Math.exp(-since / (length * 0.6));
      if (i0 + k < out.length) out[i0 + k] += amp * env * Math.sin(phase);
    }
  }
  // Noise is not periodic, so the end of the loop would jump back to its start. The tail (the part past the loop)
  // is faded into the start with equal power: the sample after the last one is the tail, which carries on from it.
  const loop = new Float64Array(N);
  for (let i = 0; i < N; i++) loop[i] = out[i];
  for (let i = 0; i < TAIL; i++) {
    const t = (i / TAIL) * (Math.PI / 2);
    loop[i] = out[i] * Math.sin(t) + out[N + i] * Math.cos(t);
  }
  return level(loop, { rmsDb: -24, peakDb: -15 });
}

function wav(samples) {
  const data = Buffer.alloc(samples.length * 2);
  samples.forEach((v, i) => data.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(v * 32767))), i * 2));
  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + data.length, 4);
  header.write('WAVE', 8);
  header.write('fmt ', 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20); // PCM
  header.writeUInt16LE(1, 22); // mono
  header.writeUInt32LE(RATE, 24);
  header.writeUInt32LE(RATE * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36);
  header.writeUInt32LE(data.length, 40);
  return Buffer.concat([header, data]);
}

for (const [name, make] of [['music-box.wav', musicBox], ['brook.wav', brook]]) {
  const file = path.join(HERE, name);
  writeFileSync(file, wav(make()));
  console.log(`wrote ${file}`);
}
