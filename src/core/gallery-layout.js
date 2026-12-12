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
 *   wall   — "分开" blooms exactly one photo: the one whose ball the hand had
 *            picked. A pinch flipped left or right moves it one photo that way
 *            (`pinchFlip`), so the view is one card at a time with the
 *            departing card sliding away behind it.
 */

const TAU = Math.PI * 2;
const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5));

/**
 * Evenly spread anchors for `count` balls inside the scatter cloud.
 * Values are world units relative to the tree axis (x/z) and world height (y).
 *
 * The ellipsoid is deliberately small: the camera is 18 units back with a 42°
 * lens, so at the cloud's near depth the frame is only ~±7 units wide and
 * ~±4.3 tall. An anchor further out than that puts a ball off the edge, where
 * nobody can point at it — and on a phone the frame is half as wide again, so
 * the whole cloud is scaled by `cloudFit` before it is laid out.
 */
export const CLOUD = { rx: 5.8, ry: 4.1, rz: 5.0, centerY: 1.75 };

export function cloudAnchors(
  count,
  {
    rx = CLOUD.rx,
    ry = CLOUD.ry,
    rz = CLOUD.rz,
    centerY = CLOUD.centerY,
    scale = 1,
    scaleY = scale,
  } = {},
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
      x: Math.cos(theta) * ring * rx * scale,
      y: centerY + band * ry * scaleY,
      z: Math.sin(theta) * ring * rz * scale,
      phase: (i * 0.61803398875) % 1,
    });
  }
  return anchors;
}

/**
 * How much the cloud has to shrink to fit the frame. `halfWidth`/`halfHeight`
 * are the visible half-extents at the cloud's depth in world units. The margin
 * covers the per-ball float plus half a bauble, so a ball at the extreme is
 * still fully on screen and can be pointed at.
 *
 * A phone frame is half as wide as it is tall, so the cloud is squeezed
 * horizontally and *stretched vertically* to use the space it does have —
 * squeezing both axes would pile the twenty balls into one blob. On a desktop
 * (where the width already fits) the vertical axis stays at 1.
 */
export function cloudFit({ halfWidth, halfHeight, margin = 1.3 } = {}) {
  const width = Number.isFinite(halfWidth) ? halfWidth : 11;
  const height = Number.isFinite(halfHeight) ? halfHeight : 7;
  const xz = Math.min(1, (width - margin) / CLOUD.rx);
  const vertical = (height - margin) / CLOUD.ry;
  return {
    xz: Math.max(0.2, xz),
    y: Math.max(0.2, xz < 1 ? Math.min(1.8, vertical) : 1),
  };
}

// The photo view is one card, not a strip: the photo of the ball the hand
// picked, front and centre. The neighbour exists only as the card that slides
// past during a switch — it has faded out long before it could reach the screen
// edge (see the framing check in scripts/test-hand-metrics.mjs). The compact
// numbers are for phones, where the frame is only ~5 units wide at this depth.
const WALL_FOCUS_WIDE = { slide: 3.4, fadeEnd: 0.55, scale: 1.8 };
const WALL_FOCUS_COMPACT = { slide: 1.4, fadeEnd: 0.55, scale: 1.3 };

/**
 * One photo of the photo view. `delta` is the signed slot distance from the
 * front card (0 = front, ±1 = one slot away, fractional values interpolate);
 * the position and the fade both come from it, which is what makes a switch
 * read as one card sliding away and the next sliding in.
 * Returns a position relative to the tree axis.
 */
export function wallPose(delta, { radius = 7.4, height = 1.9, compact = false } = {}) {
  const config = compact ? WALL_FOCUS_COMPACT : WALL_FOCUS_WIDE;
  const distance = Math.abs(delta);
  const side = delta < 0 ? -1 : 1;
  const t = Math.min(1, distance / config.fadeEnd);

  return {
    x: side * config.slide * distance,
    z: radius,
    y: height,
    // The departing card shrinks a touch as it goes, like a card being handed
    // back, without ever getting large enough to cover the centre card.
    scale: config.scale * (1 - 0.16 * Math.min(1, distance)),
    present: 1 - t,
    visible: t < 1,
    fade: 1 - t,
  };
}

// How far the hand has to travel (NDC) before a pinch flips one photo. The
// pinch point measured ~0.03 NDC of jitter on the recorded sessions, so this
// sits well clear of it while still being a short, easy move.
export const PINCH_FLIP_DISTANCE = 0.08;

/**
 * One photo per pinch.
 *
 * The switch is a single decision, not a rate: once the hand has travelled
 * `threshold` in one direction the photo changes once and the pinch is spent.
 * Carrying the hand across the whole frame does not fling through the rest of
 * the album, and coming back does not undo it — the next photo needs a fresh
 * pinch. That is what makes a flip land exactly one card no matter how large
 * the movement was.
 *
 * `flipped` is the caller's latch for the current pinch; reset it when a new
 * pinch starts. Returns the direction (+1 next, -1 previous, 0 no change).
 */
export function pinchFlip({ flipped = false, dx = 0, threshold = PINCH_FLIP_DISTANCE } = {}) {
  if (flipped) return { flipped: true, direction: 0 };
  if (!Number.isFinite(dx) || Math.abs(dx) < threshold) return { flipped: false, direction: 0 };
  return { flipped: true, direction: dx > 0 ? 1 : -1 };
}

/** Shortest signed distance between two slot indices on a ring. */
export function ringDelta(index, front, count) {
  const total = Math.max(1, count);
  let delta = index - front;
  delta = ((delta % total) + total) % total;
  if (delta > total / 2) delta -= total;
  return delta;
}

export const WALL = { radius: 7.4, height: 1.9 };
export { TAU };
