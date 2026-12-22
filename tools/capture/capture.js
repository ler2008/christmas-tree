/**
 * Standalone dataset collector.
 *
 * Loads the exact same pure modules the app uses (measureHand, the smoothing
 * constant, CALIBRATION_STEPS + the threshold fitting), drives 3 rounds of the
 * 5 calibration poses at three distances, and posts one JSON to the local
 * server. Nothing here ships: it only produces evidence for tuning
 * DEFAULT_THRESHOLDS against a real hand and a real webcam.
 */
import * as vision from '/lib/vision_bundle.js';
import { measureHand } from '/core/hand-metrics.js';
import { CALIBRATION_STEPS, GestureCalibration } from '/core/gesture-calibration.js';

const DETECT_INTERVAL_MS = 45;
const EMA_ALPHA = 0.55; // mirror of MetricSmoother (hand-metrics.js)
const READY_MS = 3600;
const REST_MS = 3200;
// Gap between poses. The first session recorded straight through, so every
// window opened while the hand was still moving into the pose and closed while
// it was leaving: the pinch was only held for the first ~900 ms of its 2.6 s
// window. Sampling starts only after the hand has had time to settle.
const STEP_PREPARE_MS = 1500;

const ROUNDS = [
  { label: '第 1 轮 · 正常距离', hint: '手放在镜头前约 50–60 cm，掌心朝镜头' },
  { label: '第 2 轮 · 稍远', hint: '把手往后放一些，约 80–100 cm' },
  { label: '第 3 轮 · 稍近', hint: '把手靠近镜头，约 30–40 cm' },
];

const els = {
  video: document.getElementById('cam'),
  overlay: document.getElementById('overlay'),
  roundTag: document.getElementById('roundTag'),
  statusDot: document.getElementById('statusDot'),
  statusText: document.getElementById('statusText'),
  stepLabel: document.getElementById('stepLabel'),
  stepHint: document.getElementById('stepHint'),
  countText: document.getElementById('countText'),
  bar: document.getElementById('bar'),
  chips: document.getElementById('chips'),
  frames: document.getElementById('frames'),
  start: document.getElementById('start'),
  practice: document.getElementById('practice'),
  spreadBtn: document.getElementById('spreadBtn'),
  aimBtn: document.getElementById('aimBtn'),
  stop: document.getElementById('stop'),
  done: document.getElementById('done'),
  doneTitle: document.getElementById('doneTitle'),
  doneBody: document.getElementById('doneBody'),
  donePath: document.getElementById('donePath'),
  doneDownload: document.getElementById('doneDownload'),
};

const ctx = els.overlay.getContext('2d');
const round3 = (v) => Math.round(v * 1000) / 1000;
const round4 = (v) => Math.round(v * 10000) / 10000;

let landmarker = null;
let stream = null;
let running = false;
let lastDetect = 0;
let lastVideoTime = -1;
let detectHits = 0;
let detectAttempts = 0;
let handVisible = false;

/** Mirrors MetricSmoother: EMA over scalars only. */
function makeSmoother() {
  const s = {
    index: null, middle: null, ring: null, pinky: null, thumb: null,
    pinch: null, palm: null, facing: null, palmX: null, reach: null, thumbReach: null,
  };
  const ema = (prev, next) => (prev === null ? next : prev + (next - prev) * EMA_ALPHA);
  return function settle(raw) {
    s.index = ema(s.index, raw.fingers.index.straight);
    s.middle = ema(s.middle, raw.fingers.middle.straight);
    s.ring = ema(s.ring, raw.fingers.ring.straight);
    s.pinky = ema(s.pinky, raw.fingers.pinky.straight);
    s.thumb = ema(s.thumb, raw.thumb.straight);
    s.pinch = ema(s.pinch, raw.pinchRatio);
    s.palm = ema(s.palm, raw.palmWidth);
    s.facing = ema(s.facing, raw.facing);
    s.palmX = ema(s.palmX, raw.palmX);
    s.reach = ema(s.reach, raw.pinchReach);
    s.thumbReach = ema(s.thumbReach, raw.thumbReach);
    const values = [s.index, s.middle, s.ring, s.pinky];
    return {
      index: s.index, middle: s.middle, ring: s.ring, pinky: s.pinky,
      thumb: s.thumb,
      straightMin: Math.min(...values),
      straightMax: Math.max(...values),
      straightMean: values.reduce((sum, v) => sum + v, 0) / values.length,
      pinchRatio: s.pinch,
      pinchReach: s.reach,
      thumbReach: s.thumbReach,
      palmWidth: s.palm,
      facing: s.facing,
      palmX: s.palmX,
    };
  };
}
let settle = makeSmoother();

/* ------------------------------- audio cues ------------------------------- */

let audio = null;
function beep(freq = 880, ms = 70, gain = 0.05) {
  if (!audio) return;
  const osc = audio.createOscillator();
  const amp = audio.createGain();
  osc.type = 'sine';
  osc.frequency.value = freq;
  amp.gain.value = gain;
  osc.connect(amp).connect(audio.destination);
  const now = audio.currentTime;
  osc.start(now);
  amp.gain.setValueAtTime(gain, now);
  amp.gain.exponentialRampToValueAtTime(0.0001, now + ms / 1000);
  osc.stop(now + ms / 1000 + 0.02);
}
function cueRound() {
  beep(990, 110, 0.06);
  setTimeout(() => beep(1240, 150, 0.06), 150);
}
function cueStep() {
  beep(700, 80, 0.05);
}
function cueDone() {
  [660, 880, 1100].forEach((f, i) => setTimeout(() => beep(f, 130, 0.06), i * 140));
}

/* ------------------------------- session ---------------------------------- */

const session = {
  active: false,
  roundIndex: 0,
  phase: 'idle', // idle | ready | steps | rest | finished
  phaseStartedAt: 0,
  stepIndex: 0,
  stepPhase: 'prepare', // prepare | record
  stepStartedAt: 0,
  rounds: [],
  video: { width: 0, height: 0, aspect: 4 / 3 },
  startedAt: 0,
  cal: null,
  lastCountdown: null,
};
let pendingDownload = null;

function setStatus(text, tone = 'warn') {
  els.statusText.textContent = text;
  els.statusDot.className = `dot${tone === 'ok' ? ' ok' : tone === 'bad' ? ' bad' : ''}`;
}

function setChips(features) {
  if (!features) {
    els.chips.innerHTML = '';
    return;
  }
  const parts = [
    ['张开度', features.straightMean.toFixed(2)],
    ['最弯指', features.straightMin.toFixed(2)],
    ['捏合', features.pinchRatio.toFixed(2)],
    ['掌宽', features.palmWidth.toFixed(3)],
    ['朝向', features.facing.toFixed(2)],
  ];
  els.chips.innerHTML = parts
    .map(([k, v]) => `<span class="chip">${k} <b>${v}</b></span>`)
    .join('');
}

function draw(landmarks) {
  const width = els.overlay.width;
  const height = els.overlay.height;
  ctx.clearRect(0, 0, width, height);
  if (!landmarks) return;
  const CONNECTIONS = [
    [0, 1], [1, 2], [2, 3], [3, 4], [0, 5], [5, 6], [6, 7], [7, 8],
    [5, 9], [9, 10], [10, 11], [11, 12], [9, 13], [13, 14], [14, 15], [15, 16],
    [13, 17], [17, 18], [18, 19], [19, 20], [0, 17],
  ];
  ctx.save();
  ctx.lineCap = 'round';
  ctx.strokeStyle = 'rgba(232, 185, 106, 0.85)';
  ctx.shadowColor = 'rgba(232, 185, 106, 0.7)';
  ctx.shadowBlur = 10;
  ctx.lineWidth = Math.max(2, width / 320);
  for (const [a, b] of CONNECTIONS) {
    const p = landmarks[a];
    const q = landmarks[b];
    ctx.beginPath();
    ctx.moveTo(p.x * width, p.y * height);
    ctx.lineTo(q.x * width, q.y * height);
    ctx.stroke();
  }
  landmarks.forEach((point, index) => {
    const tip = [4, 8, 12, 16, 20].includes(index);
    ctx.beginPath();
    ctx.fillStyle = tip ? 'rgba(255, 232, 196, 0.98)' : 'rgba(255, 244, 228, 0.7)';
    ctx.arc(point.x * width, point.y * height, tip ? Math.max(4, width / 150) : Math.max(2.4, width / 260), 0, Math.PI * 2);
    ctx.fill();
  });
  ctx.restore();
}

function onResult(result, now) {
  detectAttempts += 1;
  const landmarks = result?.landmarks?.[0] || null;
  handVisible = Boolean(landmarks);
  if (!landmarks) {
    draw(null);
    if (session.active && (session.phase === 'steps' || session.phase === 'ready')) {
      setStatus('看不到手 · 请把手放进画面', 'bad');
    }
    return;
  }
  detectHits += 1;
  draw(landmarks);

  const raw = measureHand(landmarks, { aspect: session.video.aspect });
  if (!raw) return;
  const f = settle(raw);
  setChips(f);

  if (session.active && session.phase === 'steps' && session.stepPhase === 'record') {
    const step = CALIBRATION_STEPS[session.stepIndex];
    if (!step) return;
    const flat = [];
    for (const p of landmarks) flat.push(round4(p.x), round4(p.y), round4(p.z || 0));
    session.cal.samples.push({
      step: step.id,
      t: Math.round(now - session.startedAt),
      straight: [round3(f.index), round3(f.middle), round3(f.ring), round3(f.pinky)],
      straightMean: round3(f.straightMean),
      straightMin: round3(f.straightMin),
      straightMax: round3(f.straightMax),
      thumb: round3(f.thumb),
      thumbReach: round3(f.thumbReach),
      pinch: round3(f.pinchRatio),
      pinchReach: round3(f.pinchReach),
      palm: round4(f.palmWidth),
      facing: round3(f.facing),
      palmX: round4(f.palmX),
      landmarks: flat,
    });
    els.frames.textContent = `第 ${session.roundIndex + 1}/${ROUNDS.length} 轮 · 已记录 ${session.cal.samples.length} 帧 · 识别率 ${detectAttempts ? Math.round((detectHits / detectAttempts) * 100) : 0}%`;
  } else if (practice.active) {
    pushPractice(now, f, landmarks);
  } else if (spread.active) {
    pushSpread(now, f, landmarks);
  } else if (aimRange.active) {
    pushAimRange(now, f, landmarks);
  }
}

/* --------------------------- pinch practice ------------------------------- */

/*
 * Neither recording session produced a pinch frame the classifier could use:
 * the thumb never came near the index tip. So this mode shows the measurement
 * live — with a green state at the production threshold — which both teaches
 * the pose and gives us frames labelled by the user's own success.
 */
const PRACTICE_TARGET = 0.32; // production DEFAULT_THRESHOLDS.pinchOn
const PRACTICE_LEAD_MS = 3000;
const PRACTICE_MS = 16000;
const practice = { active: false, startedAt: 0, samples: [], min: 9 };

function startPractice() {
  if (!landmarker || !stream) return;
  if (!audio) {
    try {
      audio = new (window.AudioContext || window.webkitAudioContext)();
    } catch {
      audio = null;
    }
  }
  audio?.resume?.();
  practice.active = true;
  practice.startedAt = performance.now() + PRACTICE_LEAD_MS;
  practice.samples = [];
  practice.min = 9;
  settle = makeSmoother();
  els.start.classList.add('hidden');
  els.practice.classList.add('hidden');
  els.stop.classList.remove('hidden');
  els.roundTag.textContent = '捏合练习';
  els.stepLabel.textContent = '准备';
  els.stepHint.classList.remove('hidden');
  els.stepHint.textContent = '拇指和食指的指尖贴在一起，盯着指尖距离往绿色压';
  els.bar.style.width = '0%';
  cueRound();
}

function pushPractice(now, f, landmarks) {
  if (now < practice.startedAt) return;
  const green = f.pinchRatio <= PRACTICE_TARGET;
  practice.min = Math.min(practice.min, f.pinchRatio);
  const flat = [];
  for (const p of landmarks) flat.push(round4(p.x), round4(p.y), round4(p.z || 0));
  practice.samples.push({
    t: Math.round(now - practice.startedAt),
    green,
    straight: [round3(f.index), round3(f.middle), round3(f.ring), round3(f.pinky)],
    straightMean: round3(f.straightMean),
    straightMin: round3(f.straightMin),
    straightMax: round3(f.straightMax),
    thumb: round3(f.thumb),
    thumbReach: round3(f.thumbReach),
    pinch: round3(f.pinchRatio),
    pinchReach: round3(f.pinchReach),
    palm: round4(f.palmWidth),
    facing: round3(f.facing),
    palmX: round4(f.palmX),
    landmarks: flat,
  });
  els.stepLabel.textContent = green ? '捏合 ✓ 保持住' : '再捏紧一点';
  els.statusDot.className = `dot${green ? ' ok' : ''}`;
  els.countText.textContent = `指尖距离 ${f.pinchRatio.toFixed(2)} × 掌宽 · 目标 ≤ ${PRACTICE_TARGET} · 本次最低 ${practice.min.toFixed(2)} · ${practice.samples.length} 帧`;
}

function tickPractice(now) {
  if (!practice.active) return;
  const elapsed = now - practice.startedAt;
  if (elapsed < 0) {
    els.stepLabel.textContent = '准备';
    els.countText.textContent = `${Math.ceil(-elapsed / 1000)} 秒后开始 · 把指尖贴紧`;
    els.bar.style.width = '0%';
    return;
  }
  els.bar.style.width = `${Math.min(100, (elapsed / PRACTICE_MS) * 100).toFixed(1)}%`;
  if (elapsed >= PRACTICE_MS) endPractice();
}

function endPractice() {
  if (!practice.active) return;
  practice.active = false;
  cueDone();
  const greens = practice.samples.filter((s) => s.green).length;
  const dataset = {
    app: 'noel-gesture-dataset',
    version: 1,
    kind: 'pinch-practice',
    createdAt: new Date().toISOString(),
    userAgent: navigator.userAgent,
    video: session.video,
    collector: { detectIntervalMs: DETECT_INTERVAL_MS, emaAlpha: EMA_ALPHA, durationMs: PRACTICE_MS },
    practice: {
      target: PRACTICE_TARGET,
      frames: practice.samples.length,
      greenFrames: greens,
      min: round3(practice.min),
      samples: practice.samples,
    },
  };
  els.roundTag.textContent = '练习结束';
  els.stepLabel.textContent = greens ? '捏合已达成' : '没到阈值';
  els.stepHint.classList.remove('hidden');
  els.stepHint.textContent = greens
    ? `${greens} 帧达到 ${PRACTICE_TARGET}，最低 ${practice.min.toFixed(2)}`
    : `最低只到 ${practice.min.toFixed(2)}，把拇指和食指指尖真的贴在一起再试`;
  save(dataset);
}

/* --------------------------- spread practice ------------------------------ */

/*
 * The new "分开" action is a release: thumb and index tips come apart and the
 * index stays extended. Two things need measuring on a real hand that no static
 * pose can answer: how far the tips actually travel, and how fast. So this mode
 * alternates a held pinch with an open spread, four times, and labels every
 * frame with the phase it belongs to.
 */
const SPREAD_LEAD_MS = 3000;
const SPREAD_PINCH_MS = 2400;
const SPREAD_OPEN_MS = 2400;
const SPREAD_CYCLES = 4;
const SPREAD_PINCH_TARGET = 0.5;
const SPREAD_OPEN_TARGET = 1.0;
const SPREAD_CYCLE_MS = SPREAD_PINCH_MS + SPREAD_OPEN_MS;
const SPREAD_TOTAL_MS = SPREAD_CYCLE_MS * SPREAD_CYCLES;
const spread = { active: false, startedAt: 0, samples: [], expect: 'pinch', min: 9, max: 0 };

function spreadPhaseAt(elapsed) {
  if (elapsed < 0 || elapsed >= SPREAD_TOTAL_MS) return null;
  return elapsed % SPREAD_CYCLE_MS < SPREAD_PINCH_MS ? 'pinch' : 'open';
}

function startSpread() {
  if (!landmarker || !stream) return;
  if (!audio) {
    try {
      audio = new (window.AudioContext || window.webkitAudioContext)();
    } catch {
      audio = null;
    }
  }
  audio?.resume?.();
  spread.active = true;
  spread.startedAt = performance.now() + SPREAD_LEAD_MS;
  spread.samples = [];
  spread.expect = 'pinch';
  spread.min = 9;
  spread.max = 0;
  settle = makeSmoother();
  els.start.classList.add('hidden');
  els.practice.classList.add('hidden');
  els.spreadBtn.classList.add('hidden');
  els.stop.classList.remove('hidden');
  els.done.classList.add('hidden');
  els.roundTag.textContent = '分开练习';
  els.stepLabel.textContent = '准备';
  els.stepHint.classList.remove('hidden');
  els.stepHint.textContent = '先捏住，再张开：拇指和食指指尖贴紧 → 分开发散，重复 4 次';
  els.bar.style.width = '0%';
  cueRound();
}

function pushSpread(now, f, landmarks) {
  if (now < spread.startedAt) return;
  const elapsed = now - spread.startedAt;
  const phase = spreadPhaseAt(elapsed);
  if (!phase) return;

  if (phase !== spread.expect) {
    spread.expect = phase;
    cueStep();
  }

  const green =
    phase === 'pinch' ? f.pinchRatio <= SPREAD_PINCH_TARGET : f.pinchRatio >= SPREAD_OPEN_TARGET;
  spread.min = Math.min(spread.min, f.pinchRatio);
  spread.max = Math.max(spread.max, f.pinchRatio);

  const flat = [];
  for (const p of landmarks) flat.push(round4(p.x), round4(p.y), round4(p.z || 0));
  spread.samples.push({
    t: Math.round(now - spread.startedAt),
    phase,
    green,
    straight: [round3(f.index), round3(f.middle), round3(f.ring), round3(f.pinky)],
    straightMean: round3(f.straightMean),
    straightMin: round3(f.straightMin),
    straightMax: round3(f.straightMax),
    thumb: round3(f.thumb),
    thumbReach: round3(f.thumbReach),
    pinch: round3(f.pinchRatio),
    pinchReach: round3(f.pinchReach),
    palm: round4(f.palmWidth),
    facing: round3(f.facing),
    palmX: round4(f.palmX),
    landmarks: flat,
  });

  const cycle = Math.floor(elapsed / SPREAD_CYCLE_MS) + 1;
  if (phase === 'pinch') {
    els.stepLabel.textContent = green ? '捏合 ✓ 保持' : '捏合 · 指尖贴住';
    els.countText.textContent = `第 ${cycle}/${SPREAD_CYCLES} 次 · 指尖距离 ${f.pinchRatio.toFixed(2)} · 目标 ≤ ${SPREAD_PINCH_TARGET}`;
  } else {
    els.stepLabel.textContent = green ? '分开 ✓ 到位' : '分开 · 拇指食指张开';
    els.countText.textContent = `第 ${cycle}/${SPREAD_CYCLES} 次 · 指尖距离 ${f.pinchRatio.toFixed(2)} · 目标 ≥ ${SPREAD_OPEN_TARGET}`;
  }
  els.statusDot.className = `dot${green ? ' ok' : ''}`;
}

function tickSpread(now) {
  if (!spread.active) return;
  const elapsed = now - spread.startedAt;
  if (elapsed < 0) {
    els.stepLabel.textContent = '准备';
    els.countText.textContent = `${Math.ceil(-elapsed / 1000)} 秒后开始 · 先捏住指尖`;
    els.bar.style.width = '0%';
    return;
  }
  els.bar.style.width = `${Math.min(100, (elapsed / SPREAD_TOTAL_MS) * 100).toFixed(1)}%`;
  if (elapsed >= SPREAD_TOTAL_MS) endSpread();
}

function endSpread() {
  if (!spread.active) return;
  spread.active = false;
  cueDone();
  const dataset = {
    app: 'noel-gesture-dataset',
    version: 1,
    kind: 'spread-practice',
    createdAt: new Date().toISOString(),
    userAgent: navigator.userAgent,
    video: session.video,
    collector: {
      detectIntervalMs: DETECT_INTERVAL_MS,
      emaAlpha: EMA_ALPHA,
      durationMs: SPREAD_TOTAL_MS,
      cycles: SPREAD_CYCLES,
      pinchMs: SPREAD_PINCH_MS,
      openMs: SPREAD_OPEN_MS,
      leadMs: SPREAD_LEAD_MS,
    },
    spread: {
      pinchTarget: SPREAD_PINCH_TARGET,
      openTarget: SPREAD_OPEN_TARGET,
      frames: spread.samples.length,
      greenFrames: spread.samples.filter((s) => s.green).length,
      min: round3(spread.min),
      max: round3(spread.max),
      samples: spread.samples,
    },
  };
  els.roundTag.textContent = '练习结束';
  els.stepLabel.textContent = '分开练习完成';
  els.stepHint.classList.remove('hidden');
  els.stepHint.textContent = `${spread.samples.length} 帧 · 指尖最远 ${spread.max.toFixed(2)} · 最近 ${spread.min.toFixed(2)}`;
  save(dataset);
}

/* --------------------------- aim range ----------------------------------- */

/*
 * How far the hand can actually travel on screen.
 *
 * The aim cursor is an amplified copy of the hand's position (src/core/aim.js),
 * and the amplification is only right if it is measured: the same 20 balls have
 * to be reachable from the middle of the picture without leaning out of frame.
 * This mode records the sweep in the two shapes that matter — open hand, and
 * with the pinch held — plus a rested centre, and prints the gain the sweep
 * implies.
 */
const AIM_LEAD_MS = 3000;
const AIM_PHASES = [
  { id: 'x-open', ms: 8000, label: '张开手掌 · 推到最左/最右', hint: '手张开，慢慢推到画面最左边缘，再推到最右边缘，来回两次' },
  { id: 'x-pinch', ms: 8000, label: '捏住 · 推到最左/最右', hint: '保持捏住，慢慢推到最左边缘再推到最右边缘，来回两次' },
  { id: 'y-pinch', ms: 8000, label: '捏住 · 推到最上/最下', hint: '保持捏住，慢慢推到画面最上方再推到最下方，来回两次' },
  { id: 'hold', ms: 3000, label: '捏住 · 停在中间', hint: '停在画面正中间停住，不要晃动' },
];
const AIM_TOTAL_MS = AIM_PHASES.reduce((sum, phase) => sum + phase.ms, 0);
const AIM_TARGET_X = 0.75; // how far out the cloud's balls sit, in NDC
const AIM_TARGET_Y = 0.55;
const aimRange = { active: false, startedAt: 0, samples: [], phase: null, previous: null };

function aimPhaseAt(elapsed) {
  if (elapsed < 0) return null;
  let cursor = 0;
  for (const phase of AIM_PHASES) {
    if (elapsed < cursor + phase.ms) return phase;
    cursor += phase.ms;
  }
  return null;
}

function startAimRange() {
  if (!landmarker || !stream || aimRange.active) return;
  if (!audio) {
    try {
      audio = new (window.AudioContext || window.webkitAudioContext)();
    } catch {
      audio = null;
    }
  }
  audio?.resume?.();
  aimRange.active = true;
  aimRange.startedAt = performance.now() + AIM_LEAD_MS;
  aimRange.samples = [];
  aimRange.phase = null;
  aimRange.previous = null;
  settle = makeSmoother();
  els.start.classList.add('hidden');
  els.practice.classList.add('hidden');
  els.spreadBtn.classList.add('hidden');
  els.aimBtn.classList.add('hidden');
  els.stop.classList.remove('hidden');
  els.done.classList.add('hidden');
  els.roundTag.textContent = '瞄准范围';
  els.stepLabel.textContent = '准备';
  els.stepHint.classList.remove('hidden');
  els.stepHint.textContent = '先把手放进画面，握住掌心的位置尽量别动';
  els.bar.style.width = '0%';
  cueRound();
}

function pushAimRange(now, f, landmarks) {
  if (now < aimRange.startedAt) return;
  const elapsed = now - aimRange.startedAt;
  const phase = aimPhaseAt(elapsed);
  if (!phase) return;
  if (phase !== aimRange.phase) {
    aimRange.phase = phase;
    cueStep();
  }

  const flat = [];
  for (const point of landmarks) flat.push(round4(point.x), round4(point.y), round4(point.z || 0));
  aimRange.samples.push({
    t: Math.round(elapsed),
    phase: phase.id,
    ndc: [round4(f.ndc.x), round4(f.ndc.y)],
    pinchNdc: [round4(f.pinchNdc.x), round4(f.pinchNdc.y)],
    pinch: round3(f.pinchRatio),
    straightMean: round3(f.straightMean),
    landmarks: flat,
  });

  els.stepLabel.textContent = phase.label;
  els.stepHint.textContent = phase.hint;
  els.countText.textContent =
    `手的横向位置 ${f.ndc.x.toFixed(2)} · 捏合点 ${f.pinchNdc.x.toFixed(2)}, ${f.pinchNdc.y.toFixed(2)} · ` +
    `${aimRange.samples.length} 帧`;
  els.statusDot.className = `dot${f.ndc.x > -0.99 && f.ndc.x < 0.99 ? ' ok' : ''}`;
}

function tickAimRange(now) {
  if (!aimRange.active) return;
  const elapsed = now - aimRange.startedAt;
  if (elapsed < 0) {
    els.stepLabel.textContent = '准备';
    els.countText.textContent = `${Math.ceil(-elapsed / 1000)} 秒后开始 · 手放进画面`;
    els.bar.style.width = '0%';
    return;
  }
  els.bar.style.width = `${Math.min(100, (elapsed / AIM_TOTAL_MS) * 100).toFixed(1)}%`;
  if (elapsed >= AIM_TOTAL_MS) endAimRange();
}

function percentiles(values, q) {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.round(q * (sorted.length - 1))))];
}

function endAimRange() {
  if (!aimRange.active) return;
  aimRange.active = false;
  cueDone();

  const phase = (id) => aimRange.samples.filter((sample) => sample.phase === id);
  const xOpen = phase('x-open').map((sample) => sample.ndc[0]);
  const xPinch = phase('x-pinch').map((sample) => sample.pinchNdc[0]);
  const yPinch = phase('y-pinch').map((sample) => sample.pinchNdc[1]);
  const hold = phase('hold');

  const originX = percentiles(hold.map((sample) => sample.pinchNdc[0]), 0.5);
  const originY = percentiles(hold.map((sample) => sample.pinchNdc[1]), 0.5);
  const reach = (values, origin) =>
    Math.max(Math.abs(percentiles(values, 0.95) - origin), Math.abs(origin - percentiles(values, 0.05)));

  const reachX = Math.max(0.1, reach(xPinch.length ? xPinch : xOpen, originX));
  const reachY = Math.max(0.1, reach(yPinch, originY));
  const gainX = Math.min(4, Math.max(1, AIM_TARGET_X / reachX));
  const gainY = Math.min(4, Math.max(1, AIM_TARGET_Y / reachY));
  const gain = Math.min(4, Math.max(1, (gainX + gainY) / 2));

  // The literal edge of where the hand got to, next to the robust p05..p95
  // sweep the gain rests on, so a take that only pushed half way is visible.
  const edge = (values) => ({
    min: round3(percentiles(values, 0.02)),
    max: round3(percentiles(values, 0.98)),
  });
  const boundary = { x: edge(xPinch.length ? xPinch : xOpen), y: edge(yPinch) };

  const summary = {
    origin: { x: round3(originX), y: round3(originY) },
    reach: { x: round3(reachX), y: round3(reachY) },
    boundary,
    openReachX: round3(reach(xOpen, percentiles(xOpen, 0.5))),
    suggested: { gainX: round3(gainX), gainY: round3(gainY), gain: round3(gain) },
    frames: aimRange.samples.length,
  };

  const dataset = {
    app: 'noel-gesture-dataset',
    version: 2,
    kind: 'aim-range',
    createdAt: new Date().toISOString(),
    userAgent: navigator.userAgent,
    video: session.video,
    collector: {
      detectIntervalMs: DETECT_INTERVAL_MS,
      leadMs: AIM_LEAD_MS,
      phases: AIM_PHASES.map((phase) => ({ id: phase.id, ms: phase.ms })),
      targets: { x: AIM_TARGET_X, y: AIM_TARGET_Y },
    },
    aim: { ...summary, samples: aimRange.samples },
  };

  els.roundTag.textContent = '手的边界已记录';
  els.stepLabel.textContent = `放大倍数 ≈ ${gain.toFixed(2)}`;
  els.stepHint.classList.remove('hidden');
  els.stepHint.textContent =
    `手能到的边界 x ${boundary.x.min.toFixed(2)}…${boundary.x.max.toFixed(2)} · ` +
    `y ${boundary.y.min.toFixed(2)}…${boundary.y.max.toFixed(2)} · ` +
    `扫幅 ${reachX.toFixed(2)} / ${reachY.toFixed(2)} · 掌心位 ${originX.toFixed(2)}, ${originY.toFixed(2)}`;
  save(dataset);
}

/* ------------------------------ phases ------------------------------------ */

function startSession() {
  if (!landmarker || !stream) return;
  if (!audio) {
    try {
      audio = new (window.AudioContext || window.webkitAudioContext)();
    } catch {
      audio = null;
    }
  }
  audio?.resume?.();
  session.active = true;
  session.roundIndex = 0;
  session.rounds = [];
  session.startedAt = performance.now();
  detectHits = 0;
  detectAttempts = 0;
  els.start.disabled = true;
  els.start.classList.add('hidden');
  els.stop.classList.remove('hidden');
  els.done.classList.add('hidden');
  beginRound(performance.now());
}

function beginRound(now) {
  session.phase = 'ready';
  session.phaseStartedAt = now;
  session.lastCountdown = null;
  session.stepIndex = 0;
  session.stepPhase = 'prepare';
  session.stepStartedAt = now;
  session.cal = new GestureCalibration();
  session.cal.setVideoSize(session.video.width, session.video.height);
  session.cal.start(); // owns only the sample list; the step timeline is ours
  settle = makeSmoother();
  const round = ROUNDS[session.roundIndex];
  els.roundTag.textContent = round.label;
  els.stepLabel.textContent = '准备好';
  els.stepHint.textContent = round.hint;
  els.bar.style.width = '0%';
  cueRound();
}

function beginSteps(now) {
  session.phase = 'steps';
  session.stepIndex = 0;
  session.stepPhase = 'prepare';
  session.stepStartedAt = now;
  cueStep();
}

function beginStepRecord(now) {
  session.stepPhase = 'record';
  session.stepStartedAt = now;
  cueStep();
}

function endRound(now) {
  const record = session.cal.finish();
  const round = ROUNDS[session.roundIndex];
  session.rounds.push({
    index: session.roundIndex + 1,
    label: round.label,
    hint: round.hint,
    frames: record.samples.length,
    thresholds: record.thresholds,
    stats: record.stats,
    samples: record.samples,
  });
  session.roundIndex += 1;
  if (session.roundIndex >= ROUNDS.length) {
    finishSession();
    return;
  }
  session.phase = 'rest';
  session.phaseStartedAt = now;
  els.stepLabel.textContent = '本轮完成';
  els.stepHint.textContent = `稍作休息 · 下一轮：${ROUNDS[session.roundIndex].hint}`;
  els.countText.textContent = '';
  els.bar.style.width = '0%';
}

function finishSession() {
  session.active = false;
  session.phase = 'finished';
  cueDone();
  const pooled = new GestureCalibration();
  pooled.setVideoSize(session.video.width, session.video.height);
  pooled.samples = session.rounds.flatMap((r) => r.samples);
  const combined = pooled.finish();

  const dataset = {
    app: 'noel-gesture-dataset',
    version: 1,
    createdAt: new Date().toISOString(),
    userAgent: navigator.userAgent,
    video: session.video,
    collector: {
      detectIntervalMs: DETECT_INTERVAL_MS,
      emaAlpha: EMA_ALPHA,
      prepareMs: STEP_PREPARE_MS,
      readyMs: READY_MS,
      restMs: REST_MS,
      rounds: ROUNDS.length,
      frames: session.rounds.reduce((sum, r) => sum + r.samples.length, 0),
      detectAttempts,
      detectHits,
      detectRate: detectAttempts ? round3(detectHits / detectAttempts) : 0,
      steps: CALIBRATION_STEPS.map((s) => ({ id: s.id, label: s.label, durationMs: s.durationMs })),
    },
    combined: { thresholds: combined.thresholds, stats: combined.stats },
    rounds: session.rounds,
  };

  els.roundTag.textContent = '已完成';
  els.stepLabel.textContent = '采集完成';
  els.stepHint.textContent = '正在保存数据…';
  els.stop.classList.add('hidden');
  save(dataset);
}

async function save(dataset) {
  const frames =
    dataset.collector?.frames ??
    dataset.practice?.frames ??
    dataset.spread?.frames ??
    dataset.aim?.frames ??
    0;
  try {
    const res = await fetch('/__capture', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(dataset),
    });
    const info = await res.json();
    if (!info.ok) throw new Error(info.error || 'save failed');
    showDone(describe(dataset, frames), info.file);
  } catch (error) {
    console.warn('auto-save failed:', error);
    const json = JSON.stringify(dataset);
    const url = URL.createObjectURL(new Blob([json], { type: 'application/json' }));
    pendingDownload = url;
    showDone('自动保存失败，请点下面的按钮下载', String(error?.message || error), true);
  }
}

function describe(dataset, frames) {
  if (dataset.kind === 'pinch-practice') {
    return `捏合练习 · 共 ${frames} 帧，其中 ${dataset.practice.greenFrames} 帧达标`;
  }
  if (dataset.kind === 'spread-practice') {
    return `分开练习 · 共 ${frames} 帧 · 指尖最远 ${dataset.spread.max}`;
  }
  if (dataset.kind === 'aim-range') {
    return (
      `瞄准范围 · 共 ${frames} 帧 · 横向扫幅 ${dataset.aim.reach.x} NDC · ` +
      `放大倍数建议 ${dataset.aim.suggested.gain}`
    );
  }
  return `${dataset.rounds?.length || 0} 轮 · 共 ${frames} 帧已写入服务器`;
}

function showDone(title, path, needsDownload = false) {
  els.done.classList.remove('hidden');
  els.doneTitle.textContent = title;
  els.doneBody.textContent = needsDownload ? '' : '把这份 JSON 交给助手，就能用你的真实手型重拟合阈值。';
  els.donePath.textContent = path || '';
  if (needsDownload && pendingDownload) {
    els.doneDownload.href = pendingDownload;
    els.doneDownload.download = `noel-gesture-${Date.now()}.json`;
    els.doneDownload.classList.remove('hidden');
  }
  setStatus('数据已保存', 'ok');
}

function stopEarly() {
  if (aimRange.active) {
    endAimRange();
    return;
  }
  if (spread.active) {
    endSpread();
    return;
  }
  if (practice.active) {
    endPractice();
    return;
  }
  if (!session.active) return;
  if (session.phase === 'steps' && session.cal?.samples?.length) {
    session.cal.active = false;
    const record = session.cal.finish();
    const round = ROUNDS[session.roundIndex] || { label: '提前结束', hint: '' };
    session.rounds.push({
      index: session.roundIndex + 1,
      label: round.label,
      hint: round.hint,
      frames: record.samples.length,
      thresholds: record.thresholds,
      stats: record.stats,
      samples: record.samples,
      partial: true,
    });
  }
  finishSession();
}

function tickPhases(now) {
  if (!session.active) return;
  if (session.phase === 'ready') {
    const elapsed = now - session.phaseStartedAt;
    const left = Math.max(0, READY_MS - elapsed);
    const seconds = Math.ceil(left / 1000);
    if (session.lastCountdown !== seconds) {
      session.lastCountdown = seconds;
      els.countText.textContent = seconds > 0 ? `${seconds}` : '开始';
      if (seconds <= 3 && seconds > 0) beep(560, 60, 0.04);
    }
    els.bar.style.width = `${Math.min(100, (elapsed / READY_MS) * 100)}%`;
    if (elapsed >= READY_MS) beginSteps(now);
    return;
  }

  if (session.phase === 'steps') {
    const step = CALIBRATION_STEPS[session.stepIndex];
    if (!step) {
      endRound(now);
      return;
    }
    const round = ROUNDS[session.roundIndex];
    const ordinal = session.stepIndex + 1;
    els.roundTag.textContent = round.label;
    els.stepHint.textContent = step.hint;

    if (session.stepPhase === 'prepare') {
      const elapsed = now - session.stepStartedAt;
      els.stepLabel.textContent = `准备 · ${step.label}`;
      els.countText.textContent = `第 ${ordinal} / ${CALIBRATION_STEPS.length} 个动作 · ${Math.max(1, Math.ceil((STEP_PREPARE_MS - elapsed) / 1000))} 秒后开始录音`;
      els.bar.style.width = '0%';
      if (elapsed >= STEP_PREPARE_MS) beginStepRecord(now);
      return;
    }

    const elapsed = now - session.stepStartedAt;
    els.stepLabel.textContent = step.label;
    els.bar.style.width = `${(Math.min(1, elapsed / step.durationMs) * 100).toFixed(1)}%`;
    els.countText.textContent = `第 ${ordinal} / ${CALIBRATION_STEPS.length} 个动作 · 正在记录`;
    if (elapsed >= step.durationMs) {
      session.stepIndex += 1;
      if (session.stepIndex >= CALIBRATION_STEPS.length) {
        endRound(now);
      } else {
        session.stepPhase = 'prepare';
        session.stepStartedAt = now;
        cueStep();
      }
    }
    return;
  }

  if (session.phase === 'rest') {
    const elapsed = now - session.phaseStartedAt;
    els.bar.style.width = `${Math.min(100, (elapsed / REST_MS) * 100)}%`;
    if (elapsed >= REST_MS) beginRound(now);
  }
}

/* -------------------------------- boot ------------------------------------ */

async function startCamera() {
  stream = await navigator.mediaDevices.getUserMedia({
    audio: false,
    video: { width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 30 } },
  });
  els.video.srcObject = stream;
  await els.video.play();
  const width = els.video.videoWidth || 640;
  const height = els.video.videoHeight || 480;
  session.video = { width, height, aspect: width / height };
  els.overlay.width = width;
  els.overlay.height = height;
  return session.video;
}

async function createLandmarker() {
  setStatus('正在加载手部模型…');
  const fileset = await vision.FilesetResolver.forVisionTasks('/mediapipe/wasm');
  const options = {
    baseOptions: { modelAssetPath: '/mediapipe/hand_landmarker.task', delegate: 'GPU' },
    runningMode: 'VIDEO',
    numHands: 1,
    minHandDetectionConfidence: 0.6,
    minHandPresenceConfidence: 0.6,
    minTrackingConfidence: 0.6,
  };
  try {
    return await vision.HandLandmarker.createFromOptions(fileset, options);
  } catch (error) {
    console.warn('GPU delegate unavailable, falling back to CPU:', error?.message || error);
    options.baseOptions.delegate = 'CPU';
    return await vision.HandLandmarker.createFromOptions(fileset, options);
  }
}

function loop() {
  if (!running) return;
  requestAnimationFrame(loop);
  const now = performance.now();
  tickPhases(now);
  tickPractice(now);
  tickSpread(now);
  tickAimRange(now);
  if (!landmarker || !els.video.videoWidth || els.video.readyState < 2) return;
  if (now - lastDetect < DETECT_INTERVAL_MS) return;
  if (els.video.currentTime === lastVideoTime) return;
  lastDetect = now;
  lastVideoTime = els.video.currentTime;
  let result;
  try {
    result = landmarker.detectForVideo(els.video, now);
  } catch (error) {
    console.warn('frame dropped:', error?.message || error);
    return;
  }
  onResult(result, now);
}

async function boot() {
  setStatus('正在加载手部模型…');
  console.log('[collector] loading landmarker');
  const modelPromise = createLandmarker();

  let cameraError = null;
  try {
    await startCamera();
    setStatus('摄像头已就绪 · 正在加载模型…');
    console.log(`[collector] camera ready ${session.video.width}x${session.video.height}`);
  } catch (error) {
    cameraError = error;
    console.warn('[collector] camera failed:', error?.name || error);
  }

  try {
    landmarker = await modelPromise;
    console.log('[collector] landmarker ready');
  } catch (error) {
    setStatus(`模型加载失败：${error?.message || error}`, 'bad');
    console.warn('[collector] landmarker failed:', error?.message || error);
    return;
  }

  if (cameraError) {
    setStatus(`摄像头启动失败：${cameraError?.name || cameraError}`, 'bad');
    els.stepLabel.textContent = '没有摄像头';
    els.stepHint.textContent = '请允许摄像头权限后刷新页面';
    return;
  }

  setStatus('模型就绪 · 点「开始采集」', 'ok');
  els.stepLabel.textContent = '可以开始了';
  els.stepHint.textContent = '共 3 轮 × 5 个动作，每个动作先有 1.5 秒准备停顿，约 100 秒';
  els.start.disabled = false;
  els.practice.disabled = false;
  els.spreadBtn.disabled = false;
  els.aimBtn.disabled = false;
  running = true;
  requestAnimationFrame(loop);

  // `?spread=1` starts the spread recording on its own, so the only thing left
  // to do in front of the camera is perform the gesture.
  const query = new URLSearchParams(location.search);
  if (query.has('spread')) {
    window.setTimeout(startSpread, 600);
  }
  if (query.has('aim')) {
    window.setTimeout(startAimRange, 600);
  }
}

els.start.addEventListener('click', startSession);
els.practice.addEventListener('click', startPractice);
els.spreadBtn.addEventListener('click', startSpread);
els.aimBtn.addEventListener('click', startAimRange);
els.stop.addEventListener('click', stopEarly);
window.__collectorStatus = () => ({
  model: Boolean(landmarker),
  camera: Boolean(stream),
  phase: session.phase,
  frames: session.rounds.reduce((sum, r) => sum + r.samples.length, 0),
});
boot();
