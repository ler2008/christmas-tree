import { CONFIG, asset } from '../config.js';

function prettyName(filename) {
  return filename
    .replace(/\.[^.]+$/, '')
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function formatTime(seconds) {
  if (!Number.isFinite(seconds) || seconds < 0) return '00:00';
  const total = Math.floor(seconds);
  const minutes = Math.floor(total / 60);
  const rest = total % 60;
  return `${String(minutes).padStart(2, '0')}:${String(rest).padStart(2, '0')}`;
}

/**
 * Thin wrapper around a single looping <audio> element.
 *
 * The track is intentionally played through an HTMLAudioElement so that local
 * uploads, seeking and volume all remain native and reliable. The first play
 * still needs a user gesture, which is enforced by the browser.
 *
 * Mobile browsers (iOS Safari in particular) only allow play() while the
 * gesture that triggered it is still active. Awaiting a fetch/blob round-trip
 * before calling play() silently loses that permission and the button appears
 * dead. So the default src is assigned up front and play() is called
 * synchronously inside the click — the browser streams the MP3 with range
 * requests instead of waiting for the whole file to download first.
 */
export class AudioManager extends EventTarget {
  constructor() {
    super();
    this.audio = new Audio();
    this.audio.loop = true;
    // Phones use the network for this 6 MB file: only fetch metadata until the
    // user actually asks for playback, then let play() drive the load.
    this.audio.preload = window.matchMedia?.('(pointer: coarse)').matches ? 'metadata' : 'auto';
    this.audio.volume = 0.62;
    this.trackTitle = CONFIG.audio.title;
    this.trackArtist = CONFIG.audio.artist;
    this.defaultSource = asset(CONFIG.audio.defaultTrack);
    this.audio.src = this.defaultSource;
    this.objectUrl = null;
    this.isDefault = true;

    this.audio.addEventListener('play', () => {
      this.dispatchEvent(new CustomEvent('statechange', { detail: this.getState() }));
    });
    this.audio.addEventListener('pause', () => {
      this.dispatchEvent(new CustomEvent('statechange', { detail: this.getState() }));
    });
    this.audio.addEventListener('loadedmetadata', () => {
      this.dispatchEvent(new CustomEvent('statechange', { detail: this.getState() }));
    });
    this.audio.addEventListener('timeupdate', () => {
      this.dispatchEvent(new CustomEvent('progress', { detail: this.getState() }));
    });
    this.audio.addEventListener('error', () => {
      this.dispatchEvent(
        new CustomEvent('failure', {
          detail: {
            message: this.isDefault
              ? `默认音乐未找到，请检查 public/${CONFIG.audio.defaultTrack} 或上传本地音乐。`
              : '这段音频无法播放，请换一个 MP3 / WAV 文件。',
            code: this.audio.error?.code || 0,
          },
        }),
      );
    });
  }

  getState() {
    return {
      playing: !this.audio.paused && !this.audio.ended,
      currentTime: this.audio.currentTime || 0,
      duration: Number.isFinite(this.audio.duration) ? this.audio.duration : 0,
      volume: this.audio.volume,
      title: this.trackTitle,
      artist: this.trackArtist,
      isDefault: this.isDefault,
    };
  }

  /**
   * Kept as a cheap warm-up hook for the start-up path: the element already
   * has its src, so all that is left is nudging the browser to buffer a little
   * before the first click. It must never gate play(): see the class comment.
   */
  prefetch() {
    if (this.isDefault && this.audio.readyState === 0) this.audio.load();
    return Promise.resolve(true);
  }

  async play() {
    // No await before play(): the browser checks the user gesture synchronously.
    try {
      await this.audio.play();
      return true;
    } catch (error) {
      this.dispatchEvent(
        new CustomEvent('blocked', {
          detail: {
            message: '音乐需要一次点击后才能播放。',
            error,
          },
        }),
      );
      return false;
    }
  }

  pause() {
    this.audio.pause();
  }

  async toggle() {
    if (this.audio.paused) return this.play();
    this.pause();
    return false;
  }

  async loadFile(file) {
    if (!file || !file.type.startsWith('audio/')) {
      return { ok: false, message: '请选择音频文件' };
    }

    if (this.objectUrl) URL.revokeObjectURL(this.objectUrl);
    this.objectUrl = URL.createObjectURL(file);
    this.trackTitle = prettyName(file.name) || 'Local track';
    this.trackArtist = '本地音乐 · 仅此设备';
    this.isDefault = false;
    this.audio.src = this.objectUrl;
    this.audio.load();
    this.dispatchEvent(new CustomEvent('statechange', { detail: this.getState() }));

    const played = await this.play();
    return {
      ok: true,
      played,
      message: played ? `正在播放「${this.trackTitle}」` : `已载入「${this.trackTitle}」`,
    };
  }

  seekRatio(ratio) {
    const duration = this.audio.duration;
    if (!Number.isFinite(duration) || duration <= 0) return;
    this.audio.currentTime = Math.max(0, Math.min(duration, ratio * duration));
  }

  setVolume(value) {
    this.audio.volume = Math.max(0, Math.min(1, value));
    this.dispatchEvent(new CustomEvent('statechange', { detail: this.getState() }));
  }

  getProgress() {
    const duration = this.audio.duration;
    if (!Number.isFinite(duration) || duration <= 0) return 0;
    return this.audio.currentTime / duration;
  }

  destroy() {
    this.audio.pause();
    this.audio.removeAttribute('src');
    this.audio.load();
    if (this.objectUrl) URL.revokeObjectURL(this.objectUrl);
    this.objectUrl = null;
  }
}
