/* Pyneural editor: layers, transport, presets, save/load. */

const CURVE_LABELS = {
  carrier: "Carrier",
  beat: "Beat",
  volume: "Volume",
  noise: "Noise vol",
  master: "Master",
};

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
  time: document.getElementById("time-label"),
  status: document.getElementById("status-label"),
  player: document.getElementById("player"),
  canvas: document.getElementById("graph"),
  theme: document.getElementById("btn-theme"),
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

function markDirty() {
  state.dirty = true;
  if (state.playing) {
    els.player.pause();
    state.playing = false;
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
    throw new Error(detail);
  }
  const type = res.headers.get("content-type") || "";
  if (type.includes("application/json")) return res.json();
  return res;
}

function applySession(session, { dirty = true } = {}) {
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
  if (dirty) markDirty();
  graph.setSession(session);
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

async function renderAudio() {
  state.rendering = true;
  setStatus("Rendering…", "busy");
  els.play.disabled = true;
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
  }
}

async function play() {
  if (!state.session || state.rendering) return;
  try {
    if (state.dirty || !els.player.src) await renderAudio();
    els.player.loop = els.loop.checked;
    els.player.currentTime = state.playhead >= state.session.duration - 0.05 ? 0 : state.playhead;
    await els.player.play();
    state.playing = true;
    setStatus("Playing");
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
  els.player.pause();
  els.player.currentTime = 0;
  state.playing = false;
  seek(0);
  setStatus("Stopped");
}

async function refreshLists() {
  const presets = await api("/api/presets");
  els.preset.innerHTML = `<option value="">Load preset…</option>` + presets.map((p) => `<option value="${escapeHtml(p.name)}">${escapeHtml(p.label)}</option>`).join("");
  const sessions = await api("/api/sessions");
  els.saved.innerHTML = `<option value="">Load session…</option>` + sessions.map((s) => `<option value="${escapeHtml(s.name)}">${escapeHtml(s.name)}</option>`).join("");
}

async function loadPreset(name) {
  const session = await api(`/api/presets/${name}`);
  state.playhead = 0;
  state.selectedLayerId = session.layers[0] ? session.layers[0].id : "master";
  applySession(session);
  setStatus(`Loaded preset ${name}`);
}

async function loadSaved(name) {
  const session = await api(`/api/sessions/${name}`);
  state.playhead = 0;
  state.selectedLayerId = session.layers[0] ? session.layers[0].id : "master";
  applySession(session);
  setStatus(`Loaded session ${name}`);
}

async function saveSession() {
  const name = (els.name.value.trim() || "untitled").replace(/\s+/g, "-");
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
  } catch (err) {
    setStatus(err.message || "Save failed", "error");
  }
}

async function exportWav() {
  setStatus("Exporting…", "busy");
  try {
    const res = await fetch("/api/export", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(state.session),
    });
    if (!res.ok) throw new Error("Export failed");
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${state.session.name || "session"}.wav`;
    a.click();
    URL.revokeObjectURL(url);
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
});

els.play.addEventListener("click", play);
els.pause.addEventListener("click", pause);
els.stop.addEventListener("click", stop);
els.loop.addEventListener("change", () => {
  els.player.loop = els.loop.checked;
});
els.save.addEventListener("click", saveSession);
els.exportBtn.addEventListener("click", exportWav);
els.fresh.addEventListener("click", async () => {
  const session = await api("/api/defaults");
  state.playhead = 0;
  state.selectedLayerId = session.layers[0].id;
  state.selectedCurve = "beat";
  applySession(session);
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

els.player.addEventListener("timeupdate", () => {
  if (!state.playing) return;
  state.playhead = els.player.currentTime;
  graph.setPlayhead(state.playhead);
  renderReadout();
  renderTime();
});
els.player.addEventListener("ended", () => {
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
  if (state.playing) {
    state.playhead = els.player.currentTime;
    graph.setPlayhead(state.playhead);
    renderReadout();
    renderTime();
  }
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
  await refreshLists();
  const session = await api("/api/presets/demo");
  state.selectedLayerId = session.layers[0].id;
  state.selectedCurve = "beat";
  applySession(session);
  setStatus("Loaded demo preset");
  requestAnimationFrame(tick);
}

boot().catch((err) => setStatus(err.message || "Failed to start", "error"));
