"""Generate the original, royalty-free 'Time Machine' ambient loop.

This is a deliberately simple music-box / pad sketch: no sampled material and
no third-party recording. The result is written as a 16-bit stereo WAV; encode
it to MP3 with ffmpeg (see README).
"""

from __future__ import annotations

import math
import sys
import wave
from pathlib import Path

import numpy as np

if hasattr(sys.stdout, 'reconfigure'):
    sys.stdout.reconfigure(encoding='utf-8')

SR = 44_100
DURATION = 96.0
N = int(SR * DURATION)
TAU = math.tau


def adsr(length: int, attack: float, release: float) -> np.ndarray:
    t = np.arange(length) / SR
    env = np.minimum(1.0, t / max(attack, 1e-5))
    env *= np.minimum(1.0, (length / SR - t) / max(release, 1e-5))
    return np.clip(env, 0.0, 1.0)


def pan_gains(pan: float) -> tuple[float, float]:
    angle = (pan + 1.0) * math.pi / 4.0
    return math.cos(angle), math.sin(angle)


def add(mix: np.ndarray, start: int, signal_l: np.ndarray, signal_r: np.ndarray) -> None:
    end = min(N, start + len(signal_l))
    if end <= start:
        return
    mix[start:end, 0] += signal_l[: end - start]
    mix[start:end, 1] += signal_r[: end - start]


def make_pad(mix: np.ndarray, rng: np.random.Generator) -> None:
    progression = [
        # A minor 9
        [110.00, 164.81, 220.00, 261.63, 329.63, 493.88],
        # F major 7
        [87.31, 174.61, 220.00, 261.63, 329.63, 392.00],
        # C major 7
        [130.81, 196.00, 261.63, 329.63, 392.00, 493.88],
        # G6
        [98.00, 196.00, 246.94, 293.66, 329.63, 392.00],
    ]
    bar_length = 8.0
    bar_samples = int(bar_length * SR)

    for bar in range(12):
        chord = progression[bar % len(progression)]
        start = int(bar * bar_length * SR)
        t = np.arange(bar_samples) / SR
        env = adsr(bar_samples, attack=2.8, release=2.2)
        shimmer = 0.72 + 0.28 * np.sin(TAU * 0.08 * t + bar * 0.7)

        pad_l = np.zeros(bar_samples)
        pad_r = np.zeros(bar_samples)
        for voice, freq in enumerate(chord):
            detune_l = freq * (1.0 + (voice - 2) * 0.0007)
            detune_r = freq * (1.0 - (voice - 2) * 0.0007)
            vibrato = 1.0 + 0.0012 * np.sin(TAU * 0.11 * t + voice * 1.3)

            tone_l = (
                np.sin(TAU * detune_l * vibrato * t + voice * 0.2)
                + 0.16 * np.sin(TAU * detune_l * 2 * t + voice)
                + 0.06 * np.sin(TAU * detune_l * 3 * t + voice * 0.6)
            )
            tone_r = (
                np.sin(TAU * detune_r * vibrato * t + voice * 0.29 + 0.4)
                + 0.14 * np.sin(TAU * detune_r * 2 * t + voice + 0.2)
                + 0.05 * np.sin(TAU * detune_r * 3 * t + voice * 0.7)
            )
            gain = 0.032 / (1.0 + voice * 0.2)
            pad_l += tone_l * gain
            pad_r += tone_r * gain

        pad_l *= env * shimmer
        pad_r *= env * shimmer
        add(mix, start, pad_l, pad_r)

        # A soft root note anchors each chord without masking the bells.
        root = chord[0] * 0.5
        bass_t = np.arange(bar_samples) / SR
        bass_env = adsr(bar_samples, attack=0.6, release=2.8)
        bass = np.sin(TAU * root * bass_t) * 0.055 * bass_env
        add(mix, start, bass, bass)


def make_music_box(mix: np.ndarray, rng: np.random.Generator) -> None:
    notes = [440.00, 523.25, 659.25, 783.99, 987.77, 1046.50]
    pattern = [0, 2, 4, 3, 1, 4, 2, 5, 3, 1, 2, 4, 0, 3, 5, 2]

    for step in range(48):
        start = int((step * 2.0 + (step % 3) * 0.07) * SR)
        if rng.random() < 0.18:
            continue

        freq = notes[pattern[step % len(pattern)]] * (2.0 if step % 9 == 5 else 1.0)
        length = int(3.4 * SR)
        t = np.arange(length) / SR
        env = (1.0 - np.exp(-t / 0.008)) * np.exp(-t / (0.95 if step % 4 else 1.35))
        bell = (
            np.sin(TAU * freq * t)
            + 0.32 * np.sin(TAU * freq * 2.01 * t)
            + 0.14 * np.sin(TAU * freq * 3.97 * t + 0.3)
            + 0.06 * np.sin(TAU * freq * 6.02 * t + 0.8)
        )
        bell *= env * 0.042

        pan = math.sin(step * 0.73) * 0.62
        left, right = pan_gains(pan)
        add(mix, start, bell * left, bell * right)

        # A quieter echo hand keeps the motif feeling like a worn music box.
        echo_start = start + int(0.42 * SR)
        add(mix, echo_start, bell * left * 0.18, bell * right * 0.18)


def make_texture(mix: np.ndarray, rng: np.random.Generator) -> None:
    noise = rng.normal(0.0, 0.012, N)
    kernel = np.ones(21) / 21.0
    noise = np.convolve(noise, kernel, mode="same")

    # Low, slow wind.
    t = np.arange(N) / SR
    wind = noise * (0.55 + 0.45 * np.sin(TAU * 0.018 * t + 0.6))
    mix[:, 0] += wind * 0.22
    mix[:, 1] += np.roll(wind, 1234) * 0.22

    # Sparse vinyl crackle.
    click_count = 220
    positions = rng.integers(0, N - 300, click_count)
    for position in positions:
        click = rng.normal(0.0, 0.05)
        decay = np.exp(-np.arange(180) / 20.0)
        grain = click * decay
        mix[position : position + 180, 0] += grain
        mix[position + 11 : position + 191, 1] += grain * 0.8


def reverb(mix: np.ndarray, rng: np.random.Generator) -> np.ndarray:
    ir_length = int(2.6 * SR)
    t = np.arange(ir_length) / SR
    impulse = rng.normal(0.0, 1.0, ir_length) * np.exp(-t / 0.72)
    impulse[0] = 1.2
    impulse /= np.sqrt(np.sum(impulse**2))

    size = 1 << (N + ir_length - 2).bit_length()
    ir_fft = np.fft.rfft(impulse, size)
    out = np.empty_like(mix)
    for channel in range(2):
        dry = mix[:, channel]
        wet = np.fft.irfft(np.fft.rfft(dry, size) * ir_fft, size)[:N]
        out[:, channel] = dry * 0.83 + wet * 0.26
    return out


def main() -> None:
    rng = np.random.default_rng(20261225)
    mix = np.zeros((N, 2), dtype=np.float64)

    make_pad(mix, rng)
    make_music_box(mix, rng)
    make_texture(mix, rng)
    mix = reverb(mix, rng)

    # Gentle stereo width and a transparent high-shelf lift.
    mid = (mix[:, 0] + mix[:, 1]) * 0.5
    side = (mix[:, 0] - mix[:, 1]) * 0.5 * 1.18
    mix[:, 0] = mid + side
    mix[:, 1] = mid - side

    fade = int(1.8 * SR)
    mix[:fade] *= np.linspace(0.0, 1.0, fade)[:, None] ** 0.7
    mix[-fade:] *= np.linspace(1.0, 0.0, fade)[:, None] ** 0.7

    peak = np.max(np.abs(mix))
    mix *= 0.89 / max(peak, 1e-9)

    pcm = np.clip(mix * 32767.0, -32768, 32767).astype(np.int16)
    output = Path(__file__).resolve().parent.parent / "public" / "audio" / "time-machine.wav"
    output.parent.mkdir(parents=True, exist_ok=True)

    with wave.open(str(output), "wb") as handle:
        handle.setnchannels(2)
        handle.setsampwidth(2)
        handle.setframerate(SR)
        handle.writeframes(pcm.tobytes())

    print(f"Wrote {output} ({output.stat().st_size / 1024 / 1024:.1f} MB)")


if __name__ == "__main__":
    main()
