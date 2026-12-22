import './styles.css';
import { CONFIG } from './config.js';
import { ChristmasScene } from './core/scene.js';
import { PhotoInteraction } from './core/PhotoInteraction.js';
import { AudioManager, formatTime } from './core/audio.js';
import { GestureController } from './core/GestureController.js';
import { unmapAim } from './core/aim.js';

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
  calibOpen: $('#calibOpen'),
  calibPanel: $('#calibPanel'),
  calibStep: $('#calibStep'),
  calibHint: $('#calibHint'),
  calibBar: $('#calibBar'),
  calibMeta: $('#calibMeta'),
  calibStart: $('#calibStart'),
  calibExport: $('#calibExport'),
  calibReset: $('#calibReset'),
  calibClose: $('#calibClose'),
  permHelp: $('#permHelp'),
  permClose: $('#permClose'),
  permRetry: $('#permRetry'),
  permOk: $('#permOk'),
  focusUi: $('#focusUi'),
  focusNumber: $('#focusNumber'),
  focusMeta: $('#focusMeta'),
  exitFocus: $('#exitFocus'),
  focusDelete: $('#focusDelete'),
  pickerDelete: $('#pickerDelete'),
  deleteConfirm: $('#deleteConfirm'),
  deleteText: $('#deleteText'),
  deleteCancel: $('#deleteCancel'),
  deleteOk: $('#deleteOk'),
  pickerHud: $('#pickerHud'),
  pickerNumber: $('#pickerNumber'),
  pickerTotal: $('#pickerTotal'),
  pickerName: $('#pickerName'),
  pickerTip: $('#pickerTip'),
  dropHint: $('#dropHint'),
  toast: $('#toast'),
  touchDock: $('#touchDock'),
  touchScatter: $('#touchScatter'),
  touchWall: $('#touchWall'),
  touchNav: $('#touchNav'),
  touchPrev: $('#touchPrev'),
  touchNext: $('#touchNext'),
};

const touchMedia = window.matchMedia('(hover: none), (pointer: coarse), (max-width: 900px)');
const isTouchUi = () => touchMedia.matches;

const uiState = {
  ready: false,
  cameraOpen: false,
  cameraRequested: false,
  toastTimer: 0,
  lastHoverCheck: 0,
  demoTipShown: false,
  lastPinchHintAt: 0,
};

let calibRun = 0;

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

/**
 * The picker HUD is the only feedback for the hand while the photos are loose
 * in the cloud: which bauble is selected, and what the hand can do next.
 */
function setPickerHud(active, { index = 0, total = 0, name = '', tip = '' } = {}) {
  dom.pickerHud.classList.toggle('is-visible', Boolean(active));
  if (!active) return;
  dom.pickerNumber.textContent = String(index + 1).padStart(2, '0');
  dom.pickerTotal.textContent = `/ ${total}`;
  dom.pickerName.textContent = name || '回忆';
  dom.pickerTip.textContent = tip;
}

/**
 * Keep the phone buttons in step with the scene: one button mirrors the S key
 * (打散 / 合拢), one mirrors E (展开 / 收回), and the prev/next arrows only
 * matter while a photo is open.
 */
function syncTouchControls() {
  if (!scene || !gallery) return;
  const mode = scene.tree.mode;
  const display = gallery.display;
  const scattered = mode === 'scatter';

  dom.touchScatter.querySelector('span').textContent = scattered ? '合拢' : '打散';
  dom.touchScatter.setAttribute('aria-label', scattered ? '合拢圣诞树' : '打散圣诞树');

  // Nothing to expand while the photos still hang on the tree (or when there
  // are none left), so the button only appears once the cloud is loose.
  dom.touchWall.hidden = display === 'hanging' || gallery.photos.length === 0;
  dom.touchWall.querySelector('span').textContent = display === 'wall' ? '收回' : '展开';
  dom.touchWall.setAttribute(
    'aria-label',
    display === 'wall' ? '收回照片' : '展开选中的照片',
  );

  dom.touchNav.hidden = display !== 'wall';
  dom.body.classList.toggle('is-cloud', scattered);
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
    showToast(result.added ? `${result.message} · 点照片可查看或删除` : result.message, 3600);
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
    showToast('手势已开启 · 张手打散 / 握拳合拢 / 捏合选照片 / 分开展开', 5200);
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

/* ------------------------------ calibration ------------------------------- */

function openCalibration() {
  if (!uiState.cameraOpen) {
    showToast('先打开「手势」，等摄像头就绪后再校准', 2800);
    return;
  }
  dom.calibPanel.hidden = false;
  dom.calibStep.textContent = '校准手势';
  dom.calibHint.textContent = '跟着提示做 5 个动作，每个动作前有准备停顿，约 20 秒；数据只保存在你的浏览器里';
  dom.calibBar.style.width = '0%';
  dom.calibStart.disabled = false;
  dom.calibStart.textContent = '开始校准';
  dom.calibExport.hidden = !gesture?.calibration?.hasData;
  dom.calibReset.hidden = !gesture?.calibration?.hasData;
  dom.calibMeta.textContent = gesture?.calibration?.hasData
    ? '已有校准记录，可随时重新校准、导出，或清除后用默认阈值'
    : '';
}

function closeCalibration() {
  calibRun += 1;
  if (gesture?.calibration?.active) gesture.cancelCalibration();
  dom.calibPanel.hidden = true;
}

function startCalibration() {
  if (!uiState.cameraOpen) {
    showToast('摄像头还没就绪，稍等一下再校准', 2600);
    return;
  }
  const step = gesture.startCalibration();
  if (!step) return;

  const run = (calibRun += 1);
  dom.calibStart.disabled = true;
  dom.calibStart.textContent = '校准中…';
  dom.calibExport.hidden = true;
  dom.calibReset.hidden = true;
  dom.calibMeta.textContent = '把手放进画面';
  showToast('校准开始 · 跟着左上角的提示做动作', 2400);
  trackCalibration(run);
}

function trackCalibration(run) {
  const cal = gesture?.calibration;
  if (!cal || run !== calibRun) return;

  if (!cal.active) {
    finishCalibrationUi();
    return;
  }

  const step = cal.currentStep;
  const overall = (cal.stepIndex + cal.progress) / cal.stepCount;
  dom.calibBar.style.width = `${Math.round(overall * 100)}%`;

  if (step) {
    if (cal.preparing) {
      dom.calibStep.textContent = `准备 · ${step.label}`;
      dom.calibHint.textContent = `${step.hint}（马上开始录音）`;
    } else {
      dom.calibStep.textContent = `${step.label} · ${Math.round(cal.progress * 100)}%`;
      dom.calibHint.textContent = step.hint;
    }
  }

  const lastSample = cal.samples[cal.samples.length - 1];
  const stale = !lastSample || performance.now() - lastSample.at > 1200;
  dom.calibMeta.textContent = stale
    ? '没检测到手，请把手放进画面'
    : `已采样 ${cal.samples.length} 帧`;

  requestAnimationFrame(() => trackCalibration(run));
}

function finishCalibrationUi() {
  const result = gesture.finishCalibration();
  const record = result?.record;
  if (!record || !record.stats.frames) {
    dom.calibStart.disabled = false;
    dom.calibStart.textContent = '重新校准';
    dom.calibMeta.textContent = '没有采到数据，请把手放进画面后重试';
    showToast('校准没有采到数据，请再试一次', 3200);
    return;
  }

  dom.calibStep.textContent = '校准完成';
  dom.calibHint.textContent = '新的阈值已生效，可以直接用手势了';
  dom.calibBar.style.width = '100%';
  dom.calibMeta.textContent = `采样 ${record.stats.frames} 帧 · 张开 ${record.stats.openMean} / 握拳 ${record.stats.fistMean} · ${result.saved ? '已保存到本机' : '未能保存'}`;
  dom.calibStart.disabled = false;
  dom.calibStart.textContent = '重新校准';
  dom.calibExport.hidden = false;
  dom.calibReset.hidden = false;
  showToast('校准完成 · 识别阈值已更新', 3200);
}

/**
 * Clearing the calibration is not the same as re-calibrating: it drops the
 * stored record so the shipped defaults apply again. That matters after the
 * defaults are retuned from new recordings — a browser that calibrated earlier
 * would otherwise keep overriding them forever.
 */
function resetCalibration() {
  if (!gesture?.calibration?.hasData) {
    showToast('这台设备还没有校准记录', 2600);
    return;
  }
  gesture.resetCalibration();
  calibRun += 1;
  dom.calibExport.hidden = true;
  dom.calibReset.hidden = true;
  dom.calibStart.disabled = false;
  dom.calibStart.textContent = '开始校准';
  dom.calibBar.style.width = '0%';
  dom.calibStep.textContent = '已恢复默认';
  dom.calibHint.textContent = '校准记录已删除，手势识别用回内置阈值';
  dom.calibMeta.textContent = '想再个性化，点「开始校准」重新采一次';
  showToast('已清除校准 · 恢复默认阈值', 3000);
}

function exportCalibration() {
  const size = gesture?.exportCalibration?.() ?? 0;
  if (!size) {
    showToast('还没有可导出的校准数据', 2600);
    return;
  }
  showToast(`已导出校准数据（${Math.round(size / 1024)} KB）`, 3600);
}

function closeGestures() {
  if (!uiState.cameraOpen && !uiState.cameraRequested) return;
  calibRun += 1;
  if (gesture.calibration?.active) gesture.cancelCalibration();
  dom.calibPanel.hidden = true;
  gesture.disable();
  gallery?.endAim();
  uiState.cameraOpen = false;
  uiState.cameraRequested = false;
  dom.cameraPanel.hidden = true;
  dom.body.classList.remove('gesture-on');
  dom.gestureBtn.setAttribute('aria-pressed', 'false');
  dom.gestureBtn.setAttribute('aria-label', '开启摄像头手势控制');
  dom.heroGesture.textContent = '用手势控制';
  showToast('手势已关闭', 1800);
}

/* -------------------------------- delete ---------------------------------- */

let deleteTargetId = null;

/**
 * The photo the delete button acts on: the open/focused one first, otherwise
 * the selected ball. Nothing selected means there is no "current" photo, so
 * the buttons only render inside the focus bar / picker HUD.
 */
function currentPhoto() {
  if (!gallery?.photos?.length) return null;
  const { focused } = gallery.getState();
  if (focused) return gallery.photos.find((photo) => photo.id === focused) || null;
  if (gallery.selectedId) return gallery.photos.find((photo) => photo.id === gallery.selectedId) || null;
  return null;
}

function openDeleteConfirm() {
  const photo = currentPhoto();
  if (!photo) {
    showToast('先点选一张照片，再点删除', 2400);
    return;
  }
  deleteTargetId = photo.id;
  dom.deleteText.textContent = `「${photo.name}」会从树上移除，只影响当前浏览器里的这一张。`;
  dom.deleteConfirm.hidden = false;
  dom.deleteCancel.focus?.();
}

function closeDeleteConfirm() {
  dom.deleteConfirm.hidden = true;
  deleteTargetId = null;
}

function confirmDelete() {
  const photo = gallery?.photos.find((item) => item.id === deleteTargetId) || null;
  closeDeleteConfirm();
  if (!photo) return;
  const name = photo.name;
  if (!gallery.deletePhoto(photo)) {
    showToast('这张照片已经不在树上了', 2200);
    return;
  }
  syncTouchControls();
  showToast(`已删除「${name}」`, 2600);
}

function handleGesture(event) {
  if (!event) return;
  const scattered = scene.tree.mode === 'scatter';
  const display = gallery.display;

  switch (event.type) {
    case 'rotate':
      // In the photo view the hand does not scroll anything by itself: the
      // pinch-drag is the switcher, so a loose hand cannot flip through photos
      // while walking past the camera.
      if (display !== 'wall') scene.addHandRotation(event.deltaX);
      break;

    case 'scatter':
      if (!scattered) {
        scene.tree.setMode('scatter');
        gallery.syncDisplay();
        showToast('打散 · 小球混进星尘 · 捏合选一张，分开只展开那一张', 3600);
      }
      break;

    case 'gather':
      // One gesture, one step: with a photo open a fist folds it back to the
      // balls; a second fist gathers the whole tree.
      if (display === 'wall') {
        gallery.collapseWall();
        showToast('收拢 · 照片变回小球', 1900);
      } else if (scattered) {
        scene.tree.setMode('tree');
        gallery.syncDisplay();
        showToast('合拢 · 星尘和照片重新回到树上', 2600);
      }
      break;

    case 'grabstart':
      if (!scattered) {
        if (now - uiState.lastPinchHintAt > 4200) {
          uiState.lastPinchHintAt = now;
          showToast('先张开手掌把树打散，再捏合选照片', 3000);
        }
        break;
      }
      gallery.beginAim(event.ndc);
      if (display === 'wall') showToast('捏合 · 左右移动，一次翻一张', 1700);
      break;

    case 'spread':
      // 分开 only blooms the photo of the ball that was picked. It is ignored
      // in the photo view, where the photos are already open.
      if (display === 'drift' && gallery.expandWall()) {
        showToast('分开 · 只展开这一张 · 捏合移动一次翻一张', 2800);
      }
      break;

    case 'grabend':
      gallery.endAim();
      break;

    default:
      break;
  }
  syncTouchControls();
}

/**
 * Keyboard twins of the two particle gestures, so the same flow can be tried
 * without a camera: S scatters/gathers, E blooms the photos or folds them back.
 */
function toggleScatter() {
  if (!scene) return;
  const next = scene.tree.mode === 'scatter' ? 'tree' : 'scatter';
  scene.tree.setMode(next);
  gallery.syncDisplay();
  syncTouchControls();
  showToast(
    next === 'scatter'
      ? isTouchUi()
        ? '打散 · 点球选中，再点一次或点「展开」'
        : '打散 · 按 E 把照片展开'
      : '合拢 · 照片重新挂回树上',
    2000,
  );
}

function toggleWall() {
  if (!gallery) return;
  gallery.syncDisplay();
  if (gallery.display === 'hanging') {
    showToast(isTouchUi() ? '先点「打散」，再展开照片' : '先打散（S），再展开照片', 2000);
    return;
  }
  if (gallery.display === 'wall') {
    gallery.collapseWall();
    syncTouchControls();
    showToast('收拢 · 照片变回小球', 1800);
  } else {
    gallery.expandWall();
    syncTouchControls();
    showToast(
      isTouchUi()
        ? '展开 · 左右滑换一张 · 点「收回」折叠'
        : '展开 · 方向键换一张 · 再按 E 收回',
      2400,
    );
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
  dom.calibOpen.addEventListener('click', openCalibration);
  dom.calibStart.addEventListener('click', startCalibration);
  dom.calibClose.addEventListener('click', closeCalibration);
  dom.calibExport.addEventListener('click', exportCalibration);
  dom.calibReset.addEventListener('click', resetCalibration);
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
    gallery.clearFocus();
  });

  dom.focusDelete.addEventListener('click', openDeleteConfirm);
  dom.pickerDelete.addEventListener('click', openDeleteConfirm);
  dom.deleteCancel.addEventListener('click', closeDeleteConfirm);
  dom.deleteOk.addEventListener('click', confirmDelete);
  dom.deleteConfirm.addEventListener('click', (event) => {
    if (event.target === dom.deleteConfirm) closeDeleteConfirm();
  });

  dom.stage.addEventListener('click', (event) => {
    if (scene.dragMoved > 4) return;
    const id = scene.pickPhoto(event.clientX, event.clientY);
    if (gallery.display === 'wall') {
      if (id) gallery.centerWall(id);
      return;
    }
    if (gallery.display === 'drift') {
      if (!id) return;
      // Phones have no E key: tapping the ball that is already selected opens
      // it, the same way the 展开 button does.
      if (isTouchUi() && gallery.selectedId === id) gallery.expandWall();
      else gallery.setSelected(id, 'click');
      return;
    }
    if (id) gallery.focus(id);
    else gallery.clearFocus();
  });

  // Touch twins of the keyboard controls: 打散/合拢, 展开/收回, and arrows that
  // step through the photo view. Hidden on desktop by CSS.
  dom.touchScatter.addEventListener('click', toggleScatter);
  dom.touchWall.addEventListener('click', toggleWall);
  dom.touchPrev.addEventListener('click', () => gallery?.rotateWall(-1));
  dom.touchNext.addEventListener('click', () => gallery?.rotateWall(1));

  // Swipe left / right in the photo view to step one photo, like the arrow keys.
  let swipeStart = null;
  dom.stage.addEventListener('pointerdown', (event) => {
    if (event.pointerType === 'mouse') return;
    swipeStart = {
      id: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      at: performance.now(),
    };
  });
  const finishSwipe = (event) => {
    if (!swipeStart || swipeStart.id !== event.pointerId) return;
    const { x, y, at } = swipeStart;
    swipeStart = null;
    if (!gallery || gallery.display !== 'wall') return;
    const dx = event.clientX - x;
    const dy = event.clientY - y;
    if (performance.now() - at > 650) return;
    if (Math.abs(dx) < 44 || Math.abs(dx) < Math.abs(dy) * 1.5) return;
    gallery.rotateWall(dx < 0 ? 1 : -1);
  };
  window.addEventListener('pointerup', finishSwipe, { passive: true });
  window.addEventListener(
    'pointercancel',
    () => {
      swipeStart = null;
    },
    { passive: true },
  );

  dom.stage.addEventListener('pointermove', (event) => {
    const now = performance.now();
    if (scene.dragging || now - uiState.lastHoverCheck < 90) return;
    uiState.lastHoverCheck = now;
    const hovering = scene.pointerIsOnPhoto(event.clientX, event.clientY);
    dom.stage.classList.toggle('is-hovering-photo', hovering);
  });

  window.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      if (!dom.deleteConfirm.hidden) closeDeleteConfirm();
      else if (!dom.permHelp.hidden) closePermHelp();
      else if (gallery.display === 'wall') gallery.collapseWall();
      else if (gallery.getState().focused) gallery.clearFocus();
      else if (uiState.cameraOpen) closeGestures();
      return;
    }
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    const key = event.key.toLowerCase();
    if (
      (key === 'delete' || key === 'backspace') &&
      !['INPUT', 'TEXTAREA'].includes(event.target?.tagName) &&
      currentPhoto()
    ) {
      event.preventDefault();
      openDeleteConfirm();
      return;
    }
    if (key === 's') {
      toggleScatter();
      return;
    }
    if (key === 'e') {
      toggleWall();
      return;
    }
    if (gallery.display === 'wall' && (event.key === 'ArrowRight' || event.key === 'ArrowLeft')) {
      event.preventDefault();
      gallery.rotateWall(event.key === 'ArrowRight' ? 1 : -1);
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
      onSelect: (active, index, total, photo) => {
        const wall = gallery.display === 'wall';
        dom.body.classList.toggle('is-wall', wall);
        syncTouchControls();
        if (!active) {
          setPickerHud(false);
          return;
        }
        // The tip is the whole instruction book for the hand: what a pinch does
        // depends on whether a photo is open. Without the camera, the touch
        // buttons / swipe are the instructions that matter.
        const touch = isTouchUi() && !uiState.cameraOpen;
        const tip = wall
          ? touch
            ? gallery.isAiming
              ? '左右滑换一张 · 松手留下这张'
              : '左右滑或点箭头换一张 · 点「收回」折叠'
            : gallery.isAiming
              ? '移动一下翻一张 · 松手留下这张'
              : '捏合移动翻一张 · 握拳收回'
          : touch
            ? gallery.isAiming
              ? '松手或点「展开」· 只打开这一张'
              : '点球选中 · 再点一次或「展开」看这张'
            : gallery.isAiming
              ? '松手或分开 · 只展开这一张'
              : '捏合选择 · 分开展开这一张';
        setPickerHud(true, { index, total, name: photo.name, tip });
      },
      onCountChange: setMemoryCount,
    });
    scene.setGallery(gallery);
    // The scene resized before it had a gallery, so hand the current layout
    // over now: on a phone that is what shrinks the cloud to fit the frame.
    gallery.handleResize(scene.getLayout());
    syncTouchControls();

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

    // Dev-only: `?demoPhotos` fills the gallery from captures/photos so the
    // 20-ball cloud and the photo wall can be checked without touching the
    // user's own files. `import.meta.env.DEV` is replaced by `false` in a
    // production build, so none of this ships.
    if (import.meta.env.DEV && new URLSearchParams(location.search).has('demoPhotos')) {
      const files = [];
      for (let i = 1; i <= 20; i += 1) {
        const name = `memory-${String(i).padStart(2, '0')}.jpg`;
        // A plain dev-server path, not a bundled asset URL: the production
        // build must not carry the test photos.
        const response = await fetch(`/captures/photos/${name}`).catch(() => null);
        if (response?.ok) {
          const blob = await response.blob();
          files.push(new File([blob], name, { type: 'image/jpeg' }));
        }
      }
      if (files.length) await gallery.addFiles(files);
    }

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

    // Dev-only: drive the gesture router and the photo view without a camera,
    // so the pinch-aim → spread → pinch-switch loop can be verified in a
    // browser test. `import.meta.env.DEV` is false in a production build.
    if (import.meta.env.DEV) {
      const wait = (ms) => new Promise((resolve) => window.setTimeout(resolve, ms));

      // `?selftest` walks the whole hand loop without a camera: pick a ball,
      // spread its photo, pinch-drag through the photos, fold it back, gather.
      // The result is written into the page so a browser check can read it.
      const runSelfTest = async () => {
        const dev = window.__NOEL_DEV__;
        const lines = [];
        const expect = (name, ok, detail = '') =>
          lines.push(`${ok ? 'ok  ' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`);

        try {
          await wait(600);
          dev.gesture({ type: 'scatter' });
          await wait(700);
          let state = dev.state();
          expect('scatter opens the cloud', state.mode === 'scatter' && state.display === 'drift', `mode=${state.mode} display=${state.display}`);
          expect('every photo is a ball in the cloud', state.visibleCards === state.total);

          const target = gallery.photos[Math.min(3, gallery.photos.length - 1)];
          const point = dev.ndcOf(target);
          // The aim gain means a ball on screen is reached with *less* hand
          // travel: the test drives the hand at the inverse-mapped point, which
          // is exactly what the user does.
          const rawTarget = unmapAim(point);
          dev.hand(rawTarget.x, rawTarget.y, true);
          dev.gesture({ type: 'grabstart', ndc: rawTarget });
          await wait(140);
          state = dev.state();
          expect('pinching picks the ball under the hand', state.selected === target.id && state.aiming);

          const widest = Math.max(
            ...gallery.photos.map((photo) => Math.abs(unmapAim(dev.ndcOf(photo)).x)),
          );
          expect(
            'every ball is reachable inside half a frame of hand travel',
            widest <= 0.45,
            `widest ball needs x=${widest.toFixed(2)} of the camera frame`,
          );

          const other = gallery.photos[(gallery.photos.indexOf(target) + 2) % gallery.photos.length];
          const otherPoint = unmapAim(dev.ndcOf(other));
          dev.hand(otherPoint.x, otherPoint.y, true);
          await wait(360);
          state = dev.state();
          expect('moving the hand re-aims at another ball', state.selected === other.id, `selected=${state.selected}`);

          dev.gesture({ type: 'grabend' });
          dev.gesture({ type: 'spread' });
          await wait(520);
          state = dev.state();
          expect(
            'spread opens exactly the picked photo',
            state.display === 'wall' && state.index === gallery.photos.indexOf(other),
            `display=${state.display} index=${state.index}`,
          );
          expect('the photo view shows one card', state.visibleCards === 1, `${state.visibleCards} visible`);
          expect('the page switches to photo mode', document.body.classList.contains('is-wall'));

          const base = dev.state().index;
          const total = dev.state().total;
          dev.hand(0.1, 0, true);
          dev.gesture({ type: 'grabstart', ndc: { x: 0.1, y: 0 } });
          dev.hand(0.5, 0, true);
          await wait(440);
          state = dev.state();
          expect(
            'a pinch-drag flips exactly one photo',
            state.index === (base + 1) % total,
            `index=${state.index} base=${base} total=${total}`,
          );

          // However far the hand keeps going in the same pinch, the album must
          // not race away.
          dev.hand(0.95, 0, true);
          await wait(360);
          state = dev.state();
          expect(
            'how far the hand travels no longer matters',
            state.index === (base + 1) % total,
            `index=${state.index}`,
          );

          dev.hand(0.2, 0, true);
          await wait(300);
          state = dev.state();
          expect('the pinch is spent after its one photo', state.index === (base + 1) % total);

          dev.gesture({ type: 'grabend' });
          dev.gesture({ type: 'grabstart', ndc: { x: 0.2, y: 0 } });
          dev.hand(-0.2, 0, true);
          await wait(440);
          state = dev.state();
          expect(
            'a fresh pinch flips one photo the other way',
            state.index === base,
            `index=${state.index} base=${base}`,
          );
          dev.gesture({ type: 'grabend' });

          dev.gesture({ type: 'gather' });
          await wait(420);
          state = dev.state();
          expect('a fist folds the photo back to the balls', state.display === 'drift' && state.mode === 'scatter', `display=${state.display}`);

          dev.gesture({ type: 'gather' });
          await wait(520);
          state = dev.state();
          expect('a second fist gathers the tree', state.mode === 'tree' && state.display === 'hanging', `mode=${state.mode}`);
        } catch (error) {
          lines.push(`FAIL threw — ${error?.message || error}`);
        }

        const passed = lines.every((line) => line.startsWith('ok'));
        const pre = document.createElement('pre');
        pre.id = 'selftest';
        pre.textContent = `${passed ? 'PASS' : 'FAIL'}\n${lines.join('\n')}`;
        pre.style.cssText =
          'position:fixed;left:10px;top:10px;z-index:9999;max-width:92vw;max-height:92vh;overflow:auto;' +
          'background:rgba(0,0,0,.86);color:#fff;font:11px/1.6 monospace;padding:10px;border-radius:8px';
        document.body.append(pre);
        document.body.dataset.selftest = passed ? 'pass' : 'fail';
      };

      window.__NOEL_DEV__ = {
        gesture: handleGesture,
        state: () => ({
          display: gallery.display,
          index: gallery.carouselIndex,
          total: gallery.photos.length,
          selected: gallery.selectedId,
          aiming: gallery.isAiming,
          mode: scene.tree.mode,
          visibleCards: gallery.photos.filter((photo) => photo.targetOpacity > 0.5).length,
        }),
        beginAim: (x, y = 0) => gallery.beginAim({ x, y }),
        aimAt: (x, y = 0) => gallery.updateAim({ x, y }),
        endAim: () => gallery.endAim(),
        expand: () => gallery.expandWall(),
        hand: (x, y = 0, pinching = false) =>
          gallery.setHand({ active: true, ndc: { x, y }, aimNdc: { x, y }, pinching }),
        handOff: () => gallery.setHand({ active: false }),
        ndcOf: (photo) => {
          const point = photo.group.position.clone().project(gallery.camera);
          return { x: point.x, y: point.y };
        },
      };

      // `?selftest` walks the whole hand loop head-lessly: pick a ball, spread
      // its photo, pinch-drag through the photos, fold it back, gather. The
      // result is written into the page so a browser check can read it.
      if (new URLSearchParams(location.search).has('selftest')) {
        runSelfTest();
      }
    }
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
