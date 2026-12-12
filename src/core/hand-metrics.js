/*
 * Hand metrics used by the gesture state machine.
 *
 * MediaPipe returns x/y normalised by the frame's width/height separately, so a
 * naive distance on raw landmarks is stretched by the camera's aspect ratio.
 * Everything here is therefore computed in "pixel-ish" units (x scaled by the
 * aspect ratio), and every length is normalised by the palm width, which makes
 * the numbers independent of how close the hand is to the lens.
 *
 * The module is deliberately free of three.js / DOM imports so it can be
 * exercised from a plain Node script (scripts/test-hand-metrics.mjs).
 */

export const LANDMARK = {
  WRIST: 0,
  THUMB_CMC: 1,
  THUMB_MCP: 2,
  THUMB_IP: 3,
  THUMB_TIP: 4,
  INDEX_MCP: 5,
  INDEX_PIP: 6,
  INDEX_DIP: 7,
  INDEX_TIP: 8,
  MIDDLE_MCP: 9,
  MIDDLE_PIP: 10,
  MIDDLE_DIP: 11,
  MIDDLE_TIP: 12,
  RING_MCP: 13,
  RING_PIP: 14,
  RING_DIP: 15,
  RING_TIP: 16,
  PINKY_MCP: 17,
  PINKY_PIP: 18,
  PINKY_DIP: 19,
  PINKY_TIP: 20,
};

export const FINGERS = {
  index: [5, 6, 7, 8],
  middle: [9, 10, 11, 12],
  ring: [13, 14, 15, 16],
  pinky: [17, 18, 19, 20],
};

export const STATES = Object.freeze({ NONE: 'NONE', OPEN: 'OPEN', FIST: 'FIST' });

/**
 * Thresholds are expressed on the 0..1 "straightness" scale:
 *   1.0 = a perfectly straight finger, ~0.5 = fully curled into the palm.
 * A dead band between enter/stay keeps the state from flapping at the boundary.
 */
export const DEFAULT_THRESHOLDS = {
  openEnter: 0.86,
  openStay: 0.8,
  fistEnter: 0.7,
  fistStay: 0.76,
  thumbFree: 0.9, // thumb straighter than this means "not a fist"
  pinchOn: 0.4,
  pinchOff: 0.6,
  pinchIndexMin: 0.7,
  pinchConfirmFrames: 2,
  pinchReleaseFrames: 3,
  // "分开": after a pinch is released the tips must travel a long way apart
  // while the index stays extended. The window is how long we keep watching
  // for that distance before calling it a plain release.
  spreadMin: 1.0,
  spreadIndexMin: 0.72,
  spreadHoldMinMs: 160,
  spreadWindowMs: 340,
  stateFrames: 3,
  stateMinDwellMs: 220,
  stateMinConfidence: 0.4,
  rotateDeadZone: 0.004,
  rotateGain: 0.9,
};

const clamp = (v, min, max) => Math.min(max, Math.max(min, v));

const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y, (a.z || 0) - (b.z || 0));

function angleAt(a, b, c) {
  const ax = a.x - b.x;
  const ay = a.y - b.y;
  const az = (a.z || 0) - (b.z || 0);
  const cx = c.x - b.x;
  const cy = c.y - b.y;
  const cz = (c.z || 0) - (b.z || 0);
  const la = Math.hypot(ax, ay, az) || 1e-6;
  const lc = Math.hypot(cx, cy, cz) || 1e-6;
  return Math.acos(clamp((ax * cx + ay * cy + az * cz) / (la * lc), -1, 1));
}

/** Aspect-corrected copy of the 21 landmarks. */
export function toPlane(landmarks, aspect = 4 / 3) {
  const a = Number.isFinite(aspect) && aspect > 0.1 ? aspect : 4 / 3;
  return landmarks.map((point) => ({
    x: point.x * a,
    y: point.y,
    z: (point.z || 0) * a,
  }));
}

export function fingerMetrics(points, joints) {
  const [mcp, pip, dip, tip] = joints;
  const segments =
    dist(points[mcp], points[pip]) +
    dist(points[pip], points[dip]) +
    dist(points[dip], points[tip]);
  const reach = dist(points[mcp], points[tip]);
  // A straight finger's tip is as far from the knuckle as its segments add up
  // to; bending any joint shortens that reach. Rotation independence is the
  // whole point: this ratio does not care how the hand is turned.
  const straight = segments > 1e-6 ? clamp(reach / segments, 0, 1) : 0;
  const pipAngle = angleAt(points[mcp], points[pip], points[dip]);
  const dipAngle = angleAt(points[pip], points[dip], points[tip]);
  return { straight, pipAngle, dipAngle };
}

/**
 * Raw per-frame features. Cheap enough to run at every detection frame.
 */
export function measureHand(landmarks, { aspect = 4 / 3 } = {}) {
  if (!landmarks || landmarks.length < 21) return null;
  const points = toPlane(landmarks, aspect);

  const palmWidth = dist(points[LANDMARK.INDEX_MCP], points[LANDMARK.PINKY_MCP]) || 1e-6;
  const palmLength = dist(points[LANDMARK.WRIST], points[LANDMARK.MIDDLE_MCP]) || 1e-6;
  const palmScale = (palmWidth + palmLength) * 0.5;

  const fingers = {};
  const straightValues = [];
  for (const [name, joints] of Object.entries(FINGERS)) {
    const metrics = fingerMetrics(points, joints);
    fingers[name] = metrics;
    straightValues.push(metrics.straight);
  }

  const thumb = fingerMetrics(points, [
    LANDMARK.THUMB_CMC,
    LANDMARK.THUMB_MCP,
    LANDMARK.THUMB_IP,
    LANDMARK.THUMB_TIP,
  ]);

  const pinchRatio = dist(points[LANDMARK.THUMB_TIP], points[LANDMARK.INDEX_TIP]) / palmWidth;
  const thumbReach = dist(points[LANDMARK.THUMB_TIP], points[LANDMARK.INDEX_MCP]) / palmWidth;
  const pinchPoint = {
    x: (points[LANDMARK.THUMB_TIP].x + points[LANDMARK.INDEX_TIP].x) / 2,
    y: (points[LANDMARK.THUMB_TIP].y + points[LANDMARK.INDEX_TIP].y) / 2,
    z: (points[LANDMARK.THUMB_TIP].z + points[LANDMARK.INDEX_TIP].z) / 2,
  };
  const palmCenter3 = {
    x: (points[0].x + points[5].x + points[9].x + points[13].x + points[17].x) / 5,
    y: (points[0].y + points[5].y + points[9].y + points[13].y + points[17].y) / 5,
    z: (points[0].z + points[5].z + points[9].z + points[13].z + points[17].z) / 5,
  };
  // How far the pinch point sits in front of the palm. In a fist the thumb and
  // index tips collapse onto the palm (small value); a real pinch is held out
  // in front of the hand (large value). This is what separates the two.
  const pinchReach = dist(pinchPoint, palmCenter3) / palmWidth;

  const palmCenter = {
    x: (points[0].x + points[5].x + points[9].x + points[13].x + points[17].x) / 5,
    y: (points[0].y + points[5].y + points[9].y + points[13].y + points[17].y) / 5,
  };
  const straightMin = Math.min(...straightValues);
  const straightMax = Math.max(...straightValues);
  const straightMean = straightValues.reduce((a, b) => a + b, 0) / straightValues.length;

  // Palm facing the camera vs edge-on: used only for confidence, never as a
  // hard gate, because people naturally rotate their wrist while gesturing.
  const facing = clamp(
    Math.abs(
      (points[5].x - points[17].x) * (points[9].y - points[0].y) -
        (points[5].y - points[17].y) * (points[9].x - points[0].x),
    ) /
      (palmWidth * palmLength * 1.6 || 1e-6),
    0,
    1,
  );

  const tip = landmarks[LANDMARK.INDEX_TIP];

  return {
    fingers,
    thumb,
    straightMin,
    straightMax,
    straightMean,
    pinchRatio,
    pinchReach,
    thumbReach,
    palmWidth,
    palmScale,
    palmCenter,
    facing,
    // NDC for the on-screen cursor: mirrored, clamped.
    ndc: {
      x: clamp(1 - 2 * tip.x, -1, 1),
      y: clamp(1 - 2 * tip.y, -1, 1),
    },
    palmX: 1 - palmCenter.x,
    palmY: 1 - palmCenter.y,
  };
}

/**
 * Pinch contact: thumb tip and index tip close together *and* the index still
 * extended. Both halves were measured on a real hand holding a pinch for 6.3 s
 * with on-screen feedback (202 verified frames) against 279 real fist frames:
 *
 *            index straightness        tip distance / palm
 *   pinch    0.842 .. 0.954            0.256 .. 0.315
 *   fist     0.450 .. 0.628            0.215 .. 0.471
 *
 * Tip distance alone cannot separate them (a fist closes the tips too), so the
 * index's extension is what makes the rule work: 100% of verified pinches pass,
 * and fist false positives drop from 49.5% to 0.0%. This is also why the rule
 * looks at the thumb/index pair rather than the whole hand.
 *
 * An earlier "the pinch point must sit in front of the palm" test was removed:
 * it measured worse than chance (at 0.6 it passed 83% of fists and 71% of real
 * pinches).
 */
export function isPinchContact(features, thresholds = DEFAULT_THRESHOLDS) {
  if (!features || !Number.isFinite(features.pinchRatio)) return false;
  if (features.pinchRatio > thresholds.pinchOn) return false;
  const index = features.fingers?.index?.straight;
  return Number.isFinite(index) ? index >= thresholds.pinchIndexMin : true;
}

/**
 * "分开": thumb and index pulled apart on purpose.
 *
 * Same hand, same webcam, same metric (tip distance in palm widths):
 *
 *   open / spread hand   1.75 .. 2.08   (two sessions, p05 .. max)
 *   fist                 0.21 .. 0.43
 *   held pinch           0.21 .. 0.35
 *   deliberate spread    1.31 .. 1.94   (four practice cycles, reached ~50 ms
 *                                        after the fingers start to open)
 *
 * A plain *release* only has to cross 0.60, so 1.00 sits a full palm width
 * beyond it: letting go of a pinch cannot reach it by accident, an open hand
 * clears it by ~0.75. The index gate mirrors the pinch's, because a fist also
 * throws its tips far apart — it is the *extended index* that says "open",
 * not the distance alone.
 */
export function isSpreadFrame(features, thresholds = DEFAULT_THRESHOLDS) {
  if (!features || !Number.isFinite(features.pinchRatio)) return false;
  if (features.pinchRatio < thresholds.spreadMin) return false;
  const index = features.fingers?.index?.straight;
  return Number.isFinite(index) ? index >= thresholds.spreadIndexMin : true;
}

/**
 * Was a released pinch a deliberate "分开"?
 *
 * `peak` is the largest tip distance seen inside the observation window after
 * the release, `index` the index straightness at that peak. Hold time is part
 * of the rule: a pinch shorter than a blink is a mis-detection, and nothing
 * should bloom because of it.
 */
export function spreadVerdict({ holdMs = 0, peak = 0, index = 1 } = {}, thresholds = DEFAULT_THRESHOLDS) {
  if (!(holdMs >= thresholds.spreadHoldMinMs)) return { spread: false, reason: 'short-hold' };
  if (!(peak >= thresholds.spreadMin)) return { spread: false, reason: 'not-open' };
  if (!(index >= thresholds.spreadIndexMin)) return { spread: false, reason: 'curled' };
  return { spread: true, reason: 'ok', margin: peak - thresholds.spreadMin };
}

/**
 * Classify a single frame with enter/stay hysteresis.
 * Returns the candidate state plus a 0..1 confidence for the UI.
 */
export function classifyFrame(features, prevState, thresholds = DEFAULT_THRESHOLDS) {
  if (!features) return { state: STATES.NONE, confidence: 0, pinch: false };

  const openLine = prevState === STATES.OPEN ? thresholds.openStay : thresholds.openEnter;
  const fistLine = prevState === STATES.FIST ? thresholds.fistStay : thresholds.fistEnter;

  const thumbIsLoose =
    features.thumb.straight > thresholds.thumbFree && features.thumbReach > 1.0;

  let state = STATES.NONE;
  if (features.straightMin >= openLine) {
    state = STATES.OPEN;
  } else if (features.straightMax <= fistLine && !thumbIsLoose) {
    state = STATES.FIST;
  }

  const openConfidence = clamp(
    (features.straightMin - 0.7) / (thresholds.openEnter - 0.7 + 1e-6),
    0,
    1,
  );
  const fistConfidence = clamp(
    (thresholds.fistStay + 0.06 - features.straightMax) / 0.24,
    0,
    1,
  );
  const confidence = state === STATES.OPEN ? openConfidence : state === STATES.FIST ? fistConfidence : 0;

  const pinch = isPinchContact(features, thresholds);
  return { state, confidence, pinch };
}

/** Two-sided smoothing for landmark-derived scalars. */
export function smooth(current, target, alpha) {
  return current + (target - current) * alpha;
}

/**
 * One-euro filter: heavy smoothing when the hand is still, almost no lag when
 * it moves. A plain EMA has to choose between jitter and lag.
 */
export class OneEuroFilter {
  constructor({ minCutoff = 1.2, beta = 0.035, dCutoff = 1 } = {}) {
    this.minCutoff = minCutoff;
    this.beta = beta;
    this.dCutoff = dCutoff;
    this.x = null;
    this.dx = 0;
    this.t = null;
  }

  static alpha(cutoff, dt) {
    const tau = 1 / (2 * Math.PI * cutoff);
    return 1 / (1 + tau / dt);
  }

  filter(value, timeMs) {
    if (this.x === null) {
      this.x = value;
      this.t = timeMs;
      return value;
    }
    const dt = Math.max(0.001, (timeMs - this.t) / 1000);
    this.t = timeMs;

    const rawRate = (value - this.x) / dt;
    const dAlpha = OneEuroFilter.alpha(this.dCutoff, dt);
    this.dx = dAlpha * rawRate + (1 - dAlpha) * this.dx;

    const cutoff = this.minCutoff + this.beta * Math.abs(this.dx);
    const alpha = OneEuroFilter.alpha(cutoff, dt);
    this.x = alpha * value + (1 - alpha) * this.x;
    return this.x;
  }

  reset() {
    this.x = null;
    this.dx = 0;
    this.t = null;
  }
}
