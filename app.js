"use strict";
const API_URL = "https://web.poecdn.com/api/endgame-castles/Conquerors%20of%20Wraeclast";
const UPDATE_WORKER_URL = "https://throbbing-salad-4b5c.oldonedude.workers.dev/";
const FACTIONS = ["Ezomyte", "Maraketh", "Karui"];
const COLORS = { Ezomyte: "#5eb1ff", Maraketh: "#ffb340", Karui: "#ff6b5e", Unknown: "#8a8a94" };
const REFRESH_SECONDS = 60;
const UPDATE_COOLDOWN_SECONDS = 5 * 60;
const UPDATE_COOLDOWN_KEY = "warMapUpdateCooldownUntil";
const SVGNS = "http://www.w3.org/2000/svg";

const state = {
  castles: [], byIndex: new Map(), meta: null, source: "",
  selected: null, showEdges: true, search: "",
  filters: { Ezomyte: true, Maraketh: true, Karui: true },
  territory: [], events: [], countdown: REFRESH_SECONDS,
  mapView: { scale: 1, panX: 0, panY: 0, base: null },
  mapPointer: null, suppressMapClick: false,
};

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const fmt = (n) => new Intl.NumberFormat().format(n);
const colorOf = (f) => COLORS[f] || COLORS.Unknown;
const flagsOf = (c) => (c.flags && typeof c.flags === "object" ? Object.keys(c.flags) : []);
function fmtTime(iso) {
  if (!iso) return "—";
  const d = new Date(iso);
  return isNaN(d) ? iso : d.toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
}
function ago(iso) {
  const ms = Date.now() - new Date(iso).getTime();
  if (isNaN(ms)) return "";
  const m = Math.round(ms / 60000);
  if (m < 60) return `${m}m ago`;
  const h = Math.round(m / 60);
  if (h < 48) return `${h}h ago`;
  return `${Math.round(h / 24)}d ago`;
}
function el(tag, attrs = {}, text) {
  const n = document.createElementNS(SVGNS, tag);
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
  if (text != null) n.textContent = text;
  return n;
}

// ---------- loading ----------
async function loadCastles() {
  const tries = ["/api/castles", "data/latest.json", API_URL];
  const labels = ["local proxy (/api/castles)", "poller snapshot (data/latest.json)", "direct API"];
  let lastErr;
  for (let i = 0; i < tries.length; i++) {
    try {
      const r = await fetch(tries[i], { cache: "no-store" });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const payload = await r.json();
      if (!payload || !Array.isArray(payload.data)) throw new Error("unexpected payload");
      state.castles = payload.data;
      state.meta = payload.meta || null;
      state.source = labels[i] + (payload.polled_at ? ` @ ${fmtTime(payload.polled_at)}` : "");
      $("errorBanner").classList.add("hidden");
      return;
    } catch (e) { lastErr = e; }
  }
  const banner = $("errorBanner");
  banner.textContent = `Could not load castle data (${lastErr?.message || "network error"}). ` +
    "If you opened this file directly, start the local server: powershell -File .\\serve.ps1, then open http://localhost:8000";
  banner.classList.remove("hidden");
  throw lastErr;
}
async function loadAux() {
  for (const key of ["territory", "events"]) {
    try {
      const r = await fetch(`data/${key}.json`, { cache: "no-store" });
      if (r.ok) { const v = await r.json(); state[key] = Array.isArray(v) ? v : []; }
    } catch { /* poller not running yet — fine */ }
  }
}
async function refresh() {
  await loadAux();
  await loadCastles();
  state.byIndex = new Map(state.castles.map((c) => [c.index, c]));
  renderAll();
  state.countdown = REFRESH_SECONDS;
}

// ---------- stats ----------
function factionStats(f) {
  const cs = state.castles.filter((c) => c.faction === f);
  return {
    count: cs.length,
    commanders: cs.reduce((s, c) => s + (c.commanders || 0), 0),
    avgStrength: cs.length ? cs.reduce((s, c) => s + (c.relative_strength || 0), 0) / cs.length : 0,
  };
}
function renderStats() {
  const box = $("stats");
  const maxIdx = state.castles.reduce((m, c) => Math.max(m, c.index), 0);
  const missing = [];
  for (let i = 0; i <= maxIdx; i++) if (!state.byIndex.has(i)) missing.push(i);
  const frontline = state.castles.filter((c) =>
    (c.adjacent_castle_indices || []).some((i) => state.byIndex.get(i)?.faction !== c.faction && state.byIndex.has(i))).length;
  const zero = state.castles.filter((c) => !c.relative_strength).length;
  const flagged = state.castles.filter((c) => flagsOf(c).length).length;

  let html = FACTIONS.map((f) => {
    const s = factionStats(f);
    return `<div class="stat-card ${esc(f)}"><h3 class="${esc(f)}-t">${esc(f)}</h3>
      <div class="big">${s.count} <span class="small muted">castles</span></div>
      <div class="row"><span>Commanders</span><b>${fmt(s.commanders)}</b></div>
      <div class="row"><span>Avg strength</span><b>${(s.avgStrength * 100).toFixed(0)}%</b></div>
      <div class="bar"><div style="width:${(s.avgStrength * 100).toFixed(1)}%;background:${colorOf(f)}"></div></div></div>`;
  }).join("");
  html += `<div class="stat-card"><h3>War overall</h3>
    <div class="row"><span>Castles captured</span><b>${state.castles.length} / ${maxIdx + 1}</b></div>
    <div class="row"><span>Uncaptured</span><b>${missing.length ? missing.map((i) => `#${i}`).join(", ") : "none"}</b></div>
    <div class="row"><span>Frontline castles</span><b>${frontline}</b></div>
    <div class="row"><span>At 0 strength</span><b>${zero}</b></div>
    <div class="row"><span>Flagged (attack/blood moon)</span><b>${flagged}</b></div></div>`;
  box.innerHTML = html;
  $("lastUpdate").textContent = state.meta?.last_update ? `Last update ${fmtTime(state.meta.last_update)} UTC` : "Last update unknown";
  $("source").textContent = state.source || "api";
}

// ---------- map ----------
function renderMap() {
  const svg = $("map");
  svg.innerHTML = "";
  const cs = state.castles;
  if (!cs.length) return;
  const xs = cs.map((c) => c.block_x), ys = cs.map((c) => c.block_y);
  const minX = Math.min(...xs) - 1.6, maxX = Math.max(...xs) + 1.6;
  const minY = Math.min(...ys) - 1.6, maxY = Math.max(...ys) + 1.6;
  state.mapView.base = { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
  applyMapView();
  const maxCmd = Math.max(1, ...cs.map((c) => c.commanders || 0));
  const radius = (c) => 0.24 + 0.5 * Math.sqrt(Math.log1p(c.commanders || 0) / Math.log1p(maxCmd));

  if (state.showEdges) {
    const seen = new Set();
    for (const c of cs) {
      for (const j of c.adjacent_castle_indices || []) {
        const key = c.index < j ? `${c.index}-${j}` : `${j}-${c.index}`;
        if (seen.has(key)) continue;
        seen.add(key);
        const o = state.byIndex.get(j);
        if (!o) continue;
        const contested = o.faction !== c.faction;
        svg.appendChild(el("line", {
          x1: c.block_x, y1: c.block_y, x2: o.block_x, y2: o.block_y,
          class: "edge" + (contested ? " contested" : ""),
        }));
      }
    }
  }

  const search = state.search.trim().toLowerCase();
  for (const c of [...cs].sort((a, b) => (a.commanders || 0) - (b.commanders || 0))) {
    const filteredOut = state.filters[c.faction] === false;
    const searchOut = search && !(c.account || "").toLowerCase().includes(search) && !String(c.index).includes(search.replace(/^#/, ""));
    const g = el("g", {
      class: "castle" + (c.index === state.selected ? " selected" : "") + (filteredOut || searchOut ? " dim" : ""),
      tabindex: "0", role: "button",
      "aria-label": `Castle ${c.index}, ${c.faction}, ${c.account}`,
      "data-index": c.index,
    });
    const r = radius(c);
    g.appendChild(el("circle", { class: "halo", cx: c.block_x, cy: c.block_y, r: r + 0.13, stroke: colorOf(c.faction), opacity: (0.25 + 0.65 * (c.relative_strength || 0)).toFixed(2) }));
    g.appendChild(el("circle", { class: "core", cx: c.block_x, cy: c.block_y, r, fill: colorOf(c.faction), opacity: (0.35 + 0.65 * (c.relative_strength || 0)).toFixed(2) }));
    if (flagsOf(c).length) {
      g.appendChild(el("circle", { class: "flag-halo", cx: c.block_x, cy: c.block_y, r: r + 0.24 }));
      g.appendChild(el("text", { x: c.block_x + r + 0.1, y: c.block_y - r - 0.08, style: "fill:#fff;font-size:.45px" }, "!"));
    }
    g.appendChild(el("text", { x: c.block_x, y: c.block_y + 0.02 }, String(c.index)));
    const title = el("title", {}, `#${c.index} · ${c.faction} · ${c.account}\nStrength ${((c.relative_strength || 0) * 100).toFixed(0)}% · ${fmt(c.commanders || 0)} commanders\nCaptured ${fmtTime(c.captured)}`);
    g.appendChild(title);
    svg.appendChild(g);
  }
  $("mapMeta").textContent =
    `Atlas grid block_x ${Math.min(...xs)}…${Math.max(...xs)}, block_y ${Math.min(...ys)}…${Math.max(...ys)} · ${cs.length} castles · click a castle for details`;
}

// ---------- atlas navigation ----------
function applyMapView() {
  const svg = $("map");
  const base = state.mapView.base;
  if (!base) return;
  const scale = state.mapView.scale;
  const width = base.width / scale, height = base.height / scale;
  const cx = base.x + base.width / 2 + state.mapView.panX;
  const cy = base.y + base.height / 2 + state.mapView.panY;
  svg.setAttribute("viewBox", `${cx - width / 2} ${cy - height / 2} ${width} ${height}`);
}
function zoomMap(factor) {
  state.mapView.scale = Math.max(1, Math.min(8, state.mapView.scale * factor));
  if (state.mapView.scale === 1) { state.mapView.panX = 0; state.mapView.panY = 0; }
  applyMapView();
}
function resetMapView() {
  state.mapView.scale = 1;
  state.mapView.panX = 0;
  state.mapView.panY = 0;
  applyMapView();
}
// ---------- detail ----------
function renderDetail() {
  const box = $("detail");
  const c = state.selected != null ? state.byIndex.get(state.selected) : null;
  if (!c) {
    const top = [...state.castles].sort((a, b) => (b.commanders || 0) - (a.commanders || 0))[0];
    box.innerHTML = `<h2>Castle intel</h2>
      <p class="muted">Click any castle on the Atlas to inspect its owner, strength, garrison and neighbours.</p>
      ${top ? `<p><b>Largest garrison:</b> castle <button type="button" class="link" data-select="${top.index}">#${top.index}</button>
        — <span class="faction-tag ${esc(top.faction)}-t">${esc(top.faction)}</span> holds <b>${fmt(top.commanders)}</b> commanders.</p>` : ""}
      <p class="muted small">Pink dashed borders are contested frontlines. Pulsing white rings mean a flag is set (blood moon / under attack).</p>`;
    return;
  }
  const adj = (c.adjacent_castle_indices || []).map((i) => state.byIndex.get(i)).filter(Boolean);
  const flags = flagsOf(c);
  box.innerHTML = `
    <div class="detail-head"><span class="dot" style="background:${colorOf(c.faction)}"></span>
      <h2 style="margin:0">Castle #${c.index}</h2>
      <span class="faction-tag ${esc(c.faction)}-t">${esc(c.faction)}</span></div>
    <dl class="kv">
      <dt>Owner account</dt><dd>${esc(c.account)}</dd>
      <dt>Atlas block</dt><dd>(${c.block_x}, ${c.block_y})</dd>
      <dt>Captured</dt><dd>${fmtTime(c.captured)} UTC <span class="muted">(${ago(c.captured)})</span></dd>
      <dt>Commanders</dt><dd>${fmt(c.commanders || 0)}</dd>
      <dt>Relative strength</dt><dd>${((c.relative_strength || 0) * 100).toFixed(1)}%</dd>
      <dt>Flags</dt><dd>${flags.length ? flags.map(esc).join(", ") : "none"}</dd>
    </dl>
    <div class="strength-bar"><div style="width:${((c.relative_strength || 0) * 100).toFixed(1)}%"></div></div>
    <h2 style="font-size:15px;margin-bottom:6px">Adjacent castles (${adj.length})</h2>
    <div class="adj">${adj.map((o) =>
      `<button type="button" data-select="${o.index}">#${o.index} <span class="faction-tag ${esc(o.faction)}-t">${esc(o.faction)}</span></button>`).join("") || '<span class="muted">None known</span>'}
    </div>`;
}

// ---------- side panels ----------
function selectCastle(index) {
  state.selected = index;
  renderMap();
  renderDetail();
}
function renderHolders() {
  const groups = new Map();
  for (const c of state.castles) {
    if (!groups.has(c.account)) groups.set(c.account, []);
    groups.get(c.account).push(c);
  }
  const top = [...groups.entries()].sort((a, b) => b[1].length - a[1].length).slice(0, 8);
  $("holders").innerHTML = top.map(([account, cs]) => {
    const factions = [...new Set(cs.map((c) => c.faction))];
    const dots = factions.map((f) => `<span class="dot" title="${esc(f)}" style="background:${colorOf(f)};width:9px;height:9px"></span>`).join(" ");
    return `<li><b>${esc(account)}</b> <span class="muted">· ${cs.length} castles</span> ${dots}<br>
      <span class="muted small">${cs.map((c) => `<button type="button" class="link" data-select="${c.index}">#${c.index}</button>`).join(" ")}</span></li>`;
  }).join("") || '<li class="muted">No data</li>';
}
function renderWeakest() {
  const weak = [...state.castles]
    .sort((a, b) => (a.relative_strength || 0) - (b.relative_strength || 0) || (a.commanders || 0) - (b.commanders || 0))
    .slice(0, 8);
  $("weakest").innerHTML = weak.map((c) =>
    `<li><button type="button" class="link" data-select="${c.index}">#${c.index}</button>
     <span class="faction-tag ${esc(c.faction)}-t">${esc(c.faction)}</span> · ${((c.relative_strength || 0) * 100).toFixed(0)}% strength
     · ${fmt(c.commanders || 0)} cmd<br><span class="muted small">${esc(c.account)} · captured ${fmtTime(c.captured)}</span></li>`).join("");
}
function renderFeed() {
  const ul = $("feed");
  if (state.events.length) {
    $("feedTitle").textContent = "War feed (poller detected)";
    ul.innerHTML = [...state.events].slice(-15).reverse().map((e) => {
      const to = e.to || {}, from = e.from || {};
      return `<li><button type="button" class="link" data-select="${e.index}">#${e.index}</button>
        ${from.faction ? `<span class="faction-tag ${esc(from.faction)}-t">${esc(from.faction)}</span> → ` : ""}
        <span class="faction-tag ${esc(to.faction)}-t">${esc(to.faction || "?")}</span>
        <span class="muted">· ${esc(to.account || "")}</span><br>
        <span class="muted small">detected ${fmtTime(e.detected_at)} · captured ${fmtTime(to.captured || e.captured)}</span></li>`;
    }).join("");
  } else {
    $("feedTitle").textContent = "Recent captures (API timestamps)";
    ul.innerHTML = [...state.castles].sort((a, b) => String(b.captured).localeCompare(String(a.captured))).slice(0, 12).map((c) =>
      `<li><button type="button" class="link" data-select="${c.index}">#${c.index}</button>
       <span class="faction-tag ${esc(c.faction)}-t">${esc(c.faction)}</span> · ${esc(c.account)}<br>
       <span class="muted small">${fmtTime(c.captured)} UTC (${ago(c.captured)}) · ${((c.relative_strength || 0) * 100).toFixed(0)}% · ${fmt(c.commanders || 0)} cmd</span></li>`).join("");
  }
}

// ---------- territory chart (vanilla canvas) ----------
function renderChart() {
  const canvas = $("chart");
  const pts = state.territory.filter((p) => p && p.t);
  const note = $("chartNote");
  const draw = () => {
    const dpr = window.devicePixelRatio || 1;
    const W = canvas.clientWidth || 300, H = 220;
    canvas.width = W * dpr; canvas.height = H * dpr;
    const ctx = canvas.getContext("2d");
    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, W, H);
    if (!pts.length) { note.textContent = "No snapshots yet — run poller.ps1; the chart draws itself as history accumulates."; return; }
    const padL = 30, padR = 10, padT = 12, padB = 26;
    const times = pts.map((p) => new Date(p.t).getTime());
    let t0 = Math.min(...times), t1 = Math.max(...times);
    if (t1 === t0) { t0 -= 3600e3; t1 += 3600e3; }
    const yMax = Math.max(10, ...pts.map((p) => Math.max(p.Ezomyte || 0, p.Maraketh || 0, p.Karui || 0)));
    const X = (t) => padL + (t - t0) / (t1 - t0) * (W - padL - padR);
    const Y = (v) => H - padB - (v / yMax) * (H - padT - padB);
    ctx.strokeStyle = "#2b2b36"; ctx.fillStyle = "#9a97a3"; ctx.font = "11px sans-serif";
    for (const gy of [0, yMax / 2, yMax]) {
      ctx.beginPath(); ctx.moveTo(padL, Y(gy)); ctx.lineTo(W - padR, Y(gy)); ctx.stroke();
      ctx.fillText(String(Math.round(gy)), 6, Y(gy) + 4);
    }
    ctx.fillText(fmtTime(pts[0].t), padL, H - 8);
    const lastLabel = fmtTime(pts[pts.length - 1].t);
    ctx.fillText(lastLabel, Math.max(padL, W - padR - ctx.measureText(lastLabel).width), H - 8);
    for (const f of FACTIONS) {
      ctx.strokeStyle = colorOf(f); ctx.fillStyle = colorOf(f); ctx.lineWidth = 2;
      ctx.beginPath();
      pts.forEach((p, i) => { const x = X(new Date(p.t).getTime()), y = Y(p[f] || 0); i ? ctx.lineTo(x, y) : ctx.moveTo(x, y); });
      ctx.stroke();
      pts.forEach((p) => { ctx.beginPath(); ctx.arc(X(new Date(p.t).getTime()), Y(p[f] || 0), 2.5, 0, 7); ctx.fill(); });
    }
    note.textContent = pts.length === 1
      ? "1 snapshot collected — run poller.ps1 (every 5 min) and this line chart grows."
      : `${pts.length} snapshots · ${fmtTime(pts[0].t)} → ${fmtTime(pts[pts.length - 1].t)}`;
  };
  draw();
}

// ---------- wiring ----------
function renderAll() {
  renderStats(); renderMap(); renderDetail(); renderHolders(); renderWeakest(); renderFeed(); renderChart();
}
$("map").addEventListener("click", (e) => {
  if (state.suppressMapClick) { state.suppressMapClick = false; return; }
  const g = e.target.closest(".castle");
  if (g) selectCastle(Number(g.dataset.index));
});
$("zoomIn").addEventListener("click", () => zoomMap(1.25));
$("zoomOut").addEventListener("click", () => zoomMap(1 / 1.25));
$("resetMap").addEventListener("click", resetMapView);
$("map").addEventListener("wheel", (e) => {
  e.preventDefault();
  zoomMap(e.deltaY < 0 ? 1.15 : 1 / 1.15);
}, { passive: false });
$("map").addEventListener("pointerdown", (e) => {
  if (e.button !== 0) return;
  const rect = $("map").getBoundingClientRect();
  const base = state.mapView.base;
  if (!base) return;
  const width = base.width / state.mapView.scale;
  const height = base.height / state.mapView.scale;
  state.mapPointer = {
    id: e.pointerId, x: e.clientX, y: e.clientY,
    startX: e.clientX, startY: e.clientY, moved: false,
    unitsX: width / rect.width, unitsY: height / rect.height,
  };
  $("map").setPointerCapture(e.pointerId);
});
$("map").addEventListener("pointermove", (e) => {
  const p = state.mapPointer;
  if (!p || p.id !== e.pointerId) return;
  const dx = e.clientX - p.x, dy = e.clientY - p.y;
  if (Math.abs(e.clientX - p.startX) + Math.abs(e.clientY - p.startY) > 4) p.moved = true;
  if (!p.moved) return;
  state.mapView.panX -= dx * p.unitsX;
  state.mapView.panY -= dy * p.unitsY;
  p.x = e.clientX; p.y = e.clientY;
  applyMapView();
});
function finishMapPan(e) {
  const p = state.mapPointer;
  if (!p || p.id !== e.pointerId) return;
  state.suppressMapClick = p.moved;
  state.mapPointer = null;
}
$("map").addEventListener("pointerup", finishMapPan);
$("map").addEventListener("pointercancel", finishMapPan);
$("map").addEventListener("keydown", (e) => {
  const g = e.target.closest(".castle");
  if (g && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); selectCastle(Number(g.dataset.index)); }
});
document.addEventListener("click", (e) => {
  const b = e.target.closest("[data-select]");
  if (b) selectCastle(Number(b.dataset.select));
});
document.querySelectorAll(".chip").forEach((chip) => {
  chip.addEventListener("click", () => {
    const f = chip.dataset.faction;
    state.filters[f] = !state.filters[f];
    chip.classList.toggle("on", state.filters[f]);
    chip.setAttribute("aria-pressed", String(state.filters[f]));
    renderMap();
  });
});
$("edgesToggle").addEventListener("change", (e) => { state.showEdges = e.target.checked; renderMap(); });
$("search").addEventListener("input", (e) => { state.search = e.target.value; renderMap(); });
$("refreshBtn").addEventListener("click", () => refresh().catch(() => {}));
let updateCooldownUntil = 0;
try {
  updateCooldownUntil = Number(localStorage.getItem(UPDATE_COOLDOWN_KEY)) || 0;
} catch { /* storage may be unavailable */ }

function renderUpdateButton() {
  const button = $("requestUpdateBtn");
  const remaining = Math.max(0, Math.ceil((updateCooldownUntil - Date.now()) / 1000));
  if (remaining > 0) {
    button.disabled = true;
    button.textContent = `Request data update (${Math.floor(remaining / 60)}:${String(remaining % 60).padStart(2, "0")})`;
  } else {
    button.disabled = false;
    button.textContent = "Request data update";
  }
}

$("requestUpdateBtn").addEventListener("click", async () => {
  const button = $("requestUpdateBtn");
  const status = $("updateStatus");
  if (Date.now() < updateCooldownUntil) return;
  button.disabled = true;
  button.textContent = "Requesting…";
  status.textContent = "Requesting update…";
  try {
    const response = await fetch(UPDATE_WORKER_URL, { method: "POST" });
    const result = await response.json().catch(() => ({}));
    if (!response.ok || !result.ok) throw new Error(result.error || `Request failed (HTTP ${response.status})`);
    updateCooldownUntil = Date.now() + UPDATE_COOLDOWN_SECONDS * 1000;
    try { localStorage.setItem(UPDATE_COOLDOWN_KEY, String(updateCooldownUntil)); } catch { /* in-memory cooldown still applies */ }
    status.textContent = "Update queued. You can request another update when the 5-minute cooldown ends.";
  } catch (error) {
    status.textContent = `Could not request update: ${error.message}`;
  } finally {
    renderUpdateButton();
  }
});
renderUpdateButton();
setInterval(renderUpdateButton, 1000);
window.addEventListener("resize", renderChart);
setInterval(() => {
  state.countdown--;
  if (state.countdown <= 0) refresh().catch(() => {});
  $("refreshIn").textContent = Math.max(0, state.countdown);
}, 1000);

refresh().catch(() => {});
