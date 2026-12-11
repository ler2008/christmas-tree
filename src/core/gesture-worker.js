import { FilesetResolver, HandLandmarker } from '@mediapipe/tasks-vision';

/**
 * Vite serves workers as ES modules in dev, while MediaPipe's wasm bootstrap
 * still expects the classic-worker `importScripts` API. This compatibility
 * shim loads the same local glue script synchronously. Production builds use a
 * classic worker and keep the browser's native implementation.
 */
const importShim = (...urls) => {
  for (const url of urls) {
    const request = new XMLHttpRequest();
    request.open('GET', url, false);
    request.send(null);
    if (request.status < 200 || request.status >= 300) {
      throw new Error(`Could not import worker script: ${url} (${request.status})`);
    }
    (0, eval)(request.responseText);
  }
};

try {
  Object.defineProperty(self, 'importScripts', {
    configurable: true,
    writable: true,
    value: importShim,
  });
} catch (error) {
  self.importScripts = importShim;
}

// TFLite emits its delegate banner through console.error; keep that info line
// out of the application's error channel while preserving real errors.
const nativeConsoleError = console.error.bind(console);
console.error = (...args) => {
  const text = args.map(String).join(' ');
  if (text.startsWith('INFO:')) return;
  nativeConsoleError(...args);
};

let landmarker = null;
let lastTimestamp = 0;

self.onmessage = async (event) => {
  const { type } = event.data || {};

  if (type === 'init') {
    try {
      const { wasmPath, modelPath } = event.data;
      const fileset = await FilesetResolver.forVisionTasks(wasmPath);
      landmarker = await HandLandmarker.createFromOptions(fileset, {
        baseOptions: {
          modelAssetPath: modelPath,
          delegate: 'CPU',
        },
        runningMode: 'VIDEO',
        numHands: 1,
        minHandDetectionConfidence: 0.55,
        minHandPresenceConfidence: 0.55,
        minTrackingConfidence: 0.55,
      });
      self.postMessage({ type: 'ready' });
    } catch (error) {
      self.postMessage({ type: 'error', phase: 'init', message: error?.message || String(error) });
    }
    return;
  }

  if (type === 'frame') {
    const { bitmap, timestamp } = event.data;
    if (!landmarker) {
      bitmap?.close?.();
      return;
    }

    try {
      const safeTimestamp = Math.max(timestamp, lastTimestamp + 1);
      lastTimestamp = safeTimestamp;
      const result = landmarker.detectForVideo(bitmap, safeTimestamp);
      bitmap?.close?.();
      self.postMessage({
        type: 'result',
        landmarks: result.landmarks || [],
        worldLandmarks: result.worldLandmarks || [],
        handedness: result.handednesses || result.handedness || [],
        timestamp: safeTimestamp,
      });
    } catch (error) {
      bitmap?.close?.();
      self.postMessage({ type: 'error', phase: 'detect', message: error?.message || String(error) });
    }
  }
};
