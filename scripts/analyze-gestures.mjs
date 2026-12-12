/*
 * Offline replay of the recorded gesture sessions.
 *
 * The decision pipeline (smooth → classify → stabilise → pinch/spread) lives in
 * hand-metrics.js as three pure classes, so the frames captured with a real
 * webcam can be replayed through exactly the code the browser runs and the
 * *gesture* behaviour can be measured without a camera:
 *
 *   - pose accuracy: was the hand read as the pose it was meant to be,
 *   - pinch recall / false positives on the spread practice phases,
 *   - how many scatter/gather events fire while the hand is just moving,
 *   - latency from pose change to stable state.
 *
 * Run `node scripts/analyze-gestures.mjs` for the comparison and
 * `--diagnose` for the distributions behind the thresholds.
 *
 * The captures directory is gitignored; with no recordings the script says so
 * and exits 0, so a fresh clone can still run it.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  DEFAULT_THRESHOLDS,
  MetricSmoother,
  PinchTracker,
  STATES,
  StateStabilizer,
  classifyFrame,
  measureHand,
} from '../src/core/hand-metrics.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const CAPTURES = path.join(HERE, '..', 'captures');

// Frames right after a pose change are the hand travelling into position; they
// say nothing about whether the pose was read correctly.
const SETTLE_MS = 600;

const SCHEMES = {
  // What shipped before the split: fixed EMA, three consecutive frames.
  legacy: { median: 1, thresholds: { stateVoteMin: 1, stateVoteWindow: 1 } },
  // The current pipeline: EMA + 3-of-5 voting.
  current: { median: 1, thresholds: {} },
  // A median prefilter was evaluated and rejected: same accuracy, more latency.
  median: { median: 3, thresholds: {} },
};

function toPoints(flat) {
  const points = [];
  for (let i = 0; i < 21; i += 1) {
    points.push({ x: flat[i * 3], y: flat[i * 3 + 1], z: flat[i * 3 + 2] || 0 });
  }
  return points;
}

/**
 * One session: samples are replayed in order, exactly like the browser does.
 * A session starts from a blank state (new round = fresh camera).
 */
function replay(samples, config, aspect) {
  const thresholds = { ...DEFAULT_THRESHOLDS, ...config.thresholds };
  const smoother = new MetricSmoother({ medianWindow: config.median ?? 1 });
  const stabilizer = new StateStabilizer();
  const tracker = new PinchTracker();

  let suppressActionsUntil = 0;
  let lastFistAt = -Infinity;
  let lastOpenAt = -Infinity;
  let lastPalmX = null;
  let previousT = null;

  const rows = [];
  const events = [];

  for (const sample of samples) {
    const now = sample.t;
    const dt = previousT === null ? 0.066 : Math.max(0.01, (now - previousT) / 1000);
    previousT = now;

    const raw = measureHand(toPoints(sample.landmarks), { aspect });
    if (!raw) continue;

    const features = smoother.push(raw);
    const classified = classifyFrame(features, stabilizer.state, thresholds);
    const label = sample.step || sample.phase || (sample.green ? 'pinch' : 'open');

    const pinchEvents = tracker.update(features, now, thresholds);
    let pinching = tracker.pinching;
    for (const event of pinchEvents) {
      events.push({ ...event, label });
      if (event.type === 'grabend') suppressActionsUntil = now + 460;
      if (event.type === 'spread') suppressActionsUntil = now + 700;
      if (event.type === 'grabstart') pinching = true;
    }

    const previous = stabilizer.state;
    const transition = stabilizer.update(classified.state, classified.confidence, now, {
      commit: !pinching,
      thresholds,
    });
    if (transition.changed && now >= suppressActionsUntil) {
      if (previous !== transition.state) {
        if (transition.state === STATES.OPEN && now - lastOpenAt > 900) {
          lastOpenAt = now;
          events.push({ type: 'scatter', at: now, label, confidence: classified.confidence });
        }
        if (transition.state === STATES.FIST && now - lastFistAt > 900) {
          lastFistAt = now;
          events.push({ type: 'gather', at: now, label, confidence: classified.confidence });
        }
      }
    }

    const palmX = features.palmX;
    const motion = lastPalmX === null ? 0 : Math.abs(palmX - lastPalmX) / dt;
    lastPalmX = palmX;

    rows.push({
      label,
      now,
      state: stabilizer.state,
      candidate: classified.state,
      confidence: classified.confidence,
      pinching: tracker.pinching,
      straightMin: features.straightMin,
      pinchRatio: features.pinchRatio,
      motion,
    });
  }

  return { rows, events };
}

/* -------------------------------- metrics -------------------------------- */

function segmentFrames(rows) {
  const segments = [];
  let current = null;
  for (const row of rows) {
    if (!current || current.label !== row.label) {
      current = { label: row.label, start: row.now, rows: [] };
      segments.push(current);
    }
    current.rows.push(row);
  }
  return segments;
}

function quantile(values, q) {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor(q * (sorted.length - 1)))];
}

function summarise(sessions) {
  let poseFrames = 0;
  let poseHits = 0;
  const perPose = {};
  let pinchFrames = 0;
  let pinchHits = 0;
  let neutralFrames = 0;
  let pinchFalse = 0;
  let neutralEvents = 0;
  let spreadEvents = 0;
  const jitter = [];
  const latencies = [];

  for (const { rows, events, kind } of sessions) {
    if (kind === 'spread') {
      spreadEvents += events.filter((event) => event.type === 'spread').length;
    }

    for (const segment of segmentFrames(rows)) {
      const settled = segment.rows.filter((row) => row.now - segment.start >= SETTLE_MS);
      const frames = settled.length ? settled : segment.rows;
      const pose = kind === 'labeled' && (segment.label === 'open' || segment.label === 'fist');

      if (pose) {
        const target = segment.label === 'open' ? STATES.OPEN : STATES.FIST;
        const stat = (perPose[segment.label] ||= { frames: 0, hits: 0 });
        for (const row of frames) {
          poseFrames += 1;
          stat.frames += 1;
          if (row.state === target) {
            poseHits += 1;
            stat.hits += 1;
          }
        }
        const hit = segment.rows.find((row) => row.state === target);
        latencies.push(hit ? hit.now - segment.start : segment.rows.length * 66);
      }

      if (kind === 'labeled' && segment.label === 'still') {
        const values = frames.map((row) => row.straightMin);
        const mean = values.reduce((a, b) => a + b, 0) / Math.max(1, values.length);
        const variance =
          values.reduce((sum, value) => sum + (value - mean) ** 2, 0) / Math.max(1, values.length);
        jitter.push(Math.sqrt(variance));
      }

      // The spread practice is the only recording with clean phases: a held
      // pinch, then an open release, four times. The labelled rounds' "pinch"
      // step was performed too loosely to count (the recorded tip distance
      // stayed near 1.1 palm widths — no contact), so it is not used here.
      if (kind === 'spread') {
        const pinching = segment.label === 'pinch';
        for (const row of frames) {
          if (pinching) {
            pinchFrames += 1;
            if (row.pinching) pinchHits += 1;
          } else {
            neutralFrames += 1;
            if (row.pinching) pinchFalse += 1;
          }
        }
      } else if (kind === 'labeled' && !pose && segment.label !== 'pinch') {
        for (const row of frames) {
          neutralFrames += 1;
          if (row.pinching) pinchFalse += 1;
        }
      }
    }

    if (kind !== 'labeled') continue;

    for (const event of events) {
      if (event.type !== 'scatter' && event.type !== 'gather') continue;
      if (event.label === 'move' || event.label === 'still') neutralEvents += 1;
    }
  }

  return {
    poseAccuracy: poseFrames ? poseHits / poseFrames : 0,
    poseFrames,
    perPose,
    pinchRecall: pinchFrames ? pinchHits / pinchFrames : 0,
    pinchFrames,
    pinchFalseRate: neutralFrames ? pinchFalse / neutralFrames : 0,
    neutralEvents,
    spreadEvents,
    jitter: jitter.length ? jitter.reduce((a, b) => a + b, 0) / jitter.length : 0,
    latency: latencies.length ? latencies.reduce((a, b) => a + b, 0) / latencies.length : 0,
  };
}

/* --------------------------------- data ---------------------------------- */

function loadSessions() {
  if (!fs.existsSync(CAPTURES)) return [];
  const files = fs.readdirSync(CAPTURES).filter((name) => name.endsWith('.json'));
  const sessions = [];

  for (const file of files) {
    const data = JSON.parse(fs.readFileSync(path.join(CAPTURES, file), 'utf8'));
    const aspect = data.video?.aspect ?? 4 / 3;
    const tag = file.slice(18, 26);

    if (Array.isArray(data.rounds)) {
      data.rounds.forEach((round) => {
        // A round whose own recording says the fist was never made is a bad
        // take (the hand stayed open through the fist step); replaying it would
        // only teach the analyser nonsense.
        const valid = !(round.stats && round.stats.fistMean > 0.9);
        sessions.push({
          name: `${tag} · ${round.label}`,
          kind: 'labeled',
          valid,
          aspect,
          samples: round.samples,
        });
      });
      continue;
    }

    const practice = data.practice || data.spread;
    if (practice?.samples) {
      sessions.push({
        name: `${tag} · ${data.kind || 'practice'}`,
        kind: data.spread ? 'spread' : 'practice',
        valid: true,
        aspect,
        samples: practice.samples,
      });
    }
  }

  return sessions.filter((session) => session.valid);
}

const args = process.argv.slice(2);

/*
 * `--timeline [file]` prints one free-form take second by second, with the
 * machine's own reading next to it. It is the bridge between "what I did" and
 * the numbers: the person who recorded the take can point at a time range and
 * say what the gesture was, and the table shows what the pipeline made of it.
 */
function printBucket(slot, rows, events) {
  const mean = (pick) => rows.reduce((sum, row) => sum + pick(row), 0) / rows.length;
  const pinching = rows.filter((row) => row.pinching).length / rows.length;
  const here = events.filter(
    (event) =>
      event.type !== 'scatter' &&
      event.type !== 'gather' &&
      slot === Math.floor(event.at / 1000),
  );
  console.log(
    [
      String(slot).padStart(4),
      (pinching > 0.5 ? 'PINCH' : '  -  ').padStart(7),
      mean((row) => row.pinchRatio).toFixed(2).padStart(7),
      mean((row) => row.straightMin).toFixed(2).padStart(6),
      (rows[rows.length - 1].state || 'NONE').padStart(7),
      here.map((event) => event.type).join(','),
    ].join('  '),
  );
}

function runTimeline(file) {
  const data = JSON.parse(fs.readFileSync(file, 'utf8'));
  const aspect = data.video?.aspect ?? 4 / 3;
  const { rows, events } = replay(data.free.samples, SCHEMES.current, aspect);
  const marks = data.free.markers || [];

  console.log(
    `${path.basename(file)} · ${data.free.frames} frames · ${(data.free.durationMs / 1000).toFixed(1)} s`,
  );
  console.log(
    `markers: ${marks.map((mark) => `${mark.label}@${(mark.t / 1000).toFixed(2)}s`).join('  ') || '(none)'}`,
  );
  console.log('\nt(s)   pinch   ratio   open   state   event');

  const buckets = new Map();
  for (const row of rows) {
    const slot = Math.floor(row.now / 1000);
    if (!buckets.has(slot)) buckets.set(slot, []);
    buckets.get(slot).push(row);
  }
  const last = Math.max(...buckets.keys());
  for (let slot = 0; slot <= last; slot += 1) {
    for (const mark of marks.filter((item) => Math.floor(item.t / 1000) === slot)) {
      console.log(`---- ${mark.label} @ ${(mark.t / 1000).toFixed(2)} s`);
    }
    const group = buckets.get(slot);
    if (group?.length) printBucket(slot, group, events);
  }
}

const timelineIndex = args.indexOf('--timeline');
if (timelineIndex >= 0) {
  const explicit = args[timelineIndex + 1];
  const dir = path.join(HERE, '..', 'captures');
  const newestFree = fs
    .readdirSync(dir)
    .filter((name) => name.endsWith('.json'))
    .map((name) => ({ name, time: fs.statSync(path.join(dir, name)).mtimeMs }))
    .sort((a, b) => b.time - a.time)
    .map(({ name }) => path.join(dir, name))
    .find((candidate) => JSON.parse(fs.readFileSync(candidate, 'utf8')).kind === 'free-session');

  const file = explicit || newestFree;
  if (!file || !fs.existsSync(file)) {
    console.log('no free-session capture found');
    process.exit(0);
  }
  runTimeline(file);
  process.exit(0);
}

const sessions = loadSessions();

if (!sessions.length) {
  console.log('no captures/*.json found — nothing to replay');
  process.exit(0);
}

const labelled = sessions.filter((session) => session.kind === 'labeled');
console.log(
  `replaying ${labelled.length} labelled rounds (${labelled.reduce((n, s) => n + s.samples.length, 0)} frames)`,
);

if (args.includes('--diagnose')) {
  const replayed = sessions.map((session) => ({
    ...session,
    ...replay(session.samples, SCHEMES.current, session.aspect),
  }));
  const confidence = { open: [], fist: [], move: [], still: [] };
  const motion = { open: [], fist: [], move: [], still: [] };
  for (const session of replayed) {
    if (session.kind !== 'labeled') continue;
    for (const segment of segmentFrames(session.rows)) {
      const settled = segment.rows.filter((row) => row.now - segment.start >= SETTLE_MS);
      for (const row of settled) {
        confidence[segment.label]?.push(row.confidence);
        motion[segment.label]?.push(row.motion);
      }
    }
  }
  for (const [label, values] of Object.entries(confidence)) {
    if (!values.length) continue;
    console.log(
      `${label.padEnd(6)} confidence p10 ${quantile(values, 0.1).toFixed(2)} p50 ${quantile(values, 0.5).toFixed(2)}` +
        ` p90 ${quantile(values, 0.9).toFixed(2)}   palm speed p50 ${quantile(motion[label], 0.5).toFixed(2)}` +
        ` p90 ${quantile(motion[label], 0.9).toFixed(2)}`,
    );
  }
  const events = replayed.flatMap((session) =>
    session.events
      .filter((event) => event.type === 'scatter' || event.type === 'gather')
      .map((event) => `${session.name} ${event.type}@${event.label}`),
  );
  console.log(`\ncurrent-scheme pose events:\n  ${events.join('\n  ') || '(none)'}`);
  process.exit(0);
}

console.log('scheme    pose acc   pinch recall   pinch FP   events on move/still   latency(ms)');
for (const [name, config] of Object.entries(SCHEMES)) {
  const replayed = sessions.map((session) => ({
    ...session,
    ...replay(session.samples, config, session.aspect),
  }));
  const summary = summarise(replayed);
  console.log(
    [
      name.padEnd(9),
      `${(summary.poseAccuracy * 100).toFixed(1)}%`.padStart(8),
      `${(summary.pinchRecall * 100).toFixed(1)}%`.padStart(12),
      `${(summary.pinchFalseRate * 100).toFixed(1)}%`.padStart(8),
      String(summary.neutralEvents).padStart(22),
      summary.latency.toFixed(0).padStart(12),
    ].join('  '),
  );
}

console.log('\nper-pose accuracy');
for (const [name, config] of Object.entries(SCHEMES)) {
  const replayed = sessions.map((session) => ({
    ...session,
    ...replay(session.samples, config, session.aspect),
  }));
  const summary = summarise(replayed);
  const parts = Object.entries(summary.perPose).map(
    ([pose, stat]) => `${pose} ${stat.hits}/${stat.frames}`,
  );
  console.log(`  ${name.padEnd(9)} ${parts.join('   ')}   spreads: ${summary.spreadEvents}`);
}
