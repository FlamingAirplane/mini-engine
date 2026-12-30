// Makes examples/rays/hiss.wav: one second of soft white noise, 44100 Hz mono, 16-bit, to loop.
// A steady, broadband sound, so the ray-sound tests can measure how much of the top end gets through.
// Made by this script, so it carries no outside licence: CC0 1.0 (public domain). Run: node examples/rays/make-hiss.mjs
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const RATE = 44100;
const SECONDS = 1;
const AMPLITUDE = 0.25;
let seed = 12345; // fixed seed: the same file every time
const next = () => {
  seed = (seed * 1103515245 + 12345) >>> 0;
  return seed / 0x80000000 - 1; // -1..1
};

const samples = new Int16Array(RATE * SECONDS);
for (let i = 0; i < samples.length; i++) samples[i] = Math.round(next() * AMPLITUDE * 32767);

const data = Buffer.from(samples.buffer);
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

const out = path.join(path.dirname(fileURLToPath(import.meta.url)), 'hiss.wav');
writeFileSync(out, Buffer.concat([header, data]));
console.log(`wrote ${out}`);
