"""Playlist schema and validation."""

from __future__ import annotations

from typing import Any

from backend.session import SessionError, safe_session_name

SOURCES = ("preset", "session")


class PlaylistError(ValueError):
    """Invalid playlist payload."""


def safe_playlist_name(name: str) -> str:
    try:
        return safe_session_name(name)
    except SessionError as exc:
        raise PlaylistError(
            "playlist name must be 1-64 chars: letters, numbers, dot, underscore, hyphen"
        ) from exc


def _item_name(raw: Any, index: int) -> str:
    if not isinstance(raw, str) or not raw.strip():
        raise PlaylistError(f"items[{index}].name must be a non-empty string")
    try:
        return safe_session_name(raw)
    except SessionError as exc:
        raise PlaylistError(
            f"items[{index}].name must be 1-64 chars: letters, numbers, dot, underscore, hyphen"
        ) from exc


def _as_bool(raw: Any, field: str, default: bool) -> bool:
    if raw is None:
        return default
    if not isinstance(raw, bool):
        raise PlaylistError(f"{field} must be a boolean")
    return raw


def validate_playlist_item(raw: Any, index: int) -> dict[str, str]:
    if not isinstance(raw, dict):
        raise PlaylistError(f"items[{index}] must be an object")
    source = raw.get("source")
    if source not in SOURCES:
        raise PlaylistError(f"items[{index}].source must be preset or session")
    return {"source": source, "name": _item_name(raw.get("name"), index)}


def validate_playlist(raw: Any) -> dict[str, Any]:
    if not isinstance(raw, dict):
        raise PlaylistError("playlist must be an object")
    name_raw = raw.get("name", "untitled")
    if not isinstance(name_raw, str) or not name_raw.strip():
        name_raw = "untitled"
    items_raw = raw.get("items", [])
    if not isinstance(items_raw, list):
        raise PlaylistError("items must be a list")
    items = [validate_playlist_item(item, i) for i, item in enumerate(items_raw)]
    return {
        "name": safe_playlist_name(name_raw),
        "shuffle": _as_bool(raw.get("shuffle", False), "shuffle", False),
        "loop": _as_bool(raw.get("loop", False), "loop", False),
        "items": items,
    }
