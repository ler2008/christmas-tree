export const CONFIG = {
  tree: {
    height: 9.5,
    baseY: -3,
    baseRadius: 3.55,
    turns: 5.65,
  },
  photos: {
    maxDesktop: 20,
    maxMobile: 20,
    maxTextureSize: 1400,
    maxTextureSizeMobile: 1024,
  },
  camera: {
    distanceDesktop: 18.2,
    distanceTablet: 20.4,
    distanceMobile: 22.2,
    minDistance: 12.5,
    maxDistance: 28,
  },
  bloom: {
    strength: 0.42,
    radius: 0.55,
    threshold: 1.0,
  },
  aurora: {
    intensityDesktop: 0.66,
    intensityMobile: 0.56,
  },
  audio: {
    defaultTrack: 'audio/midnight-clear.mp3',
    title: 'It Came Upon a Midnight Clear',
    artist: 'Kevin MacLeod · incompetech.com',
  },
  gestures: {
    // 50 ms ≈ 20 Hz: enough temporal resolution for stable state changes without
    // starving the render loop (detection runs in a worker).
    detectIntervalMs: 50,
    // Hand palm travel (NDC of the camera frame) → spin speed. Raised from 7.6
    // on request: a smaller hand movement now turns the balls further, so the
    // gesture reads as "nudge the cloud" instead of "sweep the cloud".
    rotateSensitivity: 9.4,
    swipeDistance: 0.16,
    swipeWindowMs: 460,
    cooldownMs: 900,
    // Requested camera stream. Higher resolution helps landmark precision more
    // than model size does.
    camera: { width: 640, height: 480, frameRate: 30 },
  },
};

const baseUrl = import.meta.env.BASE_URL || '/';

/** Resolve a file in /public for both root-hosted and sub-path hosting. */
export function asset(path) {
  return `${baseUrl}${String(path).replace(/^\/+/, '')}`;
}
