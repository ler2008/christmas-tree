import { DEFAULT_THRESHOLDS } from './hand-metrics.js';

/*
 * Guided calibration.
 *
 * The classifier's default thresholds are tuned for a "typical" hand, but palm
 * width, finger length and pinch posture differ enough between people (and
 * between webcams) that a 15-second calibration removes most of the noise. The
 * same recording doubles as a small dataset: it is persisted locally, can be
 * exported as JSON, and the thresholds are derived from the user's own poses.
 */

const STORAGE_KEY = 'noel.gesture.calibration.v1';

export const CALIBRATION_STEPS = [
  { id: 'open', label: '张开手掌', hint: '五指自然张开，掌心朝镜头', durationMs: 2600 },
  { id: 'fist', label: '握拳', hint: '轻轻握拳，拇指收进掌心', durationMs: 2600 },
  { id: 'pinch', label: '捏合', hint: '拇指与食指指尖捏在一起', durationMs: 2600 },
  { id: 'move', label: '左右移动', hint: '掌心张开，慢慢左右移动', durationMs: 3600 },
  { id: 'still', label: '保持不动', hint: '手停住，不要晃动', durationMs: 2200 },
];

const clamp = (v, min, max) => Math.min(max, Math.max(min, v));

export function percentile(sorted, ratio) {
  if (!sorted.length) return 0;
  const index = clamp((sorted.length - 1) * ratio, 0, sorted.length - 1);
  const low = Math.floor(index);
  const high = Math.ceil(index);
  if (low === high) return sorted[low];
  return sorted[low] + (sorted[high] - sorted[low]) * (index - low);
}

export function median(values) {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return percentile(sorted, 0.5);
}

const round = (value, digits = 3) => {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
};

export class GestureCalibration {
  constructor() {
    this.samples = [];
    this.stepIndex = 0;
    this.active = false;
    this.startedAt = 0;
    this.stepStartedAt = 0;
    this.thresholds = { ...DEFAULT_THRESHOLDS };
    this.record = null;
    this.video = { width: 0, height: 0, aspect: 4 / 3 };
  }

  get currentStep() {
    return CALIBRATION_STEPS[this.stepIndex] || null;
  }

  get stepCount() {
    return CALIBRATION_STEPS.length;
  }

  get progress() {
    const step = this.currentStep;
    if (!step) return 1;
    return clamp((performance.now() - this.stepStartedAt) / step.durationMs, 0, 1);
  }

  setVideoSize(width, height) {
    if (!width || !height) return;
    this.video = { width, height, aspect: width / height };
  }

  start() {
    this.samples = [];
    this.stepIndex = 0;
    this.active = true;
    this.startedAt = performance.now();
    this.stepStartedAt = this.startedAt;
    return this.currentStep;
  }

  cancel() {
    this.active = false;
    this.samples = [];
    this.stepIndex = 0;
    return null;
  }

  /** Returns the step that is currently accepting samples, or null when done. */
  tick(now = performance.now()) {
    if (!this.active) return null;
    const step = this.currentStep;
    if (!step) {
      this.active = false;
      return null;
    }
    if (now - this.stepStartedAt >= step.durationMs) {
      this.stepIndex += 1;
      this.stepStartedAt = now;
      if (!this.currentStep) {
        this.active = false;
        return null;
      }
    }
    return this.currentStep;
  }

  /** One detection frame. Values are the stable, smoothed features. */
  push(step, features, extra = {}) {
    if (!this.active || !features) return;
    const sample = {
      step: step.id,
      at: Math.round(performance.now()),
      straight: [
        round(features.fingers.index.straight),
        round(features.fingers.middle.straight),
        round(features.fingers.ring.straight),
        round(features.fingers.pinky.straight),
      ],
      straightMean: round(features.straightMean),
      thumb: round(features.thumb.straight),
      pinch: round(features.pinchRatio),
      palm: round(features.palmWidth, 4),
      facing: round(features.facing),
      extended: extra.extended ?? null,
    };
    this.samples.push(sample);
  }

  /** Derive per-user thresholds from the recorded poses. */
  finish() {
    this.active = false;
    const byStep = (id) => this.samples.filter((sample) => sample.step === id);

    const openSamples = byStep('open');
    const fistSamples = byStep('fist');
    const pinchSamples = byStep('pinch');
    const moveSamples = byStep('move');
    const stillSamples = byStep('still');

    const openMeans = openSamples.map((s) => s.straightMean).sort((a, b) => a - b);
    const fistMeans = fistSamples.map((s) => s.straightMean).sort((a, b) => a - b);
    const pinchRatios = pinchSamples.map((s) => s.pinch).sort((a, b) => a - b);
    const openRatios = openSamples.map((s) => s.pinch).sort((a, b) => a - b);

    const openMean = median(openMeans);
    const fistMean = median(fistMeans);

    let openEnter = clamp(openMean - 0.04, 0.72, 0.93);
    let fistEnter = clamp(fistMean + 0.05, 0.42, 0.8);
    // The stay lines sit 0.05 inside each enter line, so the two states need at
    // least 0.14 between their enter thresholds or the bands would overlap and a
    // tight fist could stay stuck in OPEN.
    if (openEnter - fistEnter < 0.14) {
      const mid = (openEnter + fistEnter) / 2;
      openEnter = Math.min(0.94, mid + 0.07);
      fistEnter = Math.max(0.4, openEnter - 0.14);
    }

    const pinchMedian = median(pinchRatios);
    const openRatioLow = percentile(openRatios, 0.1);
    const pinchOn = clamp(
      Number.isFinite(pinchMedian) && pinchMedian > 0 ? pinchMedian * 1.3 : DEFAULT_THRESHOLDS.pinchOn,
      0.1,
      0.34,
    );
    const pinchOff = clamp(
      Math.max(pinchOn + 0.1, (openRatioLow || 0.6) * 0.72),
      pinchOn + 0.08,
      0.68,
    );

    // Jitter while the hand is supposed to be still sets the rotation dead zone.
    const stillJitter = [];
    for (let i = 1; i < stillSamples.length; i += 1) {
      stillJitter.push(Math.abs(stillSamples[i].palm - stillSamples[i - 1].palm));
    }
    const rotateDeadZone = clamp(
      (stillSamples.length > 4 ? percentile(stillJitter.sort((a, b) => a - b), 0.9) : 0) * 2.4,
      0.0015,
      0.02,
    );

    const thresholds = {
      ...DEFAULT_THRESHOLDS,
      openEnter: round(openEnter),
      openStay: round(openEnter - 0.05),
      fistEnter: round(fistEnter),
      fistStay: round(fistEnter + 0.05),
      pinchOn: round(pinchOn),
      pinchOff: round(pinchOff),
      rotateDeadZone: round(rotateDeadZone, 4),
    };

    const stats = {
      frames: this.samples.length,
      openMean: round(openMean),
      fistMean: round(fistMean),
      pinchMedian: round(pinchMedian),
      openRatioLow: round(openRatioLow),
      moveFrames: moveSamples.length,
      stillJitter: round(rotateDeadZone, 4),
    };

    this.record = {
      app: 'noel-gesture-calibration',
      version: 1,
      createdAt: new Date().toISOString(),
      video: this.video,
      userAgent: typeof navigator !== 'undefined' ? navigator.userAgent : 'node',
      thresholds,
      stats,
      samples: this.samples,
    };
    this.thresholds = thresholds;
    return this.record;
  }

  get hasData() {
    return Boolean(this.record);
  }

  toJSON() {
    return this.record;
  }

  save() {
    if (!this.record) return false;
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(this.record));
      return true;
    } catch (error) {
      console.warn('Could not persist gesture calibration:', error);
      return false;
    }
  }

  static load() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (!parsed || parsed.app !== 'noel-gesture-calibration') return null;
      return parsed;
    } catch (error) {
      return null;
    }
  }

  applyRecord(record) {
    if (!record?.thresholds) return false;
    this.record = record;
    this.thresholds = { ...DEFAULT_THRESHOLDS, ...record.thresholds };
    return true;
  }

  reset() {
    try {
      localStorage.removeItem(STORAGE_KEY);
    } catch (error) {
      /* ignore */
    }
    this.record = null;
    this.samples = [];
    this.thresholds = { ...DEFAULT_THRESHOLDS };
  }
}

/** Download the calibration record as a JSON file. */
export function downloadCalibration(record) {
  const json = JSON.stringify(record, null, 1);
  const blob = new Blob([json], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
  anchor.href = url;
  anchor.download = `noel-gesture-${stamp}.json`;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 2000);
  return json.length;
}
