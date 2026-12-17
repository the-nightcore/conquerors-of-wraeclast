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
  territory: [], events: [], chartRange: "all", chartHover: null, refreshing: false, countdown: REFRESH_SECONDS,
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
  if (state.refreshing) return;
  state.refreshing = true;
  state.countdown = REFRESH_SECONDS;
  const button = $("refreshBtn");
  button.disabled = true;
  button.textContent = "Refreshing…";
  try {
    await loadAux();
    await loadCastles();
    state.byIndex = new Map(state.castles.map((c) => [c.index, c]));
    renderAll();
  } finally {
    state.refreshing = false;
    state.countdown = REFRESH_SECONDS;
    button.disabled = false;
    button.textContent = "Refresh now";
  }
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
  const history = [...state.territory].filter((p) => p && p.t).sort((a, b) => new Date(a.t) - new Date(b.t));
  let momentum = '<span class="muted">Baseline building</span>';
  if (history.length >= 2) {
    const previous = history[history.length - 2], latest = history[history.length - 1];
    const shifts = FACTIONS.map((f) => ({ faction: f, delta: (Number(latest[f]) || 0) - (Number(previous[f]) || 0) }))
      .sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta));
    const leader = shifts[0];
    momentum = leader && leader.delta !== 0
      ? `<span class="${esc(leader.faction)}-t">${esc(leader.faction)}</span> <b>${leader.delta > 0 ? "+" : ""}${fmt(leader.delta)}</b> castles since previous snapshot`
      : '<span class="muted">No territory change in latest interval</span>';
  }
  html += `<div class="stat-card momentum-card"><h3>Territory momentum</h3><div class="momentum-value">${momentum}</div><div class="row"><span>Comparison</span><b>${history.length >= 2 ? "Last two snapshots" : "Awaiting history"}</b></div></div>`;
  box.innerHTML = html;
  $("lastUpdate").textContent = state.meta?.last_update ? `Last update ${fmtTime(state.meta.last_update)}` : "Last update unknown";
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
  svg.setAttribute("viewBox", `${minX} ${minY} ${maxX - minX} ${maxY - minY}`);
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

// ---------- detail ----------
function renderDetail() {
  const box = $("detail");
  const c = state.selected != null ? state.byIndex.get(state.selected) : null;
  if (!c) {
    const top = [...state.castles].sort((a, b) => (b.commanders || 0) - (a.commanders || 0))[0];
    box.innerHTML = `<h2>Castle intel</h2>
      <p class="muted">Select a castle on the atlas to inspect its garrison, strength and nearby territory.</p>
      ${top ? `<p><b>Largest garrison:</b> castle <button type="button" class="link" data-select="${top.index}">#${top.index}</button>
        — <span class="faction-tag ${esc(top.faction)}-t">${esc(top.faction)}</span> holds <b>${fmt(top.commanders)}</b> commanders.</p>` : ""}
      <p class="muted small">Neighbour information is based on the API's adjacent-castle list. Dashed borders mark faction boundaries.</p>`;
    return;
  }

  const adj = (c.adjacent_castle_indices || []).map((i) => state.byIndex.get(i)).filter(Boolean);
  const friendly = adj.filter((o) => o.faction === c.faction);
  const hostile = adj.filter((o) => o.faction !== c.faction);
  const flags = flagsOf(c);
  const strength = Math.max(0, Math.min(100, (Number(c.relative_strength) || 0) * 100));
  const strengthLabel = strength < 25 ? "Low" : strength < 65 ? "Moderate" : "High";
  const strengthClass = strength < 25 ? "low" : strength < 65 ? "medium" : "high";
  const neighbourCards = adj
    .sort((a, b) => (a.faction === c.faction ? 1 : 0) - (b.faction === c.faction ? 1 : 0))
    .map((o) => {
      const isHostile = o.faction !== c.faction;
      const pct = Math.max(0, Math.min(100, (Number(o.relative_strength) || 0) * 100));
      return `<button type="button" class="neighbour-card ${isHostile ? "hostile" : "friendly"}" data-select="${o.index}" aria-label="Open castle ${o.index}, ${esc(o.faction)}">
        <span class="neighbour-top"><b>#${o.index}</b><span class="faction-tag ${esc(o.faction)}-t">${esc(o.faction)}</span></span>
        <span class="neighbour-owner">${esc(o.account || "Unknown owner")}</span>
        <span class="neighbour-meta">${fmt(o.commanders || 0)} commanders · ${pct.toFixed(0)}% strength</span>
        <span class="mini-strength"><span style="width:${pct}%;background:${colorOf(o.faction)}"></span></span>
      </button>`;
    }).join("");

  box.innerHTML = `
    <div class="detail-head"><span class="dot" style="background:${colorOf(c.faction)}"></span>
      <h2 style="margin:0">Castle #${c.index}</h2>
      <span class="faction-tag ${esc(c.faction)}-t">${esc(c.faction)}</span></div>
    <div class="owner-line">${esc(c.account || "Unknown owner")}</div>
    <div class="intel-summary">
      <div><span>Friendly neighbours</span><b class="friendly-count">${friendly.length}</b></div>
      <div><span>Hostile neighbours</span><b class="hostile-count">${hostile.length}</b></div>
      <div><span>Garrison</span><b>${fmt(c.commanders || 0)}</b></div>
    </div>
    <dl class="kv">
      <dt>Atlas block</dt><dd>(${c.block_x}, ${c.block_y})</dd>
      <dt>Captured</dt><dd>${fmtTime(c.captured)} <span class="muted">(${ago(c.captured) || "age unknown"})</span></dd>
      <dt>Flags</dt><dd>${flags.length ? flags.map(esc).join(", ") : "None"}</dd>
    </dl>
    <div class="strength-heading"><b>Relative strength</b><span class="strength-value ${strengthClass}">${strengthLabel} · ${strength.toFixed(1)}%</span></div>
    <div class="strength-bar ${strengthClass}"><div style="width:${strength.toFixed(1)}%"></div></div>
    <div class="neighbour-heading"><h2>Adjacent castles</h2><span class="muted small">${adj.length} connected</span></div>
    <div class="adj-summary">
      <span class="friendly-key">${friendly.length} friendly</span>
      <span class="hostile-key">${hostile.length} opposing faction</span>
    </div>
    <div class="neighbour-list">${neighbourCards || '<span class="muted small">No adjacent castles reported.</span>'}</div>`;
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
  const mode = $("holderSort")?.value || "castles";
  const top = [...groups.entries()].sort((a, b) => {
    if (mode === "commanders") {
      const totalA = a[1].reduce((sum, c) => sum + (c.commanders || 0), 0);
      const totalB = b[1].reduce((sum, c) => sum + (c.commanders || 0), 0);
      return totalB - totalA || b[1].length - a[1].length;
    }
    return b[1].length - a[1].length ||
      b[1].reduce((sum, c) => sum + (c.commanders || 0), 0) - a[1].reduce((sum, c) => sum + (c.commanders || 0), 0);
  }).slice(0, 8);
  $("holders").innerHTML = top.map(([account, cs]) => {
    const factions = [...new Set(cs.map((c) => c.faction))];
    const dots = factions.map((f) => `<span class="dot" title="${esc(f)}" style="background:${colorOf(f)};width:9px;height:9px"></span>`).join(" ");
    const commanders = cs.reduce((sum, c) => sum + (c.commanders || 0), 0);
    return `<li><b>${esc(account)}</b> <span class="muted">· ${cs.length} castles · ${fmt(commanders)} cmd</span> ${dots}<br>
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
function realCaptureEvents() {
  return state.events.filter((e) => e?.from?.faction && e?.to?.faction &&
    e.from.faction !== e.to.faction && e.index != null)
    .sort((a, b) => new Date(b.detected_at || b.captured || 0) - new Date(a.detected_at || a.captured || 0));
}
function renderFeed() {
  const ul = $("feed");
  const captures = realCaptureEvents();
  if (captures.length) {
    $("feedTitle").textContent = "Faction captures";
    ul.innerHTML = captures.slice(0, 15).map((e) => {
      const to = e.to || {}, from = e.from || {};
      return `<li><button type="button" class="link" data-select="${e.index}">#${e.index}</button>
        <span class="faction-tag ${esc(from.faction)}-t">${esc(from.faction)}</span> → 
        <span class="faction-tag ${esc(to.faction)}-t">${esc(to.faction)}</span>
        <span class="muted">· ${esc(to.account || "Unknown owner")}</span><br>
        <span class="muted small">Detected ${fmtTime(e.detected_at)} · captured ${fmtTime(to.captured || e.captured)}</span></li>`;
    }).join("");
  } else {
    $("feedTitle").textContent = "Recent captures (API timestamps)";
    ul.innerHTML = [...state.castles].sort((a, b) => String(b.captured).localeCompare(String(a.captured))).slice(0, 12).map((c) =>
      `<li><button type="button" class="link" data-select="${c.index}">#${c.index}</button>
       <span class="faction-tag ${esc(c.faction)}-t">${esc(c.faction)}</span> · ${esc(c.account)}<br>
       <span class="muted small">${fmtTime(c.captured)} (${ago(c.captured)}) · ${((c.relative_strength || 0) * 100).toFixed(0)}% · ${fmt(c.commanders || 0)} cmd</span></li>`).join("");
  }
}

// ---------- territory chart (vanilla canvas) ----------
let chartPlot = null;
function chartPoints() {
  const all = state.territory.filter((p) => p && p.t && Number.isFinite(new Date(p.t).getTime()))
    .sort((a, b) => new Date(a.t) - new Date(b.t));
  if (state.chartRange === "all" || !all.length) return all;
  const latest = new Date(all[all.length - 1].t).getTime();
  const cutoff = latest - Number(state.chartRange) * 3600e3;
  return all.filter((p) => new Date(p.t).getTime() >= cutoff);
}
function renderChart() {
  const canvas = $("chart"), tooltip = $("chartTooltip"), note = $("chartNote");
  const pts = chartPoints();
  const draw = () => {
    const dpr = window.devicePixelRatio || 1;
    const W = canvas.clientWidth || 300, H = 220;
    canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
    const ctx = canvas.getContext("2d");
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);
    chartPlot = null;
    tooltip.classList.add("hidden");
    if (!pts.length) {
      note.textContent = state.territory.length
        ? "No snapshots in this range yet. Choose a longer range or All."
        : "No snapshots yet — run poller.ps1; the chart draws itself as history accumulates.";
      return;
    }
    const padL = 34, padR = 12, padT = 14, padB = 30;
    const times = pts.map((p) => new Date(p.t).getTime());
    let t0 = times[0], t1 = times[times.length - 1];
    if (t1 === t0) { t0 -= 1800e3; t1 += 1800e3; }
    const yMax = Math.max(10, ...pts.map((p) => Math.max(p.Ezomyte || 0, p.Maraketh || 0, p.Karui || 0)));
    const X = (t) => padL + (t - t0) / (t1 - t0) * (W - padL - padR);
    const Y = (v) => H - padB - (v / yMax) * (H - padT - padB);
    ctx.strokeStyle = "#2b2b36"; ctx.fillStyle = "#9a97a3"; ctx.font = "11px sans-serif";
    for (const gy of [0, yMax / 2, yMax]) {
      ctx.beginPath(); ctx.moveTo(padL, Y(gy)); ctx.lineTo(W - padR, Y(gy)); ctx.stroke();
      ctx.fillText(String(Math.round(gy)), 7, Y(gy) + 4);
    }
    const firstLabel = fmtTime(pts[0].t), lastLabel = fmtTime(pts[pts.length - 1].t);
    ctx.fillText(firstLabel, padL, H - 8);
    ctx.fillText(lastLabel, Math.max(padL, W - padR - ctx.measureText(lastLabel).width), H - 8);
    for (const f of FACTIONS) {
      ctx.strokeStyle = colorOf(f); ctx.fillStyle = colorOf(f); ctx.lineWidth = 2;
      ctx.beginPath();
      pts.forEach((p, i) => { const x = X(new Date(p.t).getTime()), y = Y(p[f] || 0); i ? ctx.lineTo(x, y) : ctx.moveTo(x, y); });
      ctx.stroke();
      pts.forEach((p) => { ctx.beginPath(); ctx.arc(X(new Date(p.t).getTime()), Y(p[f] || 0), 3, 0, Math.PI * 2); ctx.fill(); });
    }
    chartPlot = { pts, X, Y, padL, padR, W, H };
    if (state.chartHover != null && state.chartHover < pts.length) drawChartHover(ctx, state.chartHover);
    const span = pts.length > 1 ? ` · ${fmtTime(pts[0].t)} → ${fmtTime(pts[pts.length - 1].t)}` : "";
    note.textContent = `${pts.length} snapshot${pts.length === 1 ? "" : "s"} shown${span}. Hover a point for exact counts.`;
  };
  draw();
}
function drawChartHover(ctx, index) {
  if (!chartPlot) return;
  const { pts, X, Y, H, padL, padR, W } = chartPlot;
  const p = pts[index];
  if (!p) return;
  const x = X(new Date(p.t).getTime());
  ctx.save();
  ctx.strokeStyle = "#d0b477"; ctx.lineWidth = 1; ctx.setLineDash([3, 3]);
  ctx.beginPath(); ctx.moveTo(x, 10); ctx.lineTo(x, H - 28); ctx.stroke(); ctx.setLineDash([]);
  for (const f of FACTIONS) {
    ctx.fillStyle = colorOf(f); ctx.beginPath(); ctx.arc(x, Y(p[f] || 0), 4, 0, Math.PI * 2); ctx.fill();
  }
  ctx.restore();
  const tip = $("chartTooltip");
  tip.innerHTML = `<b>${esc(fmtTime(p.t))}</b>${FACTIONS.map((f) =>
    `<span><i style="background:${colorOf(f)}"></i>${f}: <strong>${fmt(p[f] || 0)}</strong></span>`).join("")}`;
  tip.classList.remove("hidden");
  const left = Math.max(6, Math.min(W - tip.offsetWidth - 6, x + 10));
  tip.style.left = `${left}px`;
  tip.style.top = "8px";
}
$("chart").addEventListener("mousemove", (event) => {
  if (!chartPlot) return;
  const rect = $("chart").getBoundingClientRect();
  const x = event.clientX - rect.left;
  const { pts, X, padL, W, padR } = chartPlot;
  if (x < padL || x > W - padR) { state.chartHover = null; renderChart(); return; }
  let nearest = 0, distance = Infinity;
  pts.forEach((p, i) => {
    const d = Math.abs(X(new Date(p.t).getTime()) - x);
    if (d < distance) { distance = d; nearest = i; }
  });
  state.chartHover = nearest;
  renderChart();
});
$("chart").addEventListener("mouseleave", () => {
  state.chartHover = null;
  renderChart();
});
document.querySelectorAll("[data-range]").forEach((button) => {
  button.addEventListener("click", () => {
    state.chartRange = button.dataset.range;
    state.chartHover = null;
    document.querySelectorAll("[data-range]").forEach((b) => {
      const active = b === button;
      b.classList.toggle("on", active);
      b.setAttribute("aria-pressed", String(active));
    });
    renderChart();
  });
});

// ---------- wiring ----------
function renderAll() {
  renderStats(); renderMap(); renderDetail(); renderHolders(); renderWeakest(); renderFeed(); renderChart();
}
$("map").addEventListener("click", (e) => {
  const g = e.target.closest(".castle");
  if (g) selectCastle(Number(g.dataset.index));
});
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
$("holderSort").addEventListener("change", renderHolders);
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
