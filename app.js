/**
 * Gridsmith UI — matches Pixel Studio port checklist
 * Copyright (c) 2026 Martial Systems LLC. All rights reserved.
 */

import {
  RETRO_PALETTE,
  DEFAULT_COLOR,
  GRID_PRESETS,
  emptyGrid,
  cloneGrid,
  floodFill,
  quantizeImageSource,
  gridToSvg,
  gridToJson,
  gridDimsForMaxEdge,
  parseGridJson,
} from "./engine.js";

const STORAGE_KEY = "gridsmith_v2";
const ZOOM_MIN = 0.05;
const ZOOM_MAX = 12;
const ZOOM_STEP = 1.07;
const BASE_CELL = 16;

/** First-party usage analytics → POST /api/t g=gridsmith (no PII) */
const track = (() => {
  const T = {
    sid: "",
    p: 0,
    c: 0,
    b: 0,
    a: 0,
    newSession: 1,
    visibleSince: 0,
  };
  function newSid() {
    try {
      const a = new Uint8Array(8);
      crypto.getRandomValues(a);
      return Array.from(a, (x) => x.toString(16).padStart(2, "0")).join("");
    } catch {
      return String(Date.now()) + Math.random().toString(16).slice(2, 8);
    }
  }
  function accrue() {
    if (T.visibleSince && document.visibilityState === "visible") {
      const now = Date.now();
      const sec = Math.floor((now - T.visibleSince) / 1000);
      if (sec > 0) {
        T.p += sec;
        T.visibleSince = now;
      }
    }
  }
  function flush() {
    accrue();
    const payload = {
      g: "gridsmith",
      s: T.sid,
      p: T.p,
      c: T.c,
      b: T.b,
      a: T.a,
      n: T.newSession,
    };
    if (!payload.p && !payload.c && !payload.b && !payload.a && !payload.n) return;
    T.p = 0;
    T.c = 0;
    T.b = 0;
    T.a = 0;
    T.newSession = 0;
    const body = JSON.stringify(payload);
    try {
      if (navigator.sendBeacon) {
        if (
          navigator.sendBeacon("/api/t", new Blob([body], { type: "application/json" }))
        ) {
          return;
        }
      }
    } catch {
      /* fall through */
    }
    try {
      fetch("/api/t", {
        method: "POST",
        body,
        headers: { "Content-Type": "application/json" },
        keepalive: true,
        mode: "cors",
      }).catch(() => {});
    } catch {
      /* ignore */
    }
  }
  function start() {
    T.sid = newSid();
    T.newSession = 1;
    if (document.visibilityState === "visible") T.visibleSince = Date.now();
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "hidden") {
        flush();
        T.visibleSince = 0;
      } else {
        T.visibleSince = Date.now();
      }
    });
    window.addEventListener("pagehide", flush);
    setInterval(flush, 25000);
  }
  return {
    start,
    noteExportSvg() {
      T.c += 1;
    },
    noteImport() {
      T.b += 1;
    },
    noteExportJson() {
      T.a += 1;
    },
  };
})();

function createSampleHero() {
  const g = emptyGrid(16, 16);
  const p = (x, y, c) => {
    g.pixels[y * 16 + x] = c;
  };
  const O = "#1d2b53";
  const S = "#fff1e8";
  const H = "#ff004d";
  const B = "#29adff";
  const D = "#000000";
  for (let x = 5; x <= 10; x++) p(x, 2, H);
  for (let x = 4; x <= 11; x++) p(x, 3, H);
  for (let y = 4; y <= 7; y++) for (let x = 5; x <= 10; x++) p(x, y, S);
  p(6, 5, D);
  p(9, 5, D);
  p(7, 7, "#ff77a8");
  p(8, 7, "#ff77a8");
  for (let y = 8; y <= 11; y++) for (let x = 5; x <= 10; x++) p(x, y, B);
  p(3, 8, S);
  p(4, 8, S);
  p(4, 9, S);
  p(11, 8, S);
  p(12, 8, S);
  p(11, 9, S);
  p(6, 12, O);
  p(6, 13, O);
  p(6, 14, D);
  p(9, 12, O);
  p(9, 13, O);
  p(9, 14, D);
  return g;
}

const state = {
  grid: emptyGrid(16, 16),
  /** Selected long-edge preset (chips). Canvas may be non-square after import. */
  gridSize: 16,
  palette: [...RETRO_PALETTE],
  paletteSource: "retro",
  color: DEFAULT_COLOR,
  tool: "hand",
  brush: 1,
  showGrid: true,
  zoom: 1,
  maxColors: 16,
  title: "pixel-art",
  history: [],
  future: [],
  sourceDataUrl: null,
  sourceName: null,
  sourceW: null,
  sourceH: null,
  refitOnResize: true,
  autoUpdatePalette: true,
  isReprocessing: false,
};

/** Monotonic reprocess job id. Stale awaits must not apply. */
let reprocessJobId = 0;

const el = {
  canvas: document.getElementById("pixel-canvas"),
  scroll: document.getElementById("canvas-scroll"),
  swatches: document.getElementById("swatches"),
  status: document.getElementById("status"),
  presets: document.getElementById("grid-presets"),
  gridLabel: document.getElementById("grid-label"),
  title: document.getElementById("export-title"),
  copyright: document.getElementById("copyright"),
  copyrightYear: document.getElementById("copyright-year"),
  copyrightUrl: document.getElementById("copyright-url"),
  license: document.getElementById("license"),
  customLicense: document.getElementById("custom-license"),
  customLicenseWrap: document.getElementById("custom-license-wrap"),
  copyrightPreview: document.getElementById("copyright-preview"),
  file: document.getElementById("file-input"),
  colorPicker: document.getElementById("color-picker"),
  activeSwatch: document.getElementById("active-swatch"),
  activeHex: document.getElementById("active-hex"),
  paletteSource: document.getElementById("palette-source"),
  paletteNote: document.getElementById("palette-note"),
  zoomLabel: document.getElementById("zoom-label"),
  importLabel: document.getElementById("import-label"),
  linkedCard: document.getElementById("linked-card"),
  linkedThumb: document.getElementById("linked-thumb"),
  linkedName: document.getElementById("linked-name"),
  linkedBusy: document.getElementById("linked-busy"),
  toggleRefit: document.getElementById("toggle-refit"),
  toggleAutoPal: document.getElementById("toggle-auto-pal"),
};

const ctx = el.canvas.getContext("2d");

/**
 * Locked upper bound for palette extraction (import / re-extract).
 * Pure input to extractPaletteFromImageData — not a “fill to N” request.
 * Engine returns *up to* this many colors (exact passthrough when the image
 * has fewer unique flats).
 */
function targetPaletteSize() {
  return Math.min(256, Math.max(2, Number(state.maxColors) || 16));
}

function cellPx() {
  return Math.max(1, Math.round(BASE_CELL * state.zoom));
}

function setStatus(msg, kind = "") {
  el.status.textContent = msg || "";
  el.status.className = "status" + (kind ? ` ${kind}` : "");
}

function pushHistory() {
  state.history.push(cloneGrid(state.grid));
  if (state.history.length > 48) state.history.shift();
  state.future = [];
  syncEditButtons();
}

function undo() {
  if (!state.history.length) return;
  state.future.unshift(cloneGrid(state.grid));
  if (state.future.length > 48) state.future.pop();
  state.grid = state.history.pop();
  draw();
  persist();
  syncEditButtons();
}

function redo() {
  if (!state.future.length) return;
  state.history.push(cloneGrid(state.grid));
  if (state.history.length > 48) state.history.shift();
  state.grid = state.future.shift();
  draw();
  persist();
  syncEditButtons();
}

function syncEditButtons() {
  document.getElementById("btn-undo").disabled = !state.history.length;
  document.getElementById("btn-redo").disabled = !state.future.length;
  document.getElementById("btn-grid").classList.toggle("active", state.showGrid);
}

function persist() {
  try {
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        width: state.grid.width,
        height: state.grid.height,
        pixels: state.grid.pixels,
        palette: state.palette,
        paletteSource: state.paletteSource,
        color: state.color,
        title: state.title,
        zoom: state.zoom,
        maxColors: state.maxColors,
        gridSize: state.gridSize,
        tool: state.tool,
        brush: state.brush,
        showGrid: state.showGrid,
        refitOnResize: state.refitOnResize,
        autoUpdatePalette: state.autoUpdatePalette,
      }),
    );
  } catch (err) {
    const name = err && err.name;
    const quota =
      name === "QuotaExceededError" ||
      name === "NS_ERROR_DOM_QUOTA_REACHED" ||
      (err && (err.code === 22 || err.code === 1014));
    setStatus(
      quota ? "Could not save: browser storage is full" : "Could not save local copy",
      "err",
    );
  }
}

function hydrate() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return;
    const data = JSON.parse(raw);
    if (data.width != null || data.height != null || Array.isArray(data.pixels)) {
      try {
        state.grid = parseGridJson({
          width: data.width,
          height: data.height,
          pixels: data.pixels,
        });
        state.gridSize =
          typeof data.gridSize === "number"
            ? data.gridSize
            : Math.max(state.grid.width, state.grid.height);
      } catch {
        state.grid = emptyGrid(16, 16);
        state.gridSize = 16;
      }
    }
    if (Array.isArray(data.palette) && data.palette.length) {
      state.palette = data.palette;
      state.maxColors = data.palette.length;
    }
    if (data.paletteSource === "image" || data.paletteSource === "retro") {
      state.paletteSource = data.paletteSource;
    }
    if (typeof data.color === "string") state.color = data.color;
    if (typeof data.title === "string") state.title = data.title;
    if (typeof data.zoom === "number") {
      state.zoom = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, data.zoom));
    }
    if (typeof data.maxColors === "number") state.maxColors = data.maxColors;
    if (typeof data.gridSize === "number") state.gridSize = data.gridSize;
    if (typeof data.tool === "string") state.tool = data.tool;
    if (typeof data.brush === "number") state.brush = data.brush;
    if (typeof data.showGrid === "boolean") state.showGrid = data.showGrid;
    if (typeof data.refitOnResize === "boolean") state.refitOnResize = data.refitOnResize;
    if (typeof data.autoUpdatePalette === "boolean") {
      state.autoUpdatePalette = data.autoUpdatePalette;
    }
  } catch {
    /* ignore */
  }
}

function paintCell(gx, gy, color) {
  const { width: w, height: h } = state.grid;
  const set = (x, y) => {
    if (x < 0 || y < 0 || x >= w || y >= h) return;
    state.grid.pixels[y * w + x] = color;
  };
  if (state.brush === 1) {
    set(gx, gy);
  } else if (state.brush === 2) {
    set(gx, gy);
    set(gx + 1, gy);
    set(gx, gy + 1);
    set(gx + 1, gy + 1);
  } else {
    set(gx, gy);
    set(gx - 1, gy);
    set(gx + 1, gy);
    set(gx, gy - 1);
    set(gx, gy + 1);
  }
}

function eventToCell(e) {
  const rect = el.canvas.getBoundingClientRect();
  const c = cellPx();
  const scaleX = el.canvas.width / rect.width;
  const scaleY = el.canvas.height / rect.height;
  const x = (e.clientX - rect.left) * scaleX;
  const y = (e.clientY - rect.top) * scaleY;
  return { gx: Math.floor(x / c), gy: Math.floor(y / c) };
}

function draw() {
  const { width: w, height: h, pixels } = state.grid;
  const c = cellPx();
  el.canvas.width = w * c;
  el.canvas.height = h * c;

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      ctx.fillStyle = (x + y) % 2 === 0 ? "#1a1a1e" : "#121214";
      ctx.fillRect(x * c, y * c, c, c);
    }
  }

  // Pixel-perfect path for large grids
  if (c <= 2 || Math.max(w, h) >= 128) {
    const tmp = document.createElement("canvas");
    tmp.width = w;
    tmp.height = h;
    const tctx = tmp.getContext("2d");
    const img = tctx.createImageData(w, h);
    const data = img.data;
    for (let i = 0; i < pixels.length; i++) {
      const col = pixels[i];
      if (!col) continue;
      const hex = col.charAt(0) === "#" ? col.slice(1) : col;
      const n = parseInt(
        hex.length === 3
          ? hex
              .split("")
              .map((ch) => ch + ch)
              .join("")
          : hex,
        16,
      );
      if (Number.isNaN(n)) continue;
      const o = i * 4;
      data[o] = (n >> 16) & 255;
      data[o + 1] = (n >> 8) & 255;
      data[o + 2] = n & 255;
      data[o + 3] = 255;
    }
    tctx.putImageData(img, 0, 0);
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(tmp, 0, 0, w * c, h * c);
  } else {
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const col = pixels[y * w + x];
        if (!col) continue;
        ctx.fillStyle = col;
        ctx.fillRect(x * c, y * c, c, c);
      }
    }
  }

  if (state.showGrid && c >= 6) {
    ctx.strokeStyle = "rgba(244, 244, 245, 0.12)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let x = 0; x <= w; x++) {
      ctx.moveTo(x * c + 0.5, 0);
      ctx.lineTo(x * c + 0.5, h * c);
    }
    for (let y = 0; y <= h; y++) {
      ctx.moveTo(0, y * c + 0.5);
      ctx.lineTo(w * c, y * c + 0.5);
    }
    ctx.stroke();
  }

  el.zoomLabel.textContent = `${Math.round(state.zoom * 100)}%`;
  updateGridLabel();
}

function updateActiveColorUi() {
  el.activeSwatch.style.background = state.color || "#000";
  el.activeHex.textContent = state.color || "transparent";
  if (state.color && state.color.startsWith("#")) {
    el.colorPicker.value = state.color;
  }
  const cap = targetPaletteSize();
  el.paletteSource.textContent =
    state.paletteSource === "image"
      ? state.palette.length < cap
        ? `image · ${state.palette.length} (up to ${cap})`
        : `image · ${state.palette.length}`
      : `retro · ${state.palette.length}`;
  if (state.paletteSource === "image") {
    el.paletteNote.textContent =
      state.palette.length < cap
        ? `Extracted ${state.palette.length} colors from the image (cap ${cap}).`
        : `Colors extracted from your last import (up to ${cap}). Drawing uses this set.`;
  } else {
    el.paletteNote.textContent =
      "Default is a 16-color PICO-8-style palette (hex list commonly treated as CC-0). Not an official Lexaloffle product. Import uses this as a max color count.";
  }
}

function renderSwatches() {
  el.swatches.innerHTML = "";
  const cols = state.palette.length <= 8 ? 4 : 8;
  el.swatches.style.gridTemplateColumns = `repeat(${Math.min(4, cols)}, 1fr)`;
  for (const hex of state.palette) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "swatch";
    b.title = `Paint with ${hex}`;
    b.style.background = hex;
    if (state.color && state.color.toLowerCase() === hex.toLowerCase()) {
      b.classList.add("active");
    }
    b.addEventListener("click", () => {
      state.color = hex;
      setTool("pencil");
      updateActiveColorUi();
      renderSwatches();
    });
    el.swatches.appendChild(b);
  }
  updateActiveColorUi();
}

function cursorForTool() {
  if (spaceHeld || panning) return "grabbing";
  if (state.tool === "hand") return "grab";
  if (state.tool === "eyedropper" || state.tool === "fill") return "cell";
  return "crosshair";
}

function setTool(tool) {
  state.tool = tool;
  document.querySelectorAll("[data-tool]").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.tool === tool);
  });
  el.canvas.style.cursor = cursorForTool();
}

function setBrush(n) {
  state.brush = n;
  document.querySelectorAll("[data-brush]").forEach((b) => {
    b.classList.toggle("active", Number(b.dataset.brush) === n);
  });
  if (state.tool === "hand" || state.tool === "fill" || state.tool === "eyedropper") {
    setTool("pencil");
  }
}

function setZoom(z, { persistZoom = true } = {}) {
  state.zoom = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, z));
  draw();
  if (persistZoom) persist();
}

function zoomIn() {
  setZoom(state.zoom * ZOOM_STEP);
}
function zoomOut() {
  setZoom(state.zoom / ZOOM_STEP);
}
function zoomReset() {
  setZoom(1);
}

function updateGridLabel() {
  const { width, height } = state.grid;
  const edge = state.gridSize || Math.max(width, height);
  if (width === height) {
    el.gridLabel.textContent = `${width}×${height}`;
  } else {
    el.gridLabel.textContent = `${width}×${height} · long edge ${edge}`;
  }
}

function naturalSize(dataUrl) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () =>
      resolve({
        w: img.naturalWidth || img.width || 1,
        h: img.naturalHeight || img.height || 1,
      });
    img.onerror = () => reject(new Error("Could not read image size"));
    img.src = dataUrl;
  });
}

async function ensureSourceSize() {
  if (state.sourceW && state.sourceH) {
    return { w: state.sourceW, h: state.sourceH };
  }
  if (!state.sourceDataUrl) return null;
  const sz = await naturalSize(state.sourceDataUrl);
  state.sourceW = sz.w;
  state.sourceH = sz.h;
  return sz;
}

/** Center existing art into a target grid (no linked re-fit). */
function resizeCentered(tw, th) {
  pushHistory();
  const next = emptyGrid(tw, th);
  const { width: ow, height: oh, pixels } = state.grid;
  const offsetX = Math.floor((tw - ow) / 2);
  const offsetY = Math.floor((th - oh) / 2);
  for (let y = 0; y < oh; y++) {
    for (let x = 0; x < ow; x++) {
      const nx = x + offsetX;
      const ny = y + offsetY;
      if (nx < 0 || ny < 0 || nx >= tw || ny >= th) continue;
      next.pixels[ny * tw + nx] = pixels[y * ow + x] ?? null;
    }
  }
  state.grid = next;
  draw();
  persist();
  renderPresets();
  requestAnimationFrame(() => {
    el.scroll.scrollLeft = Math.max(0, (el.canvas.width - el.scroll.clientWidth) / 2);
    el.scroll.scrollTop = Math.max(0, (el.canvas.height - el.scroll.clientHeight) / 2);
  });
  setStatus(`${tw}×${th} grid`);
}

async function reprocessSource({ maxEdge, forceExtract } = {}) {
  if (!state.sourceDataUrl) return;
  const prevGridSize = state.gridSize;
  const edge =
    maxEdge ?? state.gridSize ?? Math.max(state.grid.width, state.grid.height);
  const jobId = ++reprocessJobId;
  state.gridSize = edge;
  const extract = forceExtract ?? state.autoUpdatePalette;
  state.isReprocessing = true;
  el.linkedBusy.hidden = false;
  el.importLabel.textContent = "Updating…";
  try {
    const sz = await ensureSourceSize();
    const { width, height } = gridDimsForMaxEdge(sz.w, sz.h, edge);
    const result = await quantizeImageSource(state.sourceDataUrl, {
      width,
      height,
      maxColors: targetPaletteSize(),
      // Grid already matches image aspect: fill cells, no letterbox matte.
      fit: "stretch",
      extractPalette: extract,
      palette: extract ? undefined : state.palette,
    });
    if (jobId !== reprocessJobId) return;
    if (maxEdge == null) pushHistory();
    state.grid = result.grid;
    if (extract || result.extracted) {
      // Keep maxColors as the pre-import cap; palette may be shorter (up to N).
      state.palette = result.palette;
      state.paletteSource = "image";
      state.color =
        result.palette[Math.min(result.palette.length - 1, Math.floor(result.palette.length / 2))] ??
        DEFAULT_COLOR;
    }
    renderSwatches();
    draw();
    persist();
    renderPresets();
    setStatus(`${width}×${height} · image aspect`, "ok");
  } catch (err) {
    if (jobId === reprocessJobId) {
      state.gridSize = prevGridSize;
      setStatus(err instanceof Error ? err.message : "Reprocess failed", "err");
    }
  } finally {
    if (jobId !== reprocessJobId) return;
    state.isReprocessing = false;
    el.linkedBusy.hidden = true;
    el.importLabel.textContent = "Import image → analyze palette";
  }
}

function resizeGrid(size) {
  state.gridSize = size;
  if (state.sourceDataUrl && state.refitOnResize) {
    pushHistory();
    renderPresets();
    void reprocessSource({ maxEdge: size });
    setStatus(`Long edge ${size} · re-fitting image…`);
    return;
  }
  if (state.sourceDataUrl && state.sourceW && state.sourceH) {
    // Linked but re-fit off: keep image aspect, crop/pad pixels only.
    const { width, height } = gridDimsForMaxEdge(state.sourceW, state.sourceH, size);
    resizeCentered(width, height);
    return;
  }
  // Freehand / no source: square canvas
  resizeCentered(size, size);
}

function renderPresets() {
  el.presets.innerHTML = "";
  for (const s of GRID_PRESETS) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "chip";
    b.textContent = String(s);
    if (state.gridSize === s) b.classList.add("active");
    b.addEventListener("click", () => resizeGrid(s));
    el.presets.appendChild(b);
  }
  updateGridLabel();
}

function downloadText(filename, text, mime) {
  const blob = new Blob([text], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

async function copyText(text, okMsg, kind) {
  try {
    await navigator.clipboard.writeText(text);
    setStatus(okMsg, "ok");
    if (kind === "svg") track.noteExportSvg();
    if (kind === "json") track.noteExportJson();
  } catch {
    setStatus("Clipboard blocked — use Download instead", "err");
  }
}

function licenseValue() {
  const v = el.license.value;
  if (v === "__custom__") return (el.customLicense.value || "").trim();
  return v;
}

function updateCopyrightPreview() {
  const name = (el.copyright.value || "").trim();
  if (!name) {
    el.copyrightPreview.textContent =
      "No copyright will be written into the SVG until you add a name.";
    return;
  }
  const year =
    (el.copyrightYear.value || "").trim() || String(new Date().getFullYear());
  const lic = licenseValue();
  const url = (el.copyrightUrl.value || "").trim();
  let line = `Copyright (c) ${year} ${name}`;
  if (lic) line += `. ${lic}`;
  if (url) line += ` ${url}`;
  el.copyrightPreview.textContent = line;
}

function exportOptions() {
  const title = (el.title.value || state.title || "pixel-art").trim() || "pixel-art";
  state.title = title;
  const copyright = (el.copyright.value || "").trim() || null;
  return {
    title,
    unit: 1,
    mergeRuns: true,
    copyright,
    copyrightYear: copyright
      ? (el.copyrightYear.value || "").trim() || String(new Date().getFullYear())
      : null,
    license: copyright ? licenseValue() || null : null,
    copyrightUrl: copyright ? (el.copyrightUrl.value || "").trim() || null : null,
  };
}

function safeName(title) {
  return title.replace(/[^a-zA-Z0-9._-]+/g, "-").slice(0, 64) || "pixel";
}

function exportSvg() {
  const opts = exportOptions();
  downloadText(`${safeName(opts.title)}.svg`, gridToSvg(state.grid, opts), "image/svg+xml");
  setStatus(
    opts.copyright ? "SVG downloaded with your copyright" : "SVG downloaded (no copyright)",
    "ok",
  );
  persist();
  track.noteExportSvg();
}

function exportJson() {
  const opts = exportOptions();
  downloadText(
    `${safeName(opts.title)}.json`,
    gridToJson(state.grid, true),
    "application/json",
  );
  setStatus("JSON grid downloaded", "ok");
  track.noteExportJson();
}

function fileToDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error("Could not read image"));
    reader.readAsDataURL(file);
  });
}

function updateLinkedUi() {
  if (!state.sourceDataUrl) {
    el.linkedCard.hidden = true;
    return;
  }
  el.linkedCard.hidden = false;
  el.linkedThumb.src = state.sourceDataUrl;
  el.linkedName.textContent = state.sourceName || "Source image";
  el.linkedName.title = state.sourceName || "";
  syncToggle(el.toggleRefit, state.refitOnResize);
  syncToggle(el.toggleAutoPal, state.autoUpdatePalette);
}

function syncToggle(btn, on) {
  btn.setAttribute("aria-pressed", on ? "true" : "false");
  const sw = btn.querySelector(".toggle-switch");
  if (sw) sw.classList.toggle("on", on);
}

async function importImage(file) {
  if (!file) return;
  el.importLabel.textContent = "Analyzing…";
  setStatus("Pixelating…");
  try {
    const dataUrl = await fileToDataUrl(file);
    state.sourceDataUrl = dataUrl;
    state.sourceName = file.name.slice(0, 80);
    const nat = await naturalSize(dataUrl);
    state.sourceW = nat.w;
    state.sourceH = nat.h;
    updateLinkedUi();
    const edge =
      state.gridSize || Math.max(state.grid.width, state.grid.height) || 16;
    state.gridSize = edge;
    const { width, height } = gridDimsForMaxEdge(nat.w, nat.h, edge);
    const { grid, palette, extracted } = await quantizeImageSource(dataUrl, {
      width,
      height,
      maxColors: targetPaletteSize(),
      fit: "stretch",
      extractPalette: true,
    });
    pushHistory();
    state.grid = grid;
    // maxColors stays the locked cap used for this extract (may be > palette.length)
    state.palette = palette;
    state.paletteSource = extracted ? "image" : "retro";
    state.color =
      palette[Math.min(palette.length - 1, Math.floor(palette.length / 2))] ?? DEFAULT_COLOR;
    renderSwatches();
    draw();
    persist();
    renderPresets();
    setStatus(
      `Linked image → ${palette.length}-color palette, ${grid.width}×${grid.height} (image aspect)`,
      "ok",
    );
    track.noteImport();
  } catch (err) {
    setStatus(err instanceof Error ? err.message : "Import failed", "err");
  } finally {
    el.importLabel.textContent = "Import image → analyze palette";
  }
}

function clearSourceImage() {
  state.sourceDataUrl = null;
  state.sourceName = null;
  state.sourceW = null;
  state.sourceH = null;
  updateLinkedUi();
  setStatus("Source image unlinked");
}

// —— Pointer / pan / zoom ——
let drawing = false;
let strokeStarted = false;
let spaceHeld = false;
let panning = false;
let panLast = null;

function shouldPan(e) {
  return (
    spaceHeld ||
    state.tool === "hand" ||
    e.altKey ||
    e.button === 1 ||
    (e.buttons & 4) !== 0
  );
}

function onPointerDown(e) {
  if (e.button === 1) e.preventDefault();
  if (e.button != null && e.button !== 0 && e.button !== 1) return;
  if (shouldPan(e)) {
    panning = true;
    panLast = { x: e.clientX, y: e.clientY };
    el.canvas.style.cursor = "grabbing";
    el.scroll.setPointerCapture?.(e.pointerId);
    return;
  }
  el.canvas.setPointerCapture?.(e.pointerId);
  drawing = true;
  strokeStarted = false;
  const { gx, gy } = eventToCell(e);
  applyTool(gx, gy, true);
}

function onPointerMove(e) {
  if (panning && panLast) {
    const dx = e.clientX - panLast.x;
    const dy = e.clientY - panLast.y;
    el.scroll.scrollLeft -= dx;
    el.scroll.scrollTop -= dy;
    panLast = { x: e.clientX, y: e.clientY };
    return;
  }
  if (!drawing) return;
  const { gx, gy } = eventToCell(e);
  applyTool(gx, gy, false);
}

function onPointerUp() {
  if (drawing && strokeStarted) persist();
  drawing = false;
  strokeStarted = false;
  panning = false;
  panLast = null;
  el.canvas.style.cursor = cursorForTool();
}

function applyTool(gx, gy, isDown) {
  const { width: w, height: h } = state.grid;
  if (gx < 0 || gy < 0 || gx >= w || gy >= h) return;

  if (state.tool === "eyedropper") {
    if (!isDown) return;
    const c = state.grid.pixels[gy * w + gx] ?? null;
    if (c) {
      state.color = c;
      updateActiveColorUi();
      renderSwatches();
      setStatus(`Picked ${c}`);
    } else {
      setStatus("Picked transparent");
    }
    return;
  }

  if (state.tool === "hand") return;

  if (state.tool === "fill") {
    if (!isDown) return;
    pushHistory();
    state.grid.pixels = floodFill(state.grid, gx, gy, state.color);
    strokeStarted = true;
    draw();
    return;
  }

  if (!strokeStarted) {
    pushHistory();
    strokeStarted = true;
  }

  const color = state.tool === "eraser" ? null : state.color;
  paintCell(gx, gy, color);
  draw();
}

function clearGrid() {
  pushHistory();
  state.grid = emptyGrid(state.grid.width, state.grid.height);
  clearSourceImage();
  draw();
  persist();
  setStatus("Canvas cleared");
}

function resetRetroPalette() {
  state.palette = [...RETRO_PALETTE];
  state.paletteSource = "retro";
  state.maxColors = RETRO_PALETTE.length;
  state.color = DEFAULT_COLOR;
  renderSwatches();
  setStatus("Restored 16-color retro palette");
  persist();
}

function loadSample() {
  pushHistory();
  clearSourceImage();
  state.grid = createSampleHero();
  state.gridSize = 16;
  resetRetroPalette();
  renderPresets();
  draw();
  setStatus("Sample hero loaded", "ok");
}

function initUi() {
  el.title.value = state.title;
  if (state.color && state.color.startsWith("#")) {
    el.colorPicker.value = state.color;
  }

  el.colorPicker.addEventListener("input", () => {
    state.color = el.colorPicker.value;
    if (!state.palette.some((c) => c.toLowerCase() === state.color.toLowerCase())) {
      state.palette = [...state.palette, state.color];
      state.paletteSource = "image";
      // Raising the swatch list also raises the extract cap for next import
      state.maxColors = Math.max(state.maxColors, state.palette.length);
    }
    renderSwatches();
  });

  el.file.addEventListener("change", () => {
    const f = el.file.files?.[0];
    if (f) importImage(f);
    el.file.value = "";
  });

  document.querySelectorAll("[data-tool]").forEach((btn) => {
    btn.addEventListener("click", () => setTool(btn.dataset.tool));
  });
  document.querySelectorAll("[data-brush]").forEach((btn) => {
    btn.addEventListener("click", () => setBrush(Number(btn.dataset.brush)));
  });

  document.getElementById("btn-undo").addEventListener("click", undo);
  document.getElementById("btn-redo").addEventListener("click", redo);
  document.getElementById("btn-grid").addEventListener("click", () => {
    state.showGrid = !state.showGrid;
    draw();
    syncEditButtons();
  });
  document.getElementById("btn-clear").addEventListener("click", clearGrid);
  document.getElementById("btn-clear-export")?.addEventListener("click", clearGrid);
  document.getElementById("btn-retro").addEventListener("click", resetRetroPalette);
  document.getElementById("btn-svg").addEventListener("click", exportSvg);
  document.getElementById("btn-json").addEventListener("click", exportJson);
  document.getElementById("btn-copy-svg").addEventListener("click", () => {
    copyText(gridToSvg(state.grid, exportOptions()), "SVG copied to clipboard", "svg");
  });
  document.getElementById("btn-copy-json").addEventListener("click", () => {
    copyText(gridToJson(state.grid, true), "Grid JSON copied", "json");
  });
  document.getElementById("btn-sample").addEventListener("click", loadSample);
  document.getElementById("btn-unlink").addEventListener("click", clearSourceImage);

  el.toggleRefit.addEventListener("click", () => {
    state.refitOnResize = !state.refitOnResize;
    syncToggle(el.toggleRefit, state.refitOnResize);
    persist();
  });
  el.toggleAutoPal.addEventListener("click", () => {
    state.autoUpdatePalette = !state.autoUpdatePalette;
    syncToggle(el.toggleAutoPal, state.autoUpdatePalette);
    persist();
  });

  el.license.addEventListener("change", () => {
    el.customLicenseWrap.hidden = el.license.value !== "__custom__";
    updateCopyrightPreview();
  });
  for (const id of ["copyright", "copyright-year", "copyright-url", "custom-license"]) {
    document.getElementById(id).addEventListener("input", updateCopyrightPreview);
  }

  document.getElementById("btn-zoom-in").addEventListener("click", zoomIn);
  document.getElementById("btn-zoom-out").addEventListener("click", zoomOut);
  document.getElementById("btn-zoom-reset").addEventListener("click", zoomReset);

  el.scroll.addEventListener(
    "wheel",
    (e) => {
      e.preventDefault();
      if (e.deltaY < 0) zoomIn();
      else zoomOut();
    },
    { passive: false },
  );

  el.scroll.addEventListener("dragover", (e) => e.preventDefault());
  el.scroll.addEventListener("drop", (e) => {
    e.preventDefault();
    const f = e.dataTransfer?.files?.[0];
    if (f && f.type.startsWith("image/")) importImage(f);
  });

  el.canvas.addEventListener("pointerdown", onPointerDown);
  el.canvas.addEventListener("pointermove", onPointerMove);
  el.canvas.addEventListener("pointerup", onPointerUp);
  el.canvas.addEventListener("pointercancel", onPointerUp);
  el.scroll.addEventListener("pointermove", onPointerMove);
  el.scroll.addEventListener("pointerup", onPointerUp);
  el.canvas.addEventListener("auxclick", (e) => {
    if (e.button === 1) e.preventDefault();
  });
  el.canvas.addEventListener("contextmenu", (e) => {
    if (e.altKey) e.preventDefault();
  });

  window.addEventListener("keydown", (e) => {
    if (e.code === "Space" && !e.repeat) {
      const t = e.target;
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT")) {
        return;
      }
      e.preventDefault();
      spaceHeld = true;
      el.canvas.style.cursor = "grab";
    }
  });
  window.addEventListener("keyup", (e) => {
    if (e.code === "Space") {
      spaceHeld = false;
      el.canvas.style.cursor = cursorForTool();
    }
  });

  window.addEventListener("keydown", (e) => {
    const t = e.target;
    if (
      t &&
      (t.tagName === "INPUT" ||
        t.tagName === "TEXTAREA" ||
        t.tagName === "SELECT" ||
        t.isContentEditable)
    ) {
      return;
    }
    const key = e.key.toLowerCase();
    const mod = e.metaKey || e.ctrlKey;

    if (mod && key === "z" && !e.shiftKey) {
      e.preventDefault();
      undo();
      return;
    }
    if (mod && (key === "y" || (key === "z" && e.shiftKey))) {
      e.preventDefault();
      redo();
      return;
    }
    if (key === "h" || key === "v") setTool("hand");
    if (key === "b") setTool("pencil");
    if (key === "e") setTool("eraser");
    if (key === "g" && !mod) setTool("fill");
    if (key === "i") setTool("eyedropper");
    if (key === "'" || key === ";") {
      state.showGrid = !state.showGrid;
      draw();
      syncEditButtons();
    }
    if (key === "1") setBrush(1);
    if (key === "2") setBrush(2);
    if (key === "3") setBrush(3);
  });

  setTool(state.tool);
  setBrush(state.brush);
  renderPresets();
  syncEditButtons();
  updateLinkedUi();
  updateCopyrightPreview();
}

// boot
hydrate();
initUi();
renderSwatches();
draw();
track.start();
setStatus(`${state.grid.width}×${state.grid.height} · ready`);
