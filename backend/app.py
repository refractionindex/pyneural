"""FastAPI server for the Pyneural binaural beats suite."""

from __future__ import annotations

import argparse
import json
import sys
import socket
import threading
import time
import urllib.error
import urllib.request
import webbrowser
from pathlib import Path
from typing import Any

from fastapi import FastAPI, HTTPException
from fastapi.responses import FileResponse, Response
from fastapi.staticfiles import StaticFiles

from backend.session import (
    SessionError,
    default_session,
    resize_session,
    safe_session_name,
    validate_session,
)
from backend.synth import render_wav, session_digest

ROOT = Path(__file__).resolve().parent.parent
FRONTEND = ROOT / "frontend"
PRESETS = ROOT / "presets"
SESSIONS = ROOT / "sessions"
CACHE = ROOT / "cache"

PRESET_ORDER = ("demo", "sleep", "meditation", "relax", "focus")
DEFAULT_HOST = "127.0.0.1"
DEFAULT_PORT = 8000

app = FastAPI(title="Pyneural", version="0.1.0")


def _ensure_dirs() -> None:
    SESSIONS.mkdir(parents=True, exist_ok=True)
    CACHE.mkdir(parents=True, exist_ok=True)


def _load_json(path: Path) -> dict[str, Any]:
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as exc:
        raise HTTPException(status_code=500, detail=f"could not read {path.name}") from exc
    try:
        return validate_session(data)
    except SessionError as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


def _validate_payload(payload: Any) -> dict[str, Any]:
    try:
        return validate_session(payload)
    except SessionError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


def _preset_path(name: str) -> Path:
    try:
        safe = safe_session_name(name)
    except SessionError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    path = PRESETS / f"{safe}.json"
    if not path.is_file():
        raise HTTPException(status_code=404, detail="preset not found")
    return path


def _session_path(name: str) -> Path:
    try:
        safe = safe_session_name(name)
    except SessionError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return SESSIONS / f"{safe}.json"


@app.get("/api/defaults")
def api_defaults() -> dict[str, Any]:
    return default_session()


@app.post("/api/validate")
def api_validate(payload: dict[str, Any]) -> dict[str, Any]:
    return _validate_payload(payload)


@app.post("/api/resize")
def api_resize(payload: dict[str, Any]) -> dict[str, Any]:
    session = payload.get("session")
    duration = payload.get("duration")
    try:
        return resize_session(session, duration)
    except (SessionError, TypeError, ValueError) as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.post("/api/render")
def api_render(payload: dict[str, Any]) -> dict[str, Any]:
    _ensure_dirs()
    session = _validate_payload(payload)
    digest = session_digest(session)
    path = CACHE / f"{digest}.wav"
    if not path.is_file():
        render_wav(session, path)
    return {
        "url": f"/api/audio/{digest}.wav",
        "hash": digest,
        "duration": session["duration"],
        "sample_rate": session["sample_rate"],
    }


@app.post("/api/export")
def api_export(payload: dict[str, Any]) -> Response:
    _ensure_dirs()
    session = _validate_payload(payload)
    digest = session_digest(session)
    path = CACHE / f"{digest}.wav"
    if not path.is_file():
        render_wav(session, path)
    filename = f"{session['name'] or 'session'}.wav"
    return FileResponse(path, media_type="audio/wav", filename=filename)


@app.get("/api/audio/{digest}.wav")
def api_audio(digest: str) -> FileResponse:
    if not digest.isalnum() or len(digest) > 40:
        raise HTTPException(status_code=400, detail="invalid audio id")
    path = CACHE / f"{digest}.wav"
    if not path.is_file():
        raise HTTPException(status_code=404, detail="render not found")
    return FileResponse(path, media_type="audio/wav")


@app.get("/api/presets")
def api_presets() -> list[dict[str, str]]:
    items: list[dict[str, str]] = []
    for name in PRESET_ORDER:
        path = PRESETS / f"{name}.json"
        if path.is_file():
            items.append({"name": name, "label": name.replace("-", " ").title()})
    return items


@app.get("/api/presets/{name}")
def api_preset(name: str) -> dict[str, Any]:
    return _load_json(_preset_path(name))


@app.get("/api/sessions")
def api_sessions() -> list[dict[str, str]]:
    _ensure_dirs()
    names = sorted(p.stem for p in SESSIONS.glob("*.json"))
    return [{"name": name} for name in names]


@app.get("/api/sessions/{name}")
def api_session_get(name: str) -> dict[str, Any]:
    path = _session_path(name)
    if not path.is_file():
        raise HTTPException(status_code=404, detail="session not found")
    return _load_json(path)


@app.put("/api/sessions/{name}")
def api_session_put(name: str, payload: dict[str, Any]) -> dict[str, Any]:
    _ensure_dirs()
    session = _validate_payload(payload)
    path = _session_path(name)
    session["name"] = path.stem
    path.write_text(json.dumps(session, indent=2) + "\n", encoding="utf-8")
    return session


@app.get("/")
def index() -> FileResponse:
    return FileResponse(FRONTEND / "index.html")


app.mount("/static", StaticFiles(directory=FRONTEND), name="static")


def _port_open(host: str, port: int) -> bool:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
        sock.settimeout(0.3)
        return sock.connect_ex((host, port)) == 0


def _pyneural_running(host: str, port: int) -> bool:
    try:
        with urllib.request.urlopen(f"http://{host}:{port}/api/defaults", timeout=0.6) as response:
            return response.status == 200
    except (urllib.error.URLError, TimeoutError, OSError):
        return False


def choose_port(host: str, preferred: int) -> int:
    for port in range(preferred, preferred + 20):
        if not _port_open(host, port):
            return port
        if _pyneural_running(host, port):
            return port
    raise RuntimeError(f"no free port found near {preferred}")


def _open_browser_when_ready(url: str) -> None:
    for _ in range(50):
        try:
            with urllib.request.urlopen(url, timeout=0.4) as response:
                if response.status == 200:
                    webbrowser.open(url)
                    return
        except (urllib.error.URLError, TimeoutError, OSError):
            time.sleep(0.1)


def parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Run the Pyneural binaural beats editor.")
    parser.add_argument("--host", default=DEFAULT_HOST, help="interface to bind (default: 127.0.0.1)")
    parser.add_argument("--port", type=int, default=DEFAULT_PORT, help="preferred port (default: 8000)")
    parser.add_argument("--no-browser", action="store_true", help="do not open a browser window")
    return parser.parse_args(argv)


def main(argv: list[str] | None = None) -> None:
    import uvicorn

    if not (FRONTEND / "index.html").is_file():
        raise SystemExit(f"frontend files were not found at {FRONTEND}")

    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(line_buffering=True)
    args = parse_args(argv)
    _ensure_dirs()
    port = choose_port(args.host, args.port)
    url = f"http://{args.host}:{port}"

    if _port_open(args.host, port) and _pyneural_running(args.host, port):
        print(f"Pyneural is already running at {url}", flush=True)
        if not args.no_browser:
            webbrowser.open(url)
        return

    print(f"Pyneural is starting at {url}", flush=True)
    print("Headphones are required. Press Ctrl+C to stop.", flush=True)
    if not args.no_browser:
        threading.Thread(target=_open_browser_when_ready, args=(url,), daemon=True).start()
    uvicorn.run("backend.app:app", host=args.host, port=port, reload=False)


if __name__ == "__main__":
    main()
