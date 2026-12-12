/*
 * Labelled pinch/spread report.
 *
 * The guided recorder produces one take with two labelled phases: 20 s of
 * "thumb and index together", a prompt, 20 s of "thumb and index apart". This
 * script answers the only question that matters for that dataset — do the two
 * labels separate, and where should the threshold sit between them:
 *
 *   - per label: the pinch ratio distribution (p05 / p50 / p95), the finger
 *     openness and the thumb reading, so a take that was recorded with the
 *     wrong shape is visible,
 *   - the threshold scan: accuracy of "pinch ratio <= t" against the label for
 *     every t, the best t, the plateau where the accuracy stays at its maximum,
 *     and what the shipped threshold (0.6) scores,
 *   - the production replay: the same MetricSmoother + PinchTracker the browser
 *     runs, so the report also says what the page would have decided.
 *
 * Usage:
 *   node scripts/labeled-report.mjs                 # newest labelled-session
 *   node scripts/labeled-report.mjs <file>
 *   node scripts/labeled-report.mjs --timeline      # per-second table
 *   node scripts/labeled-report.mjs --json          # machine readable
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  DEFAULT_THRESHOLDS,
  MetricSmoother,
  PinchTracker,
  measureHand,
} from '../src/core/hand-metrics.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const CAPTURES = path.join(HERE, '..', 'captures');

const args = process.argv.slice(2);
const flags = new Set(args.filter((arg) => arg.startsWith('--')));
const explicit = args.find((arg) => !arg.startsWith('--'));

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

function findTake() {
  if (explicit) return path.resolve(explicit);
  if (!fs.existsSync(CAPTURES)) return null;
  const files = fs
    .readdirSync(CAPTURES)
    .filter((name) => name.endsWith('.json'))
    .map((name) => path.join(CAPTURES, name))
    .sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs);
  return files.find((file) => JSON.parse(fs.readFileSync(file, 'utf8')).kind === 'labeled-session') || null;
}

const file = findTake();
if (!file || !fs.existsSync(file)) {
  console.log('no labelled-session capture found — record one at /guided.html first');
  process.exit(0);
}

const data = JSON.parse(fs.readFileSync(file, 'utf8'));
const aspect = data.video?.aspect ?? 4 / 3;
const samples = data.labeled?.samples || [];
if (!samples.length) {
  console.log(`${path.basename(file)} has no labelled frames`);
  process.exit(0);
}

/* ------------------------------ measurements ------------------------------ */

const rows = [];
const smoother = new MetricSmoother();
for (const sample of samples) {
  const raw = measureHand(toPoints(sample.landmarks), { aspect });
  if (!raw) continue;
  const smoothed = smoother.push(raw);
  rows.push({ label: sample.label, t: sample.t, raw, smoothed });
}

const byLabel = { pinch: [], spread: [] };
for (const row of rows) byLabel[row.label]?.push(row);

const stat = (values, q) => quantile(values, q);
// `thumb` is a per-finger object ({straight, pipAngle, dipAngle}), not a scalar.
const thumbStraight = (row) => {
  const thumb = row.raw?.thumb;
  if (typeof thumb === 'number') return thumb;
  return typeof thumb?.straight === 'number' ? thumb.straight : 0;
};
const describe = (group) => {
  const ratio = group.map((row) => row.smoothed.pinchRatio);
  return {
    frames: group.length,
    ratio: {
      p05: stat(ratio, 0.05),
      p50: stat(ratio, 0.5),
      p95: stat(ratio, 0.95),
      min: Math.min(...ratio),
      max: Math.max(...ratio),
    },
    open: stat(group.map((row) => row.smoothed.straightMean), 0.5),
    thumb: stat(group.map(thumbStraight), 0.5),
  };
};

const pinch = describe(byLabel.pinch);
const spread = describe(byLabel.spread);

/* --------------------------- threshold calibration ------------------------ */

function accuracyAt(threshold) {
  let hits = 0;
  for (const row of rows) {
    const guess = row.smoothed.pinchRatio <= threshold;
    if (guess === (row.label === 'pinch')) hits += 1;
  }
  return hits / rows.length;
}

const scan = [];
for (let step = 30; step <= 130; step += 1) {
  const threshold = step / 100;
  scan.push({ threshold, accuracy: accuracyAt(threshold) });
}
const best = scan.reduce((top, item) => (item.accuracy > top.accuracy ? item : top), scan[0]);
let plateauLow = best.threshold;
let plateauHigh = best.threshold;
while (plateauLow - 0.01 >= 0.3 && accuracyAt(Number((plateauLow - 0.01).toFixed(2))) === best.accuracy) {
  plateauLow = Number((plateauLow - 0.01).toFixed(2));
}
while (plateauHigh + 0.01 <= 1.3 && accuracyAt(Number((plateauHigh + 0.01).toFixed(2))) === best.accuracy) {
  plateauHigh = Number((plateauHigh + 0.01).toFixed(2));
}
const shipped = {
  threshold: DEFAULT_THRESHOLDS.pinchOn,
  accuracy: accuracyAt(DEFAULT_THRESHOLDS.pinchOn),
};

/* --------------------------- production replay ---------------------------- */

const replaySmoother = new MetricSmoother();
const tracker = new PinchTracker();
let pinchingFrames = 0;
let pinchingHits = 0;
let spreadFrames = 0;
let spreadHits = 0;
const events = [];
for (const sample of samples) {
  const raw = measureHand(toPoints(sample.landmarks), { aspect });
  if (!raw) continue;
  const features = replaySmoother.push(raw);
  for (const event of tracker.update(features, sample.t, DEFAULT_THRESHOLDS)) {
    events.push({ ...event, label: sample.label, t: sample.t });
  }
  if (sample.label === 'pinch') {
    pinchingFrames += 1;
    if (tracker.pinching) pinchingHits += 1;
  } else {
    spreadFrames += 1;
    if (!tracker.pinching) spreadHits += 1;
  }
}

/* --------------------------------- output -------------------------------- */

const pct = (value) => `${(value * 100).toFixed(1)}%`;
const phases = data.labeled?.phases || [];

if (flags.has('--json')) {
  console.log(
    JSON.stringify(
      {
        file: path.basename(file),
        frames: rows.length,
        phases,
        labels: { pinch, spread },
        threshold: {
          scan,
          best,
          plateau: { low: plateauLow, high: plateauHigh },
          shipped,
        },
        replay: {
          pinchingAccuracy: pinchingFrames ? pinchingHits / pinchingFrames : 0,
          spreadAccuracy: spreadFrames ? spreadHits / spreadFrames : 0,
          events,
        },
      },
      null,
      2,
    ),
  );
  process.exit(0);
}

console.log(
  `${path.basename(file)} · ${rows.length} 帧 · ${((data.labeled?.durationMs || 0) / 1000).toFixed(1)} 秒`,
);
for (const phase of phases) {
  console.log(
    `  ${phase.name || phase.label}  ${phase.seconds.toFixed(1)} 秒 · ${phase.frames} 帧 · 手可见 ${pct(phase.detectRate)}` +
      (phase.endedEarly ? ' · 提前结束' : ''),
  );
}
for (const warning of data.warnings || []) console.log(`  ⚠ ${warning}`);

console.log('\nlabel    frames   ratio p05   p50   p95     min   max    open    thumb');
for (const [label, group] of [
  ['捏合', pinch],
  ['分开', spread],
]) {
  if (!group.frames) continue;
  const r = group.ratio;
  console.log(
    [
      label.padEnd(6),
      String(group.frames).padStart(7),
      r.p05.toFixed(2).padStart(8),
      r.p50.toFixed(2).padStart(5),
      r.p95.toFixed(2).padStart(5),
      r.min.toFixed(2).padStart(6),
      r.max.toFixed(2).padStart(5),
      group.open.toFixed(2).padStart(7),
      group.thumb.toFixed(2).padStart(8),
    ].join('  '),
  );
}

const gap =
  pinch.frames && spread.frames ? spread.ratio.p05 - pinch.ratio.p95 : Number.NaN;
console.log(
  `\n两类的空档：捏合 p95 ${pinch.ratio.p95.toFixed(2)} → 分开 p05 ${spread.ratio.p05.toFixed(2)}` +
    `（间隔 ${Number.isNaN(gap) ? 'n/a' : gap.toFixed(2)}）`,
);

const wrongAtShipped = Math.round((1 - shipped.accuracy) * rows.length);
const pinchOn = DEFAULT_THRESHOLDS.pinchOn;
const pinchOff = DEFAULT_THRESHOLDS.pinchOff;
const share = (group, test) =>
  group.length ? group.filter((row) => test(row.smoothed.pinchRatio)).length / group.length : 0;

console.log('\n单阈值诊断（只看捏合比、不加迟滞；用来判断两类分不分得开）');
console.log(
  `  单阈值最佳 ${best.threshold.toFixed(2)}  准确率 ${pct(best.accuracy)}` +
    `（${plateauLow.toFixed(2)}–${plateauHigh.toFixed(2)} 之间同样准）`,
);
console.log(
  `  生产用的「进入」阈值 ${pinchOn.toFixed(2)} 单独用只有 ${pct(shipped.accuracy)} 准（判错 ${wrongAtShipped}/${rows.length} 帧）——` +
    `因为它带迟滞：进入 ≤ ${pinchOn.toFixed(2)} 连续 2 帧，退出 ≥ ${pinchOff.toFixed(2)} 连续 3 帧，中间仍算捏住`,
);
console.log(
  `  捏合帧里能触发「进入」的（≤ ${pinchOn.toFixed(2)}）：${pct(share(byLabel.pinch, (v) => v <= pinchOn))}` +
    ` · 分开帧里能触发「退出」的（≥ ${pinchOff.toFixed(2)}）：${pct(share(byLabel.spread, (v) => v >= pinchOff))}`,
);
if (pinch.frames && pinch.ratio.p95 > pinchOn) {
  console.log(
    `  ⚠ 捏合 p95 ${pinch.ratio.p95.toFixed(2)} 已高于进入阈值，捏得不够紧时只能靠迟滞维持`,
  );
}

console.log('\n生产管线回放（MetricSmoother + PinchTracker，就是网页跑的那套）');
console.log(
  `  捏住帧判对 ${pinchingFrames ? pct(pinchingHits / pinchingFrames) : 'n/a'}（${pinchingHits}/${pinchingFrames}）` +
    ` · 分开帧判对 ${spreadFrames ? pct(spreadHits / spreadFrames) : 'n/a'}（${spreadHits}/${spreadFrames}）`,
);
const counts = events.reduce((map, event) => {
  map[event.type] = (map[event.type] || 0) + 1;
  return map;
}, {});
console.log(`  事件：${Object.entries(counts).map(([type, n]) => `${type} ${n}`).join(' · ') || '(none)'}`);

if (flags.has('--timeline')) {
  console.log('\nt(s)  label    ratio   machine   event');
  const buckets = new Map();
  for (const sample of samples) {
    const slot = Math.floor(sample.t / 1000);
    if (!buckets.has(slot)) buckets.set(slot, { pinch: 0, spread: 0, ratio: [], machine: [] });
    const bucket = buckets.get(slot);
    bucket[sample.label] += 1;
    const raw = measureHand(toPoints(sample.landmarks), { aspect });
    if (raw) bucket.ratio.push(raw.pinchRatio);
  }
  for (const row of rows) {
    const bucket = buckets.get(Math.floor(row.t / 1000));
    if (bucket) bucket.machine.push(row.smoothed.pinchRatio <= DEFAULT_THRESHOLDS.pinchOn);
  }
  for (const [slot, bucket] of [...buckets.entries()].sort((a, b) => a[0] - b[0])) {
    const label = bucket.pinch >= bucket.spread ? 'pinch' : 'spread';
    const mean = bucket.ratio.reduce((a, b) => a + b, 0) / Math.max(1, bucket.ratio.length);
    const machine = bucket.machine.filter(Boolean).length / Math.max(1, bucket.machine.length);
    const here = events.filter((event) => Math.floor(event.t / 1000) === slot);
    console.log(
      [
        String(slot).padStart(4),
        label.padEnd(7),
        mean.toFixed(2).padStart(6),
        (machine > 0.5 ? '捏住' : '张开').padStart(7),
        here.map((event) => event.type).join(','),
      ].join('  '),
    );
  }
}
