/*
 * How far the hand actually travels on screen.
 *
 * The aim cursor is a 1:1 copy of the hand's position in the camera frame, so
 * the reachable part of the screen is only as wide as the hand's own sweep.
 * This script measures that sweep from the recordings (`captures/*.json`) and
 * proposes the gain that makes a comfortable hand sweep cover the whole ball
 * cloud — the number `AIM_GAIN` in src/core/aim.js is set from.
 *
 * Framing: the hand NDC lives in [-1, 1] per axis (2.0 wide). The cloud's balls
 * sit inside roughly ±0.75 NDC horizontally and ±0.55 vertically on a desktop
 * frame; a phone squeezes x to about ±0.4. "Comfortable sweep" below is the
 * p5..p95 span of the recorded hand — the part of the range you can hit
 * reliably without reaching to the edge of the picture.
 *
 * Usage: node scripts/aim-range.mjs [--json]
 *
 * The captures directory is gitignored; with no recordings the script says so
 * and exits 0.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { measureHand } from '../src/core/hand-metrics.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const CAPTURES = path.join(HERE, '..', 'captures');
const TARGET = { x: 0.75, y: 0.55 };

function toPoints(flat) {
  const points = [];
  for (let i = 0; i < 21; i += 1) {
    points.push({ x: flat[i * 3], y: flat[i * 3 + 1], z: flat[i * 3 + 2] || 0 });
  }
  return points;
}

function quantile(values, q) {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.round(q * (sorted.length - 1))))];
}

/** One recorded frame → the two aim points the app uses. */
function aimPoints(sample, aspect) {
  const raw = measureHand(toPoints(sample.landmarks), { aspect });
  if (!raw) return null;
  return { tip: raw.ndc, pinch: raw.pinchNdc };
}

function loadFrames() {
  if (!fs.existsSync(CAPTURES)) return [];
  const out = [];
  for (const file of fs.readdirSync(CAPTURES).filter((name) => name.endsWith('.json'))) {
    const data = JSON.parse(fs.readFileSync(path.join(CAPTURES, file), 'utf8'));
    const aspect = data.video?.aspect ?? 4 / 3;
    const push = (name, kind, samples) => {
      for (const sample of samples) {
        const points = aimPoints(sample, aspect);
        if (!points) continue;
        out.push({
          file: file.slice(0, 30),
          name,
          kind,
          aspect,
          label: sample.step || sample.phase || '',
          t: sample.t,
          tip: points.tip,
          pinch: points.pinch,
        });
      }
    };
    if (Array.isArray(data.rounds)) {
      data.rounds.forEach((round) => push(`${file.slice(18, 26)} · ${round.label}`, 'labeled', round.samples));
      continue;
    }
    const practice = data.practice || data.spread;
    if (practice?.samples) push(`${file.slice(18, 26)} · ${data.kind}`, data.kind || 'practice', practice.samples);
    if (data.free?.samples) {
      push(`${file.slice(18, 26)} · free`, 'free', data.free.samples.map((sample) => ({ ...sample, step: 'free' })));
    }
  }
  return out;
}

const frames = loadFrames();

/*
 * A dedicated sweep ("测瞄准范围" in tools/capture) carries its own summary: the
 * gain the take implies, phase by phase. Printing it next to the numbers
 * recomputed from the landmarks is the check that the page and the offline
 * tools agree.
 */
function runAimTakes() {
  if (!fs.existsSync(CAPTURES)) return 0;
  const takes = fs
    .readdirSync(CAPTURES)
    .filter((name) => name.endsWith('.json'))
    .map((name) => path.join(CAPTURES, name))
    .map((file) => ({ file, data: JSON.parse(fs.readFileSync(file, 'utf8')) }))
    .filter(({ data }) => data.kind === 'aim-range');

  for (const { file, data } of takes) {
    const phases = {};
    for (const sample of data.aim.samples) {
      (phases[sample.phase] ||= []).push(sample);
    }
    const range = (samples, pick) => {
      const values = samples.map(pick);
      return `${quantile(values, 0.05).toFixed(2)}..${quantile(values, 0.95).toFixed(2)}`;
    };
    console.log(`${path.basename(file)} · ${data.aim.frames} frames`);
    if (phases['x-open']) console.log(`  open   x ${range(phases['x-open'], (s) => s.ndc[0])}`);
    if (phases['x-pinch']) console.log(`  pinch  x ${range(phases['x-pinch'], (s) => s.pinchNdc[0])}`);
    if (phases['y-pinch']) console.log(`  pinch  y ${range(phases['y-pinch'], (s) => s.pinchNdc[1])}`);
    if (phases.hold) {
      console.log(
        `  hold   x ${quantile(phases.hold.map((s) => s.pinchNdc[0]), 0.5).toFixed(2)}` +
          `  y ${quantile(phases.hold.map((s) => s.pinchNdc[1]), 0.5).toFixed(2)}`,
      );
    }
    console.log(
      `  recorded reach ${data.aim.reach.x} x / ${data.aim.reach.y} y · ` +
        `suggested gain ${data.aim.suggested.gain}`,
    );
  }
  return takes.length;
}

if (!frames.length) {
  const takes = runAimTakes();
  if (!takes) console.log('no captures/*.json found — nothing to measure');
  process.exit(0);
}

runAimTakes();

/*
 * The "move" step of the calibration rounds is the only segment where the user
 * was explicitly asked to sweep the hand across its range, and it was recorded
 * at three distances. Everything else is held in one place, so pooling it would
 * understate the reach.
 */
const sweeps = frames.filter((frame) => frame.label === 'move');
const pool = sweeps.length ? sweeps : frames;

function report(label, values) {
  const xs = values.map((frame) => frame.tip.x);
  const ys = values.map((frame) => frame.tip.y);
  const pxs = values.map((frame) => frame.pinch.x);
  const pys = values.map((frame) => frame.pinch.y);
  const span = (list) => quantile(list, 0.95) - quantile(list, 0.05);
  console.log(
    `${label.padEnd(26)} n=${String(values.length).padStart(5)}  ` +
      `index x ${quantile(xs, 0.05).toFixed(2)}..${quantile(xs, 0.95).toFixed(2)} (span ${span(xs).toFixed(2)})  ` +
      `y ${quantile(ys, 0.05).toFixed(2)}..${quantile(ys, 0.95).toFixed(2)} (span ${span(ys).toFixed(2)})  ` +
      `pinch x ${quantile(pxs, 0.05).toFixed(2)}..${quantile(pxs, 0.95).toFixed(2)} (span ${span(pxs).toFixed(2)})  ` +
      `y ${quantile(pys, 0.05).toFixed(2)}..${quantile(pys, 0.95).toFixed(2)} (span ${span(pys).toFixed(2)})`,
  );
  return { xs, ys, pxs, pys, spanX: span(xs), spanY: span(ys), spanPX: span(pxs), spanPY: span(pys) };
}

console.log(`measured ${frames.length} frames from ${new Set(frames.map((f) => f.file)).size} recordings\n`);

const byFile = new Map();
for (const frame of pool) {
  if (!byFile.has(frame.name)) byFile.set(frame.name, []);
  byFile.get(frame.name).push(frame);
}
const stats = [];
for (const [name, values] of byFile) stats.push(report(name, values));

report('pooled', pool);

/*
 * Where the user rests the hand: the "hold still" step of each calibration
 * round. Aiming is absolute, so this is the hand position that should sit at
 * the centre of the screen — it is the origin the gain scales around. Taking it
 * from the recordings beats assuming 0 (their hand is not perfectly centred in
 * the frame).
 */
const stills = frames.filter((frame) => frame.label === 'still');
if (stills.length) {
  const medOf = (list) => quantile(list, 0.5);
  console.log(
    `\nresting hand (${stills.length} still frames): ` +
      `x ${medOf(stills.map((f) => f.tip.x)).toFixed(2)}  y ${medOf(stills.map((f) => f.tip.y)).toFixed(2)}  ` +
      `pinch x ${medOf(stills.map((f) => f.pinch.x)).toFixed(2)}  pinch y ${medOf(stills.map((f) => f.pinch.y)).toFixed(2)}`,
  );
}

// Gain: how much larger the screen may be for the same hand travel. Use the
// median sweep across recordings so one oddly small take cannot set the gain.
const med = (values) => quantile(values, 0.5);
const reachX = Math.max(0.12, med(stats.map((stat) => stat.spanX)));
const reachY = Math.max(0.12, med(stats.map((stat) => stat.spanY)));
const gainX = TARGET.x / reachX;
const gainY = TARGET.y / reachY;
const gain = Math.min(4, Math.max(1, (gainX + gainY) / 2));

console.log(
  `\ncomfortable sweep   x ${reachX.toFixed(2)} NDC   y ${reachY.toFixed(2)} NDC` +
    `\ntarget cloud        x ±${TARGET.x.toFixed(2)}   y ±${TARGET.y.toFixed(2)}` +
    `\nsuggested aim gain  x ${gainX.toFixed(2)}   y ${gainY.toFixed(2)}   single ${gain.toFixed(2)}`,
);

// Where the hand sits when the user believes they are "in the middle": the
// origin the gain scales around. It is not necessarily 0 — a hand held a little
// to the left of the frame would otherwise push the whole cloud off-centre.
const originX = med(pool.map((frame) => frame.tip.x));
const originY = med(pool.map((frame) => frame.tip.y));
console.log(
  `hand centre         x ${originX.toFixed(2)}   y ${originY.toFixed(2)}` +
    `\n\nprojects:\n  x: ${originX.toFixed(2)} ± ${reachX.toFixed(2)} → ` +
    `${(originX + (quantile(pool.map((f) => f.tip.x), 0.05) - originX) * gain).toFixed(2)} .. ` +
    `${(originX + (quantile(pool.map((f) => f.tip.x), 0.95) - originX) * gain).toFixed(2)}`,
);

if (process.argv.includes('--json')) {
  console.log(
    JSON.stringify(
      { frames: frames.length, reachX, reachY, gainX, gainY, gain, originX, originY },
      null,
      2,
    ),
  );
}
