/* Timeline graph: draw and edit session curves. */

const BANDS = [
  { name: "delta", lo: 0.5, hi: 4, token: "info" },
  { name: "theta", lo: 4, hi: 8, token: "purple" },
  { name: "alpha", lo: 8, hi: 13, token: "success" },
  { name: "beta", lo: 13, hi: 30, token: "warning" },
  { name: "gamma", lo: 30, hi: 50, token: "danger" },
];

function cssVar(name, fallback) {
  const value = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return value || fallback;
}

function readTheme() {
  const body = getComputedStyle(document.body);
  return {
    bg: cssVar("--bs-body-bg", "#212529"),
    card: cssVar("--bs-tertiary-bg", cssVar("--bs-body-bg", "#2b3035")),
    ink: cssVar("--bs-body-color", "#dee2e6"),
    muted: cssVar("--bs-secondary-color", "#adb5bd"),
    line: cssVar("--bs-border-color", "#495057"),
    primary: cssVar("--bs-primary", "#0d6efd"),
    info: cssVar("--bs-info", "#0dcaf0"),
    success: cssVar("--bs-success", "#198754"),
    warning: cssVar("--bs-warning", "#ffc107"),
    danger: cssVar("--bs-danger", "#dc3545"),
    purple: cssVar("--bs-purple", "#6f42c1"),
    font: body.fontFamily || "system-ui, sans-serif",
  };
}

function parseColor(color) {
  const raw = String(color || "").trim();
  if (raw.startsWith("#")) {
    const hex = raw.slice(1);
    const full = hex.length === 3 ? hex.split("").map((c) => c + c).join("") : hex;
    return {
      r: parseInt(full.slice(0, 2), 16),
      g: parseInt(full.slice(2, 4), 16),
      b: parseInt(full.slice(4, 6), 16),
    };
  }
  const match = raw.match(/rgba?\(([^)]+)\)/);
  if (match) {
    const parts = match[1].split(",").map((p) => Number(p.trim()));
    return { r: parts[0], g: parts[1], b: parts[2] };
  }
  return { r: 13, g: 110, b: 253 };
}

function withAlpha(color, alpha) {
  const { r, g, b } = parseColor(color);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

function interpolate(points, t) {
  if (!points || !points.length) return 0;
  if (t <= points[0].t) return points[0].value;
  const last = points[points.length - 1];
  if (t >= last.t) return last.value;
  for (let i = 1; i < points.length; i += 1) {
    const a = points[i - 1];
    const b = points[i];
    if (t <= b.t) {
      const span = b.t - a.t || 1;
      return lerp(a.value, b.value, (t - a.t) / span);
    }
  }
  return last.value;
}

function curveBounds(kind) {
  if (kind === "carrier") return [40, 1000];
  if (kind === "beat") return [0.1, 50];
  return [0, 1];
}

const MIN_LOOP_REGION = 0.25;
const LOOP_HANDLE_HIT = 8;

function copyLoopRegion(region) {
  if (!region) return null;
  return { start: region.start, end: region.end };
}

function sameLoopRegion(a, b) {
  if (!a && !b) return true;
  if (!a || !b) return false;
  return Math.abs(a.start - b.start) < 1e-9 && Math.abs(a.end - b.end) < 1e-9;
}

function normalizeLoopRegion(region, duration, { expandTiny = false, origin = null, current = null } = {}) {
  if (!region && origin == null) return null;
  const dur = Math.max(0, Number(duration) || 0);
  if (dur < MIN_LOOP_REGION) return null;

  let start;
  let end;
  if (origin != null && current != null) {
    start = Math.min(origin, current);
    end = Math.max(origin, current);
  } else if (region) {
    start = Number(region.start);
    end = Number(region.end);
    if (!Number.isFinite(start) || !Number.isFinite(end)) return null;
    if (start > end) {
      const swap = start;
      start = end;
      end = swap;
    }
  } else {
    return null;
  }

  start = clamp(start, 0, dur);
  end = clamp(end, 0, dur);

  if (end - start < MIN_LOOP_REGION) {
    if (!expandTiny) return null;
    if (origin != null && current != null && current < origin) {
      end = clamp(origin, 0, dur);
      start = end - MIN_LOOP_REGION;
      if (start < 0) {
        start = 0;
        end = MIN_LOOP_REGION;
      }
    } else {
      start = clamp(origin != null ? origin : start, 0, dur);
      end = start + MIN_LOOP_REGION;
      if (end > dur) {
        end = dur;
        start = dur - MIN_LOOP_REGION;
      }
    }
    start = clamp(start, 0, dur);
    end = clamp(end, 0, dur);
  }

  if (end - start < MIN_LOOP_REGION - 1e-9) return null;
  return { start, end };
}

class TimelineGraph {
  constructor(canvas, handlers) {
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d");
    this.handlers = handlers || {};
    this.session = null;
    this.selectedLayerId = null;
    this.selectedCurve = "beat";
    this.selectedPoint = null;
    this.visible = {
      carrier: true,
      beat: true,
      volume: true,
      noise: true,
      master: true,
    };
    this.playhead = 0;
    this.drag = null;
    this.seekDrag = false;
    this.hoverPoint = null;
    this.loopRegion = null;
    this.loopPreview = null;
    this.loopDrag = null;
    this.pad = { l: 112, r: 52, t: 18, b: 32 };
    this._bind();
    this.resize();
  }

  _bind() {
    this.canvas.addEventListener("mousedown", (e) => this._onDown(e));
    window.addEventListener("mousemove", (e) => this._onMove(e));
    window.addEventListener("mouseup", (e) => this._onUp(e));
    this.canvas.addEventListener("mousemove", (e) => this._onHover(e));
    window.addEventListener("resize", () => this.resize());
    if (window.ResizeObserver) {
      this._resizeObserver = new ResizeObserver(() => this.resize());
      this._resizeObserver.observe(this.canvas.parentElement);
    }
  }

  theme() {
    return readTheme();
  }

  layerPalette() {
    const theme = this.theme();
    return [theme.primary, theme.info, theme.success, theme.warning, theme.danger, theme.purple];
  }

  resize() {
    const wrap = this.canvas.parentElement;
    const dpr = window.devicePixelRatio || 1;
    const w = Math.max(320, wrap.clientWidth);
    const h = Math.max(280, wrap.clientHeight);
    this.canvas.width = Math.floor(w * dpr);
    this.canvas.height = Math.floor(h * dpr);
    this.canvas.style.width = `${w}px`;
    this.canvas.style.height = `${h}px`;
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.width = w;
    this.height = h;
    this.draw();
  }

  setSession(session) {
    this.session = session;
    this.loopPreview = null;
    this.loopDrag = null;
    this._clampLoopRegionToSession();
    this.draw();
  }

  setLoopRegion(region) {
    this.loopPreview = null;
    if (!region) {
      this.loopRegion = null;
    } else {
      let start = Number(region.start);
      let end = Number(region.end);
      if (!Number.isFinite(start) || !Number.isFinite(end)) {
        this.loopRegion = null;
      } else {
        if (start > end) {
          const swap = start;
          start = end;
          end = swap;
        }
        if (this.session) {
          const dur = this.duration();
          start = clamp(start, 0, dur);
          end = clamp(end, 0, dur);
        }
        this.loopRegion = end > start ? { start, end } : null;
      }
    }
    this.draw();
  }

  getLoopRegion() {
    return copyLoopRegion(this.loopRegion);
  }

  _emitLoopRegionChange() {
    if (this.handlers.onLoopRegionChange) {
      this.handlers.onLoopRegionChange(this.getLoopRegion());
    }
  }

  _setLoopRegionFromUser(region) {
    const next = region ? copyLoopRegion(region) : null;
    if (sameLoopRegion(this.loopRegion, next)) {
      this.loopRegion = next;
      return false;
    }
    this.loopRegion = next;
    this._emitLoopRegionChange();
    return true;
  }

  _clampLoopRegionToSession() {
    if (!this.loopRegion) return;
    if (!this.session) return;
    const next = normalizeLoopRegion(this.loopRegion, this.duration(), { expandTiny: false });
    if (sameLoopRegion(this.loopRegion, next)) {
      this.loopRegion = next;
      return;
    }
    this.loopRegion = next;
    this._emitLoopRegionChange();
  }

  loopHandlePos(which) {
    const region = this._activeLoopRegion();
    if (!region) return null;
    const r = this.plotRect();
    const t = which === "start" ? region.start : region.end;
    const x = this.xOf(t);
    return {
      x,
      topY: r.y + 5,
      axisY: r.y + r.h + 4,
    };
  }

  hitLoopHandle(x, y) {
    if (!this._activeLoopRegion() || !this.session) return null;
    const r = this.plotRect();
    const onTop = y >= r.y - 10 && y <= r.y + 18;
    const onAxis = y >= r.y + r.h - 4 && y <= r.y + r.h + 18;
    if (!onTop && !onAxis) return null;

    const start = this.loopHandlePos("start");
    const end = this.loopHandlePos("end");
    const dStart = Math.abs(x - start.x);
    const dEnd = Math.abs(x - end.x);
    const hitStart = dStart <= LOOP_HANDLE_HIT;
    const hitEnd = dEnd <= LOOP_HANDLE_HIT;
    if (hitStart && hitEnd) return dStart <= dEnd ? "start" : "end";
    if (hitStart) return "start";
    if (hitEnd) return "end";
    return null;
  }

  _adjustLoopHandle(which, t) {
    if (!this.loopRegion) return;
    const dur = this.duration();
    if (dur < MIN_LOOP_REGION) {
      this._setLoopRegionFromUser(null);
      return;
    }
    let start = this.loopRegion.start;
    let end = this.loopRegion.end;
    if (which === "start") {
      start = clamp(t, 0, end - MIN_LOOP_REGION);
    } else {
      end = clamp(t, start + MIN_LOOP_REGION, dur);
    }
    this._setLoopRegionFromUser({ start, end });
  }

  setSelection(layerId, curve, pointIndex) {
    this.selectedLayerId = layerId;
    this.selectedCurve = curve;
    this.selectedPoint = pointIndex;
    this.draw();
  }

  setVisible(visible) {
    this.visible = { ...this.visible, ...visible };
    this.draw();
  }

  setPlayhead(t) {
    this.playhead = t;
    this.draw();
  }

  plotRect() {
    return {
      x: this.pad.l,
      y: this.pad.t,
      w: this.width - this.pad.l - this.pad.r,
      h: this.height - this.pad.t - this.pad.b,
    };
  }

  duration() {
    return this.session ? this.session.duration : 1;
  }

  visibleFreqKinds() {
    const kinds = [];
    if (!this.session) return kinds;
    const hasBinaural = this.session.layers.some((l) => l.type === "binaural");
    if (hasBinaural && this.visible.carrier) kinds.push("carrier");
    if (hasBinaural && this.visible.beat) kinds.push("beat");
    return kinds;
  }

  freqRange(kind) {
    const values = [];
    if (!this.session) return kind === "beat" ? [0, 50] : [100, 300];
    for (const layer of this.session.layers) {
      if (layer.type !== "binaural") continue;
      for (const p of layer[kind] || []) values.push(p.value);
    }
    if (!values.length) return kind === "beat" ? [0, 50] : [100, 300];
    let lo = Math.min(...values);
    let hi = Math.max(...values);
    if (kind === "beat") {
      lo = 0;
      hi = Math.max(50, hi + 2);
    } else {
      const pad = Math.max(20, (hi - lo) * 0.15);
      lo = Math.max(40, lo - pad);
      hi = Math.min(1000, hi + pad);
      if (hi - lo < 40) {
        const mid = (hi + lo) / 2;
        lo = Math.max(40, mid - 20);
        hi = Math.min(1000, mid + 20);
      }
    }
    return [lo, hi];
  }

  xOf(t) {
    const r = this.plotRect();
    return r.x + (t / this.duration()) * r.w;
  }

  tOf(x) {
    const r = this.plotRect();
    return clamp(((x - r.x) / r.w) * this.duration(), 0, this.duration());
  }

  yOfFreq(value, kind) {
    const r = this.plotRect();
    const [lo, hi] = this.freqRange(kind);
    const n = (value - lo) / (hi - lo || 1);
    return r.y + (1 - n) * r.h;
  }

  freqOfY(y, kind) {
    const r = this.plotRect();
    const [lo, hi] = this.freqRange(kind);
    const n = 1 - (y - r.y) / r.h;
    return clamp(lo + n * (hi - lo), ...curveBounds(kind));
  }

  yOfAmp(value) {
    const r = this.plotRect();
    return r.y + (1 - clamp(value, 0, 1)) * r.h;
  }

  ampOfY(y) {
    const r = this.plotRect();
    return clamp(1 - (y - r.y) / r.h, 0, 1);
  }

  yOf(kind, value) {
    if (kind === "carrier" || kind === "beat") return this.yOfFreq(value, kind);
    return this.yOfAmp(value);
  }

  valueOfY(kind, y) {
    if (kind === "carrier" || kind === "beat") return this.freqOfY(y, kind);
    return this.ampOfY(y);
  }

  layerColor(layer, index) {
    const palette = this.layerPalette();
    return palette[index % palette.length];
  }

  curvePoints(layer, curve) {
    if (curve === "master") return this.session.master_volume;
    if (curve === "noise") return layer.volume;
    return layer[curve];
  }

  iterCurves() {
    const out = [];
    if (!this.session) return out;
    this.session.layers.forEach((layer, index) => {
      const color = this.layerColor(layer, index);
      if (layer.type === "binaural") {
        if (this.visible.carrier) out.push({ layer, curve: "carrier", color, points: layer.carrier });
        if (this.visible.beat) out.push({ layer, curve: "beat", color, points: layer.beat });
        if (this.visible.volume) out.push({ layer, curve: "volume", color, points: layer.volume });
      } else if (this.visible.noise) {
        out.push({ layer, curve: "noise", color, points: layer.volume });
      }
    });
    if (this.visible.master) {
      out.push({
        layer: { id: "master", type: "master", name: "Master" },
        curve: "master",
        color: this.theme().ink,
        points: this.session.master_volume,
      });
    }
    return out;
  }

  hitPoint(mx, my) {
    const curves = this.iterCurves();
    let best = null;
    let bestD = 10;
    for (const item of curves) {
      item.points.forEach((p, index) => {
        const dx = this.xOf(p.t) - mx;
        const dy = this.yOf(item.curve, p.value) - my;
        const d = Math.hypot(dx, dy);
        if (d < bestD) {
          bestD = d;
          best = { ...item, index, point: p };
        }
      });
    }
    return best;
  }

  localPos(event) {
    const rect = this.canvas.getBoundingClientRect();
    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  }

  inPlot(x, y) {
    const r = this.plotRect();
    return x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h;
  }

  _onDown(event) {
    if (!this.session || event.button !== 0) return;
    const { x, y } = this.localPos(event);

    const handle = this.hitLoopHandle(x, y);
    if (handle) {
      this.loopDrag = { kind: "handle", which: handle };
      this.canvas.style.cursor = "ew-resize";
      this._adjustLoopHandle(handle, this.tOf(x));
      this.draw();
      return;
    }

    if (event.shiftKey && this.inPlot(x, y)) {
      const t = this.tOf(x);
      this.loopDrag = { kind: "select", origin: t, current: t };
      this.loopPreview = { start: t, end: t };
      this.canvas.style.cursor = "col-resize";
      this.draw();
      return;
    }

    const playX = this.xOf(this.playhead);
    const onAxis = y >= this.plotRect().y + this.plotRect().h;
    if (onAxis || Math.abs(x - playX) <= 7 || event.altKey) {
      this.seekDrag = true;
      if (this.handlers.onSeek) this.handlers.onSeek(this.tOf(x));
      return;
    }
    const hit = this.hitPoint(x, y);
    if (hit) {
      this.selectedLayerId = hit.layer.id;
      this.selectedCurve = hit.curve;
      this.selectedPoint = hit.index;
      this.drag = {
        layerId: hit.layer.id,
        curve: hit.curve,
        index: hit.index,
        moved: false,
      };
      if (this.handlers.onSelect) this.handlers.onSelect(hit.layer.id, hit.curve, hit.index);
      this.draw();
      return;
    }
    if (!this.inPlot(x, y)) {
      if (this.handlers.onSeek) this.handlers.onSeek(this.tOf(x));
      return;
    }
    if (this.handlers.onAddPoint) {
      const t = this.tOf(x);
      const value = this.valueOfY(this.selectedCurve, y);
      this.handlers.onAddPoint(t, value);
    }
  }

  _onMove(event) {
    if (this.loopDrag && this.session) {
      const { x } = this.localPos(event);
      const t = this.tOf(x);
      if (this.loopDrag.kind === "handle") {
        this.canvas.style.cursor = "ew-resize";
        this._adjustLoopHandle(this.loopDrag.which, t);
        this.draw();
        return;
      }
      if (this.loopDrag.kind === "select") {
        this.loopDrag.current = t;
        this.loopPreview = {
          start: Math.min(this.loopDrag.origin, t),
          end: Math.max(this.loopDrag.origin, t),
        };
        this.canvas.style.cursor = "col-resize";
        this.draw();
        return;
      }
    }
    if (this.seekDrag && this.session) {
      const { x } = this.localPos(event);
      if (this.handlers.onSeek) this.handlers.onSeek(this.tOf(x));
      return;
    }
    if (!this.drag || !this.session) return;
    const { x, y } = this.localPos(event);
    const t = this.tOf(x);
    const value = this.valueOfY(this.drag.curve, y);
    this.drag.moved = true;
    if (this.handlers.onMovePoint) {
      this.handlers.onMovePoint(this.drag.layerId, this.drag.curve, this.drag.index, t, value);
    }
  }

  _onUp() {
    if (this.loopDrag) {
      const drag = this.loopDrag;
      this.loopDrag = null;
      this.loopPreview = null;
      if (drag.kind === "select") {
        const next = normalizeLoopRegion(null, this.duration(), {
          expandTiny: true,
          origin: drag.origin,
          current: drag.current,
        });
        this._setLoopRegionFromUser(next);
      }
      this.draw();
      return;
    }
    if (this.seekDrag) {
      this.seekDrag = false;
      return;
    }
    if (!this.drag) return;
    if (this.handlers.onEditEnd) this.handlers.onEditEnd();
    this.drag = null;
  }

  _onHover(event) {
    if (this.drag || this.seekDrag || this.loopDrag) return;
    const { x, y } = this.localPos(event);
    const handle = this.hitLoopHandle(x, y);
    if (handle) {
      this.hoverPoint = null;
      this.canvas.style.cursor = "ew-resize";
      this.draw();
      return;
    }
    const hit = this.hitPoint(x, y);
    this.hoverPoint = hit;
    this.canvas.style.cursor = hit ? "grab" : this.inPlot(x, y) ? "crosshair" : "pointer";
    this.draw();
  }

  draw() {
    const ctx = this.ctx;
    if (!ctx || !this.width) return;
    const theme = this.theme();
    ctx.clearRect(0, 0, this.width, this.height);
    ctx.fillStyle = theme.bg;
    ctx.fillRect(0, 0, this.width, this.height);
    if (!this.session) return;

    const r = this.plotRect();
    this._drawBands(ctx, r);
    this._drawGrid(ctx, r);
    this._drawAxes(ctx, r);
    this._drawLoopRegion(ctx, r);
    for (const item of this.iterCurves()) this._drawCurve(ctx, item);
    this._drawPlayhead(ctx, r);
    this._drawLoopHandles(ctx, r);
  }

  _activeLoopRegion() {
    return this.loopPreview || this.loopRegion;
  }

  _drawLoopRegion(ctx, r) {
    const region = this._activeLoopRegion();
    if (!region) return;
    const theme = this.theme();
    const x1 = this.xOf(region.start);
    const x2 = this.xOf(region.end);
    const w = Math.max(1, x2 - x1);
    ctx.fillStyle = withAlpha(theme.info, 0.18);
    ctx.fillRect(x1, r.y, w, r.h);
    ctx.strokeStyle = withAlpha(theme.primary, 0.9);
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(x1, r.y);
    ctx.lineTo(x1, r.y + r.h);
    ctx.moveTo(x2, r.y);
    ctx.lineTo(x2, r.y + r.h);
    ctx.stroke();
  }

  _drawLoopHandles(ctx, r) {
    const region = this._activeLoopRegion();
    if (!region) return;
    const theme = this.theme();
    const edges = [region.start, region.end];
    for (const t of edges) {
      const x = this.xOf(t);
      ctx.fillStyle = theme.primary;
      ctx.strokeStyle = theme.bg;
      ctx.lineWidth = 1;
      ctx.fillRect(x - 5, r.y - 1, 10, 12);
      ctx.strokeRect(x - 5, r.y - 1, 10, 12);
      ctx.fillRect(x - 5, r.y + r.h - 2, 10, 12);
      ctx.strokeRect(x - 5, r.y + r.h - 2, 10, 12);
    }
  }

  _drawBands(ctx, r) {
    if (!this.visible.beat) return;
    const [lo, hi] = this.freqRange("beat");
    const theme = this.theme();
    for (const band of BANDS) {
      const topV = Math.min(hi, band.hi);
      const botV = Math.max(lo, band.lo);
      if (topV <= botV) continue;
      const y1 = this.yOfFreq(topV, "beat");
      const y2 = this.yOfFreq(botV, "beat");
      ctx.fillStyle = withAlpha(theme[band.token], 0.12);
      ctx.fillRect(r.x, y1, r.w, y2 - y1);
      ctx.fillStyle = withAlpha(theme.ink, 0.45);
      ctx.font = `11px ${theme.font}`;
      ctx.fillText(band.name, r.x + 6, y1 + 12);
    }
  }

  _drawGrid(ctx, r) {
    ctx.strokeStyle = withAlpha(this.theme().line, 0.7);
    ctx.lineWidth = 1;
    const duration = this.duration();
    const step = duration > 180 ? 60 : duration > 60 ? 10 : 5;
    for (let t = 0; t <= duration + 1e-6; t += step) {
      const x = this.xOf(t);
      ctx.beginPath();
      ctx.moveTo(x, r.y);
      ctx.lineTo(x, r.y + r.h);
      ctx.stroke();
    }
    for (let i = 0; i <= 4; i += 1) {
      const y = r.y + (r.h * i) / 4;
      ctx.beginPath();
      ctx.moveTo(r.x, y);
      ctx.lineTo(r.x + r.w, y);
      ctx.stroke();
    }
  }

  _drawAxes(ctx, r) {
    const theme = this.theme();
    ctx.strokeStyle = theme.line;
    ctx.strokeRect(r.x, r.y, r.w, r.h);
    ctx.fillStyle = theme.muted;
    ctx.font = `11px ${theme.font}`;

    const duration = this.duration();
    const step = duration > 180 ? 60 : duration > 60 ? 10 : 5;
    for (let t = 0; t <= duration + 1e-6; t += step) {
      const x = this.xOf(t);
      const label = t >= 60 ? `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, "0")}` : `${t}s`;
      ctx.fillText(label, x - 10, r.y + r.h + 18);
    }

    const kinds = this.visibleFreqKinds();
    const leftKind = kinds.includes("beat") ? "beat" : kinds[0];
    if (leftKind) {
      const [lo, hi] = this.freqRange(leftKind);
      for (let i = 0; i <= 4; i += 1) {
        const value = hi - ((hi - lo) * i) / 4;
        const y = this.yOfFreq(value, leftKind);
        ctx.fillText(value.toFixed(0), 8, y + 4);
      }
      ctx.save();
      ctx.translate(14, r.y + r.h / 2);
      ctx.rotate(-Math.PI / 2);
      ctx.fillText(leftKind === "beat" ? "Beat Hz" : "Carrier Hz", -28, 0);
      ctx.restore();
    }

    if (kinds.includes("carrier") && kinds.includes("beat")) {
      const [lo, hi] = this.freqRange("carrier");
      ctx.fillStyle = theme.primary;
      for (let i = 0; i <= 4; i += 1) {
        const value = hi - ((hi - lo) * i) / 4;
        const y = this.yOfFreq(value, "carrier");
        ctx.fillText(value.toFixed(0), 68, y + 4);
      }
      ctx.strokeStyle = withAlpha(theme.line, 0.8);
      ctx.beginPath();
      ctx.moveTo(58, r.y);
      ctx.lineTo(58, r.y + r.h);
      ctx.stroke();
    }

    ctx.fillStyle = theme.muted;
    for (let i = 0; i <= 4; i += 1) {
      const value = 1 - i / 4;
      const y = this.yOfAmp(value);
      ctx.fillText(value.toFixed(2), r.x + r.w + 8, y + 4);
    }
    ctx.save();
    ctx.translate(this.width - 12, r.y + r.h / 2);
    ctx.rotate(-Math.PI / 2);
    ctx.fillText("Amp", -12, 0);
    ctx.restore();
  }

  _drawCurve(ctx, item) {
    const selected =
      item.layer.id === this.selectedLayerId && item.curve === this.selectedCurve;
    ctx.beginPath();
    item.points.forEach((p, i) => {
      const x = this.xOf(p.t);
      const y = this.yOf(item.curve, p.value);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.strokeStyle = item.color;
    ctx.globalAlpha = item.layer.muted ? 0.35 : selected ? 1 : 0.7;
    ctx.lineWidth = selected ? 2.6 : 1.6;
    if (item.curve === "volume" || item.curve === "noise" || item.curve === "master") {
      ctx.setLineDash(item.curve === "master" ? [2, 4] : [6, 4]);
    } else {
      ctx.setLineDash([]);
    }
    ctx.stroke();
    ctx.setLineDash([]);

    item.points.forEach((p, i) => {
      const x = this.xOf(p.t);
      const y = this.yOf(item.curve, p.value);
      const isSel = selected && this.selectedPoint === i;
      const hover =
        this.hoverPoint &&
        this.hoverPoint.layer.id === item.layer.id &&
        this.hoverPoint.curve === item.curve &&
        this.hoverPoint.index === i;
      ctx.beginPath();
      ctx.arc(x, y, isSel || hover ? 6 : 4, 0, Math.PI * 2);
      ctx.fillStyle = isSel ? this.theme().warning : item.color;
      ctx.fill();
      ctx.strokeStyle = this.theme().bg;
      ctx.lineWidth = 1;
      ctx.stroke();
    });
    ctx.globalAlpha = 1;
  }

  _drawPlayhead(ctx, r) {
    const x = this.xOf(this.playhead);
    const playhead = this.theme().warning;
    ctx.strokeStyle = playhead;
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(x, r.y);
    ctx.lineTo(x, r.y + r.h);
    ctx.stroke();
    ctx.fillStyle = playhead;
    ctx.beginPath();
    ctx.moveTo(x - 6, r.y - 2);
    ctx.lineTo(x + 6, r.y - 2);
    ctx.lineTo(x, r.y + 8);
    ctx.closePath();
    ctx.fill();
  }
}

window.TimelineGraph = TimelineGraph;
window.interpolateCurve = interpolate;
window.curveBounds = curveBounds;
