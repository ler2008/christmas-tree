/*
 * Dataset audit.
 *
 * `captures/` collects every take the recorder pages produce, and after a few
 * rounds of tuning it holds takes that no longer serve a purpose: synthetic
 * files written by the pages' own `?selftest`, takes that never saw the hand,
 * the same gesture recorded twice because the first attempt was not trusted,
 * and older takes that a newer one supersedes.
 *
 * This script lists them with their real numbers and one verdict each:
 *
 *   keep      needed — it is the source of a number the product ships with, or
 *             the only take of its kind
 *   review    usable but redundant; keeping it costs nothing, and deleting it
 *             loses a real hand position
 *   reject    unusable or synthetic — safe to drop
 *
 * `--apply` moves the rejects out of the working set into `captures/_unused/`
 * (nothing is lost, the analysis scripts only read `captures/*.json`), and
 * `--purge` deletes `_unused/` for good.
 *
 * Usage:
 *   node scripts/dataset-audit.mjs
 *   node scripts/dataset-audit.mjs --apply
 *   node scripts/dataset-audit.mjs --purge
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const CAPTURES = path.join(HERE, '..', 'captures');
const UNUSED = path.join(CAPTURES, '_unused');

const args = process.argv.slice(2);
const apply = args.includes('--apply');
const purge = args.includes('--purge');

const MIN_DETECT_RATE = 0.7;
const MIN_DURATION_MS = 6000;

function samplesOf(data) {
  if (Array.isArray(data.rounds)) {
    return data.rounds.flatMap((round) => round.samples || round.record?.samples || []);
  }
  for (const key of ['free', 'practice', 'spread', 'aim', 'labeled']) {
    if (Array.isArray(data[key]?.samples)) return data[key].samples;
  }
  return [];
}

function durationOf(data) {
  if (Number.isFinite(data.labeled?.durationMs)) return data.labeled.durationMs;
  if (Number.isFinite(data.free?.durationMs)) return data.free.durationMs;
  const samples = samplesOf(data);
  if (!samples.length) return 0;
  const last = samples[samples.length - 1];
  return Number.isFinite(last?.t) ? last.t : 0;
}

function detectRateOf(data) {
  const rate = data.collector?.detectRate;
  if (Number.isFinite(rate)) return rate;
  const samples = samplesOf(data);
  return samples.length ? null : 0;
}

function phasesOf(data) {
  return data.labeled?.phases?.map((phase) => `${phase.label}:${phase.frames}`) || [];
}

/**
 * A take written by `?selftest` has one frozen set of landmarks repeated on
 * every frame: no camera ever produced it, and replaying it would teach the
 * analyser nothing.
 */
function isSynthetic(samples) {
  if (samples.length < 8) return false;
  const shape = (sample) => (sample.landmarks || []).join(',');
  const first = shape(samples[0]);
  if (!first) return false;
  return samples.every((sample) => shape(sample) === first);
}

/** Identical gesture data under different file names: compare the readings. */
function fingerprint(samples) {
  const readings = samples
    .map((sample) => `${(sample.pinch ?? 0).toFixed(2)}:${(sample.straightMin ?? 0).toFixed(2)}`)
    .join('|');
  return crypto.createHash('sha1').update(readings).digest('hex').slice(0, 12);
}

function load() {
  if (!fs.existsSync(CAPTURES)) return [];
  return fs
    .readdirSync(CAPTURES)
    .filter((name) => name.endsWith('.json'))
    .sort()
    .map((name) => {
      const file = path.join(CAPTURES, name);
      const data = JSON.parse(fs.readFileSync(file, 'utf8'));
      const samples = samplesOf(data);
      const kind = data.kind || 'calibration';
      const frames = samples.length;
      const durationMs = durationOf(data);
      const detectRate = detectRateOf(data);
      const problems = [];
      if (isSynthetic(samples)) problems.push('合成数据（?selftest 写出来的）');
      if (!frames) problems.push('没有任何帧');
      if (frames && durationMs && durationMs < MIN_DURATION_MS) {
        problems.push(`只有 ${(durationMs / 1000).toFixed(1)} 秒`);
      }
      if (Number.isFinite(detectRate) && frames && detectRate < MIN_DETECT_RATE) {
        problems.push(`手可见只有 ${(detectRate * 100).toFixed(0)}%`);
      }
      if (frames && samples.some((sample) => (sample.landmarks || []).length !== 63)) {
        problems.push('有帧缺 21 个关键点');
      }
      return {
        name,
        kind,
        frames,
        durationMs,
        detectRate,
        phases: phasesOf(data),
        createdAt: data.createdAt || '',
        mtimeMs: fs.statSync(file).mtimeMs,
        problems,
        fingerprint: frames ? fingerprint(samples) : name,
      };
    });
}

const takes = load();
if (!takes.length) {
  console.log('captures/ 里没有 .json');
  process.exit(0);
}

/* --------------------------------- verdicts ------------------------------- */

const byFingerprint = new Map();
for (const take of takes) {
  const group = byFingerprint.get(take.fingerprint) || [];
  group.push(take);
  byFingerprint.set(take.fingerprint, group);
}

for (const take of takes) {
  take.verdict = 'keep';
  take.reason = '';
  if (take.problems.length) {
    take.verdict = 'reject';
    take.reason = take.problems.join(' · ');
    continue;
  }
  const group = byFingerprint.get(take.fingerprint);
  if (group.length > 1) {
    const keep = group
      .slice()
      .sort((a, b) => (a.detectRate ?? 0) - (b.detectRate ?? 0))
      .sort((a, b) => (b.frames || 0) - (a.frames || 0))[0];
    if (keep !== take) {
      take.verdict = 'reject';
      take.reason = `与 ${keep.name} 重复`;
      continue;
    }
    take.reason = `有 ${group.length - 1} 份重复，这份留着`;
  }
}

// Two takes of the same practice: the newer one is the take they trusted, the
// older one is real data but redundant. Flagged rather than moved, because
// deleting a real hand position is a decision for the person who recorded it.
const short = (name) => name.replace('noel-gesture-', '').replace('.json', '');
const byKind = new Map();
for (const take of takes) {
  if (take.verdict === 'reject') continue;
  const group = byKind.get(take.kind) || [];
  group.push(take);
  byKind.set(take.kind, group);
}
for (const [kind, group] of byKind) {
  if (kind === 'calibration' || group.length < 2) continue;
  const newest = group.slice().sort((a, b) => b.mtimeMs - a.mtimeMs)[0];
  for (const take of group) {
    if (take === newest) continue;
    take.verdict = 'review';
    take.reason = `同类里 ${short(newest.name)} 是更新的那次`;
  }
}

// The two calibration takes are the only open-hand pinch sweeps on disk; the
// aim gain they produced is what ships today, so they stay until the boundary
// take replaces them.
const calibration = takes.filter((take) => take.kind === 'calibration' && !take.problems.length);
for (const take of calibration) {
  take.verdict = 'keep';
  take.reason = take.reason || '准星放大倍数的来源（3 轮标定）';
}

/* ---------------------------------- output -------------------------------- */

console.log(`${takes.length} 份数据（captures/*.json）\n`);
console.log('文件                  kind             帧     时长   手可见  判定');
for (const take of takes) {
  const verdict = take.verdict === 'keep' ? ' 留下' : take.verdict === 'reject' ? ' 移出' : ' 备用';
  console.log(
    [
      short(take.name).padEnd(19),
      take.kind.padEnd(16),
      String(take.frames).padStart(5),
      take.durationMs ? `${(take.durationMs / 1000).toFixed(1)}s`.padStart(6) : '     -',
      Number.isFinite(take.detectRate) ? `${(take.detectRate * 100).toFixed(0)}%`.padStart(6) : '   n/a',
      verdict,
      take.reason ? `· ${take.reason}` : '',
    ].join('  '),
  );
}

const rejects = takes.filter((take) => take.verdict === 'reject');
const keeps = takes.filter((take) => take.verdict === 'keep');
const spare = takes.filter((take) => take.verdict === 'review');
console.log(`\n留下 ${keeps.length} 份 · 备用 ${spare.length} 份 · 移出 ${rejects.length} 份`);
for (const take of keeps) console.log(`  ✓ ${short(take.name).padEnd(19)} ${take.kind}`);
for (const take of spare) console.log(`  · ${short(take.name).padEnd(19)} ${take.reason}`);
for (const take of rejects) console.log(`  ✗ ${short(take.name).padEnd(19)} ${take.reason}`);

if (purge) {
  if (!fs.existsSync(UNUSED)) {
    console.log('\n没有 captures/_unused/，不用清理');
    process.exit(0);
  }
  const files = fs.readdirSync(UNUSED).filter((name) => name.endsWith('.json'));
  for (const name of files) fs.unlinkSync(path.join(UNUSED, name));
  console.log(`\n已彻底删除 _unused/ 里的 ${files.length} 份数据`);
  process.exit(0);
}

if (!apply) {
  console.log('\n（只列清单；加 --apply 把「移出」的挪到 captures/_unused/）');
  process.exit(0);
}

fs.mkdirSync(UNUSED, { recursive: true });
let moved = 0;
for (const take of rejects) {
  const from = path.join(CAPTURES, take.name);
  const to = path.join(UNUSED, take.name);
  fs.renameSync(from, to);
  moved += 1;
}
if (moved) {
  fs.writeFileSync(
    path.join(UNUSED, 'README.txt'),
    [
      '这些数据是 scripts/dataset-audit.mjs 移出来的：合成数据、看不到手的、或与别的文件重复。',
      '分析脚本只读 captures/*.json，所以它们已经不参与任何统计。',
      '确认不要了就跑：node scripts/dataset-audit.mjs --purge',
      '',
    ].join('\n'),
    'utf8',
  );
}
console.log(`\n已把 ${moved} 份移到 captures/_unused/（分析脚本不再读它们）`);
