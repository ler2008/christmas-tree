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
 */
export class AudioManager extends EventTarget {
  constructor() {
    super();
    this.audio = new Audio();
    this.audio.loop = true;
    this.audio.preload = 'auto';
    this.audio.volume = 0.62;
    this.trackTitle = CONFIG.audio.title;
    this.trackArtist = CONFIG.audio.artist;
    this.defaultSource = asset(CONFIG.audio.defaultTrack);
    this.objectUrl = null;
    this.defaultBlobUrl = null;
    this.prefetchPromise = null;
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
   * Media elements sometimes abort their initial range request in Chromium,
   * which shows up as a noisy failed request. Fetching the default track once
   * as a blob keeps the network log clean and makes looping/seeking reliable.
   */
  async prefetch() {
    if (this.defaultBlobUrl || this.objectUrl) return true;
    if (this.prefetchPromise) return this.prefetchPromise;

    this.prefetchPromise = (async () => {
      try {
        const response = await fetch(this.defaultSource, { cache: 'force-cache' });
        if (!response.ok) throw new Error(`Audio request failed with ${response.status}`);
        const blob = await response.blob();
        this.defaultBlobUrl = URL.createObjectURL(blob);
        // Assigning `src` already starts a load; calling load() right after
        // aborts that first request and leaves an ERR_ABORTED blob in the
        // network log for no benefit.
        this.audio.src = this.defaultBlobUrl;
        return true;
      } catch (error) {
        this.dispatchEvent(
          new CustomEvent('failure', {
            detail: {
              message: `默认音乐未找到，请检查 public/${CONFIG.audio.defaultTrack} 或上传本地音乐。`,
              error,
            },
          }),
        );
        return false;
      }
    })();

    return this.prefetchPromise;
  }

  async play() {
    const ready = await this.prefetch();
    if (!ready) return false;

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
    if (this.defaultBlobUrl) URL.revokeObjectURL(this.defaultBlobUrl);
    this.objectUrl = null;
    this.defaultBlobUrl = null;
  }
}
