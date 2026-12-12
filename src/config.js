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
    rotateSensitivity: 7.6,
    // How many carousel slots one unit of hand travel moves the photo wall.
    wallSensitivity: 12,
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
