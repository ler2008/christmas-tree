/**
 * Two-phase labelled recorder: ① 捏合 20 s → 提示 → ② 分开 20 s.
 *
 * The question this answers is a classification one: given a frame, is the hand
 * pinching (thumb and index together) or spread (thumb and index apart)? The
 * existing recordings cannot answer it cleanly because nobody said which
 * gesture was on screen at which moment — the free-form take had to be read
 * backwards from the clock.
 *
 * So the timeline is fixed here instead: hold 捏合, the page counts 20 seconds
 * and then shows a hand-over prompt ("现在把大拇指和食指分开"), a 3 second
 * buffer, then hold 分开 for 20 seconds. Everything inside a phase is labelled
 * with that phase — small hand movements, tremor, drifting in and out of the
 * frame all still belong to the gesture being held, which is exactly the
 * variation a classifier has to survive. Only the lead-in and the hand-over
 * buffer are unlabelled and not recorded at all.
 *
 * Output: `kind: 'labeled-session'` with `labeled.phases[]` (label, seconds,
 * frames, detectRate) and `labeled.samples[]` where every frame carries its
 * phase label plus the raw 21 landmarks.
 */
import * as vision from '/lib/vision_bundle.js';
import { DEFAULT_THRESHOLDS, measureHand } from '/core/hand-metrics.js';

const DETECT_INTERVAL_MS = 45;
const LEAD_MS = 3000;
const HANDOVER_MS = 3000;
const PHASE_MS = 20000;
const MIN_VALID_MS = 12000;
const MIN_DETECT_RATE = 0.85;

const PHASES = [
  {
    id: 'pinch',
    name: '捏合',
    title: '① 捏合',
    ask: '大拇指和食指合上，保持住',
    full: '这一整段都算「捏合」：手可以小幅移动、稍微晃动，不用管机器怎么判',
    ms: PHASE_MS,
  },
  {
    id: 'spread',
    name: '分开',
    title: '② 分开',
    ask: '大拇指和食指分开，保持住',
    full: '这一整段都算「分开」：两根手指分开别合上，手可以小幅移动',
    ms: PHASE_MS,
  },
];

const PINCH_ON = DEFAULT_THRESHOLDS.pinchOn;

const els = {
  video: document.getElementById('cam'),
  overlay: document.getElementById('overlay'),
  recTag: document.getElementById('recTag'),
  statusDot: document.getElementById('statusDot'),
  statusText: document.getElementById('statusText'),
  steps: document.getElementById('steps'),
  phaseTitle: document.getElementById('phaseTitle'),
  phaseAsk: document.getElementById('phaseAsk'),
  phaseFull: document.getElementById('phaseFull'),
  count: document.getElementById('count'),
  countUnit: document.getElementById('countUnit'),
  chips: document.getElementById('chips'),
  bar: document.getElementById('bar'),
  frames: document.getElementById('frames'),
  start: document.getElementById('start'),
  next: document.getElementById('next'),
  handover: document.getElementById('handover'),
  handoverTitle: document.getElementById('handoverTitle'),
  handoverSub: document.getElementById('handoverSub'),
  handoverAsk: document.getElementById('handoverAsk'),
  handoverCount: document.getElementById('handoverCount'),
  done: document.getElementById('done'),
  doneTitle: document.getElementById('doneTitle'),
  doneBody: document.getElementById('doneBody'),
  doneRows: document.getElementById('doneRows'),
  doneWarn: document.getElementById('doneWarn'),
  donePath: document.getElementById('donePath'),
  again: document.getElementById('again'),
};

const ctx = els.overlay.getContext('2d');
const round3 = (value) => Math.round(value * 1000) / 1000;
const round4 = (value) => Math.round(value * 10000) / 10000;
const video = { width: 0, height: 0, aspect: 4 / 3 };

let landmarker = null;
let stream = null;
let running = false;
let lastDetect = 0;
let lastVideoTime = -1;
let handVisible = false;
let audio = null;
let pendingDownload = null;

const flow = {
  state: 'idle', // idle | lead | pinch | spread | handover | done
  index: 0,
  t0: 0, // start of the take (first phase), samples use ms from here
  startedAt: 0, // start of the current step
  samples: [],
  phases: [],
  attempts: 0,
  hits: 0,
  warnings: [],
  lastBeepAt: -1,
  lastDataset: null,
};

/* ------------------------------- helpers --------------------------------- */

const secs = (ms) => Math.max(0, ms / 1000);
const phaseId = () => (flow.state === 'pinch' || flow.state === 'spread' ? flow.state : null);

function setStatus(text, tone = 'warn') {
  els.statusText.textContent = text;
  els.statusDot.className = `dot${tone === 'ok' ? ' ok' : tone === 'bad' ? ' bad' : ''}`;
}

function beep(freq = 880, ms = 80, gain = 0.05) {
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

function ensureAudio() {
  if (audio) {
    audio.resume?.();
    return;
  }
  try {
    audio = new (window.AudioContext || window.webkitAudioContext)();
  } catch {
    audio = null;
  }
}

function markStep(index) {
  for (const span of els.steps.children) {
    const step = Number(span.dataset.step);
    span.className = step === index ? 'now' : step < index ? 'past' : '';
  }
}

/* -------------------------------- drawing -------------------------------- */

const CONNECTIONS = [
  [0, 1], [1, 2], [2, 3], [3, 4], [0, 5], [5, 6], [6, 7], [7, 8],
  [5, 9], [9, 10], [10, 11], [11, 12], [9, 13], [13, 14], [14, 15], [15, 16],
  [13, 17], [17, 18], [18, 19], [19, 20], [0, 17],
];

function draw(landmarks) {
  const width = els.overlay.width;
  const height = els.overlay.height;
  ctx.clearRect(0, 0, width, height);
  if (!landmarks) return;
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
    ctx.arc(
      point.x * width,
      point.y * height,
      tip ? Math.max(4, width / 150) : Math.max(2.4, width / 260),
      0,
      Math.PI * 2,
    );
    ctx.fill();
  });
  ctx.restore();
}

function setChips(features) {
  if (!features) {
    els.chips.innerHTML = '';
    return;
  }
  const pinching = features.pinchRatio <= PINCH_ON;
  els.chips.innerHTML = [
    `<span class="chip${pinching ? ' on' : ' off'}">捏合比 <b>${features.pinchRatio.toFixed(2)}</b> · 机器: ${pinching ? '捏住' : '张开'}</span>`,
    `<span class="chip">张开度 <b>${features.straightMean.toFixed(2)}</b></span>`,
    `<span class="chip">掌宽 <b>${features.palmWidth.toFixed(3)}</b></span>`,
  ].join('');
}

/* ------------------------------ the timeline ------------------------------ */

function startTake() {
  if (!landmarker || !stream || flow.state !== 'idle') return;
  beginTake();
}

function beginTake() {
  ensureAudio();
  flow.state = 'lead';
  flow.index = 0;
  flow.t0 = performance.now();
  flow.startedAt = flow.t0;
  flow.samples = [];
  flow.phases = [];
  flow.attempts = 0;
  flow.hits = 0;
  flow.warnings = [];
  flow.lastBeepAt = -1;
  els.start.classList.add('hidden');
  els.next.classList.add('hidden');
  els.next.disabled = true;
  els.done.classList.add('hidden');
  els.handover.classList.add('hidden');
  els.recTag.textContent = '准备';
  els.recTag.classList.add('rec');
  els.phaseTitle.textContent = '准备';
  els.phaseTitle.className = 'phase';
  els.phaseAsk.textContent = '把手放进画面，握成你平时拿手机的姿势';
  els.phaseFull.textContent = `${LEAD_MS / 1000} 秒后开始第 1 段「捏合」，保持 20 秒`;
  els.frames.textContent = '还没开始录';
  markStep(0);
  setStatus('准备好 · 马上开始', 'ok');
  beep(700, 100, 0.05);
}

function beginPhase(index, now) {
  flow.index = index;
  flow.state = PHASES[index].id;
  flow.startedAt = now;
  flow.attempts = 0;
  flow.hits = 0;
  flow.lastBeepAt = -1;
  if (index === 0) flow.t0 = now;
  const phase = PHASES[index];
  els.handover.classList.add('hidden');
  els.phaseTitle.textContent = phase.title;
  els.phaseTitle.className = `phase ${phase.id}`;
  els.phaseAsk.textContent = phase.ask;
  els.phaseFull.textContent = phase.full;
  els.countUnit.textContent = '秒';
  els.next.classList.remove('hidden');
  els.next.disabled = false;
  els.recTag.textContent = '● 录制中';
  els.recTag.classList.add('rec');
  els.frames.textContent = `第 ${index + 1} 段 · 0 帧`;
  markStep(index);
  setStatus('正在录制', 'ok');
  beep(1040, 120, 0.06);
}

function endPhase(now, endedEarly) {
  const phase = PHASES[flow.index];
  const elapsed = now - flow.startedAt;
  const frames = flow.samples.filter((sample) => sample.label === phase.id).length;
  const detectRate = flow.attempts ? flow.hits / flow.attempts : 0;
  const record = {
    label: phase.id,
    name: phase.name,
    startT: Math.round(flow.startedAt - flow.t0),
    endT: Math.round(now - flow.t0),
    seconds: round3(secs(elapsed)),
    frames,
    attempts: flow.attempts,
    hits: flow.hits,
    detectRate: round3(detectRate),
    endedEarly: Boolean(endedEarly),
  };
  flow.phases.push(record);

  if (elapsed < MIN_VALID_MS) {
    flow.warnings.push(`${phase.title}只录了 ${secs(elapsed).toFixed(1)} 秒（建议 ≥ 15 秒）`);
  }
  if (detectRate < MIN_DETECT_RATE) {
    flow.warnings.push(
      `${phase.title}手被看到的比例只有 ${(detectRate * 100).toFixed(0)}%（建议 ≥ 85%，手要一直留在画面里）`,
    );
  }
  if (frames < 150) {
    flow.warnings.push(`${phase.title}只有 ${frames} 帧，比预期的少`);
  }

  if (flow.index >= PHASES.length - 1) {
    finish();
    return;
  }
  beginHandover(now, record);
}

function beginHandover(now, record) {
  const nextPhase = PHASES[flow.index + 1];
  flow.state = 'handover';
  flow.startedAt = now;
  els.next.disabled = true;
  els.recTag.textContent = '换段中';
  els.handoverTitle.textContent = `✓ ${record.name}够了`;
  els.handoverSub.textContent = `${record.name} ${record.seconds.toFixed(1)} 秒 · ${record.frames} 帧已录`;
  els.handoverAsk.textContent =
    `现在把大拇指和食指${nextPhase.id === 'spread' ? '分开' : '合上'}` +
    ` —— ${HANDOVER_MS / 1000} 秒后开始录「${nextPhase.name}」`;
  els.handoverCount.textContent = String(HANDOVER_MS / 1000);
  els.handover.classList.remove('hidden');
  setStatus('第 1 段完成 · 准备第 2 段', 'ok');
  beep(880, 110, 0.06);
  window.setTimeout(() => beep(880, 110, 0.06), 170);
  window.setTimeout(() => beep(1320, 150, 0.06), 340);
}

function finish() {
  flow.state = 'done';
  els.next.classList.add('hidden');
  els.recTag.textContent = '已完成';
  els.recTag.classList.remove('rec');
  els.bar.style.width = '100%';
  markStep(2);

  const frames = flow.samples.length;
  const durationMs = frames ? flow.samples[frames - 1].t : 0;
  const sum = (pick) => flow.phases.reduce((total, phase) => total + pick(phase), 0);
  const attempts = sum((phase) => phase.attempts);
  const hits = sum((phase) => phase.hits);

  els.doneTitle.textContent = flow.warnings.length ? '录完了，但有几处要注意' : '两段都录完了 ✓';
  els.doneBody.textContent =
    `${frames} 帧 · ` +
    flow.phases.map((phase) => `${phase.name} ${phase.seconds.toFixed(1)} 秒`).join(' + ');
  els.doneRows.innerHTML = flow.phases
    .map(
      (phase) =>
        `<div class="row"><b>${phase.name}</b><span>${phase.seconds.toFixed(1)} 秒 · ${phase.frames} 帧 · ` +
        `手可见 ${(phase.detectRate * 100).toFixed(0)}%</span></div>`,
    )
    .join('');
  els.doneWarn.innerHTML = flow.warnings.map((text) => `<div class="warn">⚠ ${text}</div>`).join('');
  els.done.classList.remove('hidden');
  els.donePath.textContent = '正在保存…';
  setStatus('正在保存数据', 'ok');
  beep(680, 120, 0.05);
  window.setTimeout(() => beep(980, 160, 0.05), 140);

  const dataset = {
    app: 'noel-gesture-dataset',
    version: 2,
    kind: 'labeled-session',
    createdAt: new Date().toISOString(),
    userAgent: navigator.userAgent,
    video: { ...video },
    collector: {
      detectIntervalMs: DETECT_INTERVAL_MS,
      leadMs: LEAD_MS,
      handoverMs: HANDOVER_MS,
      phaseMs: PHASE_MS,
      minValidMs: MIN_VALID_MS,
      detectAttempts: attempts,
      detectHits: hits,
      detectRate: attempts ? round3(hits / attempts) : 0,
      note: 'two labelled phases; every recorded frame carries its phase label; lead-in and hand-over frames are not recorded',
    },
    labeled: {
      frames,
      durationMs,
      phases: flow.phases,
      samples: flow.samples,
    },
    warnings: flow.warnings,
  };
  flow.lastDataset = dataset;
  save(dataset);
}

/* ------------------------------- recording ------------------------------- */

function onResult(result, now) {
  const landmarks = result?.landmarks?.[0] || null;
  handVisible = Boolean(landmarks);
  if (!landmarks) {
    draw(null);
    if (phaseId()) setStatus('看不到手 · 请把手放回画面', 'bad');
    return;
  }
  draw(landmarks);

  const features = measureHand(landmarks, { aspect: video.aspect });
  if (!features) return;
  setChips(features);

  const label = phaseId();
  if (!label) return;
  flow.attempts += 1;
  flow.hits += 1;

  const flat = [];
  for (const point of landmarks) flat.push(round4(point.x), round4(point.y), round4(point.z || 0));
  flow.samples.push({
    t: Math.round(now - flow.t0),
    label,
    pinch: round3(features.pinchRatio),
    straightMean: round3(features.straightMean),
    straightMin: round3(features.straightMin),
    thumb: round3(features.thumb.straight),
    palm: round4(features.palmWidth),
    palmX: round4(features.palmX),
    facing: round3(features.facing),
    landmarks: flat,
  });
}

function countMissingHand() {
  // A frame where the hand is not visible still tells us the hand was out of
  // frame; only the phase-level rate matters, so it is counted here.
  if (!phaseId()) return;
  flow.attempts += 1;
}

function tick(now) {
  if (flow.state === 'idle' || flow.state === 'done') return;
  const elapsed = now - flow.startedAt;

  if (flow.state === 'lead') {
    const left = LEAD_MS - elapsed;
    els.count.textContent = String(Math.max(0, Math.ceil(left / 1000)));
    els.countUnit.textContent = '秒后开始';
    els.bar.style.width = `${Math.min(100, (elapsed / LEAD_MS) * 100).toFixed(1)}%`;
    if (left <= 0) beginPhase(0, now);
    return;
  }

  if (flow.state === 'handover') {
    const left = HANDOVER_MS - elapsed;
    const shown = String(Math.max(1, Math.ceil(left / 1000)));
    if (els.handoverCount.textContent !== shown) {
      els.handoverCount.textContent = shown;
      beep(760, 80, 0.05);
    }
    if (left <= 0) beginPhase(flow.index + 1, now);
    return;
  }

  const phase = PHASES[flow.index];
  const left = phase.ms - elapsed;
  els.count.textContent = secs(left).toFixed(1);
  els.countUnit.textContent = '秒';
  els.bar.style.width = `${Math.min(100, (elapsed / phase.ms) * 100).toFixed(1)}%`;
  els.frames.textContent =
    `第 ${flow.index + 1} 段 · ${flow.samples.filter((s) => s.label === phase.id).length} 帧 · ` +
    `已录 ${secs(elapsed).toFixed(1)} 秒`;
  if (left <= 0) endPhase(now, false);
}

/* -------------------------------- saving --------------------------------- */

async function save(dataset) {
  try {
    const res = await fetch('/__capture', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(dataset),
    });
    const info = await res.json();
    if (!info.ok) throw new Error(info.error || 'save failed');
    els.donePath.textContent = `已保存 ${info.file}`;
    setStatus('数据已保存', 'ok');
  } catch (error) {
    console.warn('auto-save failed:', error);
    pendingDownload = URL.createObjectURL(
      new Blob([JSON.stringify(dataset)], { type: 'application/json' }),
    );
    els.donePath.textContent = `自动保存失败：${error?.message || error}`;
    const link = document.createElement('a');
    link.href = pendingDownload;
    link.download = `noel-labeled-${Date.now()}.json`;
    link.textContent = '点这里下载数据';
    link.style.cssText = 'display:inline-block;margin-top:10px;color:var(--gold)';
    els.donePath.append(document.createElement('br'), link);
  }
}

/* --------------------------------- boot ---------------------------------- */

async function startCamera() {
  stream = await navigator.mediaDevices.getUserMedia({
    audio: false,
    video: { width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 30 } },
  });
  els.video.srcObject = stream;
  await els.video.play();
  const width = els.video.videoWidth || 640;
  const height = els.video.videoHeight || 480;
  video.width = width;
  video.height = height;
  video.aspect = width / height;
  els.overlay.width = width;
  els.overlay.height = height;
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
  tick(now);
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
  if (!result?.landmarks?.length) countMissingHand();
  onResult(result, now);
}

async function boot() {
  setStatus('正在加载手部模型…');
  const modelPromise = createLandmarker();

  let cameraError = null;
  try {
    await startCamera();
    setStatus('摄像头已就绪 · 正在加载模型…');
  } catch (error) {
    cameraError = error;
    console.warn('[guided] camera failed:', error?.name || error);
  }

  try {
    landmarker = await modelPromise;
  } catch (error) {
    setStatus(`模型加载失败：${error?.message || error}`, 'bad');
    return;
  }

  if (cameraError) {
    setStatus(`摄像头启动失败：${cameraError?.name || cameraError}`, 'bad');
    els.phaseAsk.textContent = '请允许摄像头权限后刷新页面';
    return;
  }

  setStatus('模型就绪 · 点「开始录制」', 'ok');
  els.start.disabled = false;
  running = true;
  requestAnimationFrame(loop);
}

function advance() {
  if (!phaseId()) return;
  endPhase(performance.now(), true);
}

els.start.addEventListener('click', startTake);
els.next.addEventListener('click', advance);
els.again.addEventListener('click', () => {
  flow.state = 'idle';
  els.done.classList.add('hidden');
  els.start.classList.remove('hidden');
  els.start.disabled = false;
  els.phaseTitle.textContent = '准备';
  els.phaseTitle.className = 'phase';
  els.phaseAsk.textContent = '点「开始录制」：先录 20 秒「捏合」';
  els.phaseFull.textContent = '';
  els.count.textContent = '--';
  els.countUnit.textContent = '秒';
  els.frames.textContent = '未开始';
  els.bar.style.width = '0%';
  markStep(0);
});

window.addEventListener('keydown', (event) => {
  if (event.code === 'Space') {
    event.preventDefault();
    advance();
    return;
  }
  if (event.key === 'Enter') {
    event.preventDefault();
    if (flow.state === 'idle') startTake();
    else if (flow.state === 'done') els.again.click();
  }
});

window.__guidedStatus = () => ({
  state: flow.state,
  phase: PHASES[flow.index]?.id || null,
  frames: flow.samples.length,
  phases: flow.phases.map((phase) => phase.label),
});

/**
 * `?selftest` drives the timeline with fabricated timestamps — the whole point
 * of this page is the automatic hand-over after 20 s, so the test has to prove
 * that the prompt appears and that the next phase starts by itself, without a
 * camera and without waiting 46 real seconds.
 */
async function runSelfTest() {
  const lines = [];
  const expect = (name, ok, detail = '') =>
    lines.push(`${ok ? 'ok  ' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`);
  const pushFake = (label, count, base) => {
    for (let i = 0; i < count; i += 1) {
      const flat = [];
      for (let j = 0; j < 63; j += 1) flat.push(round4(0.3 + (j % 7) * 0.01));
      flow.samples.push({
        t: base + i * 45,
        label,
        pinch: label === 'pinch' ? 0.4 : 1.4,
        straightMean: 0.85,
        straightMin: 0.7,
        thumb: 0.9,
        palm: 0.22,
        palmX: 0,
        facing: 1,
        landmarks: flat,
      });
    }
  };

  try {
    const t = performance.now();
    beginTake();
    expect('开始后先进入准备（手要放进画面）', flow.state === 'lead', flow.state);

    flow.state = 'lead';
    flow.startedAt = t;
    tick(t + LEAD_MS + 5);
    expect('准备结束后自动进入第 1 段「捏合」', flow.state === 'pinch', flow.state);

    flow.attempts = 300;
    flow.hits = 295;
    pushFake('pinch', 400, 0);
    tick(flow.startedAt + PHASE_MS + 5);
    expect('第 1 段到 20 秒自动结束', flow.phases.length === 1, `phases=${flow.phases.length}`);
    expect('第 1 段记下了「捏合」和它的帧数', flow.phases[0]?.label === 'pinch' && flow.phases[0]?.frames === 400);

    const promptShown = !els.handover.classList.contains('hidden');
    const promptText = `${els.handoverAsk.textContent}`;
    expect('结束时弹出换段提示', promptShown, els.handoverTitle.textContent);
    expect('提示里直接说了下一步是「分开」', promptText.includes('分开'), promptText);
    expect('换段期间手可以松开，不记任何帧', flow.state === 'handover' && flow.samples.filter((s) => s.label === 'spread').length === 0, flow.state);

    tick(flow.startedAt + HANDOVER_MS + 5);
    expect('倒计时结束后自动进入第 2 段「分开」', flow.state === 'spread', flow.state);

    flow.attempts = 290;
    flow.hits = 288;
    pushFake('spread', 400, PHASE_MS + HANDOVER_MS);
    tick(flow.startedAt + PHASE_MS + 5);

    const dataset = flow.lastDataset || {};
    expect('数据集被标成 labeled-session', dataset.kind === 'labeled-session', dataset.kind);
    expect('两段都写进了 phases', dataset.labeled?.phases?.length === 2, `${dataset.labeled?.phases?.length}`);
    expect('每一帧都带着它所在段的标签', dataset.labeled?.samples?.every((s) => s.label === 'pinch' || s.label === 'spread'));
    expect('两段帧数合起来等于总帧数', dataset.labeled?.frames === 800, `${dataset.labeled?.frames}`);
    expect(
      '完成页给出了「手的边界」的下一步入口',
      /aim=1/.test(els.done.querySelector('#toAim').getAttribute('href') || ''),
    );

    await new Promise((resolve) => window.setTimeout(resolve, 900));
    const path = els.donePath.textContent || '';
    expect('服务器保存了这份数据', /noel-gesture-.*\.json/.test(path), path);
  } catch (error) {
    lines.push(`FAIL threw — ${error?.message || error}`);
  }

  const passed = lines.every((line) => line.startsWith('ok'));
  const pre = document.createElement('pre');
  pre.id = 'selftest';
  pre.textContent = `${passed ? 'PASS' : 'FAIL'}\n${lines.join('\n')}`;
  pre.style.cssText =
    'position:fixed;left:10px;top:10px;z-index:9999;max-width:92vw;max-height:92vh;overflow:auto;' +
    'background:rgba(0,0,0,.86);color:#fff;font:11px/1.6 monospace;padding:10px;border-radius:8px';
  document.body.append(pre);
  document.body.dataset.selftest = passed ? 'pass' : 'fail';
}

boot();

if (new URLSearchParams(location.search).has('selftest')) {
  window.setTimeout(runSelfTest, 400);
}
