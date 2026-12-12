/**
 * Free-form gesture recorder.
 *
 * The fixed-step collector in `capture.js` decides the timeline for you: it
 * asks for a pose, waits, records for a fixed window. This page does the
 * opposite — one continuous take, a big clock, and a marker key — because the
 * interesting question now is "under which gesture does which action happen",
 * and the answer is best described by the person doing it while watching the
 * clock: "0:02 捏合, 0:05 捏着往左移, 0:08 松手, 0:10 拇指食指分开".
 *
 * Every detected frame is stored with its timestamp (ms from the start of the
 * take, the same number the clock shows) and the raw 21 landmarks, so the
 * production pipeline can be replayed offline against those labels.
 */
import * as vision from '/lib/vision_bundle.js';
import { DEFAULT_THRESHOLDS, measureHand } from '/core/hand-metrics.js';

const DETECT_INTERVAL_MS = 45;
const MAX_MS = 150000;
const PINCH_ON = DEFAULT_THRESHOLDS.pinchOn;

const els = {
  video: document.getElementById('cam'),
  overlay: document.getElementById('overlay'),
  recTag: document.getElementById('recTag'),
  statusDot: document.getElementById('statusDot'),
  statusText: document.getElementById('statusText'),
  clock: document.getElementById('clock'),
  hint: document.getElementById('hint'),
  chips: document.getElementById('chips'),
  bar: document.getElementById('bar'),
  marks: document.getElementById('marks'),
  frames: document.getElementById('frames'),
  start: document.getElementById('start'),
  mark: document.getElementById('mark'),
  stop: document.getElementById('stop'),
  done: document.getElementById('done'),
  doneTitle: document.getElementById('doneTitle'),
  doneBody: document.getElementById('doneBody'),
  donePath: document.getElementById('donePath'),
  doneList: document.getElementById('doneList'),
  doneDownload: document.getElementById('doneDownload'),
};

const ctx = els.overlay.getContext('2d');
const round3 = (v) => Math.round(v * 1000) / 1000;
const round4 = (v) => Math.round(v * 10000) / 10000;

const video = { width: 0, height: 0, aspect: 4 / 3 };

let landmarker = null;
let stream = null;
let running = false;
let lastDetect = 0;
let lastVideoTime = -1;
let detectAttempts = 0;
let detectHits = 0;
let handVisible = false;
let pendingDownload = null;
let audio = null;

const rec = { active: false, startedAt: 0, samples: [], markers: [], finished: false };

/* ------------------------------- helpers --------------------------------- */

function fmt(ms) {
  const clamped = Math.max(0, ms);
  const total = clamped / 1000;
  const minutes = Math.floor(total / 60);
  const seconds = total - minutes * 60;
  return `${String(minutes).padStart(2, '0')}:${seconds.toFixed(1).padStart(4, '0')}`;
}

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
    `<span class="chip${pinching ? ' on' : ''}">捏合比 <b>${features.pinchRatio.toFixed(2)}</b>${pinching ? ' · 机器: 捏住' : ''}</span>`,
    `<span class="chip">张开度 <b>${features.straightMean.toFixed(2)}</b></span>`,
    `<span class="chip">最弯指 <b>${features.straightMin.toFixed(2)}</b></span>`,
    `<span class="chip">掌宽 <b>${features.palmWidth.toFixed(3)}</b></span>`,
  ].join('');
}

/* ------------------------------ recording -------------------------------- */

function renderMarks() {
  els.marks.innerHTML = rec.markers
    .map((mark) => `<div><b>#${mark.n}</b> ${fmt(mark.t)}</div>`)
    .join('');
  els.marks.scrollTop = els.marks.scrollHeight;
}

function startRecording() {
  if (!landmarker || !stream || rec.active) return;
  ensureAudio();
  rec.active = true;
  rec.finished = false;
  rec.startedAt = performance.now();
  rec.samples = [];
  rec.markers = [];
  detectAttempts = 0;
  detectHits = 0;
  els.start.classList.add('hidden');
  els.mark.disabled = false;
  els.stop.classList.remove('hidden');
  els.recTag.textContent = '● 录制中';
  els.recTag.classList.add('rec');
  els.hint.innerHTML =
    '照平常那样做：张手 → 捏合 → 捏着左右移动 → 松手 → 拇指食指分开 · 每换一个动作按 <b>空格</b> 打点';
  els.done.classList.add('hidden');
  renderMarks();
  setStatus('正在录制', 'ok');
  beep(760, 90, 0.05);
}

function mark() {
  if (!rec.active) return;
  const t = Math.round(performance.now() - rec.startedAt);
  rec.markers.push({ t, n: rec.markers.length + 1 });
  renderMarks();
  beep(1180, 70, 0.05);
}

function stopRecording() {
  if (!rec.active) return;
  rec.active = false;
  rec.finished = true;
  els.mark.disabled = true;
  els.stop.classList.add('hidden');
  els.start.classList.remove('hidden');
  els.recTag.textContent = '已停止';
  els.recTag.classList.remove('rec');
  beep(680, 120, 0.05);
  setTimeout(() => beep(980, 150, 0.05), 130);

  const durationMs = Math.round(performance.now() - rec.startedAt);
  const markers = rec.markers.map((mark) => ({ t: mark.t, label: `m${mark.n}` }));
  const dataset = {
    app: 'noel-gesture-dataset',
    version: 2,
    kind: 'free-session',
    createdAt: new Date().toISOString(),
    userAgent: navigator.userAgent,
    video: { ...video },
    collector: {
      detectIntervalMs: DETECT_INTERVAL_MS,
      maxMs: MAX_MS,
      detectAttempts,
      detectHits,
      detectRate: detectAttempts ? round3(detectHits / detectAttempts) : 0,
      note: 'continuous take; landmarks are raw MediaPipe output, t is ms from take start',
    },
    free: {
      durationMs,
      frames: rec.samples.length,
      pinchingFrames: rec.samples.filter((s) => s.pinch <= PINCH_ON).length,
      pinchOn: PINCH_ON,
      markers,
      samples: rec.samples,
    },
  };

  els.frames.textContent = `${rec.samples.length} 帧 · ${(durationMs / 1000).toFixed(1)} 秒 · ${markers.length} 个标记`;
  rec.lastDataset = dataset;
  save(dataset, markers, durationMs);
}

function onResult(result, now) {
  detectAttempts += 1;
  const landmarks = result?.landmarks?.[0] || null;
  handVisible = Boolean(landmarks);
  if (!landmarks) {
    draw(null);
    if (rec.active) setStatus('看不到手 · 请把手放进画面', 'bad');
    return;
  }
  detectHits += 1;
  draw(landmarks);

  const features = measureHand(landmarks, { aspect: video.aspect });
  if (!features) return;
  setChips(features);

  if (!rec.active) return;
  const flat = [];
  for (const point of landmarks) flat.push(round4(point.x), round4(point.y), round4(point.z || 0));
  rec.samples.push({
    t: Math.round(now - rec.startedAt),
    pinch: round3(features.pinchRatio),
    straightMean: round3(features.straightMean),
    straightMin: round3(features.straightMin),
    thumb: round3(features.thumb.straight),
    palm: round4(features.palmWidth),
    palmX: round4(features.palmX),
    facing: round3(features.facing),
    landmarks: flat,
  });
  els.frames.textContent = `${rec.samples.length} 帧 · 已录 ${((now - rec.startedAt) / 1000).toFixed(1)} 秒 · ${rec.markers.length} 个标记`;
}

function tick() {
  const now = performance.now();
  if (rec.active) {
    const elapsed = now - rec.startedAt;
    els.clock.textContent = fmt(elapsed);
    els.bar.style.width = `${Math.min(100, (elapsed / MAX_MS) * 100).toFixed(1)}%`;
    if (elapsed >= MAX_MS) stopRecording();
  } else if (!rec.finished) {
    els.clock.textContent = fmt(0);
  }
  if (!handVisible && landmarker && stream && !rec.active) {
    els.clock.classList.add('dim');
  } else {
    els.clock.classList.remove('dim');
  }
}

/* -------------------------------- saving --------------------------------- */

async function save(dataset, markers, durationMs) {
  try {
    const res = await fetch('/__capture', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(dataset),
    });
    const info = await res.json();
    if (!info.ok) throw new Error(info.error || 'save failed');
    showDone(dataset, markers, durationMs, info.file);
  } catch (error) {
    console.warn('auto-save failed:', error);
    pendingDownload = URL.createObjectURL(
      new Blob([JSON.stringify(dataset)], { type: 'application/json' }),
    );
    showDone(dataset, markers, durationMs, String(error?.message || error), true);
  }
}

function showDone(dataset, markers, durationMs, path, needsDownload = false) {
  els.done.classList.remove('hidden');
  els.doneTitle.textContent = '录制完成';
  els.doneBody.textContent = `共 ${dataset.free.frames} 帧 · ${(durationMs / 1000).toFixed(1)} 秒 · ${markers.length} 个标记`;
  els.donePath.textContent = needsDownload ? `自动保存失败：${path}` : path || '';
  els.doneList.textContent = markers.length
    ? markers.map((mark) => `#${mark.label.slice(1)}  ${fmt(mark.t)}`).join('\n')
    : '（没有打标记 · 可以直接按时间描述）';
  if (needsDownload && pendingDownload) {
    els.doneDownload.href = pendingDownload;
    els.doneDownload.download = `noel-free-${Date.now()}.json`;
    els.doneDownload.classList.remove('hidden');
  }
  setStatus('数据已保存', 'ok');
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
  tick();
  const now = performance.now();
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
  const modelPromise = createLandmarker();

  let cameraError = null;
  try {
    await startCamera();
    setStatus('摄像头已就绪 · 正在加载模型…');
  } catch (error) {
    cameraError = error;
    console.warn('[free] camera failed:', error?.name || error);
  }

  try {
    landmarker = await modelPromise;
  } catch (error) {
    setStatus(`模型加载失败：${error?.message || error}`, 'bad');
    return;
  }

  if (cameraError) {
    setStatus(`摄像头启动失败：${cameraError?.name || cameraError}`, 'bad');
    els.hint.textContent = '请允许摄像头权限后刷新页面';
    return;
  }

  setStatus('模型就绪 · 按「开始录制」', 'ok');
  els.start.disabled = false;
  els.start.textContent = '开始录制';
  running = true;
  requestAnimationFrame(loop);
}

els.start.addEventListener('click', startRecording);
els.mark.addEventListener('click', mark);
els.stop.addEventListener('click', stopRecording);

window.addEventListener('keydown', (event) => {
  if (event.code === 'Space') {
    event.preventDefault();
    mark();
    return;
  }
  if (event.key === 'Enter') {
    event.preventDefault();
    if (rec.active) stopRecording();
    else startRecording();
  }
});

window.__freeStatus = () => ({
  model: Boolean(landmarker),
  camera: Boolean(stream),
  recording: rec.active,
  frames: rec.samples.length,
  markers: rec.markers.length,
});

/**
 * `?selftest` runs the whole save path on a fabricated take, so the recorder
 * itself can be checked without a camera. It exercises exactly what a real take
 * does — clock, markers, dataset shape, POST /__capture — and writes the result
 * into the page for a browser check to read.
 */
async function runSelfTest() {
  const lines = [];
  const expect = (name, ok, detail = '') =>
    lines.push(`${ok ? 'ok  ' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`);

  try {
    rec.active = true;
    rec.startedAt = performance.now() - 2400;
    rec.samples = [];
    for (let i = 0; i < 24; i += 1) {
      const landmarks = [];
      for (let j = 0; j < 21; j += 1) {
        landmarks.push(round4(0.3 + j * 0.01), round4(0.5 + j * 0.005), 0);
      }
      rec.samples.push({
        t: i * 100,
        pinch: 0.5,
        straightMean: 0.8,
        straightMin: 0.7,
        thumb: 0.8,
        palm: 0.9,
        palmX: 0.01,
        facing: 1,
        landmarks,
      });
    }
    rec.markers = [{ t: 300, n: 1 }, { t: 1200, n: 2 }];
    expect('a take keeps its frames and markers', rec.samples.length === 24 && rec.markers.length === 2);

    stopRecording();
    await new Promise((resolve) => window.setTimeout(resolve, 800));

    const dataset = rec.lastDataset || {};
    expect('the take is labelled as a free session', dataset.kind === 'free-session', dataset.kind);
    expect('the frames survive the round trip', dataset.free?.frames === 24, `${dataset.free?.frames}`);
    expect(
      'every frame keeps its 21 landmarks',
      dataset.free?.samples?.[0]?.landmarks?.length === 63,
      `${dataset.free?.samples?.[0]?.landmarks?.length}`,
    );
    expect('markers are exported with their times', dataset.free?.markers?.[1]?.t === 1200);
    const path = els.donePath.textContent || '';
    expect('the server saved the take', /noel-gesture-.*\.json/.test(path), path);
    expect('the marker list is readable afterwards', (els.doneList.textContent || '').includes('#2'));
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
