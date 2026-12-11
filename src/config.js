export const CONFIG = {
  tree: {
    height: 9.5,
    baseY: -3,
    baseRadius: 3.55,
    turns: 5.65,
  },
  photos: {
    maxDesktop: 8,
    maxMobile: 6,
    maxTextureSize: 1400,
  },
  camera: {
    distanceDesktop: 18.2,
    distanceTablet: 20.4,
    distanceMobile: 22.2,
    minDistance: 12.5,
    maxDistance: 28,
  },
  bloom: {
    strength: 0.68,
    radius: 0.52,
    threshold: 0.86,
  },
  audio: {
    defaultTrack: 'audio/time-machine.mp3',
    title: 'time machine (feat. aren park)',
    artist: 'mj apanay · aren park',
  },
  gestures: {
    detectIntervalMs: 72,
    pinchOn: 0.36,
    pinchOff: 0.48,
    rotateSensitivity: 7.6,
    swipeDistance: 0.16,
    swipeWindowMs: 460,
    cooldownMs: 900,
  },
};

const baseUrl = import.meta.env.BASE_URL || '/';

/** Resolve a file in /public for both root-hosted and sub-path hosting. */
export function asset(path) {
  return `${baseUrl}${String(path).replace(/^\/+/, '')}`;
}
