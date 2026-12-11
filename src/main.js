import './styles.css';
import { ChristmasScene } from './core/scene.js';
import { PhotoInteraction } from './core/PhotoInteraction.js';
import { AudioManager, formatTime } from './core/audio.js';
import { GestureController } from './core/GestureController.js';

const $ = (selector) => document.querySelector(selector);
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

const dom = {
  stage: $('#stage'),
  body: document.body,
  loader: $('#loader'),
  photoInput: $('#photoInput'),
  audioInput: $('#audioInput'),
  uploadBtn: $('#uploadBtn'),
  heroUpload: $('#heroUpload'),
  heroGesture: $('#heroGesture'),
  gestureBtn: $('#gestureBtn'),
  musicBtn: $('#musicBtn'),
  playBtn: $('#playBtn'),
  musicDock: $('#musicDock'),
  trackName: $('#trackName'),
  trackArtist: $('#trackArtist'),
  trackTime: $('#trackTime'),
  seek: $('#seek'),
  volume: $('#volume'),
  audioUpload: $('#audioUpload'),
  memoryCount: $('#memoryCount'),
  cameraPanel: $('#cameraPanel'),
  cameraVideo: $('#cameraVideo'),
  cameraCanvas: $('#cameraCanvas'),
  cameraStatus: $('#cameraStatus'),
  gestureLabel: $('#gestureLabel'),
  gestureFps: $('#gestureFps'),
  closeCamera: $('#closeCamera'),
  permHelp: $('#permHelp'),
  permClose: $('#permClose'),
  permRetry: $('#permRetry'),
  permOk: $('#permOk'),
  focusUi: $('#focusUi'),
  focusNumber: $('#focusNumber'),
  focusMeta: $('#focusMeta'),
  exitFocus: $('#exitFocus'),
  dropHint: $('#dropHint'),
  toast: $('#toast'),
};

const uiState = {
  ready: false,
  cameraOpen: false,
  cameraRequested: false,
  toastTimer: 0,
  lastHoverCheck: 0,
  demoTipShown: false,
  lastGrabMissAt: 0,
};

let scene;
let gallery;
let audio;
let gesture;

function showToast(message, duration = 2800) {
  if (!message) return;
  window.clearTimeout(uiState.toastTimer);
  dom.toast.textContent = message;
  dom.toast.classList.add('is-visible');
  uiState.toastTimer = window.setTimeout(() => {
    dom.toast.classList.remove('is-visible');
  }, duration);
}

function setFocusUi(active, index = 0, total = 0, label = '凝望中') {
  dom.body.classList.toggle('is-focus', active);
  dom.focusUi.hidden = !active;

  if (active) {
    const paddedIndex = String(index + 1).padStart(2, '0');
    const paddedTotal = String(total).padStart(2, '0');
    dom.focusNumber.textContent = paddedIndex;
    dom.focusMeta.textContent = `/ ${paddedTotal} · ${label}`;
  }
}

function setMemoryCount(state) {
  const { total, demo } = state;
  dom.memoryCount.textContent = demo ? `${total} 张示例` : `${total} 张回忆`;
  dom.memoryCount.title = demo ? '上传你的照片即可替换示例回忆' : '全部在本地浏览器处理';
}

async function handlePhotoFiles(files) {
  if (!files || !files.length) return;
  showToast('正在把回忆放进星光里…', 1800);
  try {
    const result = await gallery.addFiles(files);
    showToast(result.message, 3200);
  } catch (error) {
    console.error(error);
    showToast('图片读取失败，请换一张 JPG / PNG / WebP 试试。', 3600);
  }
}

function syncAudio(state) {
  if (!state) return;
  dom.body.classList.toggle('music-playing', Boolean(state.playing));
  dom.playBtn.setAttribute('aria-label', state.playing ? `暂停 ${state.title}` : `播放 ${state.title}`);
  dom.musicBtn.setAttribute('aria-pressed', String(state.playing));
  dom.musicBtn.setAttribute('aria-label', state.playing ? '暂停背景音乐' : '播放背景音乐');
  dom.trackName.textContent = state.title;
  dom.trackArtist.textContent = state.artist;

  const progress = state.duration > 0 ? clamp(state.currentTime / state.duration, 0, 1) : 0;
  dom.seek.value = String(Math.round(progress * 1000));
  dom.seek.style.setProperty('--seek', `${(progress * 100).toFixed(2)}%`);
  dom.trackTime.textContent = `${formatTime(state.currentTime)} / ${formatTime(state.duration)}`;
  dom.volume.value = String(Math.round(state.volume * 100));
}

async function toggleMusic() {
  await audio.toggle();
}

async function enableGestures() {
  if (uiState.cameraOpen || uiState.cameraRequested) return;
  uiState.cameraRequested = true;
  dom.cameraPanel.hidden = false;
  dom.body.classList.add('gesture-on');
  dom.gestureBtn.setAttribute('aria-pressed', 'true');
  dom.gestureBtn.setAttribute('aria-label', '关闭摄像头手势控制');
  dom.heroGesture.textContent = '关闭手势';
  dom.cameraStatus.classList.remove('is-hidden');
  dom.cameraStatus.textContent = '正在打开摄像头…';

  try {
    await gesture.enable();
    uiState.cameraOpen = true;
    closePermHelp();
    showToast('手势已开启 · 张手打散 / 握拳合拢 / 移动旋转 / 捏合看照片', 4600);
  } catch (error) {
    console.error(error);
    uiState.cameraOpen = false;
    uiState.cameraRequested = false;
    dom.cameraPanel.hidden = true;
    dom.body.classList.remove('gesture-on');
    dom.gestureBtn.setAttribute('aria-pressed', 'false');
    dom.gestureBtn.setAttribute('aria-label', '开启摄像头手势控制');
    dom.heroGesture.textContent = '用手势控制';
    showToast(
      error?.name === 'NotAllowedError'
        ? '摄像头权限被拒绝，请在浏览器地址栏重新允许。'
        : error.message || '摄像头启动失败，请检查权限。',
      5000,
    );
    if (error?.name === 'NotAllowedError' || error?.name === 'NotReadableError') {
      openPermHelp();
    }
  }
}

function openPermHelp() {
  dom.permHelp.hidden = false;
  dom.permClose.focus?.();
}

function closePermHelp() {
  dom.permHelp.hidden = true;
}

function closeGestures() {
  if (!uiState.cameraOpen && !uiState.cameraRequested) return;
  gesture.disable();
  uiState.cameraOpen = false;
  uiState.cameraRequested = false;
  dom.cameraPanel.hidden = true;
  dom.body.classList.remove('gesture-on');
  dom.gestureBtn.setAttribute('aria-pressed', 'false');
  dom.gestureBtn.setAttribute('aria-label', '开启摄像头手势控制');
  dom.heroGesture.textContent = '用手势控制';
  showToast('手势已关闭', 1800);
}

function handleGesture(event) {
  if (!event) return;
  const now = performance.now();

  if (event.type === 'grabend') {
    gallery.endGrab();
    return;
  }

  // While a memory is held, dragging owns the interaction. Mode switches and
  // other gestures are deliberately ignored until the pinch is released.
  if (gallery.isGrabbing) return;

  switch (event.type) {
    case 'rotate':
      scene.addHandRotation(event.deltaX);
      break;
    case 'scatter':
      if (scene.tree.mode !== 'scatter') {
        scene.tree.setMode('scatter');
        showToast('打散 · 粒子变成星尘，移动手掌继续旋转', 2600);
      }
      break;
    case 'gather':
      if (scene.tree.mode !== 'tree') {
        scene.tree.setMode('tree');
        showToast('合拢 · 星尘重新聚成圣诞树', 2400);
      }
      break;
    case 'grabstart': {
      const grabbed = gallery.beginGrab(event.ndc);
      if (!grabbed && now - uiState.lastGrabMissAt > 2600) {
        uiState.lastGrabMissAt = now;
        showToast('把食指光标放到金色小球上，再捏合打开', 2800);
      }
      break;
    }
    default:
      break;
  }
}

function bindEvents() {
  dom.uploadBtn.addEventListener('click', () => dom.photoInput.click());
  dom.heroUpload.addEventListener('click', () => dom.photoInput.click());
  dom.gestureBtn.addEventListener('click', () => {
    if (uiState.cameraOpen || uiState.cameraRequested) closeGestures();
    else enableGestures();
  });
  dom.heroGesture.addEventListener('click', () => {
    if (uiState.cameraOpen || uiState.cameraRequested) closeGestures();
    else enableGestures();
  });
  dom.closeCamera.addEventListener('click', closeGestures);
  dom.permClose.addEventListener('click', closePermHelp);
  dom.permOk.addEventListener('click', closePermHelp);
  dom.permHelp.addEventListener('click', (event) => {
    if (event.target === dom.permHelp) closePermHelp();
  });
  dom.permRetry.addEventListener('click', () => {
    closePermHelp();
    enableGestures();
  });

  dom.photoInput.addEventListener('change', async () => {
    // FileList is live: clearing the input also empties the captured list.
    const files = [...dom.photoInput.files];
    dom.photoInput.value = '';
    await handlePhotoFiles(files);
  });

  dom.audioInput.addEventListener('change', async () => {
    const file = dom.audioInput.files?.[0];
    dom.audioInput.value = '';
    if (!file) return;
    const result = await audio.loadFile(file);
    showToast(result.message, 3200);
  });

  dom.playBtn.addEventListener('click', toggleMusic);
  dom.musicBtn.addEventListener('click', toggleMusic);
  dom.audioUpload.addEventListener('click', () => dom.audioInput.click());

  dom.seek.addEventListener('input', () => {
    audio.seekRatio(Number(dom.seek.value) / 1000);
  });

  dom.volume.addEventListener('input', () => {
    audio.setVolume(Number(dom.volume.value) / 100);
  });

  dom.exitFocus.addEventListener('click', () => {
    if (gallery.isGrabbing) gallery.endGrab();
    else gallery.clearFocus();
  });

  dom.stage.addEventListener('click', (event) => {
    if (scene.dragMoved > 4 || gallery.isGrabbing) return;
    const id = scene.pickPhoto(event.clientX, event.clientY);
    if (id) gallery.focus(id);
    else gallery.clearFocus();
  });

  dom.stage.addEventListener('pointermove', (event) => {
    const now = performance.now();
    if (scene.dragging || now - uiState.lastHoverCheck < 90) return;
    uiState.lastHoverCheck = now;
    const hovering = scene.pointerIsOnPhoto(event.clientX, event.clientY);
    dom.stage.classList.toggle('is-hovering-photo', hovering);
  });

  window.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      if (!dom.permHelp.hidden) closePermHelp();
      else if (gallery.isGrabbing) gallery.endGrab();
      else if (gallery.getState().focused) gallery.clearFocus();
      else if (uiState.cameraOpen) closeGestures();
    }
  });

  let dragDepth = 0;
  window.addEventListener('dragenter', (event) => {
    if (![...(event.dataTransfer?.types || [])].includes('Files')) return;
    event.preventDefault();
    dragDepth += 1;
    dom.body.classList.add('is-dragover');
  });
  window.addEventListener('dragover', (event) => {
    event.preventDefault();
    if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy';
  });
  window.addEventListener('dragleave', () => {
    dragDepth = Math.max(0, dragDepth - 1);
    if (dragDepth === 0) dom.body.classList.remove('is-dragover');
  });
  window.addEventListener('drop', async (event) => {
    event.preventDefault();
    dragDepth = 0;
    dom.body.classList.remove('is-dragover');
    const files = [...(event.dataTransfer?.files || [])].filter((file) => file.type.startsWith('image/'));
    if (files.length) await handlePhotoFiles(files);
    else if (event.dataTransfer?.files?.length) showToast('请拖入 JPG / PNG / WebP 图片。', 3000);
  });

  window.addEventListener('beforeunload', () => {
    gesture?.dispose();
    audio?.destroy();
    scene?.dispose();
  });
}

function createController() {
  gesture = new GestureController({
    video: dom.cameraVideo,
    canvas: dom.cameraCanvas,
    onGesture: handleGesture,
    onHand: (hand) => gallery.setHand(hand),
    onStatus: (status, label) => {
      dom.gestureLabel.textContent = label || '等待手掌';
      if (status === 'loading' || status === 'error') {
        dom.cameraStatus.textContent = label;
        dom.cameraStatus.classList.remove('is-hidden');
      } else if (status === 'tracking') {
        dom.cameraStatus.classList.add('is-hidden');
      } else if (status === 'ready') {
        dom.cameraStatus.textContent = '把手掌放进画面';
        dom.cameraStatus.classList.remove('is-hidden');
      }
    },
    onFps: (fps) => {
      dom.gestureFps.textContent = `${fps} FPS`;
    },
  });
}

async function init() {
  try {
    scene = new ChristmasScene(dom.stage);
    gallery = new PhotoInteraction({
      scene,
      onFocusChange: (active, index, total) => setFocusUi(active, index, total),
      onGrabChange: (active, photo) => {
        if (active && photo) {
          const index = gallery.photos.indexOf(photo);
          setFocusUi(true, index, gallery.photos.length, '捏合中');
        } else {
          setFocusUi(false);
        }
      },
      onCountChange: setMemoryCount,
    });
    scene.setGallery(gallery);

    audio = new AudioManager();
    audio.addEventListener('statechange', (event) => syncAudio(event.detail));
    audio.addEventListener('progress', (event) => syncAudio(event.detail));
    audio.addEventListener('failure', (event) => showToast(event.detail.message, 5200));
    audio.addEventListener('blocked', (event) => showToast(event.detail.message, 3200));
    syncAudio(audio.getState());

    createController();
    bindEvents();
    dom.volume.value = String(Math.round(audio.audio.volume * 100));

    await gallery.addDemoPhotos();

    const firstFrame = new Promise((resolve) => {
      scene.onFirstFrame = resolve;
    });
    scene.start();
    await Promise.race([
      firstFrame,
      new Promise((resolve) => window.setTimeout(resolve, 2600)),
    ]);

    window.setTimeout(() => {
      dom.body.classList.remove('is-loading');
      dom.body.classList.add('is-ready');
      uiState.ready = true;
    }, 280);

    window.setTimeout(() => {
      audio.prefetch();
    }, 1400);

    window.setTimeout(() => {
      if (!uiState.demoTipShown && gallery.getState().demo) {
        uiState.demoTipShown = true;
        showToast('现在是 4 张示例回忆 · 上传照片即可替换', 4200);
      }
    }, 1800);

    window.__NOEL_READY__ = true;
    window.__NOEL__ = { scene, gallery, audio, gesture };
  } catch (error) {
    console.error('Could not light the tree:', error);
    dom.loader.innerHTML = `
      <div class="loader-star" aria-hidden="true">✦</div>
      <p>这棵树暂时点不亮</p>
      <span>${error?.message || '请检查 WebGL 是否可用，然后刷新页面。'}</span>
    `;
    window.__NOEL_ERROR__ = error;
  }
}

init();
