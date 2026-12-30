// Mini Engine core: headless benchmark. No DOM, no files, no dependencies.

import { Scene } from './scene.js';
import { History } from './history.js';
import { parseScene, serializeScene, buildStandaloneHtml } from './io.js';

const now = () => (typeof performance !== 'undefined' && typeof performance.now === 'function' ? performance.now() : Date.now());

function round(value, digits = 3) {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

function byteLength(text) {
  if (typeof TextEncoder !== 'undefined') return new TextEncoder().encode(text).length;
  return text.length;
}

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function memorySnapshot() {
  if (typeof process === 'undefined' || typeof process.memoryUsage !== 'function') return null;
  if (typeof globalThis.gc === 'function') globalThis.gc();
  const m = process.memoryUsage();
  return { heapUsed: m.heapUsed, rss: m.rss };
}

/**
 * Build a deterministic mixed scene of `entities` entities through commands:
 * one empty group per 10 entities, 8 primitives as children and one light
 * (as two commands: an empty entity plus entity.set components.light).
 * @param {number} entities
 */
export function buildBenchScene(entities = 1000) {
  const scene = new Scene();
  const history = new History(scene);
  const kinds = ['cube', 'sphere', 'cylinder', 'cone', 'plane', 'torus', 'cube', 'sphere'];
  const palette = ['#e2574c', '#f2a541', '#4caf7d', '#3d8bfd', '#9b6bdf', '#d9d9d9'];
  const commands = [];
  let groups = 0;
  let primitives = 0;
  let lights = 0;
  const groupCount = Math.ceil(entities / 10);
  for (let g = 0; g < groupCount; g++) {
    const base = g * 10;
    commands.push({
      type: 'entity.add',
      kind: 'empty',
      id: `grp_${g}`,
      name: `Group ${g}`,
      pos: [(g % 10) * 3, 0, Math.floor(g / 10) * 3],
      tags: ['bench-group'],
    });
    groups++;
    for (let slot = 1; slot < 10 && base + slot < entities; slot++) {
      const parent = `grp_${g}`;
      if (slot === 9) {
        commands.push({ type: 'entity.add', kind: 'empty', id: `light_${g}`, name: `Light ${g}`, parent, pos: [0, 2, 0] });
        commands.push({
          type: 'entity.set',
          id: `light_${g}`,
          path: 'components.light',
          value: g % 2 === 0
            ? { type: 'point', color: '#ffe8c0', intensity: 1.5, distance: 12 }
            : { type: 'directional', color: '#fff4e0', intensity: 1.2, castShadow: g % 20 === 1 },
        });
        lights++;
      } else {
        commands.push({
          type: 'entity.add',
          kind: kinds[(slot - 1) % kinds.length],
          name: `${kinds[(slot - 1) % kinds.length]} ${g}-${slot}`,
          parent,
          pos: [(slot % 3) - 1, 0.25 + (slot % 2) * 0.5, Math.floor(slot / 3) * 0.9],
          scale: [0.8, 0.8, 0.8],
          color: palette[(g + slot) % palette.length],
          tags: slot === 1 ? ['bench-child'] : [],
        });
        primitives++;
      }
    }
  }
  const t0 = now();
  history.execute(commands);
  const buildMs = now() - t0;
  return { scene, history, buildMs, commands: commands.length, groups, primitives, lights };
}

/**
 * Run the benchmark. Returns a plain JSON report.
 * @param {{entities?: number, iterations?: number, repeats?: number, runtimeSource?: string}} [options]
 */
export function runBenchmark({ entities = 1000, iterations = 2000, repeats = 5, runtimeSource = '' } = {}) {
  if (!Number.isInteger(entities) || entities < 10 || entities > 200000) throw new RangeError('bench: entities must be an integer from 10 to 200000.');
  if (!Number.isInteger(iterations) || iterations < 10) throw new RangeError('bench: iterations must be an integer of at least 10.');
  if (!Number.isInteger(repeats) || repeats < 1) throw new RangeError('bench: repeats must be an integer of at least 1.');

  const memBefore = memorySnapshot();

  // 1. Build through commands (one batch).
  const built = buildBenchScene(entities);
  const scene = built.scene;
  const ids = scene.entities.map((e) => e.id);
  const count = ids.length;

  // 2. Serialize and measure scene load (JSON parse + validation + Scene construction).
  const json = serializeScene(scene, { pretty: false });
  const prettyJson = serializeScene(scene, { pretty: true });
  const loadTimes = [];
  for (let r = 0; r < repeats; r++) {
    const t0 = now();
    const loaded = parseScene(json);
    const t1 = now();
    if (loaded.size !== count) throw new Error('bench: loaded scene size mismatch');
    loadTimes.push(t1 - t0);
  }
  const loadMedian = median(loadTimes);

  // 3. Id lookup speed (Map). `sink` keeps the reads observable.
  const lookups = 200000;
  let sink = 0;
  let lookupOpsPerSec = 0;
  {
    const t0 = now();
    for (let i = 0; i < lookups; i++) {
      const entity = scene.get(ids[i % count]);
      if (entity) sink += entity.name.length;
    }
    const elapsed = now() - t0;
    lookupOpsPerSec = elapsed > 0 ? Math.round(lookups / (elapsed / 1000)) : null;
  }

  // 4. entity.move through history (one undo entry per move), then undo and redo all.
  const moveHistory = new History(scene);
  let moveMs = 0;
  {
    const t0 = now();
    for (let i = 0; i < iterations; i++) {
      moveHistory.execute({ type: 'entity.move', id: ids[i % count], by: [0.001, 0, 0] });
    }
    moveMs = now() - t0;
  }
  let undoMs = 0;
  {
    const t0 = now();
    for (let i = 0; i < iterations; i++) moveHistory.undo();
    undoMs = now() - t0;
  }
  let redoMs = 0;
  {
    const t0 = now();
    for (let i = 0; i < iterations; i++) moveHistory.redo();
    redoMs = now() - t0;
  }

  // 5. entity.set (material roughness) through history.
  const setHistory = new History(scene);
  const meshIds = scene.entities.filter((e) => e.components.material).map((e) => e.id);
  const setOps = Math.min(iterations, 2000);
  let setMs = 0;
  {
    const t0 = now();
    for (let i = 0; i < setOps; i++) {
      setHistory.execute({ type: 'entity.set', id: meshIds[i % meshIds.length], path: 'components.material.roughness', value: i % 2 === 0 ? 0.25 : 0.75 });
    }
    setMs = now() - t0;
  }

  // 6. Batched moves: batches of 100 commands, one history entry per batch.
  const batchSize = 100;
  const batches = Math.max(1, Math.floor(iterations / batchSize));
  const batchHistory = new History(scene);
  let batchOps = 0;
  let batchMs = 0;
  {
    const t0 = now();
    for (let b = 0; b < batches; b++) {
      const commands = [];
      for (let k = 0; k < batchSize; k++) {
        commands.push({ type: 'entity.move', id: ids[(b * batchSize + k) % count], by: [0, 0.001, 0] });
      }
      batchHistory.execute(commands);
      batchOps += commands.length;
    }
    batchMs = now() - t0;
  }

  // 7. Standalone HTML export.
  const tExport = now();
  const html = buildStandaloneHtml(scene, { runtimeSource });
  const exportMs = now() - tExport;

  const memAfter = memorySnapshot();
  const perSec = (ops, ms) => (ms > 0 ? Math.round(ops / (ms / 1000)) : null);

  return {
    node: typeof process !== 'undefined' && process.versions ? process.versions.node : null,
    entities: count,
    iterations,
    repeats,
    scene: {
      groups: built.groups,
      primitives: built.primitives,
      lights: built.lights,
      buildCommands: built.commands,
      jsonBytes: byteLength(json),
      prettyJsonBytes: byteLength(prettyJson),
    },
    build: { ms: round(built.buildMs), addOpsPerSec: perSec(built.commands, built.buildMs) },
    load: {
      msMedian: round(loadMedian),
      msMin: round(Math.min(...loadTimes)),
      msMax: round(Math.max(...loadTimes)),
      perSec: perSec(1, loadMedian),
    },
    lookup: { opsPerSec: lookupOpsPerSec, samples: lookups },
    move: {
      ms: round(moveMs),
      opsPerSec: perSec(iterations, moveMs),
      undoMs: round(undoMs),
      undoOpsPerSec: perSec(iterations, undoMs),
      redoMs: round(redoMs),
      redoOpsPerSec: perSec(iterations, redoMs),
    },
    set: { ms: round(setMs), opsPerSec: perSec(setOps, setMs), ops: setOps },
    batchMove: {
      batchSize,
      batches,
      ops: batchOps,
      ms: round(batchMs),
      opsPerSec: perSec(batchOps, batchMs),
    },
    export: { ms: round(exportMs), htmlBytes: byteLength(html) },
    memory: memBefore && memAfter
      ? {
          heapUsedBeforeBytes: memBefore.heapUsed,
          heapUsedAfterBytes: memAfter.heapUsed,
          heapDeltaBytes: memAfter.heapUsed - memBefore.heapUsed,
          rssBytes: memAfter.rss,
        }
      : null,
  };
}
