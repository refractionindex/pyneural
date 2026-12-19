"""Streaming white, pink, and brown noise generators."""

from __future__ import annotations

import numpy as np

# Keep pole**-n inside float64 for the vectorized leaky integrator.
_MAX_LOG_GAIN = 600.0
_PINK_KERNEL = 4096
_BROWN_CORNER_HZ = 18.0


def _safe_block(pole: float, requested: int) -> int:
    decay = abs(float(pole))
    if decay <= 0.0 or decay >= 1.0:
        return requested
    limit = int(_MAX_LOG_GAIN / -np.log(decay))
    return max(1, min(requested, limit))


def leaky_integrate(x: np.ndarray, pole: float, state: float) -> tuple[np.ndarray, float]:
    """Apply y[n] = x[n] + pole * y[n-1] without a Python sample loop."""
    if x.size == 0:
        return x.astype(np.float64, copy=False), float(state)

    out = np.empty(x.size, dtype=np.float64)
    cursor = 0
    while cursor < x.size:
        width = _safe_block(pole, x.size - cursor)
        block = np.asarray(x[cursor : cursor + width], dtype=np.float64)
        idx = np.arange(width, dtype=np.float64)
        decay = np.power(pole, idx)
        # y[i] = sum_k pole**(i-k) x[k] + pole**(i+1) * state
        acc = np.cumsum(block / decay)
        piece = decay * acc + np.power(pole, idx + 1.0) * state
        out[cursor : cursor + width] = piece
        state = float(piece[-1])
        cursor += width
    return out, state


def pink_kernel(length: int = _PINK_KERNEL) -> np.ndarray:
    """Causal FIR whose magnitude falls about 3 dB per octave."""
    freqs = np.fft.rfftfreq(length)
    scale = np.ones_like(freqs)
    scale[1:] = 1.0 / np.sqrt(freqs[1:])
    scale[0] = 0.0
    impulse = np.fft.irfft(scale, n=length)
    # irfft of a zero-phase response wraps the anti-causal half to the end.
    causal = impulse[: length // 2].copy()
    causal *= np.hanning(causal.size * 2)[: causal.size]
    return causal


def _fft_convolve(chunk: np.ndarray, kernel: np.ndarray) -> np.ndarray:
    size = chunk.size + kernel.size - 1
    nfft = 1 << (size - 1).bit_length()
    spectrum = np.fft.rfft(chunk, nfft) * np.fft.rfft(kernel, nfft)
    return np.fft.irfft(spectrum, nfft)[:size]


class _OverlapAdd:
    def __init__(self, kernel: np.ndarray) -> None:
        self.kernel = np.asarray(kernel, dtype=np.float64)
        self.tail = np.zeros(max(0, self.kernel.size - 1), dtype=np.float64)

    def process(self, chunk: np.ndarray) -> np.ndarray:
        if chunk.size == 0:
            return chunk.astype(np.float64, copy=False)
        convolved = _fft_convolve(np.asarray(chunk, dtype=np.float64), self.kernel)
        convolved[: self.tail.size] += self.tail
        out = convolved[: chunk.size]
        self.tail = convolved[chunk.size :]
        return out


class NoiseStream:
    """Deterministic noise source that yields one chunk at a time."""

    def __init__(self, kind: str, rng: np.random.Generator, sample_rate: int) -> None:
        if kind not in ("white", "pink", "brown"):
            raise ValueError(f"unknown noise type: {kind}")
        self.kind = kind
        self.rng = rng
        self.sample_rate = int(sample_rate)
        self._brown_state = 0.0
        self._brown_pole = float(np.exp(-2.0 * np.pi * _BROWN_CORNER_HZ / self.sample_rate))
        self._pink = _OverlapAdd(pink_kernel()) if kind == "pink" else None

    def read(self, n: int) -> np.ndarray:
        white = self.rng.standard_normal(n)
        if self.kind == "white":
            return white
        if self.kind == "brown":
            brown, self._brown_state = leaky_integrate(white, self._brown_pole, self._brown_state)
            return brown
        assert self._pink is not None
        return self._pink.process(white)


def measure_peak(stream: NoiseStream, total: int, chunk: int) -> float:
    peak = 0.0
    remaining = total
    while remaining > 0:
        n = min(chunk, remaining)
        peak = max(peak, float(np.max(np.abs(stream.read(n)))))
        remaining -= n
    return peak
