/* Pyneural editor: layers, transport, presets, save/load. */

const CURVE_LABELS = {
  carrier: "Carrier",
  beat: "Beat",
  volume: "Volume",
  noise: "Noise vol",
  master: "Master",
};

const LOOP_REGION_MIN = 0.25;
const NAME_RE = /^[A-Za-z0-9._-]{1,64}$/;

const state = {
  session: null,
  selectedLayerId: "master",
  selectedCurve: "master",
  selectedPoint: 0,
  visible: { carrier: true, beat: true, volume: true, noise: true, master: true },
  playhead: 0,
  dirty: true,
  rendering: false,
  playing: false,
  renderedHash: null,
  loopRegion: null,
  loadingPlaylistTrack: false,
  playlist: { name: "untitled", shuffle: false, loop: false, items: [] },
  playlistResolved: [],
  playOrder: [],
  playOrderIndex: -1,
  playlistActive: false,
  playlistCurrent: -1,
  playlistGen: 0,
  playlistBusy: false,
};

const els = {
  preset: document.getElementById("preset-select"),
  saved: document.getElementById("session-select"),
  name: document.getElementById("session-name"),
  save: document.getElementById("btn-save"),
  exportBtn: document.getElementById("btn-export"),
  fresh: document.getElementById("btn-new"),
  addBinaural: document.getElementById("btn-add-binaural"),
  addNoise: document.getElementById("btn-add-noise"),
  layers: document.getElementById("layer-list"),
  inspector: document.getElementById("layer-inspector"),
  duration: document.getElementById("duration-input"),
  sampleRate: document.getElementById("sample-rate"),
  toggles: document.getElementById("curve-toggles"),
  curveEdit: document.getElementById("curve-edit"),
  readout: document.getElementById("readout"),
  play: document.getElementById("btn-play"),
  pause: document.getElementById("btn-pause"),
  stop: document.getElementById("btn-stop"),
  loop: document.getElementById("loop-toggle"),
  clearRegion: document.getElementById("btn-clear-loop-region"),
  time: document.getElementById("time-label"),
  status: document.getElementById("status-label"),
  player: document.getElementById("player"),
  canvas: document.getElementById("graph"),
  theme: document.getElementById("btn-theme"),
  playlistSelect: document.getElementById("playlist-select"),
  playlistName: document.getElementById("playlist-name"),
  playlistSave: document.getElementById("btn-playlist-save"),
  playlistAddPreset: document.getElementById("playlist-add-preset"),
  playlistAddSession: document.getElementById("playlist-add-session"),
  playlistAddPresetBtn: document.getElementById("btn-playlist-add-preset"),
  playlistAddSessionBtn: document.getElementById("btn-playlist-add-session"),
  playlistAddCurrent: document.getElementById("btn-playlist-add-current"),
  playlistList: document.getElementById("playlist-list"),
  playlistEmpty: document.getElementById("playlist-empty"),
  playlistPlay: document.getElementById("btn-playlist-play"),
  playlistPrev: document.getElementById("btn-playlist-prev"),
  playlistNext: document.getElementById("btn-playlist-next"),
  playlistShuffle: document.getElementById("playlist-shuffle"),
  playlistLoop: document.getElementById("playlist-loop"),
  playlistExportTracks: document.getElementById("btn-playlist-export-tracks"),
  playlistExportCombined: document.getElementById("btn-playlist-export-combined"),
};

function escapeHtml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function setStatus(text, kind) {
  els.status.textContent = text;
  const tone = kind === "error" ? "danger" : kind === "busy" ? "warning" : "secondary";
  els.status.className = `badge text-bg-${tone}`;
}

function formatTime(t) {
  const clamped = Math.max(0, t || 0);
  const m = Math.floor(clamped / 60);
  const s = Math.floor(clamped % 60);
  return `${m}:${String(s).padStart(2, "0")}`;
}

function uid(prefix) {
  return `${prefix}-${Math.random().toString(36).slice(2, 8)}`;
}

function constantCurve(duration, value) {
  return [
    { t: 0, value },
    { t: duration, value },
  ];
}

function sanitizeName(value, fallback) {
  return (String(value || "").trim() || fallback).replace(/\s+/g, "-");
}

function selectedLayer() {
  if (!state.session) return null;
  if (state.selectedLayerId === "master") {
    return { id: "master", type: "master", name: "Master", volume: state.session.master_volume };
  }
  return state.session.layers.find((l) => l.id === state.selectedLayerId) || null;
}

function selectedPoints() {
  const layer = selectedLayer();
  if (!layer || !state.session) return [];
  if (state.selectedCurve === "master") return state.session.master_volume;
  if (state.selectedCurve === "noise" || (layer.type === "noise" && state.selectedCurve === "volume")) {
    return layer.volume;
  }
  return layer[state.selectedCurve] || [];
}

function regionLoopActive() {
  return !state.playlistActive && els.loop.checked && !!state.loopRegion;
}

function syncAudioLoop() {
  if (state.playlistActive) {
    els.player.loop = false;
    return;
  }
  els.player.loop = els.loop.checked && !state.loopRegion;
}

function clampLoopRegionToDuration(duration) {
  if (!state.loopRegion) return;
  const dur = Number(duration) || 0;
  if (dur < LOOP_REGION_MIN) {
    state.loopRegion = null;
    return;
  }
  let start = Math.max(0, Math.min(dur, Number(state.loopRegion.start)));
  let end = Math.max(0, Math.min(dur, Number(state.loopRegion.end)));
  if (start > end) {
    const swap = start;
    start = end;
    end = swap;
  }
  if (!Number.isFinite(start) || !Number.isFinite(end) || end - start < LOOP_REGION_MIN) {
    state.loopRegion = null;
    return;
  }
  state.loopRegion = { start, end };
}

function applyLoopRegionToGraph() {
  graph.setLoopRegion?.(state.loopRegion);
  renderLoopRegionUi();
}

function setLoopRegion(region) {
  if (!region) {
    state.loopRegion = null;
  } else {
    state.loopRegion = { start: Number(region.start), end: Number(region.end) };
    clampLoopRegionToDuration(state.session ? state.session.duration : 0);
  }
  applyLoopRegionToGraph();
  syncAudioLoop();
}

function clearLoopRegion() {
  setLoopRegion(null);
}

function renderLoopRegionUi() {
  if (els.clearRegion) els.clearRegion.disabled = !state.loopRegion;
}

function leavePlaylistMode() {
  if (!state.playlistActive && state.playOrderIndex < 0 && state.playlistCurrent < 0) {
    els.loop.disabled = false;
    syncAudioLoop();
    return;
  }
  state.playlistActive = false;
  state.playOrderIndex = -1;
  state.playlistCurrent = -1;
  state.playlistGen += 1;
  els.loop.disabled = false;
  syncAudioLoop();
  renderPlaylist();
}

function markDirty() {
  state.dirty = true;
  if (state.playing) {
    els.player.pause();
    state.playing = false;
  }
  if (state.playlistActive && !state.loadingPlaylistTrack) {
    leavePlaylistMode();
    setStatus("Playlist stopped");
  }
}

function availableCurves(layer) {
  if (!layer) return ["master"];
  if (layer.type === "master") return ["master"];
  if (layer.type === "noise") return ["noise"];
  return ["carrier", "beat", "volume"];
}

function ensureSelection() {
  if (!state.session) return;
  const layer = selectedLayer();
  if (!layer) {
    state.selectedLayerId = state.session.layers[0] ? state.session.layers[0].id : "master";
  }
  const curves = availableCurves(selectedLayer());
  if (!curves.includes(state.selectedCurve)) state.selectedCurve = curves[0];
  const points = selectedPoints();
  if (state.selectedPoint == null || state.selectedPoint >= points.length) {
    state.selectedPoint = points.length ? 0 : null;
  }
}

async function api(path, options) {
  const res = await fetch(path, options);
  if (!res.ok) {
    let detail = res.statusText;
    try {
      const body = await res.json();
      detail = body.detail || detail;
    } catch (_err) {
      /* ignore */
    }
    const err = new Error(detail);
    err.status = res.status;
    throw err;
  }
  const type = res.headers.get("content-type") || "";
  if (type.includes("application/json")) return res.json();
  return res;
}

function filenameFromDisposition(header, fallback) {
  const raw = header || "";
  const utf = raw.match(/filename\*=UTF-8''([^;]+)/i);
  if (utf) {
    try {
      return decodeURIComponent(utf[1]);
    } catch (_err) {
      /* ignore */
    }
  }
  const plain = raw.match(/filename="?([^";]+)"?/i);
  return plain ? plain[1] : fallback;
}

async function downloadResponse(res, fallbackName) {
  if (!res.ok) {
    let detail = res.statusText;
    try {
      const body = await res.json();
      detail = body.detail || detail;
    } catch (_err) {
      /* ignore */
    }
    const err = new Error(detail);
    err.status = res.status;
    throw err;
  }
  const blob = await res.blob();
  const name = filenameFromDisposition(res.headers.get("content-disposition"), fallbackName);
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  URL.revokeObjectURL(url);
}

function sessionRenderKey(session) {
  if (!session) return "";
  return JSON.stringify({
    duration: session.duration,
    sample_rate: session.sample_rate,
    master_volume: session.master_volume,
    layers: session.layers,
  });
}

function applySession(session, { dirty = true, fromPlaylist = false, clearLoopRegion: dropRegion = false } = {}) {
  state.session = session;
  state.playhead = Math.min(state.playhead, session.duration);
  els.name.value = session.name || "untitled";
  els.duration.value = String(Math.round(session.duration));
  els.sampleRate.value = String(session.sample_rate);
  if (!state.selectedLayerId || (state.selectedLayerId !== "master" && !session.layers.some((l) => l.id === state.selectedLayerId))) {
    state.selectedLayerId = session.layers[0] ? session.layers[0].id : "master";
    state.selectedCurve = session.layers[0] ? (session.layers[0].type === "noise" ? "noise" : "beat") : "master";
  }
  ensureSelection();
  if (dropRegion) state.loopRegion = null;
  else clampLoopRegionToDuration(session.duration);
  if (dirty) {
    state.loadingPlaylistTrack = fromPlaylist;
    markDirty();
    state.loadingPlaylistTrack = false;
  }
  graph.setSession(session);
  if (dropRegion) state.loopRegion = null;
  applyLoopRegionToGraph();
  graph.setSelection(state.selectedLayerId, state.selectedCurve, state.selectedPoint);
  graph.setPlayhead(state.playhead);
  renderChrome();
}

function renderChrome() {
  renderLayers();
  renderToggles();
  renderCurveEdit();
  renderInspector();
  renderReadout();
  renderTime();
  renderPlaylist();
  renderLoopRegionUi();
}

function renderLayers() {
  els.layers.innerHTML = "";
  const master = document.createElement("li");
  master.className = `list-group-item${state.selectedLayerId === "master" ? " active" : ""}`;
  master.innerHTML = `<div class="layer-copy"><div>Master</div><div class="layer-meta">session volume</div></div>`;
  master.addEventListener("click", () => selectLayer("master", "master"));
  els.layers.appendChild(master);

  state.session.layers.forEach((layer) => {
    const li = document.createElement("li");
    li.className = `list-group-item${layer.id === state.selectedLayerId ? " active" : ""}${layer.muted ? " muted" : ""}`;
    const meta = layer.type === "binaural" ? "binaural" : `${layer.noise_type} noise`;
    li.innerHTML = `<div class="layer-copy"><div>${escapeHtml(layer.name)}</div><div class="layer-meta">${escapeHtml(meta)}</div></div>`;
    const actions = document.createElement("div");
    actions.className = "layer-actions";
    const mute = document.createElement("button");
    mute.type = "button";
    mute.className = "btn btn-outline-light btn-sm";
    mute.textContent = layer.muted ? "Unmute" : "Mute";
    mute.addEventListener("click", (e) => {
      e.stopPropagation();
      layer.muted = !layer.muted;
      markDirty();
      graph.draw();
      renderChrome();
    });
    const del = document.createElement("button");
    del.type = "button";
    del.className = "btn btn-outline-danger btn-sm";
    del.textContent = "Remove";
    del.addEventListener("click", (e) => {
      e.stopPropagation();
      state.session.layers = state.session.layers.filter((l) => l.id !== layer.id);
      if (state.selectedLayerId === layer.id) {
        state.selectedLayerId = state.session.layers[0] ? state.session.layers[0].id : "master";
      }
      markDirty();
      applySession(state.session);
    });
    actions.appendChild(mute);
    actions.appendChild(del);
    li.appendChild(actions);
    li.addEventListener("click", () => {
      selectLayer(layer.id, layer.type === "noise" ? "noise" : "beat");
    });
    els.layers.appendChild(li);
  });
}

function renderToggles() {
  const items = [
    ["carrier", "Carrier"],
    ["beat", "Beat"],
    ["volume", "Layer volume"],
    ["noise", "Noise"],
    ["master", "Master"],
  ];
  els.toggles.innerHTML = "";
  items.forEach(([key, label]) => {
    const chip = document.createElement("label");
    chip.className = `curve-toggle${state.visible[key] ? " active" : ""}`;
    chip.innerHTML = `<input class="form-check-input mt-0" type="checkbox" ${state.visible[key] ? "checked" : ""} /> ${label}`;
    chip.querySelector("input").addEventListener("change", (e) => {
      state.visible[key] = e.target.checked;
      graph.setVisible(state.visible);
      renderToggles();
    });
    els.toggles.appendChild(chip);
  });
}

function renderCurveEdit() {
  els.curveEdit.innerHTML = "";
  const layer = selectedLayer();
  availableCurves(layer).forEach((curve) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = curve === state.selectedCurve ? "btn btn-primary" : "btn btn-outline-secondary";
    btn.textContent = CURVE_LABELS[curve];
    btn.addEventListener("click", () => {
      state.selectedCurve = curve;
      state.selectedPoint = 0;
      graph.setSelection(state.selectedLayerId, state.selectedCurve, state.selectedPoint);
      renderChrome();
    });
    els.curveEdit.appendChild(btn);
  });
}

function renderInspector() {
  const layer = selectedLayer();
  const points = selectedPoints();
  const point = state.selectedPoint != null ? points[state.selectedPoint] : null;
  let html = `<div class="text-uppercase small text-secondary mb-2">${escapeHtml(layer ? layer.name : "Layer")}</div><div class="d-grid gap-2">`;
  if (layer && layer.type !== "master") {
    html += `<label class="form-label small mb-0">Layer name <input class="form-control form-control-sm" id="layer-name" type="text" value="${escapeHtml(layer.name)}" /></label>`;
  }
  if (layer && layer.type === "noise") {
    html += `<label class="form-label small mb-0">Noise type
      <select class="form-select form-select-sm" id="noise-type">
        <option value="white"${layer.noise_type === "white" ? " selected" : ""}>White</option>
        <option value="pink"${layer.noise_type === "pink" ? " selected" : ""}>Pink</option>
        <option value="brown"${layer.noise_type === "brown" ? " selected" : ""}>Brown</option>
      </select>
    </label>`;
  }
  if (point) {
    html += `<label class="form-label small mb-0">Point time <input class="form-control form-control-sm" id="point-t" type="number" step="0.1" value="${Number(point.t).toFixed(2)}" /></label>`;
    html += `<label class="form-label small mb-0">Point value <input class="form-control form-control-sm" id="point-v" type="number" step="0.1" value="${Number(point.value).toFixed(2)}" /></label>`;
  }
  html += `</div>`;
  els.inspector.innerHTML = html;

  const nameInput = document.getElementById("layer-name");
  if (nameInput && layer) {
    nameInput.addEventListener("change", () => {
      layer.name = nameInput.value.trim() || layer.name;
      renderChrome();
    });
  }
  const noiseSelect = document.getElementById("noise-type");
  if (noiseSelect && layer) {
    noiseSelect.addEventListener("change", () => {
      layer.noise_type = noiseSelect.value;
      markDirty();
      renderChrome();
    });
  }
  const tInput = document.getElementById("point-t");
  const vInput = document.getElementById("point-v");
  if (tInput && vInput && point) {
    const commit = () => {
      movePoint(state.selectedLayerId, state.selectedCurve, state.selectedPoint, Number(tInput.value), Number(vInput.value));
      markDirty();
      graph.draw();
      renderInspector();
      renderReadout();
    };
    tInput.addEventListener("change", commit);
    vInput.addEventListener("change", commit);
  }
}

function renderReadout() {
  if (!state.session) return;
  const t = state.playhead;
  const bits = [`<span>t <strong>${t.toFixed(2)}s</strong></span>`];
  bits.push(`<span>master <strong>${window.interpolateCurve(state.session.master_volume, t).toFixed(2)}</strong></span>`);
  state.session.layers.forEach((layer) => {
    if (layer.type === "binaural") {
      bits.push(
        `<span>${layer.name} carrier <strong>${window.interpolateCurve(layer.carrier, t).toFixed(1)} Hz</strong></span>`
      );
      bits.push(`<span>beat <strong>${window.interpolateCurve(layer.beat, t).toFixed(2)} Hz</strong></span>`);
    } else {
      bits.push(
        `<span>${layer.name} <strong>${window.interpolateCurve(layer.volume, t).toFixed(2)}</strong></span>`
      );
    }
  });
  els.readout.innerHTML = bits.join("");
}

function renderTime() {
  const duration = state.session ? state.session.duration : 0;
  els.time.textContent = `${formatTime(state.playhead)} / ${formatTime(duration)}`;
}

function selectLayer(layerId, curve) {
  state.selectedLayerId = layerId;
  state.selectedCurve = curve;
  state.selectedPoint = 0;
  ensureSelection();
  graph.setSelection(state.selectedLayerId, state.selectedCurve, state.selectedPoint);
  renderChrome();
}

function sortCurve(points) {
  points.sort((a, b) => a.t - b.t);
}

function addPoint(t, value) {
  const points = selectedPoints();
  const [lo, hi] = window.curveBounds(state.selectedCurve === "noise" || state.selectedCurve === "master" ? "volume" : state.selectedCurve);
  const point = { t: Math.max(0, Math.min(state.session.duration, t)), value: Math.max(lo, Math.min(hi, value)) };
  points.push(point);
  sortCurve(points);
  state.selectedPoint = points.findIndex((p) => p === point);
  markDirty();
  graph.setSelection(state.selectedLayerId, state.selectedCurve, state.selectedPoint);
  graph.draw();
  renderChrome();
}

function movePoint(layerId, curve, index, t, value) {
  const prevLayer = state.selectedLayerId;
  const prevCurve = state.selectedCurve;
  state.selectedLayerId = layerId;
  state.selectedCurve = curve;
  const points = selectedPoints();
  const point = points[index];
  if (!point) {
    state.selectedLayerId = prevLayer;
    state.selectedCurve = prevCurve;
    return;
  }
  const [lo, hi] = window.curveBounds(curve === "noise" || curve === "master" || curve === "volume" ? "volume" : curve);
  const isEdge = index === 0 || index === points.length - 1;
  let nextT = t;
  if (index === 0) nextT = 0;
  else if (index === points.length - 1) nextT = state.session.duration;
  else {
    const left = points[index - 1].t + 0.01;
    const right = points[index + 1].t - 0.01;
    nextT = Math.max(left, Math.min(right, t));
  }
  if (isEdge && (index === 0 || index === points.length - 1)) {
    nextT = index === 0 ? 0 : state.session.duration;
  }
  point.t = nextT;
  point.value = Math.max(lo, Math.min(hi, value));
  state.selectedPoint = index;
  markDirty();
  graph.setSelection(layerId, curve, index);
  graph.draw();
  renderReadout();
}

function deleteSelectedPoint() {
  const points = selectedPoints();
  if (state.selectedPoint == null || points.length <= 2) return;
  if (state.selectedPoint === 0 || state.selectedPoint === points.length - 1) return;
  points.splice(state.selectedPoint, 1);
  state.selectedPoint = Math.max(0, state.selectedPoint - 1);
  markDirty();
  graph.setSelection(state.selectedLayerId, state.selectedCurve, state.selectedPoint);
  graph.draw();
  renderChrome();
}

function seek(t) {
  const duration = state.session ? state.session.duration : 0;
  state.playhead = Math.max(0, Math.min(duration, t));
  if (!state.dirty && els.player.src) {
    els.player.currentTime = state.playhead;
  }
  graph.setPlayhead(state.playhead);
  renderReadout();
  renderTime();
}

function maybeWrapLoopRegion() {
  if (!regionLoopActive() || !state.playing || !els.player.src) return false;
  const { start, end } = state.loopRegion;
  if (els.player.currentTime >= end) {
    els.player.currentTime = start;
    state.playhead = start;
    return true;
  }
  return false;
}

function syncPlayheadFromPlayer() {
  if (!state.playing) return;
  maybeWrapLoopRegion();
  state.playhead = els.player.currentTime;
  graph.setPlayhead(state.playhead);
  renderReadout();
  renderTime();
}

async function renderAudio() {
  state.rendering = true;
  setStatus("Rendering…", "busy");
  els.play.disabled = true;
  if (els.playlistPlay) els.playlistPlay.disabled = true;
  try {
    const result = await api("/api/render", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(state.session),
    });
    els.player.src = result.url;
    state.renderedHash = result.hash;
    state.dirty = false;
    setStatus("Ready");
    return result;
  } catch (err) {
    setStatus(err.message || "Render failed", "error");
    throw err;
  } finally {
    state.rendering = false;
    els.play.disabled = false;
    if (els.playlistPlay) els.playlistPlay.disabled = false;
  }
}

function playbackStartTime() {
  let startAt = state.playhead >= state.session.duration - 0.05 ? 0 : state.playhead;
  if (regionLoopActive()) {
    const { start, end } = state.loopRegion;
    if (startAt < start || startAt >= end) startAt = start;
  }
  return startAt;
}

async function play() {
  if (!state.session || state.rendering) return;
  try {
    if (state.dirty || !els.player.src) await renderAudio();
    syncAudioLoop();
    const startAt = playbackStartTime();
    els.player.currentTime = startAt;
    state.playhead = startAt;
    await els.player.play();
    state.playing = true;
    setStatus(state.playlistActive ? "Playing playlist" : "Playing");
  } catch (err) {
    setStatus(err.message || "Playback failed", "error");
  }
}

function pause() {
  els.player.pause();
  state.playing = false;
  state.playhead = els.player.currentTime || state.playhead;
  setStatus("Paused");
}

function stop() {
  leavePlaylistMode();
  els.player.pause();
  els.player.currentTime = 0;
  state.playing = false;
  seek(0);
  setStatus("Stopped");
}

async function refreshLists() {
  const presets = await api("/api/presets");
  els.preset.innerHTML = `<option value="">Load preset…</option>` + presets.map((p) => `<option value="${escapeHtml(p.name)}">${escapeHtml(p.label)}</option>`).join("");
  if (els.playlistAddPreset) {
    els.playlistAddPreset.innerHTML =
      `<option value="">Choose preset…</option>` +
      presets.map((p) => `<option value="${escapeHtml(p.name)}">${escapeHtml(p.label)}</option>`).join("");
  }
  const sessions = await api("/api/sessions");
  els.saved.innerHTML = `<option value="">Load session…</option>` + sessions.map((s) => `<option value="${escapeHtml(s.name)}">${escapeHtml(s.name)}</option>`).join("");
  if (els.playlistAddSession) {
    els.playlistAddSession.innerHTML =
      `<option value="">Choose session…</option>` +
      sessions.map((s) => `<option value="${escapeHtml(s.name)}">${escapeHtml(s.name)}</option>`).join("");
  }
  await refreshPlaylists();
}

async function refreshPlaylists() {
  if (!els.playlistSelect) return;
  try {
    const playlists = await api("/api/playlists");
    const current = els.playlistSelect.value;
    els.playlistSelect.innerHTML =
      `<option value="">Load playlist…</option>` +
      playlists.map((p) => `<option value="${escapeHtml(p.name)}">${escapeHtml(p.name)}</option>`).join("");
    if (current) els.playlistSelect.value = current;
  } catch (_err) {
    els.playlistSelect.innerHTML = `<option value="">Load playlist…</option>`;
  }
}

async function loadPreset(name) {
  leavePlaylistMode();
  const session = await api(`/api/presets/${name}`);
  state.playhead = 0;
  state.selectedLayerId = session.layers[0] ? session.layers[0].id : "master";
  applySession(session, { clearLoopRegion: true });
  setStatus(`Loaded preset ${name}`);
}

async function loadSaved(name) {
  leavePlaylistMode();
  const session = await api(`/api/sessions/${name}`);
  state.playhead = 0;
  state.selectedLayerId = session.layers[0] ? session.layers[0].id : "master";
  applySession(session, { clearLoopRegion: true });
  setStatus(`Loaded session ${name}`);
}

async function saveSession() {
  const name = sanitizeName(els.name.value, "untitled");
  if (!NAME_RE.test(name)) {
    setStatus("Session name must be 1-64 chars: letters, numbers, dot, underscore, hyphen", "error");
    return null;
  }
  state.session.name = name;
  try {
    const saved = await api(`/api/sessions/${encodeURIComponent(name)}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(state.session),
    });
    applySession(saved, { dirty: false });
    await refreshLists();
    els.saved.value = saved.name;
    setStatus(`Saved ${saved.name}`);
    return saved;
  } catch (err) {
    setStatus(err.message || "Save failed", "error");
    return null;
  }
}

async function exportWav() {
  setStatus("Exporting…", "busy");
  try {
    const rendered = await api("/api/render", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(state.session),
    });
    const a = document.createElement("a");
    a.href = rendered.url;
    a.download = `${state.session.name || "session"}.wav`;
    a.click();
    setStatus("Exported WAV");
  } catch (err) {
    setStatus(err.message || "Export failed", "error");
  }
}

function addLayer(type) {
  const duration = state.session.duration;
  const layer =
    type === "binaural"
      ? {
          id: uid("binaural"),
          type: "binaural",
          name: `Binaural ${state.session.layers.filter((l) => l.type === "binaural").length + 1}`,
          muted: false,
          carrier: constantCurve(duration, 200),
          beat: constantCurve(duration, 10),
          volume: constantCurve(duration, 0.4),
        }
      : {
          id: uid("noise"),
          type: "noise",
          name: `Noise ${state.session.layers.filter((l) => l.type === "noise").length + 1}`,
          muted: false,
          noise_type: "pink",
          volume: constantCurve(duration, 0.12),
        };
  state.session.layers.push(layer);
  state.selectedLayerId = layer.id;
  state.selectedCurve = type === "noise" ? "noise" : "beat";
  markDirty();
  applySession(state.session);
}

function playlistPayload() {
  const name = sanitizeName(els.playlistName.value, "untitled");
  state.playlist.name = name;
  state.playlist.shuffle = !!els.playlistShuffle.checked;
  state.playlist.loop = !!els.playlistLoop.checked;
  return {
    name,
    shuffle: state.playlist.shuffle,
    loop: state.playlist.loop,
    items: state.playlist.items.map((item) => ({ source: item.source, name: item.name })),
  };
}

function normalizePlaylistItem(item) {
  const source = item && item.source === "session" ? "session" : "preset";
  return { source, name: String((item && item.name) || "") };
}

function parseResolvedPlaylist(data, fallbackName) {
  const root = data && data.playlist && !data.items ? data.playlist : data || {};
  const playlist = {
    name: root.name || fallbackName || "untitled",
    shuffle: !!root.shuffle,
    loop: !!root.loop,
    items: (root.items || []).map(normalizePlaylistItem),
  };
  const rawTracks = (data && (data.tracks || data.resolved || data.sessions)) || [];
  const tracks = playlist.items.map((item, i) => {
    const row = rawTracks[i] || {};
    const error = row.error || row.detail || (row.ok === false || row.missing ? "missing" : null);
    const session = row.session || (row.layers ? row : null);
    if (error) return { ...item, session: null, error: String(error) };
    if (session && session.layers) return { ...item, session, error: null };
    return { ...item, session: null, error: null };
  });
  return { playlist, tracks };
}

async function resolvePlaylistItem(item) {
  const path =
    item.source === "preset"
      ? `/api/presets/${encodeURIComponent(item.name)}`
      : `/api/sessions/${encodeURIComponent(item.name)}`;
  try {
    const session = await api(path);
    return { source: item.source, name: item.name, session, error: null };
  } catch (err) {
    return { source: item.source, name: item.name, session: null, error: err.message || "missing" };
  }
}

async function hydrateResolved(items, hinted) {
  const resolved = [];
  for (let i = 0; i < items.length; i += 1) {
    const hint = hinted && hinted[i];
    if (hint && hint.session) resolved.push(hint);
    else if (hint && hint.error) resolved.push(hint);
    else resolved.push(await resolvePlaylistItem(items[i]));
  }
  state.playlistResolved = resolved;
}

function applyPlaylistToUi() {
  els.playlistName.value = state.playlist.name || "untitled";
  els.playlistShuffle.checked = !!state.playlist.shuffle;
  els.playlistLoop.checked = !!state.playlist.loop;
  renderPlaylist();
}

function remapPlaylistIndex(from, to) {
  if (state.playlistCurrent === from) state.playlistCurrent = to;
  else if (from < to && state.playlistCurrent > from && state.playlistCurrent <= to) state.playlistCurrent -= 1;
  else if (from > to && state.playlistCurrent >= to && state.playlistCurrent < from) state.playlistCurrent += 1;
  state.playOrder = state.playOrder.map((index) => {
    if (index === from) return to;
    if (from < to && index > from && index <= to) return index - 1;
    if (from > to && index >= to && index < from) return index + 1;
    return index;
  });
}

function renderPlaylist() {
  if (!els.playlistList) return;
  els.playlistList.innerHTML = "";
  const items = state.playlist.items;
  els.playlistEmpty.classList.toggle("playlist-empty-hidden", items.length > 0);
  items.forEach((item, index) => {
    const resolved = state.playlistResolved[index] || {};
    const broken = !!resolved.error;
    const li = document.createElement("li");
    li.className = `list-group-item${index === state.playlistCurrent && state.playlistActive ? " playing" : ""}${broken ? " broken" : ""}`;
    const copy = document.createElement("div");
    copy.className = "playlist-item-copy";
    const meta = broken
      ? `${item.source} · missing`
      : `${item.source}${resolved.session && resolved.session.duration ? ` · ${formatTime(resolved.session.duration)}` : ""}`;
    copy.innerHTML = `<div>${escapeHtml(item.name)}</div><div class="playlist-item-meta">${escapeHtml(meta)}</div>`;
    if (broken) {
      const badge = document.createElement("span");
      badge.className = "badge text-bg-danger";
      badge.textContent = "Missing";
      copy.appendChild(badge);
    }
    const actions = document.createElement("div");
    actions.className = "playlist-item-actions";
    const up = document.createElement("button");
    up.type = "button";
    up.className = "btn btn-outline-secondary btn-sm";
    up.textContent = "Up";
    up.disabled = index === 0;
    up.addEventListener("click", () => movePlaylistItem(index, index - 1));
    const down = document.createElement("button");
    down.type = "button";
    down.className = "btn btn-outline-secondary btn-sm";
    down.textContent = "Down";
    down.disabled = index === items.length - 1;
    down.addEventListener("click", () => movePlaylistItem(index, index + 1));
    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "btn btn-outline-danger btn-sm";
    remove.textContent = "Remove";
    remove.addEventListener("click", () => removePlaylistItem(index));
    actions.appendChild(up);
    actions.appendChild(down);
    actions.appendChild(remove);
    li.appendChild(copy);
    li.appendChild(actions);
    els.playlistList.appendChild(li);
  });
}

function buildPlayOrder({ reshuffle = false } = {}) {
  const n = state.playlist.items.length;
  const sequential = Array.from({ length: n }, (_v, i) => i);
  if (!state.playlist.shuffle) {
    state.playOrder = sequential;
    return;
  }
  if (!reshuffle && state.playOrder.length === n && state.playOrder.every((i) => i >= 0 && i < n)) return;
  for (let i = n - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    const swap = sequential[i];
    sequential[i] = sequential[j];
    sequential[j] = swap;
  }
  state.playOrder = sequential;
}

async function addPlaylistItem(source, name) {
  if (!name) return;
  const item = { source, name };
  state.playlist.items.push(item);
  state.playlistResolved.push(await resolvePlaylistItem(item));
  if (state.playlist.shuffle && state.playOrder.length === state.playlist.items.length - 1) {
    state.playOrder.push(state.playlist.items.length - 1);
  } else {
    buildPlayOrder();
  }
  renderPlaylist();
}

function movePlaylistItem(index, next) {
  if (next < 0 || next >= state.playlist.items.length) return;
  const items = state.playlist.items;
  const resolved = state.playlistResolved;
  const swapItem = items[index];
  items[index] = items[next];
  items[next] = swapItem;
  const swapResolved = resolved[index];
  resolved[index] = resolved[next];
  resolved[next] = swapResolved;
  remapPlaylistIndex(index, next);
  if (!state.playlist.shuffle) buildPlayOrder();
  renderPlaylist();
}

function removePlaylistItem(index) {
  const wasCurrent = state.playlistCurrent === index;
  state.playlist.items.splice(index, 1);
  state.playlistResolved.splice(index, 1);
  state.playOrder = state.playOrder.filter((i) => i !== index).map((i) => (i > index ? i - 1 : i));
  if (state.playlistCurrent > index) state.playlistCurrent -= 1;
  else if (wasCurrent) {
    if (state.playlistActive) leavePlaylistMode();
    state.playlistCurrent = -1;
  }
  if (state.playOrderIndex >= state.playOrder.length) state.playOrderIndex = Math.max(0, state.playOrder.length - 1);
  renderPlaylist();
}

async function addCurrentSessionToPlaylist() {
  const name = sanitizeName(els.name.value, "untitled");
  if (!NAME_RE.test(name)) {
    setStatus("Save the session with a valid name first", "error");
    return;
  }
  let sessions = [];
  let presets = [];
  try {
    sessions = await api("/api/sessions");
    presets = await api("/api/presets");
  } catch (err) {
    setStatus(err.message || "Could not check saved sessions", "error");
    return;
  }
  const inSessions = sessions.some((s) => s.name === name);
  const inPresets = presets.some((p) => p.name === name);
  if (!state.dirty && inSessions) {
    await addPlaylistItem("session", name);
    setStatus(`Added session ${name}`);
    return;
  }
  if (!state.dirty && inPresets) {
    await addPlaylistItem("preset", name);
    setStatus(`Added preset ${name}`);
    return;
  }
  const saved = await saveSession();
  if (!saved) {
    setStatus("Save the session first, then add it to the playlist", "error");
    return;
  }
  await addPlaylistItem("session", saved.name);
  setStatus(`Saved and added ${saved.name}`);
}

async function loadPlaylist(name) {
  leavePlaylistMode();
  let playlist;
  let hinted = null;
  try {
    const resolved = await api(`/api/playlists/${encodeURIComponent(name)}/resolve`);
    const parsed = parseResolvedPlaylist(resolved, name);
    playlist = parsed.playlist;
    hinted = parsed.tracks;
  } catch (err) {
    if (err.status && err.status !== 404) {
      setStatus(err.message || "Could not load playlist", "error");
      return;
    }
    try {
      const data = await api(`/api/playlists/${encodeURIComponent(name)}`);
      playlist = {
        name: data.name || name,
        shuffle: !!data.shuffle,
        loop: !!data.loop,
        items: (data.items || []).map(normalizePlaylistItem),
      };
    } catch (loadErr) {
      setStatus(loadErr.message || "Could not load playlist", "error");
      return;
    }
  }
  state.playlist = playlist;
  await hydrateResolved(playlist.items, hinted);
  state.playOrder = [];
  state.playlistCurrent = -1;
  applyPlaylistToUi();
  buildPlayOrder({ reshuffle: playlist.shuffle });
  setStatus(`Loaded playlist ${playlist.name}`);
}

async function savePlaylist() {
  const payload = playlistPayload();
  if (!NAME_RE.test(payload.name)) {
    setStatus("Playlist name must be 1-64 chars: letters, numbers, dot, underscore, hyphen", "error");
    return null;
  }
  try {
    const saved = await api(`/api/playlists/${encodeURIComponent(payload.name)}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    state.playlist.name = saved.name || payload.name;
    els.playlistName.value = state.playlist.name;
    await refreshPlaylists();
    els.playlistSelect.value = state.playlist.name;
    setStatus(`Saved playlist ${state.playlist.name}`);
    return saved;
  } catch (err) {
    setStatus(err.message || "Could not save playlist", "error");
    return null;
  }
}

async function exportPlaylist(kind) {
  if (!state.playlist.items.length) {
    setStatus("Add tracks before exporting", "error");
    return;
  }
  const payload = playlistPayload();
  const unnamed = kind === "tracks" ? "/api/playlists/export-tracks" : "/api/playlists/export-combined";
  const namedSuffix = kind === "tracks" ? "export-tracks" : "export-combined";
  const fallback = kind === "tracks" ? `${payload.name || "playlist"}-tracks.zip` : `${payload.name || "playlist"}.wav`;
  setStatus(kind === "tracks" ? "Exporting tracks…" : "Exporting combined WAV…", "busy");
  const postBody = {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  };
  try {
    try {
      const res = await fetch(unnamed, postBody);
      await downloadResponse(res, fallback);
    } catch (err) {
      if (err.status !== 404) throw err;
      const saved = await savePlaylist();
      if (!saved) throw new Error("Save the playlist before exporting");
      const named = `/api/playlists/${encodeURIComponent(payload.name)}/${namedSuffix}`;
      let res = await fetch(named, postBody);
      if (res.status === 404 || res.status === 405) res = await fetch(named);
      await downloadResponse(res, fallback);
    }
    setStatus(kind === "tracks" ? "Exported tracks" : "Exported combined WAV");
  } catch (err) {
    setStatus(err.message || "Playlist export failed", "error");
  }
}

async function ensureResolved(index) {
  const item = state.playlist.items[index];
  if (!item) return { error: "missing" };
  const current = state.playlistResolved[index];
  if (current && (current.session || current.error)) return current;
  const resolved = await resolvePlaylistItem(item);
  state.playlistResolved[index] = resolved;
  renderPlaylist();
  return resolved;
}

async function startPlaylistTrack(orderPos, gen) {
  if (gen !== state.playlistGen) return false;
  if (orderPos < 0 || orderPos >= state.playOrder.length) return false;
  const attempts = state.playOrder.length;
  let pos = orderPos;
  for (let n = 0; n < attempts; n += 1) {
    const itemIndex = state.playOrder[pos];
    const resolved = await ensureResolved(itemIndex);
    if (gen !== state.playlistGen) return false;
    if (resolved && resolved.session) {
      const session = resolved.session;
      const alreadyRendered =
        !state.dirty &&
        !!els.player.src &&
        sessionRenderKey(state.session) === sessionRenderKey(session);
      state.playlistActive = true;
      state.playOrderIndex = pos;
      state.playlistCurrent = itemIndex;
      els.loop.disabled = true;
      els.player.loop = false;
      els.player.pause();
      state.playing = false;
      state.playhead = 0;
      if (!alreadyRendered) {
        state.selectedLayerId = session.layers[0] ? session.layers[0].id : "master";
        state.selectedCurve = session.layers[0] ? (session.layers[0].type === "noise" ? "noise" : "beat") : "master";
        applySession(session, { dirty: true, fromPlaylist: true, clearLoopRegion: true });
      } else {
        seek(0);
      }
      renderPlaylist();
      if (gen !== state.playlistGen) return false;
      await play();
      return gen === state.playlistGen;
    }
    setStatus(`Skipping missing track ${state.playlist.items[itemIndex] ? state.playlist.items[itemIndex].name : ""}`, "error");
    pos += 1;
    if (pos >= state.playOrder.length) {
      if (state.playlist.loop) pos = 0;
      else break;
    }
    if (pos === orderPos) break;
  }
  leavePlaylistMode();
  setStatus("No playable tracks in the playlist", "error");
  return false;
}

async function playPlaylist() {
  if (state.rendering || state.playlistBusy) return;
  if (!state.playlist.items.length) {
    setStatus("Add tracks to the playlist first", "error");
    return;
  }
  state.playlistBusy = true;
  try {
    playlistPayload();
    state.playlistGen += 1;
    const gen = state.playlistGen;
    state.playlistActive = true;
    buildPlayOrder({ reshuffle: state.playlist.shuffle });
    await startPlaylistTrack(0, gen);
  } finally {
    state.playlistBusy = false;
  }
}

async function stepPlaylist(delta) {
  if (!state.playlist.items.length) return;
  if (state.rendering || state.playlistBusy) return;
  playlistPayload();
  if (!state.playOrder.length) buildPlayOrder({ reshuffle: state.playlist.shuffle });
  let pos = state.playOrderIndex;
  if (!state.playlistActive || pos < 0) {
    await playPlaylist();
    return;
  }
  pos += delta;
  if (pos < 0) {
    if (state.playlist.loop) pos = state.playOrder.length - 1;
    else {
      await startPlaylistTrack(0, state.playlistGen);
      return;
    }
  } else if (pos >= state.playOrder.length) {
    if (state.playlist.loop) pos = 0;
    else {
      leavePlaylistMode();
      els.player.pause();
      state.playing = false;
      setStatus("Playlist ended");
      return;
    }
  }
  state.playlistBusy = true;
  try {
    await startPlaylistTrack(pos, state.playlistGen);
  } finally {
    state.playlistBusy = false;
  }
}

async function advancePlaylistOnEnd() {
  if (!state.playlistActive) return;
  await stepPlaylist(1);
}

const graph = new window.TimelineGraph(els.canvas, {
  onSelect(layerId, curve, index) {
    state.selectedLayerId = layerId;
    state.selectedCurve = curve;
    state.selectedPoint = index;
    renderChrome();
  },
  onAddPoint(t, value) {
    addPoint(t, value);
  },
  onMovePoint(layerId, curve, index, t, value) {
    movePoint(layerId, curve, index, t, value);
  },
  onEditEnd() {
    renderChrome();
  },
  onSeek(t) {
    seek(t);
  },
  onLoopRegionChange(region) {
    state.loopRegion = region ? { start: region.start, end: region.end } : null;
    renderLoopRegionUi();
    syncAudioLoop();
  },
});

els.play.addEventListener("click", play);
els.pause.addEventListener("click", pause);
els.stop.addEventListener("click", stop);
els.loop.addEventListener("change", () => {
  if (state.playlistActive) {
    els.loop.checked = false;
    els.player.loop = false;
    return;
  }
  syncAudioLoop();
});
els.clearRegion.addEventListener("click", () => clearLoopRegion());
els.save.addEventListener("click", saveSession);
els.exportBtn.addEventListener("click", exportWav);
els.fresh.addEventListener("click", async () => {
  leavePlaylistMode();
  const session = await api("/api/defaults");
  state.playhead = 0;
  state.selectedLayerId = session.layers[0].id;
  state.selectedCurve = "beat";
  applySession(session, { clearLoopRegion: true });
  setStatus("New session");
});
els.addBinaural.addEventListener("click", () => addLayer("binaural"));
els.addNoise.addEventListener("click", () => addLayer("noise"));
els.preset.addEventListener("change", () => {
  if (els.preset.value) loadPreset(els.preset.value);
  els.preset.value = "";
});
els.saved.addEventListener("change", () => {
  if (els.saved.value) loadSaved(els.saved.value);
});
els.name.addEventListener("change", () => {
  if (state.session) state.session.name = els.name.value.trim() || "untitled";
});
els.duration.addEventListener("change", async () => {
  try {
    const session = await api("/api/resize", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ session: state.session, duration: Number(els.duration.value) }),
    });
    applySession(session);
  } catch (err) {
    setStatus(err.message || "Could not change duration", "error");
  }
});
els.sampleRate.addEventListener("change", () => {
  state.session.sample_rate = Number(els.sampleRate.value);
  markDirty();
});

els.playlistSelect.addEventListener("change", () => {
  if (els.playlistSelect.value) loadPlaylist(els.playlistSelect.value);
});
els.playlistName.addEventListener("change", () => {
  state.playlist.name = sanitizeName(els.playlistName.value, "untitled");
  els.playlistName.value = state.playlist.name;
});
els.playlistSave.addEventListener("click", savePlaylist);
els.playlistAddPresetBtn.addEventListener("click", async () => {
  const name = els.playlistAddPreset.value;
  if (!name) return;
  await addPlaylistItem("preset", name);
  els.playlistAddPreset.value = "";
});
els.playlistAddSessionBtn.addEventListener("click", async () => {
  const name = els.playlistAddSession.value;
  if (!name) return;
  await addPlaylistItem("session", name);
  els.playlistAddSession.value = "";
});
els.playlistAddCurrent.addEventListener("click", addCurrentSessionToPlaylist);
els.playlistPlay.addEventListener("click", playPlaylist);
els.playlistPrev.addEventListener("click", () => stepPlaylist(-1));
els.playlistNext.addEventListener("click", () => stepPlaylist(1));
els.playlistShuffle.addEventListener("change", () => {
  state.playlist.shuffle = els.playlistShuffle.checked;
  if (state.playlist.shuffle) buildPlayOrder({ reshuffle: true });
  else buildPlayOrder();
});
els.playlistLoop.addEventListener("change", () => {
  state.playlist.loop = els.playlistLoop.checked;
});
els.playlistExportTracks.addEventListener("click", () => exportPlaylist("tracks"));
els.playlistExportCombined.addEventListener("click", () => exportPlaylist("combined"));

els.player.addEventListener("timeupdate", () => {
  syncPlayheadFromPlayer();
});
els.player.addEventListener("ended", async () => {
  if (state.playlistActive) {
    await advancePlaylistOnEnd();
    return;
  }
  if (regionLoopActive()) {
    seek(state.loopRegion.start);
    try {
      await els.player.play();
      state.playing = true;
    } catch (err) {
      state.playing = false;
      setStatus(err.message || "Playback failed", "error");
    }
    return;
  }
  if (els.loop.checked) return;
  state.playing = false;
  state.playhead = state.session.duration;
  graph.setPlayhead(state.playhead);
  setStatus("Ended");
  renderTime();
});

window.addEventListener("keydown", (event) => {
  if (event.target && ["INPUT", "SELECT", "TEXTAREA"].includes(event.target.tagName)) return;
  if (event.code === "Space") {
    event.preventDefault();
    if (state.playing) pause();
    else play();
  } else if (event.key === "Delete" || event.key === "Backspace") {
    event.preventDefault();
    deleteSelectedPoint();
  }
});

function tick() {
  if (state.playing) syncPlayheadFromPlayer();
  requestAnimationFrame(tick);
}

function applyTheme(theme) {
  document.documentElement.setAttribute("data-bs-theme", theme);
  localStorage.setItem("pyneural-theme", theme);
  graph.draw();
}

function initShell() {
  const saved = localStorage.getItem("pyneural-theme");
  const theme = saved === "light" || saved === "dark" ? saved : "dark";
  applyTheme(theme);
  document.addEventListener("DOMContentLoaded", () => applyTheme(theme));
  window.addEventListener("load", () => applyTheme(theme));
  if (els.theme) {
    els.theme.addEventListener("click", () => {
      const next = document.documentElement.getAttribute("data-bs-theme") === "dark" ? "light" : "dark";
      applyTheme(next);
    });
  }
  const sidebar = document.querySelector(".sidebar-wrapper");
  const os = window.OverlayScrollbarsGlobal && window.OverlayScrollbarsGlobal.OverlayScrollbars;
  if (sidebar && os) {
    os(sidebar, {
      scrollbars: { theme: "os-theme-light", autoHide: "leave", clickScroll: true },
    });
  }
  document.querySelectorAll('[data-lte-toggle="sidebar"]').forEach((el) => {
    el.addEventListener("click", () => setTimeout(() => graph.resize(), 280));
  });
}

async function boot() {
  initShell();
  graph.setVisible(state.visible);
  applyPlaylistToUi();
  await refreshLists();
  const session = await api("/api/presets/demo");
  state.selectedLayerId = session.layers[0].id;
  state.selectedCurve = "beat";
  applySession(session, { clearLoopRegion: true });
  setStatus("Loaded demo preset");
  requestAnimationFrame(tick);
}

boot().catch((err) => setStatus(err.message || "Failed to start", "error"));
