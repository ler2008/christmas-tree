/**
 * Analyse a captured gesture dataset and report how the shipped defaults would
 * behave on this real hand, next to the thresholds fitted from the same data.
 *
 * Usage: node scripts/analyze-capture.mjs [path-to-json]
 */
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DEFAULT_THRESHOLDS, classifyFrame, STATES } from '../src/core/hand-metrics.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const CAPTURE_DIR = path.join(ROOT, 'captures');

const pct = (v) => `${(v * 100).toFixed(1)}%`;
const round = (v, d = 3) => Number(v.toFixed(d));

function stats(values) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const q = (r) => {
    const i = Math.min(sorted.length - 1, Math.max(0, (sorted.length - 1) * r));
    const lo = Math.floor(i);
    const hi = Math.ceil(i);
    return lo === hi ? sorted[lo] : sorted[lo] + (sorted[hi] - sorted[lo]) * (i - lo);
  };
  return {
    n: values.length,
    min: sorted[0],
    p5: q(0.05),
    p50: q(0.5),
    p95: q(0.95),
    max: sorted[sorted.length - 1],
    mean: values.reduce((s, v) => s + v, 0) / values.length,
  };
}

function percentile(values, ratio) {
  const sorted = [...values].sort((a, b) => a - b);
  if (!sorted.length) return 0;
  const i = Math.min(sorted.length - 1, Math.max(0, (sorted.length - 1) * ratio));
  const lo = Math.floor(i);
  const hi = Math.ceil(i);
  return lo === hi ? sorted[lo] : sorted[lo] + (sorted[hi] - sorted[lo]) * (i - lo);
}

function toFeatures(sample) {
  const straight = sample.straight || [0, 0, 0, 0];
  return {
    straightMin: sample.straightMin ?? Math.min(...straight),
    straightMax: sample.straightMax ?? Math.max(...straight),
    straightMean: sample.straightMean ?? straight.reduce((s, v) => s + v, 0) / straight.length,
    thumb: { straight: sample.thumb ?? 1 },
    thumbReach: sample.thumbReach ?? 1.2,
    pinchRatio: sample.pinch,
    pinchReach: sample.pinchReach ?? 1,
    palmWidth: sample.palm,
    facing: sample.facing,
  };
}

/** Replay a round in time order so enter/stay hysteresis behaves like the app. */
function replay(samples, thresholds) {
  const counts = new Map();
  let prev = STATES.NONE;
  for (const sample of samples) {
    const { state } = classifyFrame(toFeatures(sample), prev, thresholds);
    prev = state;
    const key = `${sample.step}:${state}`;
    counts.set(key, (counts.get(key) || 0) + 1);
  }
  return counts;
}

const EXPECTED = { open: 'OPEN', fist: 'FIST' };

function reportPractice(file, data) {
  const p = data.practice || {};
  const samples = p.samples || [];
  console.log(`file        ${path.basename(file)}`);
  console.log(`kind        pinch-practice  target=${p.target}  frames=${samples.length}  green=${p.greenFrames}`);
  if (!samples.length) {
    console.log('no frames recorded');
    return;
  }
  const ratios = samples.map((s) => s.pinch);
  const dist = stats(ratios);
  console.log(
    `pinch ratio min=${round(dist.min)} p05=${round(dist.p5)} p50=${round(dist.p50)} p95=${round(dist.p95)} max=${round(dist.max)}`,
  );
  const green = samples.filter((s) => s.green);
  if (!green.length) {
    console.log(`no frame reached ${p.target}: the tips never came together`);
    return;
  }
  const index = stats(green.map((s) => s.straight[0]));
  const others = stats(green.map((s) => (s.straight[1] + s.straight[2] + s.straight[3]) / 3));
  const reach = stats(green.map((s) => s.pinchReach));
  console.log(
    `green frames n=${green.length}  index straight=${round(index.p50)}  other three=${round(others.p50)}  pinchReach=${round(reach.p50)}`,
  );
  let best = 0;
  let run = 0;
  for (const s of samples) {
    run = s.green ? run + 1 : 0;
    best = Math.max(best, run);
  }
  console.log(`longest continuous green run = ${best} frames (~${(best * (data.collector?.detectIntervalMs || 45) / 1000).toFixed(2)} s)`);
}

async function pickFile(argv) {
  if (argv) return path.resolve(argv);
  const names = (await readdir(CAPTURE_DIR)).filter((n) => n.endsWith('.json')).sort();
  if (!names.length) throw new Error(`no capture json in ${CAPTURE_DIR}`);
  return path.join(CAPTURE_DIR, names[names.length - 1]);
}

async function main() {
  const file = await pickFile(process.argv[2]);
  const data = JSON.parse(await readFile(file, 'utf8'));
  if (data.kind === 'pinch-practice') {
    reportPractice(file, data);
    return;
  }
  const rounds = data.rounds || [];
  const allSamples = rounds.flatMap((r) => r.samples || []);

  console.log(`file        ${path.basename(file)}`);
  console.log(`created     ${data.createdAt}`);
  console.log(`video       ${data.video?.width}x${data.video?.height} aspect=${round(data.video?.aspect || 0, 4)}`);
  console.log(`frames      ${allSamples.length}  rounds=${rounds.length}  detectRate=${pct(data.collector?.detectRate || 0)}`);
  console.log(`agent       ${data.collector?.detectIntervalMs}ms interval, ema=${data.collector?.emaAlpha}`);
  console.log('');

  const steps = ['open', 'fist', 'pinch', 'move', 'still'];
  console.log('step    n    straightMean(p5/p50/p95)      straightMin(p50)  pinch(p5/p50/p95)     palm(p50)  jitter');
  for (const step of steps) {
    const rows = allSamples.filter((s) => s.step === step);
    if (!rows.length) {
      console.log(`${step.padEnd(6)}  0   --`);
      continue;
    }
    const sm = stats(rows.map((r) => r.straightMean));
    const smin = stats(rows.map((r) => r.straightMin ?? Math.min(...r.straight)));
    const pin = stats(rows.map((r) => r.pinch));
    const palm = stats(rows.map((r) => r.palm));
    const deltas = rows.slice(1).map((r, i) => Math.abs(r.palm - rows[i].palm));
    console.log(
      `${step.padEnd(6)} ${String(rows.length).padStart(3)}   ` +
        `${round(sm.p5, 2)}/${round(sm.p50, 2)}/${round(sm.p95, 2)}`.padEnd(16) +
        `        ${round(smin.p50, 2)}`.padEnd(19) +
        `${round(pin.p5, 2)}/${round(pin.p50, 2)}/${round(pin.p95, 2)}`.padEnd(22) +
        `${round(palm.p50, 4)}`.padEnd(11) +
        `${round(percentile(deltas, 0.9), 4)}`,
    );
  }
  console.log('');

  const openMeans = allSamples.filter((s) => s.step === 'open').map((s) => s.straightMean);
  const fistMeans = allSamples.filter((s) => s.step === 'fist').map((s) => s.straightMean);
  const openMin = allSamples.filter((s) => s.step === 'open').map((s) => s.straightMin ?? Math.min(...s.straight));
  const fistMax = allSamples.filter((s) => s.step === 'fist').map((s) => s.straightMax ?? Math.max(...s.straight));
  if (openMeans.length && fistMeans.length) {
    const o = stats(openMeans);
    const f = stats(fistMeans);
    console.log(`gap(mean)   open p5=${round(o.p5, 3)} fist p95=${round(f.p95, 3)}  separation=${round(o.p5 - f.p95, 3)}`);
    const om = stats(openMin);
    const fx = stats(fistMax);
    console.log(
      `gap(openMin vs fistMax)  openMin p5=${round(om.p5, 3)}  fistMax p95=${round(fx.p95, 3)}  separation=${round(om.p5 - fx.p95, 3)}`,
    );
  }
  console.log('');

  const fitted = data.combined?.thresholds || {};
  const keys = ['openEnter', 'openStay', 'fistEnter', 'fistStay', 'pinchOn', 'pinchOff', 'rotateDeadZone'];
  console.log('threshold      default   fitted');
  for (const key of keys) {
    const d = DEFAULT_THRESHOLDS[key];
    const f = fitted[key];
    const flag = typeof f === 'number' && typeof d === 'number' && Math.abs(f - d) > Math.max(0.02, Math.abs(d) * 0.15) ? '  <-- differs' : '';
    console.log(`${key.padEnd(14)} ${String(d).padEnd(9)} ${String(f)}${flag}`);
  }
  console.log('');

  for (const [label, thresholds] of [
    ['default', DEFAULT_THRESHOLDS],
    ['fitted', { ...DEFAULT_THRESHOLDS, ...fitted }],
  ]) {
    const counts = new Map();
    for (const r of rounds) {
      for (const [key, value] of replay(r.samples || [], thresholds)) {
        counts.set(key, (counts.get(key) || 0) + value);
      }
    }
    console.log(`--- replay with ${label} thresholds ---`);
    for (const step of steps) {
      const total = allSamples.filter((s) => s.step === step).length;
      if (!total) continue;
      const parts = ['NONE', 'OPEN', 'FIST'].map((state) => {
        const n = counts.get(`${step}:${state}`) || 0;
        return `${state} ${pct(n / total).padStart(6)}`;
      });
      const expected = EXPECTED[step];
      const hit = expected ? (counts.get(`${step}:${expected}`) || 0) / total : null;
      const verdict = hit === null ? '' : hit >= 0.95 ? ' OK' : hit >= 0.8 ? ' weak' : ' FAIL';
      console.log(`${step.padEnd(6)} ${parts.join('  ')}${verdict}`);
    }
    console.log('');
  }

  const misses = [];
  for (const step of Object.keys(EXPECTED)) {
    const total = allSamples.filter((s) => s.step === step).length;
    const counts = new Map();
    for (const r of rounds) {
      for (const [key, value] of replay(r.samples || [], DEFAULT_THRESHOLDS)) {
        counts.set(key, (counts.get(key) || 0) + value);
      }
    }
    const hit = counts.get(`${step}:${EXPECTED[step]}`) || 0;
    if (total && hit / total < 0.95) misses.push(`${step} -> ${EXPECTED[step]} only ${pct(hit / total)}`);
  }
  if (misses.length) {
    console.log(`defaults need work: ${misses.join('; ')}`);
  } else {
    console.log('defaults classify this hand correctly (>=95% per labeled step)');
  }
}

main().catch((error) => {
  console.error(error.stack || error.message);
  process.exit(1);
});
