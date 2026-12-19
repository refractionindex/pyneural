# Pyneural

Pyneural is a local binaural-beats editor. Draw carrier, beat, and volume curves on a timeline, then play the session back with a playhead on the same graph. Python synthesizes the stereo WAV; the browser is the editor.

**Headphones are required.** Each ear needs a different tone for the binaural effect.

Pyneural is a sound tool. It is not a medical device and does not diagnose, treat, or prevent any condition.

## Requirements

- Python 3.11 or newer
- A modern browser
- Headphones or stereo earphones

## Install and run

From the project folder:

**Linux or macOS**

```bash
chmod +x install.sh pyneural
./install.sh
```

**Windows**

```bat
install.bat
```

The installer creates a local `.venv`, installs dependencies, writes a launcher, starts the editor, and opens the browser. If port 8000 is already in use, Pyneural picks the next free port and prints the address.

Install without starting the app:

```bash
./install.sh --no-launch
```

Start it later:

```bash
./pyneural
```

On Windows, use `Pyneural.bat`.

Manual setup is also available:

```bash
uv venv
uv pip install -e .
uv run pyneural
```

The app vendors its frontend libraries, so the editor runs without a CDN.

## Use

1. Load a preset or start a new session.
2. Select a layer and a curve: carrier, beat, volume, or master.
3. Click the graph to add a point, drag to reshape it, and press Delete to remove the selected point.
4. Press Play. The server renders the current session, and the playhead follows the audio.
5. Export a WAV, or save the session JSON under `sessions/`.

## Graph

- Time runs left to right.
- Frequency curves use the left axis. Delta, theta, alpha, beta, and gamma guides mark conventional EEG band ranges on the beat scale.
- Volume and noise curves use the right axis, from 0 to 1.
- Multiple binaural and noise layers share one timeline. Master volume shapes the whole mix.

## Audio

- Binaural layer: left ear plays the carrier, right ear plays carrier + beat. Phase is accumulated per sample so frequency ramps stay continuous.
- Noise layer: white, pink, or brown noise, mixed equally to both ears.
- Preview and export use the same synthesizer.

## Layout

- `backend/` — FastAPI, session validation, and synthesis
- `frontend/` — timeline editor
- `frontend/vendor/` — AdminLTE, Bootstrap, Bootstrap Icons, and OverlayScrollbars
- `presets/` — demo, sleep, meditation, relax, and focus sessions
- `sessions/` — saved session JSON
- `cache/` — rendered preview WAVs

## License

Pyneural is released under the [MIT License](LICENSE).

Third-party frontend libraries in `frontend/vendor/` keep their own licenses:

- AdminLTE — MIT
- Bootstrap — MIT
- Bootstrap Icons — MIT
- OverlayScrollbars — MIT
- Popper — MIT, bundled with the Bootstrap JavaScript build
