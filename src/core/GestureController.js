import { CONFIG, asset } from '../config.js';
import GestureWorker from './gesture-worker.js?worker';
import {
  DEFAULT_THRESHOLDS,
  OneEuroFilter,
  STATES,
  classifyFrame,
  isPinchContact,
  measureHand,
  spreadVerdict,
} from './hand-metrics.js';
import { CALIBRATION_STEPS, GestureCalibration, downloadCalibration } from './gesture-calibration.js';

const HAND_CONNECTIONS = [
  [0, 1], [1, 2], [2, 3], [3, 4],
  [0, 5], [5, 6], [6, 7], [7, 8],
  [5, 9], [9, 10], [10, 11], [11, 12],
  [9, 13], [13, 14], [14, 15], [15, 16],
  [13, 17], [17, 18], [18, 19], [19, 20],
  [0, 17],
];

const LABELS = {
  NONE: '移动 · 旋转',
  OPEN: '掌心 · 打散',
  FIST: '握拳 · 合拢',
  PINCH: '捏合 · 选择',
  LOST: '等待手掌',
};

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

function describeCameraError(error) {
  switch (error?.name) {
    case 'NotAllowedError':
      return '摄像头权限被拒绝，请在浏览器地址栏重新允许。';
    case 'NotFoundError':
      return '没有找到可用的摄像头。';
    case 'NotReadableError':
      return '摄像头正被其他程序占用。';
    case 'OverconstrainedError':
      return '摄像头不支持所需分辨率。';
    default:
      return '摄像头启动失败，请检查设备与权限。';
  }
}

/**
 * MediaPipe hand state machine.
 *
 * Core states: NONE / OPEN / FIST. OPEN scatters the tree, FIST gathers it.
 * Pinch is a boolean, not a fourth state: holding it aims at a photo bauble.
 * Releasing it is watched for one more moment, because a release that opens the
 * fingers wide is the "分开" gesture that blooms the photos — and that one is a
 * gesture, not just a release. Horizontal palm motion rotates the shape, or the
 * photo carousel while the wall is open.
 */
export class GestureController {
  constructor({ video, canvas, onGesture, onHand, onStatus, onFps } = {}) {
    this.video = video;
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.onGesture = onGesture;
    this.onHand = onHand;
    this.onStatus = onStatus;
    this.onFps = onFps;

    this.active = false;
    this.enabling = false;
    this.stream = null;
    this.landmarker = null;
    this.landmarkerPromise = null;
    this.worker = null;
    this.workerReady = false;
    this.workerBusy = false;
    this.workerBusyAt = 0;
    this.workerInitPromise = null;
    this.workerError = null;
    this.mode = 'idle';
    this.raf = null;
    this.lastDetect = 0;
    this.lastVideoTime = -1;
    this.fpsWindowStart = 0;
    this.detectionCount = 0;

    this.stable = STATES.NONE;
    this.candidate = STATES.NONE;
    this.candidateFrames = 0;
    this.stateChangedAt = 0;
    this.lostFrames = 0;
    this.lastPalmX = null;
    this.lastNdc = { x: 0, y: 0 };
    this.smoothNdc = { x: 0, y: 0 };
    this.pinchLatched = false;
    this.pinchFrames = 0;
    this.pinchReleaseFrames = 0;
    this.pinchHeldSince = 0;
    this.pendingSpread = null;
    this.flash = null;
    this.lastSpreadAt = 0;
    this.wasPinching = false;
    this.lastFistAt = 0;
    this.lastOpenAt = 0;
    this.lastAnalysis = null;
    this.lastFeatures = null;
    this.suppressActionsUntil = 0;
    this._handWasVisible = false;

    // Per-user threshold overrides, loaded once and refreshed by calibration.
    this.calibration = new GestureCalibration();
    const saved = GestureCalibration.load();
    if (saved) this.calibration.applyRecord(saved);
    this.thresholds = { ...DEFAULT_THRESHOLDS, ...this.calibration.thresholds };

    // Smoothed landmark metrics; raw frames are noisy enough to make the
    // threshold crossings flicker.
    this.smooth = {
      index: null,
      middle: null,
      ring: null,
      pinky: null,
      thumb: null,
      pinch: null,
      palm: null,
      facing: null,
      palmX: null,
      reach: null,
    };
    this.ndcFilterX = new OneEuroFilter({ minCutoff: 1.6, beta: 0.05 });
    this.ndcFilterY = new OneEuroFilter({ minCutoff: 1.6, beta: 0.05 });

    this._loop = this._loop.bind(this);
  }

  get loading() {
    return this.enabling;
  }

  get pinching() {
    return this.pinchLatched;
  }

  async enable() {
    if (this.active || this.enabling) return;
    if (!window.isSecureContext) {
      throw new Error('摄像头需要 HTTPS 或 localhost 环境。');
    }
    if (!navigator.mediaDevices?.getUserMedia) {
      throw new Error('当前浏览器不支持摄像头访问。');
    }

    this.enabling = true;
    this.onStatus?.('loading', '正在打开摄像头…');

    try {
      this.stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: {
          facingMode: 'user',
          width: { ideal: CONFIG.gestures.camera.width },
          height: { ideal: CONFIG.gestures.camera.height },
          frameRate: { ideal: CONFIG.gestures.camera.frameRate, max: 30 },
        },
      });

      this.video.srcObject = this.stream;
      this.video.muted = true;
      await this.video.play();

      this.onStatus?.('loading', '正在装载手势模型…');

      const workerReady = await this.ensureWorker();
      if (!workerReady) {
        // Older browsers and unusual CSP setups fall back to the main thread.
        await this.ensureLandmarker();
        this.mode = 'main';
      } else {
        this.mode = 'worker';
      }

      this.active = true;
      this.lastVideoTime = -1;
      this.lastDetect = 0;
      this.fpsWindowStart = performance.now();
      this.detectionCount = 0;
      this.resizeCanvas();
      this.onStatus?.('ready', LABELS.LOST);
      this.onFps?.(15);
      this._loop();
    } catch (error) {
      this.stopStream();
      this.active = false;
      this.onStatus?.('error', error.message?.includes('HTTPS') ? error.message : describeCameraError(error));
      throw error;
    } finally {
      this.enabling = false;
    }
  }

  async ensureWorker() {
    if (this.workerReady) return true;
    if (this.workerInitPromise) return this.workerInitPromise;
    if (!window.Worker || typeof window.createImageBitmap !== 'function') return false;

    this.workerInitPromise = new Promise((resolve) => {
      let settled = false;
      const finish = (ok) => {
        if (settled) return;
        settled = true;
        window.clearTimeout(timeout);
        resolve(ok);
      };

      const timeout = window.setTimeout(() => {
        this.workerReady = false;
        this.workerError = 'Worker initialization timed out';
        finish(false);
      }, 25000);

      const worker = new GestureWorker({ name: 'noel-hand-tracking' });
      this.worker = worker;

      worker.onmessage = (event) => {
        const message = event.data || {};
        if (message.type === 'ready') {
          this.workerReady = true;
          finish(true);
          return;
        }
        if (message.type === 'result') {
          this.workerBusy = false;
          this.handleWorkerResult(message);
          return;
        }
        if (message.type === 'error') {
          if (message.phase === 'detect') {
            this.workerBusy = false;
            console.warn('Worker hand tracking frame dropped:', message.message);
            return;
          }
          this.workerReady = false;
          this.workerError = message.message || 'Worker initialization failed';
          console.warn('Gesture worker init failed:', this.workerError);
          finish(false);
        }
      };

      worker.onerror = (event) => {
        this.workerError = event.message || 'Worker error';
        console.warn('Gesture worker error:', this.workerError);
        this.workerReady = false;
        finish(false);
      };

      const wasmPath = new URL(`${asset('mediapipe/wasm')}/`, window.location.href).href;
      const modelPath = new URL(asset('mediapipe/hand_landmarker.task'), window.location.href).href;
      worker.postMessage({ type: 'init', wasmPath, modelPath });
    });

    return this.workerInitPromise;
  }

  handleWorkerResult(message) {
    const now = performance.now();
    this.tickFps(now);
    const result = {
      landmarks: message.landmarks || [],
      worldLandmarks: message.worldLandmarks || [],
      handedness: message.handedness || [],
    };
    this.draw(result);
    this.process(result, now);
  }

  tickFps(now) {
    this.detectionCount += 1;
    if (now - this.fpsWindowStart >= 1000) {
      const fps = Math.round((this.detectionCount * 1000) / (now - this.fpsWindowStart));
      this.onFps?.(Math.max(1, fps));
      this.fpsWindowStart = now;
      this.detectionCount = 0;
    }
  }

  async ensureLandmarker() {
    if (this.landmarker) return this.landmarker;
    if (this.landmarkerPromise) return this.landmarkerPromise;

    this.landmarkerPromise = (async () => {
      let vision;
      try {
        vision = await import('@mediapipe/tasks-vision');
      } catch (error) {
        throw new Error('手势识别模块加载失败，请刷新页面重试。');
      }

      const fileset = await vision.FilesetResolver.forVisionTasks(asset('mediapipe/wasm'));
      const options = {
        baseOptions: {
          modelAssetPath: asset('mediapipe/hand_landmarker.task'),
          delegate: 'GPU',
        },
        runningMode: 'VIDEO',
        numHands: 1,
        minHandDetectionConfidence: 0.6,
        minHandPresenceConfidence: 0.6,
        minTrackingConfidence: 0.6,
      };

      try {
        this.landmarker = await vision.HandLandmarker.createFromOptions(fileset, options);
      } catch (gpuError) {
        options.baseOptions.delegate = 'CPU';
        this.landmarker = await vision.HandLandmarker.createFromOptions(fileset, options);
      }

      return this.landmarker;
    })();

    try {
      return await this.landmarkerPromise;
    } catch (error) {
      this.landmarkerPromise = null;
      throw error;
    }
  }

  resizeCanvas() {
    const width = this.video.videoWidth || 640;
    const height = this.video.videoHeight || 480;
    if (this.canvas.width !== width || this.canvas.height !== height) {
      this.canvas.width = width;
      this.canvas.height = height;
    }
  }

  _loop() {
    if (!this.active) return;
    this.raf = requestAnimationFrame(this._loop);

    const now = performance.now();
    if (now - this.lastDetect < CONFIG.gestures.detectIntervalMs) return;
    if (!this.video.videoWidth || this.video.readyState < 2) return;
    if (this.video.currentTime === this.lastVideoTime) return;

    if (this.workerBusy && now - this.workerBusyAt > 1200) {
      this.workerBusy = false;
    }

    if (this.mode === 'worker') {
      if (!this.workerReady || this.workerBusy) return;
      this.workerBusy = true;
      this.workerBusyAt = now;
      this.lastDetect = now;
      this.lastVideoTime = this.video.currentTime;

      window
        .createImageBitmap(this.video)
        .then((bitmap) => {
          if (!this.active || !this.worker) {
            bitmap.close();
            this.workerBusy = false;
            return;
          }
          this.worker.postMessage({ type: 'frame', bitmap, timestamp: now }, [bitmap]);
        })
        .catch((error) => {
          this.workerBusy = false;
          console.warn('Could not capture hand frame:', error);
        });
      return;
    }

    if (!this.landmarker) return;
    this.lastDetect = now;
    this.lastVideoTime = this.video.currentTime;

    let result;
    try {
      result = this.landmarker.detectForVideo(this.video, now);
    } catch (error) {
      console.warn('Hand tracking frame dropped:', error);
      return;
    }

    this.tickFps(now);
    this.draw(result);
    this.process(result, now);
  }

  draw(result) {
    const ctx = this.ctx;
    if (!ctx) return;
    this.resizeCanvas();
    const width = this.canvas.width;
    const height = this.canvas.height;
    ctx.clearRect(0, 0, width, height);

    const hands = result.landmarks || [];
    hands.slice(0, 1).forEach((landmarks) => {
      ctx.save();
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.shadowBlur = 9;
      ctx.shadowColor = 'rgba(255, 140, 170, 0.8)';
      ctx.strokeStyle = 'rgba(255, 187, 201, 0.82)';
      ctx.lineWidth = Math.max(1.5, width / 420);

      HAND_CONNECTIONS.forEach(([from, to]) => {
        const a = landmarks[from];
        const b = landmarks[to];
        ctx.beginPath();
        ctx.moveTo(a.x * width, a.y * height);
        ctx.lineTo(b.x * width, b.y * height);
        ctx.stroke();
      });

      landmarks.forEach((point, index) => {
        const isTip = [4, 8, 12, 16, 20].includes(index);
        const radius = isTip ? Math.max(3, width / 190) : Math.max(1.7, width / 320);
        ctx.beginPath();
        ctx.fillStyle = isTip ? 'rgba(255, 222, 174, 0.95)' : 'rgba(255, 241, 226, 0.72)';
        ctx.arc(point.x * width, point.y * height, radius, 0, Math.PI * 2);
        ctx.fill();
      });
      ctx.restore();
    });

    // Make the index fingertip the visual anchor of the cursor.
    if (hands[0]) {
      const tip = hands[0][8];
      ctx.save();
      ctx.beginPath();
      ctx.strokeStyle = 'rgba(255, 232, 196, 0.95)';
      ctx.lineWidth = 2;
      ctx.arc(tip.x * width, tip.y * height, Math.max(7, width / 48), 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }
  }

  /**
   * Turn MediaPipe's raw image coordinates into WebGL NDC.
   * The preview is mirrored, so x is flipped around the image centre.
   */
  static toNdc(landmark) {
    return {
      x: clamp(1 - 2 * landmark.x, -1, 1),
      y: clamp(1 - 2 * landmark.y, -1, 1),
    };
  }

  get aspect() {
    const { videoWidth, videoHeight } = this.video || {};
    if (videoWidth && videoHeight) return videoWidth / videoHeight;
    return 4 / 3;
  }

  /**
   * Exponential smoothing of the landmark metrics. Raw frames jitter by a few
   * percent, which is enough to make a threshold crossing oscillate; smoothing
   * the scalars (not the 3D points) keeps the geometry exact while the decision
   * becomes stable.
   */
  settleMetrics(raw) {
    const s = this.smooth;
    const alpha = 0.55;
    const ema = (prev, next) => (prev === null ? next : prev + (next - prev) * alpha);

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

    const values = [s.index, s.middle, s.ring, s.pinky];
    return {
      ...raw,
      fingers: {
        index: { straight: s.index },
        middle: { straight: s.middle },
        ring: { straight: s.ring },
        pinky: { straight: s.pinky },
      },
      thumb: { straight: s.thumb },
      straightMin: Math.min(...values),
      straightMax: Math.max(...values),
      straightMean: values.reduce((sum, value) => sum + value, 0) / values.length,
      pinchRatio: s.pinch,
      pinchReach: s.reach,
      palmWidth: s.palm,
      facing: s.facing,
      palmX: s.palmX,
    };
  }

  resetSmoothing() {
    Object.keys(this.smooth).forEach((key) => {
      this.smooth[key] = null;
    });
    this.ndcFilterX.reset();
    this.ndcFilterY.reset();
  }

  analyze(landmarks, { smoothed = false } = {}) {
    const raw = measureHand(landmarks, { aspect: this.aspect });
    if (!raw) return null;
    const features = smoothed ? this.settleMetrics(raw) : raw;
    const classified = classifyFrame(features, this.stable, this.thresholds);
    return { ...features, ...classified };
  }

  classify(landmarks) {
    const info = this.analyze(landmarks);
    return info ? info.state : STATES.NONE;
  }

  /**
   * Pinch is latched with confirm/release frame counts so a one-frame glitch
   * cannot open or drop a photo.
   *
   * Entering needs contact *and* an extended index (see isPinchContact), but
   * releasing only needs the tips to separate: people flex the index slightly
   * while holding a pinch, and gating the release on it made the photo drop on
   * its own. The band is wide (on 0.40 / off 0.60) for the same reason.
   */
  updatePinch(features, now) {
    const thresholds = this.thresholds;

    if (!this.pinchLatched) {
      const wantsPinch = isPinchContact(features, thresholds);
      this.pinchFrames = wantsPinch ? this.pinchFrames + 1 : 0;
      if (this.pinchFrames >= thresholds.pinchConfirmFrames) {
        this.pinchLatched = true;
        this.wasPinching = true;
        this.pinchHeldSince = now;
        this.pinchReleaseFrames = 0;
        this.pendingSpread = null;
        this.onGesture?.({
          type: 'grabstart',
          ndc: { ...this.lastNdc },
          rawNdc: features.ndc,
          at: now,
        });
      }
    } else {
      const wantsRelease = features.pinchRatio >= thresholds.pinchOff;
      this.pinchReleaseFrames = wantsRelease ? this.pinchReleaseFrames + 1 : 0;
      if (this.pinchReleaseFrames >= thresholds.pinchReleaseFrames) {
        const holdMs = now - this.pinchHeldSince;
        this.pinchLatched = false;
        this.wasPinching = false;
        this.pinchFrames = 0;
        this.suppressActionsUntil = now + 460;
        this.onGesture?.({ type: 'grabend', ndc: { ...this.lastNdc }, holdMs, at: now });
        // Keep watching the tips for a moment: a deliberate spread keeps
        // travelling outward, a plain release stalls just past the line.
        this.pendingSpread = {
          startedAt: now,
          holdMs,
          peak: features.pinchRatio,
          indexAtPeak: features.fingers.index.straight,
        };
      }
    }

    return this.pinchLatched;
  }

  /**
   * "分开": the gesture that blooms the photos.
   *
   * A release is not a gesture by itself. The tips have to keep opening to a
   * full palm width *and* the index has to stay extended. Measured on this hand
   * with a real webcam, a deliberate spread reaches 1.31 .. 1.94 palm widths
   * about 46 ms after the fingers start to open, while a fist never passes 0.43
   * and a pinch hold sits at 0.21 .. 0.35.
   */
  updateSpread(features, now) {
    const pending = this.pendingSpread;
    if (!pending) return false;

    if (features.pinchRatio >= pending.peak) {
      pending.peak = features.pinchRatio;
      pending.indexAtPeak = features.fingers.index.straight;
    }

    const verdict = spreadVerdict(
      { holdMs: pending.holdMs, peak: pending.peak, index: pending.indexAtPeak },
      this.thresholds,
    );

    if (verdict.spread) {
      this.pendingSpread = null;
      this.lastSpreadAt = now;
      // The open hand of a spread is exactly the pose that means "scatter";
      // swallowing the next transition keeps one gesture from doing two things.
      this.suppressActionsUntil = now + 700;
      this.flash = { text: '分开 · 展开照片', until: now + 1100 };
      this.onGesture?.({
        type: 'spread',
        peak: pending.peak,
        holdMs: pending.holdMs,
        latency: now - pending.startedAt,
        at: now,
      });
      return true;
    }

    if (now - pending.startedAt > this.thresholds.spreadWindowMs) {
      this.pendingSpread = null;
    }
    return false;
  }

  /* ------------------------------------------------------------------ */
  /*                            calibration                             */
  /* ------------------------------------------------------------------ */

  get calibrationSteps() {
    return CALIBRATION_STEPS;
  }

  startCalibration() {
    this.resetSmoothing();
    this.calibration.setVideoSize(this.video?.videoWidth, this.video?.videoHeight);
    this.stable = STATES.NONE;
    this.candidate = STATES.NONE;
    this.candidateFrames = 0;
    return this.calibration.start();
  }

  cancelCalibration() {
    this.calibration.cancel();
    this.thresholds = { ...DEFAULT_THRESHOLDS, ...this.calibration.thresholds };
  }

  finishCalibration() {
    const record = this.calibration.finish();
    const saved = this.calibration.save();
    this.thresholds = { ...DEFAULT_THRESHOLDS, ...this.calibration.thresholds };
    this.resetSmoothing();
    return { record, saved };
  }

  resetCalibration() {
    this.calibration.reset();
    this.thresholds = { ...DEFAULT_THRESHOLDS };
    this.resetSmoothing();
  }

  exportCalibration() {
    const record = this.calibration.record;
    if (!record) return 0;
    return downloadCalibration(record);
  }


  getDebugState() {
    return {
      mode: this.mode,
      state: this.stable,
      candidate: this.candidate,
      pinching: this.pinchLatched,
      wasPinching: this.wasPinching,
      spreading: Boolean(this.pendingSpread),
      lastSpreadAt: this.lastSpreadAt,
      confidence: this.lastAnalysis?.confidence ?? 0,
      ndc: { ...this.lastNdc },
      analysis: this.lastAnalysis ? { ...this.lastAnalysis } : null,
      thresholds: { ...this.thresholds },
      calibrated: this.calibration.hasData,
      calibration: this.calibration.active
        ? { step: this.calibration.currentStep?.id ?? null, progress: this.calibration.progress }
        : null,
      samples: this.calibration.samples.length,
    };
  }

  process(result, now) {
    const landmarks = result.landmarks?.[0];
    if (!landmarks) {
      this._handleLostHand(now);
      return;
    }

    this.lostFrames = 0;

    const raw = measureHand(landmarks, { aspect: this.aspect });
    if (!raw) {
      this._handleLostHand(now);
      return;
    }
    this.lastFeatures = raw;

    const features = this.settleMetrics(raw);
    const classified = classifyFrame(features, this.stable, this.thresholds);

    // Cursor: a one-euro filter keeps still fingertips steady without adding
    // lag during fast movement.
    if (!this._handWasVisible) {
      this._handWasVisible = true;
      this.ndcFilterX.reset();
      this.ndcFilterY.reset();
      this.smoothNdc.x = features.ndc.x;
      this.smoothNdc.y = features.ndc.y;
    }
    this.smoothNdc.x = this.ndcFilterX.filter(features.ndc.x, now);
    this.smoothNdc.y = this.ndcFilterY.filter(features.ndc.y, now);
    this.lastNdc = { x: this.smoothNdc.x, y: this.smoothNdc.y };

    const pinching = this.updatePinch(features, now);
    this.updateSpread(features, now);

    const extended = [
      features.fingers.index.straight,
      features.fingers.middle.straight,
      features.fingers.ring.straight,
      features.fingers.pinky.straight,
    ].filter((value) => value >= this.thresholds.openStay).length;

    this.lastAnalysis = {
      state: classified.state,
      pinching,
      confidence: classified.confidence,
      extended,
      straightMean: features.straightMean,
      straightMin: features.straightMin,
      straightMax: features.straightMax,
      pinchRatio: features.pinchRatio,
      pinchReach: features.pinchReach,
      thumb: features.thumb.straight,
      facing: features.facing,
      ndc: features.ndc,
      palmX: features.palmX,
    };

    this.onHand?.({
      active: true,
      ndc: { ...this.lastNdc },
      rawNdc: features.ndc,
      state: classified.state,
      pinching,
      confidence: classified.confidence,
      at: now,
    });

    // Gesture transitions are muted while pinching (a grab must never toggle
    // the particle mode) and while calibrating (so the guided poses are safe).
    const muted = pinching || this.calibration.active;

    if (classified.state === this.candidate) {
      this.candidateFrames += 1;
    } else {
      this.candidate = classified.state;
      this.candidateFrames = 1;
    }

    if (
      !muted &&
      this.candidate !== this.stable &&
      this.candidateFrames >= this.thresholds.stateFrames &&
      now - this.stateChangedAt >= this.thresholds.stateMinDwellMs &&
      // A half-open hand must not scatter or gather the tree: NONE needs no
      // confidence (there is nothing to be confident about), the two real poses
      // do. This is what removes the "it fired while I was moving" complaints.
      (this.candidate === STATES.NONE ||
        classified.confidence >= this.thresholds.stateMinConfidence)
    ) {
      const previous = this.stable;
      this.stable = this.candidate;
      this.stateChangedAt = now;
      this.handleTransition(previous, this.stable, features, now);
    }

    // Horizontal palm movement rotates the shape. Pinch always wins: while a
    // photo is held, moving the hand must not also spin the tree.
    if (!pinching) {
      if (this.lastPalmX !== null) {
        const deltaX = features.palmX - this.lastPalmX;
        if (
          Math.abs(deltaX) > this.thresholds.rotateDeadZone &&
          Math.abs(deltaX) < 0.22
        ) {
          this.onGesture?.({
            type: 'rotate',
            deltaX: deltaX * this.thresholds.rotateGain,
            x: features.palmX,
            at: now,
          });
        }
      }
      this.lastPalmX = features.palmX;
    } else {
      this.lastPalmX = null;
    }

    if (this.calibration.active) {
      this.calibration.setVideoSize(this.video?.videoWidth, this.video?.videoHeight);
      const step = this.calibration.tick(now);
      if (step) this.calibration.push(step, features, { extended });
    }

    const flashText = this.flash && now < this.flash.until ? this.flash.text : null;
    const label = flashText || (pinching ? LABELS.PINCH : LABELS[this.stable] || LABELS.NONE);
    const percent =
      this.stable === STATES.NONE ? '' : ` · ${Math.round(classified.confidence * 100)}%`;
    this.onStatus?.('tracking', `${label}${flashText ? '' : percent}`);
  }

  _handleLostHand(now) {
    this.lostFrames += 1;
    if (this.lostFrames <= 5) return;

    // Losing the hand must never count as spreading the fingers.
    this.pendingSpread = null;

    if (this.pinchLatched) {
      this.pinchLatched = false;
      this.wasPinching = false;
      this.pinchFrames = 0;
      this.pinchReleaseFrames = 0;
      this.suppressActionsUntil = now + 460;
      this.onGesture?.({
        type: 'grabend',
        ndc: { ...this.lastNdc },
        reason: 'lost',
        at: now,
      });
    }

    if (this._handWasVisible) {
      this._handWasVisible = false;
      this.onHand?.({ active: false, at: now });
    }

    this.stable = STATES.NONE;
    this.candidate = STATES.NONE;
    this.candidateFrames = 0;
    this.stateChangedAt = 0;
    this.lastPalmX = null;
    this.resetSmoothing();
    this.onStatus?.('ready', LABELS.LOST);
  }

  handleTransition(previous, next, info, now) {
    if (next === previous) return;
    if (now < this.suppressActionsUntil) return;

    if (next === STATES.OPEN && now - this.lastOpenAt > CONFIG.gestures.cooldownMs) {
      this.lastOpenAt = now;
      this.onGesture?.({ type: 'scatter', at: now });
    }

    if (next === STATES.FIST && now - this.lastFistAt > CONFIG.gestures.cooldownMs) {
      this.lastFistAt = now;
      this.onGesture?.({ type: 'gather', at: now });
    }
  }

  stopStream() {
    if (this.stream) {
      this.stream.getTracks().forEach((track) => track.stop());
      this.stream = null;
    }
    if (this.video) {
      this.video.pause();
      this.video.srcObject = null;
    }
  }

  disable() {
    if (this.wasPinching) {
      this.wasPinching = false;
      this.onGesture?.({
        type: 'grabend',
        ndc: { ...this.lastNdc },
        reason: 'disabled',
      });
    }
    this.active = false;
    this.mode = 'idle';
    this.workerBusy = false;
    if (this.raf) cancelAnimationFrame(this.raf);
    this.raf = null;
    this.stopStream();
    this.ctx?.clearRect(0, 0, this.canvas.width, this.canvas.height);
    this.stable = STATES.NONE;
    this.candidate = STATES.NONE;
    this.lastPalmX = null;
    this.pinchLatched = false;
    this.pendingSpread = null;
    this.flash = null;
    this._handWasVisible = false;
    this.onHand?.({ active: false });
    this.onStatus?.('idle', '手势已关闭');
  }

  dispose() {
    this.disable();
    this.worker?.terminate();
    this.worker = null;
    this.workerReady = false;
    this.workerInitPromise = null;
    this.landmarker?.close?.();
    this.landmarker = null;
    this.landmarkerPromise = null;
  }
}

export { STATES as GESTURE_STATES };
