# Pyneural

A binaural beats creation suite. Sessions are drawn as curves on a timeline, edited by dragging points, and played back with a playhead on the same graph. Python synthesizes the stereo WAV; the browser is the editor.

**Headphones are required.** Binaural beats only appear when each ear hears a slightly different frequency.

## Run

```bash
uv venv
uv pip install -e .
uv run uvicorn backend.app:app --host 127.0.0.1 --port 8000
```

Open [http://127.0.0.1:8000](http://127.0.0.1:8000).

Or, after install:

```bash
uv run pyneural
```

## Use

1. Load a preset or start from the default session.
2. Select a layer and a curve (carrier, beat, volume, or master).
3. Click the graph to add a point, drag to reshape, Delete to remove a point.
4. Press Play. The server renders the current session and the playhead follows the audio.
5. Export a WAV, or save the session JSON under `sessions/`.

## Graph

- Time runs left to right.
- Frequency curves use the left axis. Delta / theta / alpha / beta / gamma guides mark brainwave bands on the beat scale.
- Volume and noise curves use the right axis (0–1).
- Multiple binaural and noise layers share one timeline. Master volume shapes the whole mix.

## Audio

- Binaural layer: left ear = carrier, right ear = carrier + beat. Phase is accumulated per sample so frequency ramps stay click-free.
- Noise layer: white, pink, or brown, mixed equally to both ears.
- Preview and export use the same synthesizer.

## Layout

- `backend/` — FastAPI, session validation, synthesis
- `frontend/` — AdminLTE timeline editor
- `frontend/vendor/` — offline AdminLTE, Bootstrap, icons, and OverlayScrollbars
- `presets/` — sleep, meditation, relax, focus, demo ramp
- `sessions/` — saved session JSON
- `cache/` — rendered preview WAVs
