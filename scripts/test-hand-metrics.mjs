/*
 * Synthetic regression test for the hand classifier.
 *
 * Real camera data is irreplaceable for tuning, but the geometry of the
 * classifier (rotation invariance, aspect correction, fist-vs-pinch) can be
 * checked deterministically with a parametric hand model. Run:
 *
 *   node scripts/test-hand-metrics.mjs
 */

import {
  DEFAULT_THRESHOLDS,
  STATES,
  classifyFrame,
  isPinchContact,
  isSpreadFrame,
  measureHand,
  spreadVerdict,
} from '../src/core/hand-metrics.js';
import { CALIBRATION_STEPS, GestureCalibration } from '../src/core/gesture-calibration.js';
import { cloudAnchors, ringDelta, wallPose } from '../src/core/gallery-layout.js';

const TAU = Math.PI * 2;

/* ------------------------------------------------------------------ */
/*                        parametric hand model                        */
/* ------------------------------------------------------------------ */

// Local hand frame: wrist at the origin, +y towards the fingertips,
// +x towards the pinky. One unit = one palm width.
const FINGER_BASE = {
  index: { x: -0.45, y: 1.0 },
  middle: { x: -0.15, y: 1.02 },
  ring: { x: 0.15, y: 0.99 },
  pinky: { x: 0.45, y: 0.9 },
};

const SEGMENTS = [0.42, 0.26, 0.22];

function buildFinger(base, bends) {
  const points = [{ x: base.x, y: base.y }];
  let angle = Math.PI / 2; // straight up
  let cursor = { ...base };
  for (let i = 0; i < 3; i += 1) {
    angle -= bends[i] || 0;
    cursor = {
      x: cursor.x + Math.cos(angle) * SEGMENTS[i],
      y: cursor.y + Math.sin(angle) * SEGMENTS[i],
    };
    points.push(cursor);
  }
  return points;
}

/**
 * @param {object} options
 * @param {number[][]} options.bends   per finger [mcp, pip, dip] bend in radians
 * @param {boolean} options.thumbOut
 * @param {[number, number]} options.pinch  where to pin the thumb/index tips
 */
function buildHand({ bends, thumbOut = true, pinch = null } = {}) {
  const points = new Array(21);
  points[0] = { x: 0, y: 0 };

  // Thumb: CMC, MCP, IP, TIP.
  const thumb = [
    { x: 0.55, y: 0.22 },
    { x: 0.78, y: 0.46 },
    { x: 0.92, y: 0.72 },
    { x: 1.0, y: 0.95 },
  ];
  if (!thumbOut) {
    thumb[2] = { x: 0.7, y: 0.62 };
    thumb[3] = { x: 0.55, y: 0.5 };
  }
  points[1] = thumb[0];
  points[2] = thumb[1];
  points[3] = thumb[2];
  points[4] = thumb[3];

  let slot = 5;
  for (const [name, base] of Object.entries(FINGER_BASE)) {
    const finger = buildFinger(base, bends[name] || [0, 0, 0]);
    for (let i = 0; i < 4; i += 1) points[slot + i] = finger[i];
    slot += 4;
  }

  if (pinch) {
    const [px, py] = pinch;
    // Index tip and thumb tip meet at the pinch point; the finger bends to reach
    // it, which is what a real pinch looks like.
    points[8] = { x: px, y: py };
    points[7] = { x: px - 0.16, y: py - 0.16 };
    points[6] = { x: px - 0.1, y: py - 0.44 };
    points[4] = { x: px + 0.02, y: py - 0.02 };
    points[3] = { x: px + 0.28, y: py - 0.18 };
    points[2] = { x: px + 0.44, y: py - 0.42 };
  }

  return points;
}

function transform(points, { scale = 0.18, offset = { x: 0.5, y: 0.72 }, rotate = 0, tilt = 0 } = {}) {
  return points.map((point) => {
    let { x, y } = point;
    // In-plane rotation.
    const cos = Math.cos(rotate);
    const sin = Math.sin(rotate);
    const rx = x * cos - y * sin;
    const ry = x * sin + y * cos;
    // Out-of-plane tilt: compress x and add depth, like turning the palm.
    const z = rx * Math.sin(tilt);
    const px = rx * Math.cos(tilt);
    return {
      x: offset.x + px * scale,
      y: offset.y - ry * scale,
      z: z * scale,
    };
  });
}

const metrics = (points, aspect = 4 / 3) => measureHand(points, { aspect });
const stateOf = (points, aspect = 4 / 3, prev = STATES.NONE) =>
  classifyFrame(metrics(points, aspect), prev, DEFAULT_THRESHOLDS);

/* ------------------------------------------------------------------ */
/*                               fixtures                              */
/* ------------------------------------------------------------------ */

const OPEN = { bends: { index: [0, 0, 0], middle: [0, 0, 0], ring: [0, 0, 0], pinky: [0, 0, 0] } };
const FIST = {
  bends: {
    index: [1.35, 1.75, 1.25],
    middle: [1.35, 1.75, 1.25],
    ring: [1.35, 1.75, 1.25],
    pinky: [1.35, 1.75, 1.25],
  },
  thumbOut: false,
};
const POINT = {
  bends: {
    index: [0, 0, 0],
    middle: [1.35, 1.75, 1.25],
    ring: [1.35, 1.75, 1.25],
    pinky: [1.35, 1.75, 1.25],
  },
  thumbOut: false,
};
const PINCH = {
  bends: {
    index: [0.2, 1.05, 1.0],
    middle: [1.3, 1.6, 1.1],
    ring: [1.3, 1.6, 1.1],
    pinky: [1.3, 1.6, 1.1],
  },
  thumbOut: true,
  pinch: [0.32, 1.9],
};

const hands = {
  open: transform(buildHand(OPEN)),
  fist: transform(buildHand(FIST)),
  point: transform(buildHand(POINT)),
  pinch: transform(buildHand(PINCH)),
};

/* ------------------------------------------------------------------ */
/*                                checks                              */
/* ------------------------------------------------------------------ */

let failures = 0;
const check = (name, condition, detail = '') => {
  if (!condition) {
    failures += 1;
    console.log(`FAIL  ${name}${detail ? ` — ${detail}` : ''}`);
  } else {
    console.log(`ok    ${name}`);
  }
};

const openMetrics = metrics(hands.open);
const fistMetrics = metrics(hands.fist);
const pointMetrics = metrics(hands.point);
const pinchMetrics = metrics(hands.pinch);

console.log('\n— raw metrics —');
console.log('open   straight', round(openMetrics.straightMin), '..', round(openMetrics.straightMax), 'pinch', round(pinchMetrics.pinchRatio));
console.log('fist   straight', round(fistMetrics.straightMin), '..', round(fistMetrics.straightMax));
console.log('point  straight', round(pointMetrics.straightMin), '..', round(pointMetrics.straightMax));
console.log('pinch  ratio', round(pinchMetrics.pinchRatio), 'reach', round(pinchMetrics.pinchReach));
console.log('fist   pinch ratio', round(fistMetrics.pinchRatio), 'reach', round(fistMetrics.pinchReach));

console.log('\n— classification —');
check('open hand → OPEN', stateOf(hands.open).state === STATES.OPEN);
check('fist → FIST', stateOf(hands.fist).state === STATES.FIST);
check('pointing → NONE', stateOf(hands.point).state === STATES.NONE);
check(
  'pinch is a pinch, not a fist',
  pinchMetrics.pinchRatio < DEFAULT_THRESHOLDS.pinchOn && pinchMetrics.pinchReach > 0.6,
  `ratio=${round(pinchMetrics.pinchRatio)} reach=${round(pinchMetrics.pinchReach)}`,
);
check(
  'fist collapses the pinch point (grab guard)',
  fistMetrics.pinchReach < 0.6,
  `reach=${round(fistMetrics.pinchReach)}`,
);

console.log('\n— rotation invariance —');
for (const rotate of [0.4, Math.PI / 2, -1.1]) {
  const open = transform(buildHand(OPEN), { rotate });
  const fist = transform(buildHand(FIST), { rotate });
  check(`open @ ${round(rotate)} rad → OPEN`, stateOf(open).state === STATES.OPEN);
  check(`fist @ ${round(rotate)} rad → FIST`, stateOf(fist).state === STATES.FIST);
}
for (const tilt of [0.5, 1.0]) {
  const open = transform(buildHand(OPEN), { tilt });
  check(`open tilted ${tilt} rad → OPEN`, stateOf(open).state === STATES.OPEN);
}

console.log('\n— scale invariance —');
for (const scale of [0.1, 0.32]) {
  const open = transform(buildHand(OPEN), { scale });
  const fist = transform(buildHand(FIST), { scale });
  check(`open @ scale ${scale} → OPEN`, stateOf(open).state === STATES.OPEN);
  check(`fist @ scale ${scale} → FIST`, stateOf(fist).state === STATES.FIST);
}

console.log('\n— aspect correction —');
// Emulate a camera: the physical hand is the same, but MediaPipe normalises x
// by the frame width and y by the frame height. A 16:9 frame therefore squashes
// x; measureHand must undo that. Without the correction the metrics drift.
const toCamera = (points, aspect) =>
  points.map((point) => ({ x: point.x / aspect, y: point.y, z: (point.z || 0) / aspect }));

for (const aspect of [1.0, 1.7777, 4 / 3]) {
  const open = toCamera(transform(buildHand(OPEN)), aspect);
  const fist = toCamera(transform(buildHand(FIST)), aspect);
  const pinch = toCamera(transform(buildHand(PINCH)), aspect);
  check(`aspect ${round(aspect)} keeps OPEN`, stateOf(open, aspect).state === STATES.OPEN);
  check(`aspect ${round(aspect)} keeps FIST`, stateOf(fist, aspect).state === STATES.FIST);
  const p = metrics(pinch, aspect);
  check(
    `aspect ${round(aspect)} keeps the pinch`,
    p.pinchRatio < DEFAULT_THRESHOLDS.pinchOn && p.pinchReach > 0.6,
    `ratio=${round(p.pinchRatio)} reach=${round(p.pinchReach)}`,
  );
}

// The correction has to actually change the numbers, otherwise the test above
// would pass for free. A curled fist mixes x and y, so an anisotropic stretch
// shows up in its straightness; a perfectly straight finger would not.
const wideRaw = toCamera(transform(buildHand(FIST)), 16 / 9);
const corrected = metrics(wideRaw, 16 / 9);
const uncorrected = metrics(wideRaw, 1);
check(
  'aspect correction changes the metrics',
  Math.abs(corrected.straightMean - uncorrected.straightMean) > 0.003,
  `corrected=${round(corrected.straightMean)} raw=${round(uncorrected.straightMean)}`,
);

console.log('\n— hysteresis —');
const openFromOpen = classifyFrame(openMetrics, STATES.OPEN, DEFAULT_THRESHOLDS);
const openFromNone = classifyFrame(openMetrics, STATES.NONE, DEFAULT_THRESHOLDS);
check('open stays OPEN', openFromOpen.state === STATES.OPEN);
check('open enters from NONE', openFromNone.state === STATES.OPEN);

/* ------------------------------------------------------------------ */
/*                       calibration threshold fitting                */
/* ------------------------------------------------------------------ */

console.log('\n— calibration —');

function fakeFeatures({ straight, pinch, reach = 1.0, thumb = 0.6 }) {
  return {
    fingers: {
      index: { straight },
      middle: { straight },
      ring: { straight },
      pinky: { straight },
    },
    thumb: { straight: thumb },
    straightMin: straight,
    straightMax: straight,
    straightMean: straight,
    pinchRatio: pinch,
    pinchReach: reach,
    palmWidth: 0.1,
    palmX: 0.5,
    facing: 0.9,
    ndc: { x: 0, y: 0 },
  };
}

function recordSession({ openStraight, fistStraight, pinchRatio, openPinch }) {
  const calibration = new GestureCalibration();
  calibration.start();
  const push = (step, features, count) => {
    for (let i = 0; i < count; i += 1) calibration.push({ id: step }, features);
  };
  push('open', fakeFeatures({ straight: openStraight, pinch: openPinch }), 40);
  push('fist', fakeFeatures({ straight: fistStraight, pinch: 0.9, thumb: 0.2 }), 40);
  push('pinch', fakeFeatures({ straight: 0.8, pinch: pinchRatio }), 30);
  push('move', fakeFeatures({ straight: openStraight, pinch: openPinch }), 20);
  push('still', fakeFeatures({ straight: openStraight, pinch: openPinch }), 20);
  return calibration.finish();
}

const typical = recordSession({
  openStraight: 0.95,
  fistStraight: 0.45,
  pinchRatio: 0.2,
  openPinch: 0.9,
});
check('records every step', typical.stats.frames === 150, `frames=${typical.stats.frames}`);
check(
  'open threshold above fist threshold',
  typical.thresholds.openEnter > typical.thresholds.fistStay,
  `openEnter=${typical.thresholds.openEnter} fistStay=${typical.thresholds.fistStay}`,
);
check(
  'pinch on/off are ordered',
  typical.thresholds.pinchOn < typical.thresholds.pinchOff,
  `on=${typical.thresholds.pinchOn} off=${typical.thresholds.pinchOff}`,
);
check(
  'pinch on sits above the calibrated pinch',
  typical.thresholds.pinchOn > typical.stats.pinchMedian,
  `on=${typical.thresholds.pinchOn} pinch=${typical.stats.pinchMedian}`,
);
check(
  'the recording classifies back correctly',
  classifyFrame(fakeFeatures({ straight: typical.stats.openMean, pinch: 0.9 }), STATES.NONE, typical.thresholds).state === STATES.OPEN &&
    classifyFrame(fakeFeatures({ straight: typical.stats.fistMean, pinch: 0.9 }), STATES.NONE, typical.thresholds).state === STATES.FIST,
);

// A tighter hand: open and fist are closer together. The fit must still leave a
// usable dead band instead of producing thresholds that overlap.
const tight = recordSession({
  openStraight: 0.86,
  fistStraight: 0.72,
  pinchRatio: 0.26,
  openPinch: 0.7,
});
check(
  'tight hands still get a dead band',
  tight.thresholds.openEnter - tight.thresholds.fistStay >= 0.05,
  `openEnter=${tight.thresholds.openEnter} fistStay=${tight.thresholds.fistStay}`,
);
check(
  'tight pinch stays ordered',
  tight.thresholds.pinchOn < tight.thresholds.pinchOff,
  `on=${tight.thresholds.pinchOn} off=${tight.thresholds.pinchOff}`,
);

/* ------------------------------------------------------------------ */
/*          pinch contact + fits that survive real recording habits     */
/* ------------------------------------------------------------------ */

console.log('\n— pinch contact —');

// Tip distance is the whole test; the old "pinch must sit in front of the palm"
// gate measured worse than chance on real data (see isPinchContact).
const pinchFrame = fakeFeatures({ straight: 0.8, pinch: 0.28, reach: 0.42 });
const openFrame = fakeFeatures({ straight: 1, pinch: 1.7, reach: 1.5 });
check('contact at 0.28 counts as a pinch even close to the palm', isPinchContact(pinchFrame));
check('an open hand is not a pinch', !isPinchContact(openFrame));
check(
  'a clenched hand is not a pinch even with the tips together',
  !isPinchContact(fakeFeatures({ straight: 0.55, pinch: 0.3 })),
);
check(
  'an extended index with the tips together is a pinch',
  isPinchContact(fakeFeatures({ straight: 0.75, pinch: 0.3 })),
);
check(
  'release sits above contact so a slip does not drop the photo',
  DEFAULT_THRESHOLDS.pinchOff > DEFAULT_THRESHOLDS.pinchOn + 0.1,
  `on=${DEFAULT_THRESHOLDS.pinchOn} off=${DEFAULT_THRESHOLDS.pinchOff}`,
);
check(
  'the contact line follows pinchOn',
  isPinchContact(fakeFeatures({ straight: 0.8, pinch: 0.34 }), { ...DEFAULT_THRESHOLDS, pinchOn: 0.36 }) &&
    !isPinchContact(fakeFeatures({ straight: 0.8, pinch: 0.34 }), { ...DEFAULT_THRESHOLDS, pinchOn: 0.3 }),
);

console.log('\n— calibration against real recording habits —');

// People reach the pose fast and let go early: only the first ~30% of a 2.6 s
// window holds the real pinch. A median over the window says "no pinch at all"
// (measured: 1.1 on a hand whose real pinch was 0.25), which used to pin the
// fitted threshold to its ceiling. The fit must stay near the pose value.
function earlyReleaseSession() {
  const calibration = new GestureCalibration();
  calibration.start();
  const push = (step, features, count) => {
    for (let i = 0; i < count; i += 1) calibration.push({ id: step }, features);
  };
  const rest = fakeFeatures({ straight: 1, pinch: 1.6, reach: 1.4 });
  push('open', rest, 40);
  push('fist', fakeFeatures({ straight: 0.5, pinch: 0.3, thumb: 0.2 }), 40);
  push('pinch', fakeFeatures({ straight: 0.87, pinch: 0.28, reach: 0.6 }), 12);
  push('pinch', fakeFeatures({ straight: 1, pinch: 1.2, reach: 1.4 }), 28);
  push('move', rest, 20);
  push('still', rest, 20);
  return calibration.finish();
}

const early = earlyReleaseSession();
check(
  'early release does not push pinchOn to the ceiling',
  early.thresholds.pinchOn < 0.44,
  `pinchOn=${early.thresholds.pinchOn} pinchLow=${early.stats.pinchLow}`,
);
check(
  'the index gate is fitted from the frames that made contact',
  Math.abs(early.thresholds.pinchIndexMin - 0.83) < 0.03,
  `pinchIndexMin=${early.thresholds.pinchIndexMin} contactFrames=${early.stats.contactFrames}`,
);

// A recording where the hand never pinched must not invent an index gate.
function noContactSession() {
  const calibration = new GestureCalibration();
  calibration.start();
  const rest = fakeFeatures({ straight: 1, pinch: 1.6 });
  const push = (step, features, count) => {
    for (let i = 0; i < count; i += 1) calibration.push({ id: step }, features);
  };
  push('open', rest, 40);
  push('fist', fakeFeatures({ straight: 0.5, pinch: 0.3, thumb: 0.2 }), 40);
  push('pinch', fakeFeatures({ straight: 1, pinch: 1.3 }), 30);
  push('move', rest, 20);
  push('still', rest, 20);
  return calibration.finish();
}

const noContact = noContactSession();
check(
  'a recording without a pinch keeps the default index gate',
  noContact.thresholds.pinchIndexMin === DEFAULT_THRESHOLDS.pinchIndexMin,
  `pinchIndexMin=${noContact.thresholds.pinchIndexMin} contactFrames=${noContact.stats.contactFrames}`,
);
check(
  'early release still yields a usable pinch line',
  early.thresholds.pinchOn > 0.28 && early.thresholds.pinchOn < early.thresholds.pinchOff,
  `on=${early.thresholds.pinchOn} off=${early.thresholds.pinchOff}`,
);

// The fit must use the statistic the classifier compares: straightMin for OPEN
// and straightMax for FIST, not their mean.
const wideHand = {
  ...fakeFeatures({ straight: 0.9, pinch: 1.5 }),
  straightMin: 0.9,
  straightMax: 1,
  straightMean: 0.95,
};
const closedHand = {
  ...fakeFeatures({ straight: 0.6, pinch: 0.3, thumb: 0.2 }),
  straightMin: 0.45,
  straightMax: 0.62,
  straightMean: 0.54,
};

function spreadSession() {
  const calibration = new GestureCalibration();
  calibration.start();
  const push = (step, features, count) => {
    for (let i = 0; i < count; i += 1) calibration.push({ id: step }, features);
  };
  push('open', wideHand, 40);
  push('fist', closedHand, 40);
  push('pinch', { ...fakeFeatures({ straight: 0.62, pinch: 0.22 }), straightMax: 0.7 }, 20);
  push('move', wideHand, 20);
  push('still', wideHand, 20);
  return calibration.finish();
}

// Prepare gaps: every step now opens with a pause that must record nothing,
// otherwise the hand is still moving into the pose when sampling starts.
{
  const calibration = new GestureCalibration();
  calibration.start();
  const step = CALIBRATION_STEPS[0];
  calibration.push(step, fakeFeatures({ straight: 1, pinch: 1.5 }));
  const duringGap = calibration.samples.length;
  calibration.stepStartedAt -= step.prepareMs + 50;
  calibration.push(step, fakeFeatures({ straight: 1, pinch: 1.5 }));
  const afterGap = calibration.samples.length;
  check('the prepare gap records nothing', duringGap === 0, `samples=${duringGap}`);
  check('sampling starts once the gap ends', afterGap === 1, `samples=${afterGap}`);
}

const spread = spreadSession();check(
  'open threshold is derived from straightMin',
  Math.abs(spread.thresholds.openEnter - 0.87) < 0.02,
  `openEnter=${spread.thresholds.openEnter} (straightMin 0.9)`,
);
check(
  'fist threshold is derived from straightMax',
  Math.abs(spread.thresholds.fistEnter - 0.66) < 0.02,
  `fistEnter=${spread.thresholds.fistEnter} (straightMax 0.62)`,
);
check(
  'a spread hand still classifies both ways',
  classifyFrame(wideHand, STATES.NONE, spread.thresholds).state === STATES.OPEN &&
    classifyFrame(closedHand, STATES.NONE, spread.thresholds).state === STATES.FIST,
  `openEnter=${spread.thresholds.openEnter} fistEnter=${spread.thresholds.fistEnter}`,
);

/* ------------------------------------------------------------------ */
/*                        "分开" — the spread gesture                  */
/* ------------------------------------------------------------------ */

console.log('\n— 分开 (spread) —');

// Same hand, same webcam: held pinch 0.21..0.35 palm widths, deliberate spread
// 1.31..1.94, fist 0.21..0.43. The spread line has to sit in that gap.
check('an open hand passes the spread line', isSpreadFrame(fakeFeatures({ straight: 1, pinch: 1.6 })));
check('a plain release does not', !isSpreadFrame(fakeFeatures({ straight: 1, pinch: 0.7 })));
check('a fist never spreads', !isSpreadFrame(fakeFeatures({ straight: 0.5, pinch: 0.55 })));
check(
  'a wide gap with a curled index is not a spread',
  !isSpreadFrame(fakeFeatures({ straight: 0.55, pinch: 1.6 })),
);

const verdict = (options) => spreadVerdict(options, DEFAULT_THRESHOLDS);
check(
  'a held pinch followed by a wide release is a spread',
  verdict({ holdMs: 900, peak: 1.52, index: 0.99 }).spread,
);
check(
  'a release that stalls below the line is not',
  verdict({ holdMs: 900, peak: 0.88, index: 0.99 }).reason === 'not-open',
);
check(
  'a blink-long pinch cannot bloom the photos',
  verdict({ holdMs: 60, peak: 1.8, index: 1 }).reason === 'short-hold',
);
check(
  'a curled release is not a spread',
  verdict({ holdMs: 900, peak: 1.8, index: 0.5 }).reason === 'curled',
);
check(
  'the spread line sits well above the pinch release line',
  DEFAULT_THRESHOLDS.spreadMin >= DEFAULT_THRESHOLDS.pinchOff + 0.35,
  `spreadMin=${DEFAULT_THRESHOLDS.spreadMin} pinchOff=${DEFAULT_THRESHOLDS.pinchOff}`,
);

// Verbatim replay of the recorded practice cycles
// (captures/noel-gesture-2026-12-12-10-52-01.json): three real spreads and one
// weak "open" that must not fire.
const practiced = [
  { holdMs: 1584, peak: 1.53, index: 0.99, expect: true },
  { holdMs: 2190, peak: 1.4, index: 1.0, expect: true },
  { holdMs: 2287, peak: 1.88, index: 1.0, expect: true },
  { holdMs: 5526, peak: 0.88, index: 0.96, expect: false },
];
const replayed = practiced.filter((p) => verdict(p).spread === p.expect).length;
check('recorded practice cycles replay correctly', replayed === practiced.length, `${replayed}/${practiced.length}`);

/* ------------------------------------------------------------------ */
/*                        cloud and wall layout                        */
/* ------------------------------------------------------------------ */

console.log('\n— gallery layout —');

const anchors = cloudAnchors(20);
check('20 cloud anchors', anchors.length === 20);
let minGap = Infinity;
for (let i = 0; i < anchors.length; i += 1) {
  for (let j = i + 1; j < anchors.length; j += 1) {
    minGap = Math.min(
      minGap,
      Math.hypot(anchors[i].x - anchors[j].x, anchors[i].y - anchors[j].y, anchors[i].z - anchors[j].z),
    );
  }
}
check('20 balls keep their distance inside the cloud', minGap > 2.2, `minGap=${round(minGap)}`);
check(
  'cloud anchors stay within the visible cloud',
  anchors.every((a) => Math.abs(a.x) <= 7.2 && Math.abs(a.y - 1.6) <= 5.2 && Math.abs(a.z) <= 5.8),
);
check(
  'cloud anchors use the full depth, not one face',
  anchors.some((a) => a.z > 2) && anchors.some((a) => a.z < -2),
);

const frontCard = wallPose(0);
const sideCard = wallPose(2);
const edgeCard = wallPose(8);
check('the front card is centred in front', Math.abs(frontCard.x) < 1e-6 && frontCard.z > 7);
check(
  'side cards fall away and shrink',
  sideCard.visible && sideCard.z < frontCard.z && sideCard.scale < frontCard.scale,
);
check('cards beyond the arc are hidden', !edgeCard.visible);
check('ringDelta takes the short way round', ringDelta(19, 0, 20) === -1 && ringDelta(1, 0, 20) === 1);

/*
 * Framing: a visible card must not hang off the screen. Both layouts are
 * projected with the real camera numbers from scene.js (fov, distance, wall
 * depth) and every corner has to land inside NDC [-1, 1].
 */
const CARD = { width: 3.02, height: 2.6, scale: 1.15 };
function projectCard(pose, { aspect, fovDeg, distance, cameraY, wallY }) {
  const scale = CARD.scale * pose.scale;
  const halfW = (CARD.width * scale) / 2;
  const halfH = (CARD.height * scale) / 2;
  const depth = distance - pose.z;
  const tan = Math.tan((fovDeg * Math.PI) / 360);
  const corners = [
    [-1, -1],
    [1, -1],
    [-1, 1],
    [1, 1],
  ].map(([sx, sy]) => ({
    x: (pose.x + sx * halfW) / (depth * tan * aspect),
    y: (pose.y - cameraY + sy * halfH) / (depth * tan),
  }));
  return {
    minX: Math.min(...corners.map((c) => c.x)),
    maxX: Math.max(...corners.map((c) => c.x)),
    minY: Math.min(...corners.map((c) => c.y)),
    maxY: Math.max(...corners.map((c) => c.y)),
  };
}

for (const view of [
  { name: 'desktop 1280x800', aspect: 1.6, fovDeg: 42, distance: 18.2, cameraY: 2.15, compact: false },
  { name: 'phone 390x844', aspect: 390 / 844, fovDeg: 44, distance: 22.2, cameraY: 2.0, compact: true },
]) {
  let worst = 0;
  let worstAt = '';
  for (let delta = -2; delta <= 2; delta += 0.25) {
    const pose = wallPose(delta, { compact: view.compact });
    if (!pose.visible) continue;
    const box = projectCard(pose, view);
    const overflow = Math.max(Math.abs(box.minX), Math.abs(box.maxX), Math.abs(box.minY), Math.abs(box.maxY));
    if (overflow > worst) {
      worst = overflow;
      worstAt = `delta=${delta.toFixed(2)}`;
    }
  }
  check(
    `visible cards stay on screen — ${view.name}`,
    worst <= 1.0,
    `worst edge at ${round(worst)} NDC (${worstAt})`,
  );
  console.log(`      ${view.name}: widest card edge = ${round(worst)} NDC`);
}

function round(value) {
  return Math.round(value * 100) / 100;
}

console.log(`\n${failures === 0 ? 'PASS' : `FAIL (${failures})`}: ${failures === 0 ? 'all checks passed' : 'see above'}`);
process.exit(failures === 0 ? 0 : 1);
