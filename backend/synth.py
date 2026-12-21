"""Binaural and noise synthesis, mix, and WAV writing."""

from __future__ import annotations

import hashlib
import wave
from pathlib import Path
from typing import Any

import numpy as np

from backend.noise import NoiseStream, measure_peak
from backend.session import canonical_json, interpolate_curve, validate_session

FADE_SECONDS = 0.05
# About 1.5 seconds at 44.1 kHz. Keeps render memory flat as duration grows.
CHUNK_SAMPLES = 65536


def session_digest(session: dict[str, Any]) -> str:
    payload = canonical_json(validate_session(session)).encode("utf-8")
    return hashlib.sha256(payload).hexdigest()[:20]


def _layer_rng(session: dict[str, Any], index: int) -> np.random.Generator:
    material = canonical_json(session).encode("utf-8") + index.to_bytes(4, "little")
    digest = hashlib.sha256(material).digest()
    seed = int.from_bytes(digest[:8], "little")
    return np.random.default_rng(seed)


def _frame_count(session: dict[str, Any]) -> int:
    sample_rate = int(session["sample_rate"])
    duration = float(session["duration"])
    return max(1, int(round(duration * sample_rate)))


def _fade_gains(start: int, count: int, total: int, fade_n: int) -> np.ndarray | None:
    if fade_n <= 1:
        return None
    index = start + np.arange(count)
    gains = np.ones(count, dtype=np.float64)
    fade_in = index < fade_n
    if np.any(fade_in):
        gains[fade_in] = index[fade_in] / (fade_n - 1)
    fade_out_start = total - fade_n
    fade_out = index >= fade_out_start
    if np.any(fade_out):
        gains[fade_out] *= (total - 1 - index[fade_out]) / (fade_n - 1)
    return gains


class _RenderState:
    def __init__(self, session: dict[str, Any], noise_peaks: list[float]) -> None:
        self.session = session
        self.sample_rate = int(session["sample_rate"])
        self.total = _frame_count(session)
        self.fade_n = min(int(FADE_SECONDS * self.sample_rate), self.total // 2)
        self.phases = [
            [0.0, 0.0] if layer["type"] == "binaural" else None
            for layer in session["layers"]
        ]
        self.noise: list[NoiseStream | None] = []
        self.noise_scale: list[float] = []
        for index, layer in enumerate(session["layers"]):
            if layer["type"] != "noise" or layer.get("muted"):
                self.noise.append(None)
                self.noise_scale.append(1.0)
                continue
            peak = noise_peaks[index]
            self.noise.append(NoiseStream(layer["noise_type"], _layer_rng(session, index), self.sample_rate))
            self.noise_scale.append(1.0 if peak < 1e-12 else 1.0 / peak)

    def chunk(self, start: int, count: int) -> tuple[np.ndarray, np.ndarray]:
        times = (start + np.arange(count, dtype=np.float64)) / self.sample_rate
        left = np.zeros(count, dtype=np.float64)
        right = np.zeros(count, dtype=np.float64)
        two_pi_over_sr = 2.0 * np.pi / self.sample_rate

        for index, layer in enumerate(self.session["layers"]):
            if layer.get("muted"):
                continue
            if layer["type"] == "binaural":
                carrier = interpolate_curve(layer["carrier"], times)
                beat = interpolate_curve(layer["beat"], times)
                volume = interpolate_curve(layer["volume"], times)
                phase = self.phases[index]
                assert phase is not None
                phase_l = phase[0] + two_pi_over_sr * np.cumsum(carrier)
                phase_r = phase[1] + two_pi_over_sr * np.cumsum(carrier + beat)
                phase[0] = float(np.mod(phase_l[-1], 2.0 * np.pi))
                phase[1] = float(np.mod(phase_r[-1], 2.0 * np.pi))
                left += np.sin(phase_l) * volume
                right += np.sin(phase_r) * volume
            else:
                stream = self.noise[index]
                assert stream is not None
                volume = interpolate_curve(layer["volume"], times)
                bed = stream.read(count) * self.noise_scale[index] * volume
                left += bed
                right += bed

        master = interpolate_curve(self.session["master_volume"], times)
        left *= master
        right *= master
        gains = _fade_gains(start, count, self.total, self.fade_n)
        if gains is not None:
            left *= gains
            right *= gains
        return left, right


def _noise_peaks(session: dict[str, Any], chunk: int) -> list[float]:
    total = _frame_count(session)
    sample_rate = int(session["sample_rate"])
    peaks = [0.0] * len(session["layers"])
    for index, layer in enumerate(session["layers"]):
        if layer["type"] != "noise" or layer.get("muted"):
            continue
        stream = NoiseStream(layer["noise_type"], _layer_rng(session, index), sample_rate)
        peaks[index] = measure_peak(stream, total, chunk)
    return peaks


def _iter_chunks(total: int, chunk: int):
    start = 0
    while start < total:
        count = min(chunk, total - start)
        yield start, count
        start += count


def _to_int16(left: np.ndarray, right: np.ndarray, scale: float) -> np.ndarray:
    stereo = np.empty((left.size, 2), dtype=np.int16)
    stereo[:, 0] = np.clip(left * scale * 32767.0, -32768, 32767).astype(np.int16)
    stereo[:, 1] = np.clip(right * scale * 32767.0, -32768, 32767).astype(np.int16)
    return stereo


def _mix_pass(
    session: dict[str, Any],
    noise_peaks: list[float],
    chunk: int,
    scale: float | None,
    wav: wave.Wave_write | None,
) -> float:
    state = _RenderState(session, noise_peaks)
    peak = 0.0
    for start, count in _iter_chunks(state.total, chunk):
        left, right = state.chunk(start, count)
        peak = max(peak, float(np.max(np.abs(left))), float(np.max(np.abs(right))))
        if wav is not None and scale is not None:
            wav.writeframes(_to_int16(left, right, scale).tobytes())
    return peak


def write_wav_header(wav: wave.Wave_write, sample_rate: int) -> None:
    wav.setnchannels(2)
    wav.setsampwidth(2)
    wav.setframerate(sample_rate)


def wav_info(path: Path) -> tuple[int, int]:
    """Return (sample_rate, frame_count) for a stereo 16-bit WAV."""
    with wave.open(str(path), "rb") as wav:
        if wav.getnchannels() != 2 or wav.getsampwidth() != 2:
            raise ValueError(f"{path.name} must be a stereo 16-bit WAV")
        return wav.getframerate(), wav.getnframes()


def _dst_frame_count(n_src: int, src_rate: int, dst_rate: int) -> int:
    if n_src <= 0:
        return 0
    if src_rate == dst_rate:
        return n_src
    return max(1, int(round(n_src * dst_rate / src_rate)))


def iter_wav_frames(path: Path, dst_rate: int, chunk_samples: int = CHUNK_SAMPLES):
    """Yield stereo int16 frames, resampling to dst_rate when needed."""
    chunk = max(1, int(chunk_samples))
    with wave.open(str(path), "rb") as wav:
        if wav.getnchannels() != 2 or wav.getsampwidth() != 2:
            raise ValueError(f"{path.name} must be a stereo 16-bit WAV")
        src_rate = wav.getframerate()
        n_src = wav.getnframes()
        if src_rate == dst_rate:
            while True:
                raw = wav.readframes(chunk)
                if not raw:
                    break
                yield np.frombuffer(raw, dtype="<i2").reshape(-1, 2).copy()
            return

        n_dst = _dst_frame_count(n_src, src_rate, dst_rate)
        if n_dst == 0 or n_src == 0:
            return

        buf = np.zeros((0, 2), dtype=np.int16)
        buf_start = 0
        src_eof = False

        def ensure_until(src_index: int) -> None:
            nonlocal buf, src_eof
            need_end = min(n_src - 1, max(0, src_index))
            while not src_eof and (buf.shape[0] == 0 or buf_start + buf.shape[0] - 1 < need_end):
                raw = wav.readframes(chunk)
                if not raw:
                    src_eof = True
                    break
                block = np.frombuffer(raw, dtype="<i2").reshape(-1, 2)
                buf = block.copy() if buf.shape[0] == 0 else np.concatenate([buf, block], axis=0)

        for out_start in range(0, n_dst, chunk):
            count = min(chunk, n_dst - out_start)
            if n_dst == 1 or n_src == 1:
                positions = np.zeros(count, dtype=np.float64)
            else:
                positions = (out_start + np.arange(count, dtype=np.float64)) * (n_src - 1) / (n_dst - 1)
            i0 = np.floor(positions).astype(np.int64)
            i1 = np.minimum(i0 + 1, n_src - 1)
            ensure_until(int(i1[-1]))
            drop = int(i0[0]) - buf_start
            if drop > 0:
                buf = buf[drop:]
                buf_start += drop
            if buf.shape[0] == 0:
                break
            local0 = np.clip(i0 - buf_start, 0, buf.shape[0] - 1)
            local1 = np.clip(i1 - buf_start, 0, buf.shape[0] - 1)
            frac = (positions - i0).reshape(-1, 1)
            mixed = buf[local0].astype(np.float64) * (1.0 - frac) + buf[local1].astype(np.float64) * frac
            yield np.clip(np.rint(mixed), -32768, 32767).astype(np.int16)


def concatenate_wavs(paths: list[Path], dest: Path, chunk_samples: int = CHUNK_SAMPLES) -> dict[str, Any]:
    """Concatenate stereo WAVs into dest, resampling later tracks to the first sample rate."""
    chunk = max(1, int(chunk_samples))
    dest.parent.mkdir(parents=True, exist_ok=True)
    if not paths:
        sample_rate = 44100
        frames = 0
        tmp = dest.with_suffix(".wav.tmp")
        with wave.open(str(tmp), "wb") as wav:
            write_wav_header(wav, sample_rate)
        tmp.replace(dest)
        return {"path": str(dest), "sample_rate": sample_rate, "frames": frames}

    sample_rate, _ = wav_info(paths[0])
    frames = 0
    tmp = dest.with_suffix(".wav.tmp")
    with wave.open(str(tmp), "wb") as wav:
        write_wav_header(wav, sample_rate)
        for path in paths:
            for block in iter_wav_frames(path, sample_rate, chunk):
                wav.writeframes(block.tobytes())
                frames += int(block.shape[0])
    tmp.replace(dest)
    return {"path": str(dest), "sample_rate": sample_rate, "frames": frames}


def render_wav(session: dict[str, Any], path: Path, chunk_samples: int = CHUNK_SAMPLES) -> dict[str, Any]:
    """Synthesize a session in chunks and write a stereo WAV."""
    session = validate_session(session)
    sample_rate = int(session["sample_rate"])
    total = _frame_count(session)
    chunk = max(1, int(chunk_samples))
    noise_peaks = _noise_peaks(session, chunk)

    # Measure the mix peak without keeping the session in memory, then write.
    # A scale below 1 is applied only when the mix exceeds full scale.
    peak = _mix_pass(session, noise_peaks, chunk, scale=None, wav=None)
    scale = (1.0 / peak) if peak > 1.0 else 1.0

    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(".wav.tmp")
    with wave.open(str(tmp), "wb") as wav:
        write_wav_header(wav, sample_rate)
        _mix_pass(session, noise_peaks, chunk, scale=scale, wav=wav)
    tmp.replace(path)
    return {
        "path": str(path),
        "sample_rate": sample_rate,
        "frames": total,
        "duration": session["duration"],
        "hash": session_digest(session),
    }
