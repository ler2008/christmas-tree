/*
 * Where the photo baubles live.
 *
 * Two layouts, both pure functions of (index, count) so they can be checked
 * offline:
 *
 *   cloud  — the 20 balls ride inside the scattered particle cloud. A
 *            golden-angle spiral on an ellipsoid spreads them evenly over the
 *            whole volume instead of clumping on one face; the ellipsoid is
 *            deliberately flatter in z so all 20 stay large enough on screen to
 *            be pointed at.
 *   wall   — the photos bloom into a cover-flow: one hero card in front, two
 *            shrinking layers peeking out behind it on each side. A ring of 20
 *            full-size cards cannot work — they would overlap into a single
 *            wall of pixels — so the carousel is 1 + 2 + 2 cards wide and the
 *            rest wait their turn.
 */

const TAU = Math.PI * 2;
const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5));

/**
 * Evenly spread anchors for `count` balls inside the scatter cloud.
 * Values are world units relative to the tree axis (x/z) and world height (y).
 */
export function cloudAnchors(
  count,
  { rx = 7.2, ry = 5.2, rz = 5.8, centerY = 1.6 } = {},
) {
  const anchors = [];
  const total = Math.max(1, count);
  for (let i = 0; i < total; i += 1) {
    // Sample the sphere by latitude bands, not by pole-to-pole index: the
    // half-step offset keeps the first and last anchor off the exact poles,
    // where the radius collapses and neighbouring balls would touch.
    const band = 1 - (2 * (i + 0.5)) / total;
    const ring = Math.sqrt(Math.max(0, 1 - band * band));
    const theta = GOLDEN_ANGLE * i;
    anchors.push({
      x: Math.cos(theta) * ring * rx,
      y: centerY + band * ry,
      z: Math.sin(theta) * ring * rz,
      phase: (i * 0.61803398875) % 1,
    });
  }
  return anchors;
}

// Cover-flow layers, measured from the front card outward. The last one exists
// only so the fade has somewhere to go. The compact table is for phones: the
// vertical field of view is the same but the frame is only ~5 units wide at the
// wall's depth, so the side cards have to hug the centre card.
const WALL_LAYERS_WIDE = [
  { x: 0, z: 0, scale: 1.3, present: 1 },
  { x: 2.95, z: -1.35, scale: 0.64, present: 0.92 },
  { x: 5.05, z: -2.7, scale: 0.46, present: 0.62 },
  { x: 6.5, z: -3.6, scale: 0.34, present: 0 },
];

const WALL_LAYERS_COMPACT = [
  { x: 0, z: 0, scale: 1.02, present: 1 },
  { x: 1.62, z: -0.9, scale: 0.42, present: 0.78 },
  { x: 2.3, z: -1.7, scale: 0.26, present: 0.34 },
  { x: 2.9, z: -2.2, scale: 0.2, present: 0 },
];

/**
 * One card of the cover-flow. `delta` is the signed slot distance from the
 * front card (0 = front, 1 = one slot to the side); fractional values
 * interpolate, which is what makes the carousel slide instead of jump.
 * Returns a position relative to the tree axis.
 */
export function wallPose(delta, { radius = 7.4, height = 1.9, compact = false } = {}) {
  const layers = compact ? WALL_LAYERS_COMPACT : WALL_LAYERS_WIDE;
  const distance = Math.abs(delta);
  const side = delta < 0 ? -1 : 1;
  const layer = Math.min(layers.length - 2, Math.floor(distance));
  const from = layers[layer];
  const to = layers[layer + 1];
  const t = Math.min(1, distance - layer);

  const mix = (a, b) => a + (b - a) * t;
  const present = mix(from.present, to.present);

  return {
    x: side * mix(from.x, to.x),
    z: radius + mix(from.z, to.z),
    y: height,
    scale: mix(from.scale, to.scale),
    present,
    visible: present > 0.02,
    // Kept for callers that fade by distance rather than by `present`.
    fade: 1 - Math.min(1, distance / 3),
  };
}

/** Shortest signed distance between two slot indices on a ring. */
export function ringDelta(index, front, count) {
  const total = Math.max(1, count);
  let delta = index - front;
  delta = ((delta % total) + total) % total;
  if (delta > total / 2) delta -= total;
  return delta;
}

export const WALL = { radius: 7.4, step: TAU / 20, height: 1.9 };
export { TAU };
