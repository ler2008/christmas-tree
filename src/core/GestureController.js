import { CONFIG, asset } from '../config.js';
import GestureWorker from './gesture-worker.js?worker';

const HAND_CONNECTIONS = [
  [0, 1], [1, 2], [2, 3], [3, 4],
  [0, 5], [5, 6], [6, 7], [7, 8],
  [5, 9], [9, 10], [10, 11], [11, 12],
  [9, 13], [13, 14], [14, 15], [15, 16],
  [13, 17], [17, 18], [18, 19], [19, 20],
  [0, 17],
];

const STATES = Object.freeze({
  NONE: 'NONE',
  OPEN: 'OPEN',
  FIST: 'FIST',
});

const LABELS = {
  NONE: '移动 · 旋转',
  OPEN: '掌心 · 打散',
  FIST: '握拳 · 合拢',
  PINCH: '捏合 · 抓取',
  LOST: '等待手掌',
};

const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y, (a.z || 0) - (b.z || 0));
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
 * Pinch is intentionally a boolean, not a fourth state: it drives grab/release
 * events and temporarily suppresses state transitions while the hand is
 * manipulating a photo. Horizontal palm motion always rotates the shape.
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
    this.lostFrames = 0;
    this.lastPalmX = null;
    this.lastNdc = { x: 0, y: 0 };
    this.smoothNdc = { x: 0, y: 0 };
    this.pinchLatched = false;
    this.wasPinching = false;
    this.lastFistAt = 0;
    this.lastOpenAt = 0;
    this.lastAnalysis = null;
    this.suppressActionsUntil = 0;
    this._handWasVisible = false;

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
          width: { ideal: 480 },
          height: { ideal: 360 },
          frameRate: { ideal: 30, max: 30 },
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
        minHandDetectionConfidence: 0.55,
        minHandPresenceConfidence: 0.55,
        minTrackingConfidence: 0.55,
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

  analyze(landmarks) {
    const wrist = landmarks[0];
    const palmSize = distance(wrist, landmarks[9]) || 0.08;

    // Joint-angle extension is orientation independent. Distance-from-wrist
    // alone falsely reports curled fingers as extended when the hand turns.
    const extendedByAngle = (mcpIndex, pipIndex, tipIndex) => {
      const mcp = landmarks[mcpIndex];
      const pip = landmarks[pipIndex];
      const tip = landmarks[tipIndex];
      const ax = pip.x - mcp.x;
      const ay = pip.y - mcp.y;
      const az = (pip.z || 0) - (mcp.z || 0);
      const bx = tip.x - pip.x;
      const by = tip.y - pip.y;
      const bz = (tip.z || 0) - (pip.z || 0);
      const aLength = Math.hypot(ax, ay, az) || 1e-5;
      const bLength = Math.hypot(bx, by, bz) || 1e-5;
      const dot = (ax * bx + ay * by + az * bz) / (aLength * bLength);
      return dot > 0.55;
    };

    const index = extendedByAngle(5, 6, 8);
    const middle = extendedByAngle(9, 10, 12);
    const ring = extendedByAngle(13, 14, 16);
    const pinky = extendedByAngle(17, 18, 20);
    const extended = [index, middle, ring, pinky].filter(Boolean).length;
    const pinchRatio = distance(landmarks[4], landmarks[8]) / palmSize;
    const indexToPalm = distance(landmarks[8], landmarks[9]) / palmSize;
    const thumbReach = distance(landmarks[4], landmarks[9]) / palmSize;

    const pinching = this.pinchLatched
      ? pinchRatio < CONFIG.gestures.pinchOff
      : pinchRatio < CONFIG.gestures.pinchOn;
    this.pinchLatched = pinching;

    // A fist also brings thumb and index tips together. The angle-based finger
    // count plus a minimum thumb reach keeps a closed fist from starting a grab.
    const isGrabPinch =
      pinching && (extended >= 2 || (indexToPalm > 1.05 && thumbReach > 0.8));

    let state = STATES.NONE;
    if (!isGrabPinch) {
      if (extended >= 4) state = STATES.OPEN;
      else if (extended <= 1) state = STATES.FIST;
    }

    return {
      state,
      pinching: isGrabPinch,
      index,
      middle,
      ring,
      pinky,
      extended,
      pinchRatio,
      indexToPalm,
      thumbReach,
      ndc: GestureController.toNdc(landmarks[8]),
      palmX: 1 - (landmarks[0].x + landmarks[5].x + landmarks[17].x) / 3,
      palmSize,
    };
  }

  classify(landmarks) {
    return this.analyze(landmarks).state;
  }

  getDebugState() {
    return {
      mode: this.mode,
      state: this.stable,
      pinching: this.lastAnalysis?.pinching ?? false,
      rawPinching: this.pinchLatched,
      wasPinching: this.wasPinching,
      ndc: { ...this.lastNdc },
      analysis: this.lastAnalysis ? { ...this.lastAnalysis } : null,
    };
  }

  process(result, now) {
    const landmarks = result.landmarks?.[0];
    if (!landmarks) {
      this._handleLostHand(now);
      return;
    }

    this.lostFrames = 0;

    const info = this.analyze(landmarks);
    this.lastAnalysis = {
      state: info.state,
      pinching: info.pinching,
      extended: info.extended,
      pinchRatio: info.pinchRatio,
      indexToPalm: info.indexToPalm,
      thumbReach: info.thumbReach,
      ndc: info.ndc,
    };
    const ndc = info.ndc;

    // Avoid a cursor sliding in from (0,0) when the first hand appears.
    if (!this._handWasVisible) {
      this.smoothNdc.x = ndc.x;
      this.smoothNdc.y = ndc.y;
      this._handWasVisible = true;
    }

    // Smooth the fingertip at detection rate; PhotoInteraction adds render-rate
    // damping for the visible cursor and the grabbed photo.
    this.smoothNdc.x += (ndc.x - this.smoothNdc.x) * 0.6;
    this.smoothNdc.y += (ndc.y - this.smoothNdc.y) * 0.6;
    this.lastNdc = { x: this.smoothNdc.x, y: this.smoothNdc.y };

    this.onHand?.({
      active: true,
      ndc: { ...this.lastNdc },
      rawNdc: ndc,
      state: info.state,
      pinching: info.pinching,
      at: now,
    });

    if (info.state === this.candidate) {
      this.candidateFrames += 1;
    } else {
      this.candidate = info.state;
      this.candidateFrames = 1;
    }

    if (this.candidateFrames >= 2 && this.candidate !== this.stable) {
      const previous = this.stable;
      this.stable = this.candidate;
      this.handleTransition(previous, this.stable, info, now);
    }

    // While pinching, the state machine is deliberately muted so a grab can
    // never accidentally toggle the particle mode or the music.
    this.onStatus?.('tracking', info.pinching ? LABELS.PINCH : LABELS[this.stable] || LABELS.NONE);

    // Horizontal palm movement rotates the current shape, whether it is a tree
    // or a scattered cloud. Pinch has priority and never rotates the scene.
    if (!info.pinching) {
      if (this.lastPalmX !== null) {
        const deltaX = info.palmX - this.lastPalmX;
        if (Math.abs(deltaX) > 0.002 && Math.abs(deltaX) < 0.22) {
          this.onGesture?.({ type: 'rotate', deltaX, x: info.palmX, at: now });
        }
      }
      this.lastPalmX = info.palmX;
    } else {
      this.lastPalmX = null;
    }

    if (info.pinching && !this.wasPinching) {
      this.wasPinching = true;
      this.onGesture?.({
        type: 'grabstart',
        ndc: { ...this.lastNdc },
        rawNdc: ndc,
        at: now,
      });
    } else if (!info.pinching && this.wasPinching) {
      this.wasPinching = false;
      this.suppressActionsUntil = now + 460;
      this.onGesture?.({
        type: 'grabend',
        ndc: { ...this.lastNdc },
        at: now,
      });
    }
  }

  _handleLostHand(now) {
    this.lostFrames += 1;
    if (this.lostFrames <= 5) return;

    if (this.wasPinching) {
      this.wasPinching = false;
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
    this.lastPalmX = null;
    this.pinchLatched = false;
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
