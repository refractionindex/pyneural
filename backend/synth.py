"""Binaural and noise synthesis, mix, and WAV writing."""

from __future__ import annotations

import hashlib
import wave
from pathlib import Path
from typing import Any

import numpy as np

from backend.noise import generate_noise
from backend.session import canonical_json, interpolate_curve, validate_session

FADE_SECONDS = 0.05


def session_digest(session: dict[str, Any]) -> str:
    payload = canonical_json(validate_session(session)).encode("utf-8")
    return hashlib.sha256(payload).hexdigest()[:20]


def _rng_for_session(session: dict[str, Any]) -> np.random.Generator:
    digest = hashlib.sha256(canonical_json(session).encode("utf-8")).digest()
    seed = int.from_bytes(digest[:8], "little")
    return np.random.default_rng(seed)


def _binaural_layer(
    layer: dict[str, Any],
    times: np.ndarray,
    sample_rate: int,
) -> tuple[np.ndarray, np.ndarray]:
    carrier = interpolate_curve(layer["carrier"], times)
    beat = interpolate_curve(layer["beat"], times)
    volume = interpolate_curve(layer["volume"], times)
    left_freq = carrier
    right_freq = carrier + beat
    # Accumulate phase so ramps stay continuous and click-free.
    phase_l = 2.0 * np.pi * np.cumsum(left_freq) / sample_rate
    phase_r = 2.0 * np.pi * np.cumsum(right_freq) / sample_rate
    return np.sin(phase_l) * volume, np.sin(phase_r) * volume


def _noise_layer(
    layer: dict[str, Any],
    times: np.ndarray,
    rng: np.random.Generator,
) -> np.ndarray:
    volume = interpolate_curve(layer["volume"], times)
    noise = generate_noise(layer["noise_type"], times.size, rng)
    return noise * volume


def _apply_fades(left: np.ndarray, right: np.ndarray, sample_rate: int) -> None:
    fade_n = min(int(FADE_SECONDS * sample_rate), left.size // 2)
    if fade_n <= 1:
        return
    fade = np.linspace(0.0, 1.0, fade_n)
    left[:fade_n] *= fade
    right[:fade_n] *= fade
    left[-fade_n:] *= fade[::-1]
    right[-fade_n:] *= fade[::-1]


def synthesize(session: dict[str, Any]) -> tuple[np.ndarray, int]:
    """Return interleaved int16 stereo samples and the sample rate."""
    session = validate_session(session)
    sample_rate = int(session["sample_rate"])
    duration = float(session["duration"])
    n = max(1, int(round(duration * sample_rate)))
    times = np.arange(n, dtype=np.float64) / sample_rate
    left = np.zeros(n, dtype=np.float64)
    right = np.zeros(n, dtype=np.float64)
    rng = _rng_for_session(session)

    for layer in session["layers"]:
        if layer.get("muted"):
            continue
        if layer["type"] == "binaural":
            l_sig, r_sig = _binaural_layer(layer, times, sample_rate)
            left += l_sig
            right += r_sig
        else:
            bed = _noise_layer(layer, times, rng)
            left += bed
            right += bed

    master = interpolate_curve(session["master_volume"], times)
    left *= master
    right *= master
    _apply_fades(left, right, sample_rate)

    peak = max(float(np.max(np.abs(left))), float(np.max(np.abs(right))), 1e-12)
    if peak > 1.0:
        left /= peak
        right /= peak

    stereo = np.empty((n, 2), dtype=np.int16)
    stereo[:, 0] = np.clip(left * 32767.0, -32768, 32767).astype(np.int16)
    stereo[:, 1] = np.clip(right * 32767.0, -32768, 32767).astype(np.int16)
    return stereo, sample_rate


def write_wav(path: Path, stereo: np.ndarray, sample_rate: int) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(".wav.tmp")
    with wave.open(str(tmp), "wb") as wav:
        wav.setnchannels(2)
        wav.setsampwidth(2)
        wav.setframerate(sample_rate)
        wav.writeframes(stereo.tobytes())
    tmp.replace(path)


def render_wav(session: dict[str, Any], path: Path) -> dict[str, Any]:
    session = validate_session(session)
    stereo, sample_rate = synthesize(session)
    write_wav(path, stereo, sample_rate)
    return {
        "path": str(path),
        "sample_rate": sample_rate,
        "frames": int(stereo.shape[0]),
        "duration": session["duration"],
        "hash": session_digest(session),
    }
