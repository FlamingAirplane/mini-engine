// Measures the physics with many moving bodies, through the same calls play mode makes.
//
//   flock -w 1800 .locks/browser.lock node runtime/physics/bench.mjs [bodies]
//
// Prints one JSON object. All times are milliseconds per frame of 1/60 s, on one thread.
// cpuPerFrame is processor time for everything in the frame. Other programs disturb it much less
// than the clock times, so compare that one when the machine is busy.
// Scene: unit boxes in a 10 x 10 x N block, 1.1 m apart, dropped on a floor.

import os from 'node:os';
import { performance } from 'node:perf_hooks';
import { createPhysics } from './physics.js';

const STEP = 1 / 60;
const count = Number(process.argv[2] ?? 1000);
if (!Number.isInteger(count) || count < 1 || count > 20000) throw new RangeError('bodies must be a whole number from 1 to 20000');

const round = (n) => Math.round(n * 1000) / 1000;
function summary(samples) {
  const sorted = Float64Array.from(samples).sort();
  const at = (p) => sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))];
  return { average: round(samples.reduce((a, b) => a + b, 0) / samples.length), median: round(at(0.5)), p95: round(at(0.95)), worst: round(at(1)) };
}

const box = (id, size, rigidbody) => ({ id, components: { collider: { shape: 'box', size, offset: [0, 0, 0], isTrigger: false }, ...(rigidbody && { rigidbody }) } });

let t = performance.now();
const physics = await createPhysics();
const loadMs = round(performance.now() - t);

t = performance.now();
physics.addBody(box('floor', [120, 1, 120]), [0, -0.5, 0], [0, 0, 0, 1], [1, 1, 1]);
for (let i = 0; i < count; i += 1) {
  const position = [((i % 10) - 4.5) * 1.1, 0.5 + Math.floor(i / 100) * 1.1, ((Math.floor(i / 10) % 10) - 4.5) * 1.1];
  physics.addBody(box(`b${i}`, [1, 1, 1], { type: 'dynamic', mass: 1, friction: 0.7, restitution: 0.2 }), position, [0, 0, 0, 1], [1, 1, 1]);
}
const addMs = round(performance.now() - t);

let sum = 0;
let reported = 0;
let events = 0;
const onEvent = () => { events += 1; };
const onMoved = (id, p, q) => { reported += 1; sum += p.x + p.y + p.z + q.w; };

function frames(n, before) {
  const step = [];
  const read = [];
  reported = 0;
  events = 0;
  const cpu = process.cpuUsage();
  for (let i = 0; i < n; i += 1) {
    before?.(i);
    const a = performance.now();
    physics.step(STEP);
    const b = performance.now();
    physics.drainEvents(onEvent);
    physics.forEachMoved(onMoved);
    const c = performance.now();
    step.push(b - a);
    read.push(c - b);
  }
  const used = process.cpuUsage(cpu);
  return { frames: n, cpuPerFrame: round((used.user + used.system) / 1000 / n), step: summary(step), eventsAndPoses: summary(read), posesPerFrame: round(reported / n), eventsPerFrame: round(events / n) };
}

const impulse = { x: 0, y: 0, z: 0 };
const kick = (i) => {
  if (i % 30 !== 0) return;
  for (let k = 0; k < count; k += 1) {
    impulse.x = ((k * 7) % 5) - 2;
    impulse.y = 4;
    impulse.z = ((k * 3) % 5) - 2;
    physics.applyImpulse(`b${k}`, impulse);
  }
};

const falling = frames(120);
const active = frames(300, kick);
frames(900); // let the pile come to rest
const awake = physics.countAwake();
const resting = frames(300);

const target = { id: '', point: { x: 0, y: 0, z: 0 }, normal: { x: 0, y: 0, z: 0 }, distance: 0 };
const origin = { x: 0, y: 50, z: 0 };
const down = { x: 0, y: -1, z: 0 };
let hits = 0;
t = performance.now();
for (let i = 0; i < 20000; i += 1) {
  origin.x = (i % 97) / 10 - 4.8;
  origin.z = (i % 89) / 10 - 4.4;
  if (physics.raycast(origin, down, 100, 0xffff, target)) hits += 1;
}
const rayMicroseconds = round(((performance.now() - t) / 20000) * 1000);
physics.dispose();

if (!Number.isFinite(sum)) throw new Error('a body has a position that is not a number');
console.log(JSON.stringify({
  bodies: count,
  machine: `${os.cpus()[0].model}, ${os.cpus().length} processors, Node ${process.version}`,
  loadAverage: os.loadavg().map(round),
  loadMs,
  addBodiesMs: addMs,
  falling,
  active,
  restingAwakeBodies: awake,
  resting,
  raycastMicroseconds: rayMicroseconds,
  raycastHits: hits,
}, null, 2));
