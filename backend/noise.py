"""White, pink, and brown noise generators."""

from __future__ import annotations

import numpy as np


def _normalize(signal: np.ndarray) -> np.ndarray:
    peak = float(np.max(np.abs(signal))) if signal.size else 0.0
    if peak < 1e-12:
        return signal
    return signal / peak


def white_noise(n: int, rng: np.random.Generator) -> np.ndarray:
    return _normalize(rng.standard_normal(n))


def brown_noise(n: int, rng: np.random.Generator) -> np.ndarray:
    walk = np.cumsum(rng.standard_normal(n))
    # Remove linear drift so the bed stays centered.
    walk = walk - np.linspace(walk[0], walk[-1], n)
    return _normalize(walk)


def pink_noise(n: int, rng: np.random.Generator) -> np.ndarray:
    white = rng.standard_normal(n)
    spectrum = np.fft.rfft(white)
    freqs = np.fft.rfftfreq(n)
    scale = np.ones_like(freqs)
    scale[1:] = 1.0 / np.sqrt(freqs[1:])
    spectrum *= scale
    spectrum[0] = 0.0
    pink = np.fft.irfft(spectrum, n=n)
    return _normalize(pink)


def generate_noise(kind: str, n: int, rng: np.random.Generator) -> np.ndarray:
    if kind == "white":
        return white_noise(n, rng)
    if kind == "brown":
        return brown_noise(n, rng)
    if kind == "pink":
        return pink_noise(n, rng)
    raise ValueError(f"unknown noise type: {kind}")
