/*
 * The aiming map: hand position in the camera frame → point on screen.
 *
 * A 1:1 copy of the hand is the wrong gain. Measured on the recorded sessions
 * (scripts/aim-range.mjs), a comfortable hand sweep covers about 0.72–0.81 NDC
 * of the picture, while the cloud's twenty balls reach out to about ±0.72 NDC of
 * the screen: with 1:1 you can point at the middle balls and nothing else, and
 * reaching the outer ones means leaning out of the picture.
 *
 * So the aim point is amplified around a centre. The hand can now sweep a
 * shorter distance and still cross the whole cloud, which is also what makes
 * *selecting* a ball feel like pointing instead of reaching.
 *
 * Gain 2.85 (asked for on top of the first 2.2): the cloud is ±0.72 NDC wide, so
 * crossing it end to end now costs 0.51 NDC of hand travel — about 70% of the
 * 0.72 NDC a comfortable sweep covers — instead of the 0.65 NDC (90%) that 2.2
 * still demanded. The remaining hand range piles up against the clamped edge
 * rather than being consumed, so aiming stays pointing-sized.
 *
 * Deliberate limits:
 *   - it is applied to the *aim point only* (cursor, ball picking, photo
 *     flipping). Gesture classification, hand rotation and the "分开" verdict
 *     all read the raw measurements and are unaffected;
 *   - the picture is clamped, so an over-swept hand parks the cursor at the
 *     edge instead of wrapping around;
 *   - the flip of the photo view measures the *hand*, not the amplified
 *     cursor (see PhotoInteraction.updateAim), so the gain does not make
 *     flipping twitchier.
 */

/** Screen magnification of hand travel. 2.85 × the recorded sweep covers the cloud. */
export const AIM_GAIN = 2.85;

/**
 * Hand position that maps to the centre of the screen, in NDC of the camera
 * picture. Zero means "the middle of the frame is the middle of the screen";
 * the recorded resting hand sat a little left of centre, and a session can
 * shift this without touching the gain.
 */
export const AIM_ORIGIN = { x: 0, y: 0 };

export function remapAim(
  point = {},
  { gain = AIM_GAIN, originX = AIM_ORIGIN.x, originY = AIM_ORIGIN.y } = {},
) {
  const x = Number.isFinite(point?.x) ? point.x : originX;
  const y = Number.isFinite(point?.y) ? point.y : originY;
  return {
    x: clamp((x - originX) * gain),
    y: clamp((y - originY) * gain),
  };
}

/** The inverse, for driving the cursor to a chosen screen point (tests, replay). */
export function unmapAim(
  point = {},
  { gain = AIM_GAIN, originX = AIM_ORIGIN.x, originY = AIM_ORIGIN.y } = {},
) {
  return {
    x: (Number.isFinite(point?.x) ? point.x : 0) / gain + originX,
    y: (Number.isFinite(point?.y) ? point.y : 0) / gain + originY,
  };
}

function clamp(value) {
  return value < -1 ? -1 : value > 1 ? 1 : value;
}
