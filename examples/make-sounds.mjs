// Makes the starter sounds and the example chime from scratch (pure math, nothing downloaded).
// Run from the mini-engine folder:  node examples/make-sounds.mjs
// The output is the same on every run: 22050 Hz, mono, 16-bit WAV.
// Source and licence note: examples/sounds/SOURCES.md (CC0 1.0, made for Mini Engine).

import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const RATE = 22050;
const OUT = join(dirname(fileURLToPath(import.meta.url)), 'sounds');

// A sine wave whose pitch can glide. level(t) shapes the loudness over time.
function tone(samples, { start, length, from, to = from, volume, harmonics = 0, decay = 6 }) {
  const first = Math.round(start * RATE);
  const count = Math.round(length * RATE);
  let phase = 0;
  for (let i = 0; i < count && first + i < samples.length; i++) {
    const t = i / RATE;
    const frequency = from * Math.pow(to / from, t / length);
    phase += (2 * Math.PI * frequency) / RATE;
    const attack = Math.min(1, t / 0.005);
    const release = Math.min(1, (length - t) / 0.02);
    const level = volume * attack * release * Math.exp(-decay * t);
    samples[first + i] += level * (Math.sin(phase) + harmonics * Math.sin(3 * phase));
  }
}

function wav(samples) {
  const data = Buffer.alloc(samples.length * 2);
  for (let i = 0; i < samples.length; i++) {
    const value = Math.max(-1, Math.min(1, samples[i]));
    data.writeInt16LE(Math.round(value * 32767), i * 2);
  }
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

function make(name, seconds, tones) {
  const samples = new Float64Array(Math.round(seconds * RATE));
  for (const t of tones) tone(samples, t);
  const file = wav(samples);
  writeFileSync(join(OUT, `${name}.wav`), file);
  console.log(`${name}.wav  ${seconds}s  ${file.length} bytes`);
}

mkdirSync(OUT, { recursive: true });

// Coin: two bright notes, B5 then E6.
make('coin', 0.35, [
  { start: 0, length: 0.08, from: 988, volume: 0.45, harmonics: 0.25, decay: 4 },
  { start: 0.07, length: 0.28, from: 1319, volume: 0.45, harmonics: 0.25, decay: 9 },
]);

// Jump: a quick upward slide.
make('jump', 0.22, [{ start: 0, length: 0.22, from: 260, to: 720, volume: 0.55, harmonics: 0.15, decay: 5 }]);

// Hit: a short low thud with a small bright knock on top.
make('hit', 0.18, [
  { start: 0, length: 0.18, from: 210, to: 70, volume: 0.75, harmonics: 0.35, decay: 16 },
  { start: 0, length: 0.05, from: 900, to: 300, volume: 0.25, harmonics: 0.2, decay: 40 },
]);

// Click: a very short high tick for buttons and menus.
make('click', 0.06, [{ start: 0, length: 0.06, from: 1800, to: 900, volume: 0.55, harmonics: 0.3, decay: 70 }]);

// Chime: C, E, G, then a short silence so that it also loops nicely.
make('chime', 1.6, [
  { start: 0, length: 0.7, from: 523.25, volume: 0.3, decay: 4 },
  { start: 0.14, length: 0.7, from: 659.25, volume: 0.3, decay: 4 },
  { start: 0.28, length: 0.8, from: 783.99, volume: 0.3, decay: 4 },
]);
