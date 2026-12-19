# Pyneural

Pyneural is a local editor for binaural-beat sessions. You draw the session as curves on a timeline, then play it back with a playhead moving across the same graph.

A binaural beat is heard when each ear receives a steady tone at a slightly different frequency. If the left ear hears 200 Hz and the right ear hears 210 Hz, the difference is a 10 Hz beat. Pyneural lets you change the carrier tone, the beat frequency, and the volume over the length of a session, and it can mix in a noise bed.

**Headphones or stereo earphones are required.** Speakers mix the two channels in the air, so the binaural effect does not appear.

Pyneural is a sound tool. It is not a medical device and does not diagnose, treat, or prevent any condition.

Source code: [https://github.com/refractionindex/pyneural](https://github.com/refractionindex/pyneural)

![Pyneural timeline editor with carrier, beat, and volume curves](docs/screenshot.png)

## What it does

- Edit a session on one timeline: carrier frequency, beat frequency, layer volume, noise volume, and master volume.
- Stack several binaural and noise layers, and mute or remove them.
- Play, pause, stop, seek, and loop the rendered audio while watching the playhead.
- Start from presets for demo, sleep, meditation, relax, and focus.
- Save a session as JSON and export the same render as a WAV file.

The browser is the editor. Python validates the session and synthesizes the stereo audio. Preview and export use the same synthesizer, so the downloaded file matches what you heard.

## How it works

1. The editor stores a session as control points on each curve: time and value.
2. When you press Play, the browser sends that session to the local Python server.
3. The server interpolates every curve, generates the left and right channels in chunks, and writes a WAV file. Chunked rendering keeps memory use flat, including for long sessions.
4. The browser plays the WAV. The graph playhead follows the audio clock.
5. After you edit a curve, the next Play renders the session again.

For a binaural layer, the left channel is a sine wave at the carrier frequency. The right channel is a sine wave at carrier plus beat. Phase is accumulated sample by sample, so a rising or falling frequency stays continuous.

Noise layers can be white, pink, or brown. The same noise signal is sent to both ears. Master volume is applied to the mixed result, with a short fade at the start and end of the session.

The timeline uses two vertical scales. Frequency curves use the left axis. Volume curves use the right axis, from 0 to 1. Delta, theta, alpha, beta, and gamma guides mark conventional EEG band ranges on the beat scale.

## Requirements

Before installing, make sure you have:

- Python 3.11 or newer
- A modern browser
- Headphones or stereo earphones
- Network access during install, so Python can download FastAPI, Uvicorn, and NumPy

Check your Python version:

```bash
python3 --version
```

On Windows:

```bat
py -3 --version
```

The editor itself does not need a CDN. AdminLTE, Bootstrap, and the other frontend libraries are included in the project.

## Installation

### 1. Get the project

Clone the repository, or download and unpack the source archive. Then open a terminal in the project folder, the folder that contains `install.sh` and `install.bat`.

```bash
git clone https://github.com/refractionindex/pyneural.git
cd pyneural
```

The source archive is available from the same repository if you prefer to download a zip.

### 2. Run the installer

**Linux or macOS**

```bash
chmod +x install.sh pyneural
./install.sh
```

**Windows**

```bat
install.bat
```

The installer:

1. Checks that Python is new enough
2. Creates a local virtual environment in `.venv`
3. Installs Pyneural and its Python dependencies
4. Writes a launcher for later use
5. Starts the editor and opens your browser

If port 8000 is already taken, Pyneural chooses the next free port and prints the address.

To install without starting the app:

```bash
./install.sh --no-launch
```

On Windows:

```bat
install.bat --no-launch
```

### Manual install

If you prefer to set up the environment yourself:

```bash
python3 -m venv .venv
source .venv/bin/activate
pip install -e .
pyneural
```

On Windows, activate with `.venv\Scripts\activate` instead of `source`.

## Running

After installation, start Pyneural from the project folder.

**Linux or macOS**

```bash
./pyneural
```

**Windows**

```bat
Pyneural.bat
```

The launcher starts the local server and opens the editor. Leave the terminal open while you use the app. Press Ctrl+C in that terminal to stop it.

Useful options:

```bash
./pyneural --port 8000
./pyneural --no-browser
```

If Pyneural is already running, the launcher reopens the existing session instead of starting a second server.

The default address is [http://127.0.0.1:8000](http://127.0.0.1:8000). If that port was busy, use the address printed in the terminal.

## First session

1. Put on headphones.
2. Leave the demo preset loaded, or choose Sleep, Meditation, Relax, or Focus.
3. In the Layers pane, select a layer and then a curve such as Beat.
4. Click the graph to add a point. Drag a point to change time or value. Select a point and press Delete to remove it.
5. Press Play. The status badge shows Rendering, then Playing. The playhead moves across the graph.
6. Click the time axis, drag the playhead, or Alt-click the graph to seek.
7. Use Export WAV to download the session, or Save to store it under `sessions/`.

Session names may use letters, numbers, dots, underscores, and hyphens.

## Troubleshooting

**Python is missing or too old.** Install Python 3.11 or newer, then run the installer again.

**The installer cannot create a virtual environment.** On Debian or Ubuntu, install `python3-venv` and retry.

**The browser does not open.** Copy the address printed in the terminal into the browser yourself. You can also start with `--no-browser`.

**Play stays on Rendering.** Longer sessions take more time to synthesize. A 10-minute session is normal; wait for the status to change to Playing.

**You hear the same tone in both ears.** Confirm that the operating system output is stereo and that you are wearing headphones.

## Project layout

- `install.sh`, `install.bat`, `install.py` — setup scripts
- `pyneural` — launcher for Linux and macOS
- `backend/` — local server, session validation, and synthesis
- `frontend/` — timeline editor
- `docs/screenshot.png` — editor screenshot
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
