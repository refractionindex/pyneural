"""Session schema, clamping, and curve interpolation."""

from __future__ import annotations

import copy
import json
import re
from typing import Any

import numpy as np

SAMPLE_RATES = (8000, 22050, 44100, 48000)
NOISE_TYPES = ("white", "pink", "brown")
NAME_RE = re.compile(r"^[A-Za-z0-9._-]{1,64}$")

DURATION_MIN = 1.0
DURATION_MAX = 7200.0
CARRIER_MIN = 40.0
CARRIER_MAX = 1000.0
BEAT_MIN = 0.1
BEAT_MAX = 50.0
VOLUME_MIN = 0.0
VOLUME_MAX = 1.0

DEFAULT_DURATION = 600.0
DEFAULT_SAMPLE_RATE = 44100


class SessionError(ValueError):
    """Invalid session payload."""


def clamp(value: float, lo: float, hi: float) -> float:
    return max(lo, min(hi, value))


def _as_float(value: Any, field: str) -> float:
    try:
        number = float(value)
    except (TypeError, ValueError) as exc:
        raise SessionError(f"{field} must be a number") from exc
    if not np.isfinite(number):
        raise SessionError(f"{field} must be finite")
    return number


def _curve_bounds(kind: str) -> tuple[float, float]:
    if kind == "carrier":
        return CARRIER_MIN, CARRIER_MAX
    if kind == "beat":
        return BEAT_MIN, BEAT_MAX
    return VOLUME_MIN, VOLUME_MAX


def normalize_curve(points: Any, duration: float, kind: str, field: str) -> list[dict[str, float]]:
    if not isinstance(points, list) or not points:
        raise SessionError(f"{field} must be a non-empty list of points")
    lo, hi = _curve_bounds(kind)
    cleaned: list[dict[str, float]] = []
    for i, point in enumerate(points):
        if not isinstance(point, dict):
            raise SessionError(f"{field}[{i}] must be an object with t and value")
        t = clamp(_as_float(point.get("t"), f"{field}[{i}].t"), 0.0, duration)
        value = clamp(_as_float(point.get("value"), f"{field}[{i}].value"), lo, hi)
        cleaned.append({"t": t, "value": value})
    cleaned.sort(key=lambda p: p["t"])
    # Collapse duplicate times, keeping the last value.
    deduped: list[dict[str, float]] = []
    for point in cleaned:
        if deduped and abs(deduped[-1]["t"] - point["t"]) < 1e-9:
            deduped[-1] = point
        else:
            deduped.append(point)
    if deduped[0]["t"] > 0.0:
        deduped.insert(0, {"t": 0.0, "value": deduped[0]["value"]})
    if deduped[-1]["t"] < duration:
        deduped.append({"t": duration, "value": deduped[-1]["value"]})
    return deduped


def constant_curve(duration: float, value: float) -> list[dict[str, float]]:
    return [{"t": 0.0, "value": value}, {"t": duration, "value": value}]


def interpolate_curve(points: list[dict[str, float]], times: np.ndarray) -> np.ndarray:
    ts = np.fromiter((p["t"] for p in points), dtype=np.float64, count=len(points))
    vs = np.fromiter((p["value"] for p in points), dtype=np.float64, count=len(points))
    return np.interp(times, ts, vs)


def value_at(points: list[dict[str, float]], t: float) -> float:
    ts = [p["t"] for p in points]
    vs = [p["value"] for p in points]
    return float(np.interp(t, ts, vs))


def _layer_id(raw: Any, index: int) -> str:
    if isinstance(raw, str) and NAME_RE.match(raw):
        return raw
    return f"layer-{index + 1}"


def normalize_layer(raw: Any, duration: float, index: int, seen_ids: set[str]) -> dict[str, Any]:
    if not isinstance(raw, dict):
        raise SessionError(f"layers[{index}] must be an object")
    layer_type = raw.get("type")
    if layer_type not in ("binaural", "noise"):
        raise SessionError(f"layers[{index}].type must be binaural or noise")
    layer_id = _layer_id(raw.get("id"), index)
    base = layer_id
    n = 2
    while layer_id in seen_ids:
        layer_id = f"{base}-{n}"
        n += 1
    seen_ids.add(layer_id)
    name = raw.get("name")
    if not isinstance(name, str) or not name.strip():
        name = "Binaural" if layer_type == "binaural" else "Noise"
    layer: dict[str, Any] = {
        "id": layer_id,
        "type": layer_type,
        "name": name.strip()[:64],
        "muted": bool(raw.get("muted", False)),
        "volume": normalize_curve(
            raw.get("volume", constant_curve(duration, 0.5)),
            duration,
            "volume",
            f"layers[{index}].volume",
        ),
    }
    if layer_type == "binaural":
        layer["carrier"] = normalize_curve(
            raw.get("carrier", constant_curve(duration, 200.0)),
            duration,
            "carrier",
            f"layers[{index}].carrier",
        )
        layer["beat"] = normalize_curve(
            raw.get("beat", constant_curve(duration, 10.0)),
            duration,
            "beat",
            f"layers[{index}].beat",
        )
    else:
        noise_type = raw.get("noise_type", "pink")
        if noise_type not in NOISE_TYPES:
            raise SessionError(f"layers[{index}].noise_type must be white, pink, or brown")
        layer["noise_type"] = noise_type
    return layer


def validate_session(raw: Any) -> dict[str, Any]:
    if not isinstance(raw, dict):
        raise SessionError("session must be an object")
    duration = clamp(_as_float(raw.get("duration", DEFAULT_DURATION), "duration"), DURATION_MIN, DURATION_MAX)
    sample_rate = int(_as_float(raw.get("sample_rate", DEFAULT_SAMPLE_RATE), "sample_rate"))
    if sample_rate not in SAMPLE_RATES:
        raise SessionError(f"sample_rate must be one of {SAMPLE_RATES}")
    name = raw.get("name", "untitled")
    if not isinstance(name, str) or not name.strip():
        name = "untitled"
    layers_raw = raw.get("layers", [])
    if not isinstance(layers_raw, list):
        raise SessionError("layers must be a list")
    seen_ids: set[str] = set()
    layers = [normalize_layer(layer, duration, i, seen_ids) for i, layer in enumerate(layers_raw)]
    master = raw.get("master_volume", constant_curve(duration, 0.8))
    return {
        "name": name.strip()[:64],
        "duration": duration,
        "sample_rate": sample_rate,
        "master_volume": normalize_curve(master, duration, "volume", "master_volume"),
        "layers": layers,
    }


def canonical_json(session: dict[str, Any]) -> str:
    return json.dumps(session, sort_keys=True, separators=(",", ":"))


def default_session() -> dict[str, Any]:
    duration = DEFAULT_DURATION
    return validate_session(
        {
            "name": "untitled",
            "duration": duration,
            "sample_rate": DEFAULT_SAMPLE_RATE,
            "master_volume": constant_curve(duration, 0.8),
            "layers": [
                {
                    "id": "binaural-1",
                    "type": "binaural",
                    "name": "Binaural",
                    "muted": False,
                    "carrier": constant_curve(duration, 200.0),
                    "beat": [
                        {"t": 0.0, "value": 12.0},
                        {"t": duration * 0.35, "value": 10.0},
                        {"t": duration, "value": 8.0},
                    ],
                    "volume": constant_curve(duration, 0.55),
                }
            ],
        }
    )


def safe_session_name(name: str) -> str:
    cleaned = name.strip().replace(" ", "-")
    if not NAME_RE.match(cleaned):
        raise SessionError("session name must be 1-64 chars: letters, numbers, dot, underscore, hyphen")
    return cleaned


def resize_session(session: dict[str, Any], duration: float) -> dict[str, Any]:
    """Change duration and stretch or clip every curve to the new length."""
    current = validate_session(session)
    new_duration = clamp(float(duration), DURATION_MIN, DURATION_MAX)
    old_duration = current["duration"]
    if abs(new_duration - old_duration) < 1e-9:
        return current
    scale = new_duration / old_duration

    def rescale(points: list[dict[str, float]]) -> list[dict[str, float]]:
        return [{"t": p["t"] * scale, "value": p["value"]} for p in points]

    resized = copy.deepcopy(current)
    resized["duration"] = new_duration
    resized["master_volume"] = rescale(current["master_volume"])
    for layer in resized["layers"]:
        layer["volume"] = rescale(layer["volume"])
        if layer["type"] == "binaural":
            layer["carrier"] = rescale(layer["carrier"])
            layer["beat"] = rescale(layer["beat"])
    return validate_session(resized)
