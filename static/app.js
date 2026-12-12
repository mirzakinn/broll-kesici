"use strict";
// B-roll kesici: user interface

const APP_VERSION = 4; // must match VERSION in server.py
const $ = (id) => document.getElementById(id);
const desktop = window.webkit?.messageHandlers?.app; // only inside the Mac app (desktop/main.swift)
const video = $("video");
const COLORS = ["#f2b85b", "#6aa8ff", "#f07f6e", "#6fd39a", "#b594ff", "#e6d36c",
  "#5cc8e8", "#f08fc0", "#2fb5a5", "#e2a271", "#a3abb6"];
const icon = (name) => `<svg class="ic"><use href="#i-${name}"/></svg>`;
const cssVar = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();

const S = {
  cfg: null,
  cur: null,          // probe result for the open video
  kf: [],             // keyframe times (where a lossless cut can start)
  segs: [],           // {id, start, end, category, sub, tags: {axisKey: value}, file?, rel?, error?}
  sel: null,
  pendingIn: null,
  draft: { category: null, sub: null, tags: {} }, // tags picked between start and end of a new clip
  copied: null,       // {category, sub, tags} taken with Cmd+Shift+C
  rate: 1,
  playUntil: null,
  lastAdded: null,    // {n, dur} after a segment is added, for the step guide
  focus: null,        // id of the clip the user clicked: Space plays only that clip
  view: { a: 0, b: 1 }, // visible time range of the timeline
};

// ---------- helpers ----------
async function api(path, body) {
  const opt = body === undefined ? {} : {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
  };
  const r = await fetch(path, opt);
  const data = await r.json().catch(() => ({}));
  if (!r.ok || data.error) throw new Error(data.error || `HTTP ${r.status}`);
  return data;
}
function fmt(t, dec = 1) {
  if (!isFinite(t)) t = 0;
  const h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), s = t % 60;
  const ss = s.toFixed(dec).padStart(dec ? 3 + dec : 2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${ss}` : `${m}:${ss}`;
}
function fmtSize(b) {
  if (b > 1e9) return (b / 1e9).toFixed(1) + " GB";
  if (b > 1e6) return Math.round(b / 1e6) + " MB";
  return Math.round(b / 1e3) + " KB";
}
let toastTimer;
function toast(msg, err = false) {
  const el = $("toast");
  el.textContent = msg;
  el.className = "toast" + (err ? " err" : "");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.add("hidden"), err ? 5000 : 2200);
}
const blankTags = () => ({ category: null, sub: null, tags: {} });
const uid = () => Math.random().toString(36).slice(2, 9);
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const catColor = (name) => {
  const i = S.cfg.categories.findIndex((c) => c.name === name);
  return i < 0 ? "#8a919c" : COLORS[i % COLORS.length];
};
// same rules as taxonomy.py
const TR = { ç: "c", ğ: "g", ı: "i", ö: "o", ş: "s", ü: "u", â: "a", î: "i", û: "u", İ: "i" };
const slug = (t) => t.replace(/[çğıöşüâîûİ]/gi, (c) => TR[c] || TR[c.toLowerCase()] || c)
  .normalize("NFKD").replace(/[^\x00-\x7f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "x";
const folderName = (t) => t.replace(/[\/\\:*?"<>|]+/g, "-").trim() || "x";

// chosen values of one tag axis as a list, in option order (an axis can allow several)
function tagValues(tags, ax) {
  const v = (tags || {})[ax.key];
  const list = Array.isArray(v) ? v : [v];
  return ax.options.filter((o) => list.includes(o));
}
// drop choices that are no longer in taxonomy.py; clips already cut keep theirs
function cleanTags(s) {
  if (s.file) return s;
  const cat = S.cfg.categories.find((c) => c.name === s.category);
  const tags = {};
  S.cfg.axes.forEach((ax) => {
    const v = tagValues(s.tags, ax);
    if (v.length) tags[ax.key] = ax.multi ? v : v[0];
  });
  return { ...s, category: cat ? cat.name : null, sub: cat && cat.subs.includes(s.sub) ? s.sub : null, tags, error: null };
}
function saveLocal() {
  if (!S.cur) return;
  try { localStorage.setItem("segs3:" + S.cur.path, JSON.stringify({ segs: S.segs, date: $("dateInput").value })); } catch {}
}
function loadLocal(path) {
  // segs2: lists saved before a tag could hold several values
  try {
    return JSON.parse(localStorage.getItem("segs3:" + path) || localStorage.getItem("segs2:" + path) || "null");
  } catch { return null; }
}

// ---------- settings ----------
async function init() {
  S.cfg = await api("/api/config");
  if ((S.cfg.version || 0) < APP_VERSION || !S.cfg.categories) {
    $("empty").innerHTML = "<p><strong>Sunucu eski sürümde çalışıyor.</strong></p>"
      + '<p class="muted">Terminal penceresini kapat (Ctrl+C) ve baslat.command ile yeniden aç.</p>';
    return;
  }
  $("rootInput").value = S.cfg.broll_root || "";
  renderRootState();
  try { localStorage.removeItem("defaults2"); } catch {} // older versions remembered the last choices
  renderPanel();
  await browse(S.cfg.last_dir);
}
function renderRootState() {
  const el = $("rootState");
  const c = S.cfg;
  let text, cls;
  if (!c.broll_root) { text = "Seçilmedi"; cls = "warn"; }
  else if (c.broll_root_exists) { text = "✓ Hazır"; cls = "ok"; }
  else if (c.broll_root_parent_ok) { text = "İlk kesimde oluşturulacak"; cls = "ok"; }
  else { text = "Bulunamadı: disk takılı mı?"; cls = "err"; }
  el.textContent = text;
  el.className = "root-state " + cls;
}
async function applyConfig(cfg, msg) {
  S.cfg = cfg;
  $("rootInput").value = cfg.broll_root || "";
  renderRootState();
  renderSegs();
  if (msg) toast(msg);
}
$("rootSave").onclick = async () => {
  try {
    await applyConfig(await api("/api/config", { broll_root: $("rootInput").value }), "B-roll klasörü kaydedildi");
  } catch (e) { toast(e.message, true); }
};
$("rootInput").addEventListener("keydown", (e) => { if (e.key === "Enter") $("rootSave").click(); });
$("rootPick").onclick = async () => {
  const b = $("rootPick");
  b.disabled = true;
  b.textContent = "Pencere açık…";
  try {
    let cfg;
    if (desktop) { // the app shows its own folder window
      const path = await desktop.postMessage({ action: "pickFolder", start: S.cfg.broll_root });
      cfg = path ? await api("/api/config", { broll_root: path }) : { cancelled: true };
    } else {
      cfg = await api("/api/pick-folder", {});
    }
    if (!cfg.cancelled) await applyConfig(cfg, "B-roll klasörü kaydedildi");
  } catch (e) { toast(e.message, true); }
  b.disabled = false;
  b.textContent = "Klasör seç";
};

// ---------- file browser ----------
// Media thumbnails load only when their card is on screen, two at a time, so a folder
// with dozens of videos never delays the timeline's own thumbnails.
const mediaQueue = [];
let mediaLoading = 0;
function pumpMedia() {
  while (mediaLoading < 2 && mediaQueue.length) {
    const img = mediaQueue.shift();
    const done = () => { mediaLoading--; pumpMedia(); };
    mediaLoading++;
    img.addEventListener("load", done, { once: true });
    img.addEventListener("error", done, { once: true });
    img.src = img.dataset.src;
  }
}
const mediaObserver = new IntersectionObserver((entries) => {
  entries.filter((e) => e.isIntersecting).forEach((e) => {
    mediaObserver.unobserve(e.target);
    mediaQueue.push(e.target);
  });
  pumpMedia();
}, { root: $("fileList") });

async function browse(dir) {
  try {
    const r = await api("/api/browse?dir=" + encodeURIComponent(dir));
    $("dirInput").value = r.dir;
    const ul = $("fileList");
    ul.innerHTML = "";
    mediaObserver.disconnect();
    mediaQueue.length = 0;
    if (r.parent) ul.append(fileRow({ name: "..", dir: true }, () => browse(r.parent)));
    r.dirs.forEach((d) => ul.append(fileRow({ name: d, dir: true }, () => browse(r.dir + "/" + d))));
    r.videos.forEach((v) => ul.append(fileRow(v, () => openVideo(v.path))));
    if (!r.dirs.length && !r.videos.length) {
      ul.insertAdjacentHTML("beforeend", '<li class="note">Bu klasörde video yok</li>');
    }
  } catch (e) { toast(e.message, true); }
}
function fileRow(item, onClick) {
  const li = document.createElement("li");
  li.className = item.dir ? "dir" : "vid";
  if (item.path) li.dataset.path = item.path;
  if (S.cur && item.path === S.cur.path) li.classList.add("active");
  if (item.dir) {
    li.innerHTML = icon(item.name === ".." ? "up" : "folder")
      + `<span class="name" title="${esc(item.name)}">${item.name === ".." ? "Üst klasör" : esc(item.name)}</span>`;
  } else {
    li.innerHTML = `
      <span class="thumb">${icon("film")}<img alt="" data-src="/api/thumb?path=${encodeURIComponent(item.path)}&t=0">
        ${item.done ? `<span class="done" title="Bu videodan kesilen klip">✓ ${item.done}</span>` : ""}</span>
      <span class="info">
        <span class="name" title="${esc(item.name)}">${esc(shortName(item.name))}</span>
        <span class="sub">${fmtSize(item.size)}${item.has_lrf ? '<span class="lrf" title="DJI önizleme dosyası var">LRF</span>' : ""}</span>
      </span>`;
    const img = li.querySelector("img");
    img.onerror = () => img.classList.add("failed");
    mediaObserver.observe(img);
  }
  li.onclick = onClick;
  return li;
}
// DJI_20261120190414_0262_D.MP4 -> "20 Kas, 19:04 · 0262"; other names stay as they are
const MONTHS = ["Oca", "Şub", "Mar", "Nis", "May", "Haz", "Tem", "Ağu", "Eyl", "Eki", "Kas", "Ara"];
function shortName(name) {
  const m = name.match(/^DJI_\d{4}(\d{2})(\d{2})(\d{2})(\d{2})\d{2}_(\d+)_D\.\w+$/i);
  return m ? `${Number(m[2])} ${MONTHS[Number(m[1]) - 1]}, ${m[3]}:${m[4]} · ${m[5]}` : name;
}
$("dirGo").onclick = () => browse($("dirInput").value);
$("dirInput").addEventListener("keydown", (e) => { if (e.key === "Enter") browse(e.target.value); });
document.querySelectorAll(".quick button").forEach((b) => (b.onclick = () => browse(b.dataset.dir)));

// ---------- video ----------
async function openVideo(path) {
  try {
    const info = await api("/api/probe?path=" + encodeURIComponent(path));
    S.cur = info;
    S.kf = [];
    const saved = loadLocal(path);
    S.segs = (saved?.segs || []).map(cleanTags);
    S.sel = null;
    S.focus = null;
    S.playUntil = null;
    S.pendingIn = null;
    S.draft = blankTags();
    S.view = { a: 0, b: info.duration || 1 };
    $("dateInput").value = saved?.date || info.date;
    $("empty").classList.add("hidden");
    $("player").classList.remove("hidden");
    $("playErr").classList.add("hidden");
    $("vName").textContent = info.name;
    const res = info.width ? `${info.width}×${info.height}` : "";
    $("vInfo").textContent = [res, info.fps ? info.fps + " fps" : "", info.codec, fmtSize(info.size),
      info.done ? `daha önce ${info.done.clips.length} klip kesildi` : ""].filter(Boolean).join(" · ");
    $("vPreview").textContent = "Önizleme: " + info.preview_kind;
    video.src = "/media?path=" + encodeURIComponent(info.preview);
    setRate(1);
    $("tDur").textContent = fmt(info.duration, 0);
    document.querySelectorAll(".files li.vid").forEach((li) => li.classList.toggle("active", li.dataset.path === path));
    renderAll();
    api("/api/keyframes?path=" + encodeURIComponent(path)).then((r) => {
      if (S.cur?.path !== path) return;
      S.kf = r.keyframes;
      const gap = S.kf.length > 1 ? (S.kf[S.kf.length - 1] - S.kf[0]) / (S.kf.length - 1) : 0;
      $("kfInfo").textContent = S.kf.length ? `Kesim noktaları: ${S.kf.length} (yaklaşık ${gap.toFixed(2)} sn arayla)` : "";
      renderTimeline();
    }).catch(() => { $("kfInfo").textContent = "Kesim noktaları okunamadı"; });
  } catch (e) { toast(e.message, true); }
}
const duration = () => (S.cur?.duration || video.duration || 0);

video.addEventListener("error", () => {
  if (!S.cur) return;
  $("playErr").classList.remove("hidden");
  $("proxyStatus").textContent = "";
});
$("proxyBtn").onclick = async () => {
  try {
    await api("/api/proxy", { path: S.cur.path, duration: S.cur.duration });
    $("proxyBtn").disabled = true;
    pollProxy(S.cur.path);
  } catch (e) { toast(e.message, true); }
};
async function pollProxy(path) {
  const j = await api("/api/proxy?path=" + encodeURIComponent(path));
  if (j.state === "running") {
    $("proxyStatus").textContent = `Hazırlanıyor… %${Math.round(j.pct)}`;
    setTimeout(() => pollProxy(path), 1000);
  } else {
    $("proxyBtn").disabled = false;
    if (j.state === "done" && S.cur?.path === path) openVideo(path);
    if (j.state === "error") $("proxyStatus").textContent = "Hata: " + j.error;
  }
}

// ---------- keyframes ----------
function nearestKf(t) {
  const k = S.kf;
  if (!k.length) return t;
  let lo = 0, hi = k.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (k[mid] < t) lo = mid + 1; else hi = mid;
  }
  const after = k[lo], before = k[Math.max(0, lo - 1)];
  return Math.abs(after - t) < Math.abs(t - before) ? after : before;
}
// last keyframe at or before t (never moves forward); 20 ms tolerance for float rounding
function prevKf(t) {
  const k = S.kf;
  if (!k.length) return t;
  let best = k[0];
  for (let lo = 0, hi = k.length - 1; lo <= hi;) {
    const mid = (lo + hi) >> 1;
    if (k[mid] <= t + 0.02) { best = k[mid]; lo = mid + 1; } else hi = mid - 1;
  }
  return best;
}

// ---------- timeline (zoomable) ----------
const tl = $("timeline");
const span = () => S.view.b - S.view.a;
const xOf = (t) => (t - S.view.a) / span() * tl.clientWidth;
const tOf = (clientX) => {
  const r = tl.getBoundingClientRect();
  return Math.max(0, Math.min(duration(), S.view.a + (clientX - r.left) / r.width * span()));
};
function setView(a, b) {
  const d = duration() || 1;
  const minSpan = Math.min(d, 3);
  let w = Math.max(minSpan, Math.min(d, b - a));
  a = Math.max(0, Math.min(a, d - w));
  S.view = { a, b: a + w };
  renderTimeline();
}
function zoom(factor, center = video.currentTime) {
  const a = center - (center - S.view.a) * factor;
  setView(a, a + span() * factor);
}
$("zoomIn").onclick = () => zoom(0.5);
$("zoomOut").onclick = () => zoom(2);
$("zoomFit").onclick = () => setView(0, duration());
// Like CapCut: Cmd + scroll (or trackpad pinch) zooms around the cursor, plain scroll pans
tl.addEventListener("wheel", (e) => {
  if (!S.cur) return;
  e.preventDefault();
  if (e.metaKey || e.ctrlKey) {
    zoom(Math.exp(e.deltaY * (e.ctrlKey && !e.metaKey ? 0.01 : 0.0025)), tOf(e.clientX));
  } else {
    const d = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
    const dt = d / tl.clientWidth * span();
    setView(S.view.a + dt, S.view.b + dt);
  }
}, { passive: false });

// WebKit (Safari and the Mac app) reports a trackpad pinch as gesture events, not as scroll
let pinch = 1;
tl.addEventListener("gesturestart", (e) => { e.preventDefault(); pinch = 1; });
tl.addEventListener("gesturechange", (e) => {
  e.preventDefault();
  if (!S.cur || !e.scale) return;
  zoom(pinch / e.scale, tOf(e.clientX));
  pinch = e.scale;
});

let drag = null;
tl.addEventListener("mousedown", (e) => {
  if (!S.cur) return;
  const edge = e.target.closest(".edge");
  const segEl = e.target.closest(".tl-seg");
  if (edge && segEl) {
    const s = S.segs.find((x) => x.id === segEl.dataset.id);
    if (s && !s.file) { drag = { kind: edge.classList.contains("l") ? "start" : "end", seg: s }; focusClip(s.id, false); }
  } else if (segEl) {
    focusClip(segEl.dataset.id);
    return;
  } else {
    // empty area: back to the raw video
    if (S.focus || S.sel) { S.focus = null; S.sel = null; S.playUntil = null; renderAll(); }
    drag = { kind: "seek" };
    video.currentTime = tOf(e.clientX);
  }
  e.preventDefault();
});
window.addEventListener("mousemove", (e) => {
  if (!drag) return;
  const t = tOf(e.clientX);
  if (drag.kind === "seek") { video.currentTime = t; return; }
  const s = drag.seg;
  if (drag.kind === "start") {
    const snapped = nearestKf(t);
    if (snapped < s.end - 0.5) { s.start = snapped; video.currentTime = snapped; }
  } else if (t > s.start + 0.5) {
    s.end = Math.min(t, duration());
    video.currentTime = s.end;
  }
  renderTimeline();
});
window.addEventListener("mouseup", () => {
  if (drag && drag.kind !== "seek") { saveLocal(); renderSegs(); }
  drag = null;
});
tl.addEventListener("mousemove", (e) => {
  if (!S.cur) return;
  const h = $("tlHover");
  h.classList.remove("hidden");
  h.textContent = fmt(tOf(e.clientX), 1);
  h.style.left = (e.clientX - tl.getBoundingClientRect().left) + "px";
});
tl.addEventListener("mouseleave", () => $("tlHover").classList.add("hidden"));

// timeline rows (px): time ruler | thumbnails | segment track
const RULER_H = 18, MIN_THUMB_W = 64, MIN_KF_PX = 8;
const RULER_STEPS = [0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600];

function kfInView() {
  return S.kf.filter((t) => t >= S.view.a - 1e-6 && t <= S.view.b);
}
const pxPerKf = () => S.kf.length ? (duration() / S.kf.length) / span() * tl.clientWidth : 0;

function drawTicks() {
  const c = $("tlTicks");
  const w = tl.clientWidth, h = tl.clientHeight, dpr = window.devicePixelRatio || 1;
  c.width = w * dpr; c.height = h * dpr;
  const g = c.getContext("2d");
  g.scale(dpr, dpr);
  g.clearRect(0, 0, w, h);

  // time ruler: a label every `step` seconds, at least ~80 px apart
  const step = RULER_STEPS.find((st) => st / span() * w >= 80) || 3600;
  const minor = step / 5;
  g.fillStyle = cssVar("--ruler-text");
  g.strokeStyle = cssVar("--ruler-tick");
  g.lineWidth = 1;
  g.font = "10px ui-monospace, SF Mono, monospace";
  g.textBaseline = "top";
  g.beginPath();
  for (let i = Math.ceil(S.view.a / minor); i * minor <= S.view.b; i++) {
    const t = i * minor;
    const x = Math.round(xOf(t)) + 0.5;
    const major = i % 5 === 0;
    g.moveTo(x, major ? 0 : RULER_H - 5); g.lineTo(x, RULER_H);
    if (major) g.fillText(fmt(t, step < 1 ? 1 : 0), x + 3, 3);
  }
  g.stroke();

  // keyframes: the only frames a lossless cut can start on
  if (!S.kf.length) return;
  if (pxPerKf() < MIN_KF_PX) {
    $("zoomInfo").textContent = "Kesim noktalarını görmek için yakınlaş (Cmd + tekerlek)";
    return;
  }
  $("zoomInfo").textContent = `Görünen: ${fmt(S.view.a, 0)} – ${fmt(S.view.b, 0)}`;
  // exact (sub-pixel) positions: rounding to whole pixels made equal gaps look uneven
  const lines = kfInView().map((t) => xOf(t));
  if (pxPerKf() >= 14) {
    // dark halo so the line stays visible on bright thumbnails (only when there is room)
    g.lineWidth = 2; g.strokeStyle = "rgba(0,0,0,.45)";
    g.beginPath(); lines.forEach((x) => { g.moveTo(x, RULER_H); g.lineTo(x, h); }); g.stroke();
  }
  g.lineWidth = 1; g.strokeStyle = cssVar("--accent"); g.globalAlpha = 0.65;
  g.beginPath(); lines.forEach((x) => { g.moveTo(x, RULER_H); g.lineTo(x, h); }); g.stroke();
  g.globalAlpha = 1;
}

let thumbTimer;
function scheduleThumbs() {
  clearTimeout(thumbTimer);
  thumbTimer = setTimeout(drawThumbs, 120);
}
function thumbImg(t, left, width) {
  const img = document.createElement("img");
  img.style.left = left + "px";
  img.style.width = Math.max(1, width) + "px";
  img.src = `/api/thumb?path=${encodeURIComponent(S.cur.path)}&t=${t.toFixed(3)}`;
  return img;
}
function drawThumbs() {
  const box = $("tlThumbs");
  if (!S.cur) { box.innerHTML = ""; return; }
  const w = tl.clientWidth;
  const frag = document.createDocumentFragment();
  if (S.kf.length && pxPerKf() >= MIN_KF_PX) {
    // keyframe lines are visible: every thumbnail starts on a line (one per line, or one
    // every `stride` lines when they are close), so the image right of a line is exactly
    // the first frame of a clip that starts there
    const k = S.kf;
    const stride = Math.max(1, Math.ceil(MIN_THUMB_W / pxPerKf()));
    for (let i = 0; i < k.length; i += stride) {
      const next = i + stride < k.length ? k[i + stride] : duration();
      if (next < S.view.a || k[i] > S.view.b) continue;
      const x1 = xOf(k[i]), x2 = xOf(next);
      frag.append(thumbImg(k[i], x1, x2 - x1));
    }
  } else {
    // zoomed out: evenly spaced, each image shows the time at its left edge
    const n = Math.max(1, Math.ceil(w / 96));
    for (let i = 0; i < n; i++) {
      frag.append(thumbImg(S.view.a + i / n * span(), i * w / n, w / n));
    }
  }
  box.innerHTML = "";
  box.append(frag);
}

function renderTimeline() {
  if (!S.cur) return;
  const box = $("tlSegs");
  box.innerHTML = "";
  S.segs.forEach((s) => {
    if (s.end < S.view.a || s.start > S.view.b) return;
    const el = document.createElement("div");
    el.className = "tl-seg" + (s.id === S.sel ? " sel" : "") + (s.file ? " exported" : "");
    el.dataset.id = s.id;
    const x1 = xOf(s.start), x2 = xOf(s.end);
    el.style.left = x1 + "px";
    el.style.width = Math.max(3, x2 - x1) + "px";
    el.style.background = catColor(s.category);
    el.textContent = S.segs.indexOf(s) + 1;
    if (x2 - x1 < 26) el.classList.add("narrow");
    el.title = `${fmt(s.start)} – ${fmt(s.end)}`;
    if (!s.file && s.id === S.sel) el.insertAdjacentHTML("beforeend", '<div class="edge l"></div><div class="edge r"></div>');
    box.append(el);
  });
  const inEl = $("tlIn");
  if (S.pendingIn != null) {
    inEl.classList.remove("hidden");
    inEl.style.left = xOf(S.pendingIn) + "px";
  } else {
    inEl.classList.add("hidden");
    $("tlPending").classList.add("hidden");
  }
  renderMarks();
  renderMode();
  drawTicks();
  scheduleThumbs();
}
window.addEventListener("resize", () => renderTimeline());

function tick() {
  if (S.cur) {
    const t = video.currentTime;
    $("tNow").textContent = fmt(t);
    // keep the playhead in view while playing
    if (!video.paused && !drag && (t > S.view.b || t < S.view.a)) {
      setView(t - span() * 0.1, t + span() * 0.9);
    }
    $("tlHead").style.left = xOf(t) + "px";
    if (S.pendingIn != null) {
      const band = $("tlPending");
      const x1 = xOf(Math.min(S.pendingIn, t)), x2 = xOf(Math.max(S.pendingIn, t));
      band.classList.remove("hidden");
      band.classList.toggle("bad", t <= S.pendingIn + 0.3);
      band.style.left = x1 + "px";
      band.style.width = Math.max(2, x2 - x1) + "px";
      $("markLen").textContent = t > S.pendingIn ? `${(t - S.pendingIn).toFixed(1)} sn` : "";
    }
    if (S.playUntil != null && t >= S.playUntil) { video.pause(); S.playUntil = null; }
  }
  requestAnimationFrame(tick);
}
requestAnimationFrame(tick);

// ---------- category and tag panel ----------
const selSeg = () => S.segs.find((s) => s.id === S.sel) || null;
const editable = () => { const s = selSeg(); return s && !s.file ? s : null; };
// Every clip has its own tags and a new clip starts empty. Choices go to the selected clip,
// or to the clip being marked (draft); otherwise there is nothing to tag.
const tagTarget = () => editable() || (!selSeg() && S.pendingIn != null ? S.draft : null);

function chip(text, on, onClick, color) { // disabled when there is no clip to tag
  const b = document.createElement("button");
  b.className = "chip" + (on ? " on" : "");
  b.textContent = text;
  b.setAttribute("aria-pressed", on);
  if (color) b.insertAdjacentHTML("afterbegin", `<span class="dot" style="background:${color}"></span>`);
  b.disabled = !tagTarget();
  b.onclick = onClick;
  return b;
}
function renderPanel() {
  const sel = selSeg();
  const target = tagTarget();
  const cur = target || sel || blankTags();
  const n = S.segs.indexOf(sel) + 1;
  const [title, sub] = sel && sel.file ? [`Parça ${n} · kesildi`, "Kesilen parçanın etiketleri değişmez."]
    : sel ? [`Parça ${n}`, "Seçimlerin yalnız bu parçaya uygulanır."]
    : target ? ["Yeni parça", "Şimdi ya da Bitiş'ten sonra etiketle."]
    : ["Parça seçilmedi", "Etiketlemek için parça ekle ya da seç."];
  $("inspTitle").textContent = title;
  $("inspTitle").classList.toggle("editing", !!target);
  $("inspSub").textContent = sub;
  const cats = $("catChips");
  cats.innerHTML = "";
  S.cfg.categories.forEach((c, i) => cats.append(
    chip(c.name, cur.category === c.name, () => setCategory(c.name), COLORS[i % COLORS.length])));
  const subs = $("subChips");
  subs.innerHTML = "";
  const cat = S.cfg.categories.find((c) => c.name === cur.category);
  if (cat) cat.subs.forEach((s) => subs.append(chip(s, cur.sub === s, () => setSub(s))));

  const axes = $("axes");
  axes.innerHTML = "";
  S.cfg.axes.forEach((ax) => {
    const g = document.createElement("div");
    g.className = "group";
    g.innerHTML = `<div class="group-title">${esc(ax.label)}${ax.multi ? " · birden fazla seçilebilir" : ""}</div>`;
    const row = document.createElement("div");
    row.className = "chips";
    ax.options.forEach((o) => row.append(chip(o, tagValues(cur.tags, ax).includes(o), () => setTag(ax, o))));
    g.append(row);
    axes.append(g);
  });
}
function apply(fn) {
  const target = tagTarget();
  if (!target) return;
  fn(target);
  saveLocal();
  renderAll();
}
function setCategory(name) {
  apply((o) => {
    if (o.category !== name) { o.category = name; o.sub = null; }
  });
}
function setSub(sub) { apply((o) => { o.sub = sub; }); }
function setTag(ax, value) {
  apply((o) => {
    const had = tagValues(o.tags, ax);
    const next = had.includes(value) ? had.filter((v) => v !== value) : ax.multi ? [...had, value] : [value];
    o.tags = { ...(o.tags || {}) };
    if (!next.length) delete o.tags[ax.key]; else o.tags[ax.key] = ax.multi ? next : next[0];
  });
}

const tagNames = (o) => [o.category, o.sub, ...S.cfg.axes.flatMap((ax) => tagValues(o.tags, ax))].filter(Boolean).join(" · ");
function copyTags() {
  const from = tagTarget() || selSeg(); // a clip that is already cut can be copied from, not pasted to
  if (!from) { toast("Etiketlerini kopyalamak için önce bir parça seç", true); return; }
  const { category, sub, tags } = cleanTags({ category: from.category, sub: from.sub, tags: from.tags });
  const names = tagNames({ category, sub, tags });
  if (!names) { toast("Bu parçada kopyalanacak etiket yok", true); return; }
  S.copied = { category, sub, tags };
  toast("Etiketler kopyalandı: " + names);
}
function pasteTags() { // replaces every tag of the target
  if (!S.copied) { toast("Önce bir parçanın etiketlerini kopyala (Cmd+Shift+C)", true); return; }
  if (!tagTarget()) {
    toast(selSeg() ? "Kesilen parçanın etiketleri değişmez" : "Etiketleri yapıştırmak için önce bir parça seç", true);
    return;
  }
  apply((o) => Object.assign(o, structuredClone(S.copied)));
  toast("Etiketler yapıştırıldı: " + tagNames(S.copied));
}

// ---------- segments ----------
function select(id, seek = false) {
  S.sel = id;
  const s = selSeg();
  if (s && seek) video.currentTime = s.start;
  renderAll();
  document.querySelector(`.segs li[data-id="${id}"]`)?.scrollIntoView({ block: "nearest" });
}
// clip mode: the clip is selected and Space plays only its range, stopping at its end
function focusClip(id, seek = true) {
  S.focus = id;
  S.playUntil = null;
  if (!video.paused) video.pause();
  select(id, seek);
}
const focusSeg = () => S.segs.find((s) => s.id === S.focus) || null;
function togglePlay() {
  if (!video.paused) { video.pause(); return; }
  const f = focusSeg();
  if (f) {
    const t = video.currentTime;
    if (t < f.start - 0.05 || t >= f.end - 0.05) video.currentTime = f.start;
    S.playUntil = f.end;
  } else {
    S.playUntil = null;
  }
  video.play();
}
function renderMode() {
  const f = focusSeg();
  const el = $("tMode");
  el.classList.toggle("clip", !!f);
  el.textContent = f
    ? `Klip ${S.segs.indexOf(f) + 1}: ${fmt(f.start)} – ${fmt(f.end)} · boş yere tıkla: ham video`
    : "Ham video";
}
function addSegment(start, end) {
  const seg = { id: uid(), start, end, ...S.draft };
  S.draft = blankTags();
  S.segs.push(seg);
  S.segs.sort((a, b) => a.start - b.start);
  S.sel = seg.id;
  S.lastAdded = { n: S.segs.indexOf(seg) + 1, dur: end - start, short: end - start < 3 };
  saveLocal();
  renderAll();
}
function removeSel() {
  const i = S.segs.findIndex((s) => s.id === S.sel);
  if (i < 0) return;
  S.segs.splice(i, 1);
  S.sel = S.segs[Math.min(i, S.segs.length - 1)]?.id || null;
  if (S.focus && !focusSeg()) S.focus = null;
  saveLocal();
  renderAll();
}
function targetPath(s) {
  if (s.rel) return s.rel;
  if (!s.category) return "Kategori seçilmedi";
  if (!s.sub) return `${s.category}: alt kategori seçilmedi`;
  const ext = ((S.cur.name.match(/\.[^.]+$/) || [".mp4"])[0]).toLowerCase();
  const chosen = S.cfg.axes.flatMap((ax) => tagValues(s.tags, ax));
  const date = $("dateInput").value;
  const name = [...chosen.map(slug), date].join("_") + `_NN${ext}`;
  return [folderName(s.category), folderName(s.sub), name].join("/");
}
function renderSegs() {
  const ul = $("segList");
  ul.innerHTML = "";
  S.segs.forEach((s, i) => {
    const li = document.createElement("li");
    li.dataset.id = s.id;
    const missing = !s.category || !s.sub;
    li.className = ["clip", s.id === S.sel && "sel", missing && !s.file && "missing", s.file && "exported"].filter(Boolean).join(" ");
    li.innerHTML = `
      <span class="num" style="background:${catColor(s.category)}">${i + 1}</span>
      <div class="body">
      <div class="times"><span>${fmt(s.start)} – ${fmt(s.end)}</span><span class="muted">${(s.end - s.start).toFixed(1)} sn</span></div>
      <div class="path ${s.file ? "ok" : ""} ${s.error ? "err" : ""}">${s.error ? "Hata: " + esc(s.error) : (s.file ? "✓ " : "") + esc(targetPath(s))}</div>
      </div>
      <button class="del" title="Parçayı listeden sil" aria-label="Parçayı listeden sil">${icon("x")}</button>`;
    li.onclick = () => focusClip(s.id);
    li.querySelector(".del").onclick = (e) => { e.stopPropagation(); S.sel = s.id; removeSel(); };
    if (s.file) li.querySelector(".path").ondblclick = () => api("/api/reveal", { path: s.file });
    ul.append(li);
  });
  if (!S.segs.length) {
    ul.innerHTML = '<li class="none">Henüz parça yok. Başlangıç ve Bitiş ile ilk parçanı ekle.</li>';
  }
  const pending = S.segs.filter((s) => !s.file);
  const ready = pending.filter((s) => s.category && s.sub);
  $("segCount").textContent = S.segs.length ? `${S.segs.length} parça · ${pending.length} kesilmedi` : "";
  $("exportBtn").disabled = !ready.length || !S.cfg.broll_root;
  $("exportBtn").querySelector("span").textContent = ready.length ? `Kes ve kaydet (${ready.length})` : "Kes ve kaydet";
  $("exportMsg").textContent = !S.cfg.broll_root ? "Önce üstten B-roll klasörünü seç."
    : pending.length > ready.length ? `${pending.length - ready.length} parçanın kategorisi eksik.` : "";
}
function renderAll() {
  renderPanel();
  renderSegs();
  renderTimeline();
}
$("dateInput").addEventListener("input", () => { saveLocal(); renderSegs(); });

// ---------- export ----------
$("exportBtn").onclick = async () => {
  const todo = S.segs.filter((s) => !s.file && s.category && s.sub);
  if (!todo.length) return;
  $("exportBtn").disabled = true;
  $("exportMsg").textContent = "Kesiliyor…";
  desktop?.postMessage({ action: "exporting", value: true }); // the app will not close meanwhile
  try {
    const r = await api("/api/export", { path: S.cur.path, date: $("dateInput").value, segments: todo });
    let ok = 0;
    r.results.forEach((res) => {
      const s = S.segs.find((x) => x.id === res.id);
      if (!s) return;
      if (res.ok) { s.file = res.file; s.rel = res.rel; s.error = null; ok++; } else { s.error = res.error; }
    });
    saveLocal();
    S.cfg = await api("/api/config"); // the library folder may have just been created
    renderRootState();
    renderAll();
    const fail = r.results.length - ok;
    $("exportMsg").textContent = `${ok} klip kaydedildi${fail ? `, ${fail} hata` : ""}. Finder'da görmek için yoluna çift tıkla.`;
    browse($("dirInput").value);
  } catch (e) {
    toast(e.message, true);
    $("exportMsg").textContent = "";
    renderSegs();
  } finally {
    desktop?.postMessage({ action: "exporting", value: false });
  }
};

// ---------- marking a segment: Başlangıç (I) -> Bitiş (O) ----------
function markIn() {
  if (!S.cur) return;
  const t = video.currentTime;
  const snapped = prevKf(t);
  if (S.pendingIn == null) S.draft = blankTags(); // moving the start keeps tags already picked
  S.pendingIn = snapped;
  S.lastAdded = null;
  S.focus = null;
  S.sel = null; // otherwise tags picked now would change the previous clip
  S.playUntil = null;
  // while paused, show the real first frame; while playing, keep playing
  if (video.paused) video.currentTime = snapped;
  renderAll();
}
function markOut() {
  if (!S.cur) return;
  const t = video.currentTime;
  if (S.pendingIn == null) { toast("Önce Başlangıç'ı işaretle (I)"); return; }
  if (t <= S.pendingIn + 0.3) { toast("Bitiş, başlangıçtan sonra olmalı. Biraz ileri git.", true); return; }
  const start = S.pendingIn;
  S.pendingIn = null;
  addSegment(start, t);
}
function cancelMark() {
  S.pendingIn = null;
  S.draft = blankTags();
  renderAll();
}
function renderMarks() {
  const pending = S.pendingIn != null;
  $("btnIn").classList.toggle("active", !pending);
  $("btnOut").classList.toggle("active", pending);
  $("btnOut").disabled = !pending;
  $("btnCancel").classList.toggle("hidden", !pending);
  $("markLen").textContent = "";
  const step = $("markStep");
  step.classList.toggle("pending", pending);
  if (pending) {
    step.innerHTML = `<b>2/2</b> Başlangıç ${fmt(S.pendingIn)}. Klibin biteceği yere git ve <b>Bitiş</b>'e bas.`;
  } else if (S.lastAdded) {
    const a = S.lastAdded;
    step.innerHTML = `✓ ${a.n}. parça eklendi (${a.dur.toFixed(1)} sn${a.short ? ", biraz kısa" : ""}). `
      + "Sağdan kategorisini seç. Yeni parça için tekrar <b>Başlangıç</b>.";
  } else {
    step.innerHTML = "<b>1/2</b> Klibin başlayacağı yere git ve <b>Başlangıç</b>'a bas. Başlangıç bir önceki kesim çizgisine oturur.";
  }
}
$("btnIn").onclick = () => markIn();
$("btnOut").onclick = () => markOut();
$("btnCancel").onclick = () => cancelMark();

// ---------- keyboard ----------
function setRate(r) {
  S.rate = r;
  video.playbackRate = r;
  $("tRate").textContent = r + "×";
}
document.addEventListener("keydown", (e) => {
  if (!S.cur || e.ctrlKey || e.altKey) return;
  if (e.target.tagName === "INPUT" || $("help").open) return;
  if (e.metaKey) {
    const key = e.key.toLowerCase();
    if (e.shiftKey && (key === "c" || key === "v")) {
      e.preventDefault(); // in Chrome, Cmd+Shift+C would open the inspector
      if (key === "c") copyTags(); else pasteTags();
    }
    return;
  }
  const t = video.currentTime;
  const fps = S.cur.fps || 30;
  const seg = editable();
  // characters that sit on different physical keys on a Turkish keyboard
  if (e.key === "," || e.key === ".") {
    video.pause();
    video.currentTime = e.key === "," ? Math.max(0, t - 1 / fps) : Math.min(duration(), t + 1 / fps);
    e.preventDefault();
    return;
  }
  if (e.key === "+" || e.key === "=") { zoom(0.5); e.preventDefault(); return; }
  if (e.key === "-") { zoom(2); e.preventDefault(); return; }
  if (e.key === "0") { setView(0, duration()); e.preventDefault(); return; }
  let handled = true;
  switch (e.code) {
    case "Space": togglePlay(); break;
    case "KeyK": video.pause(); setRate(1); break;
    case "KeyL": if (video.paused) { setRate(1); video.play(); } else setRate(Math.min(S.rate * 2, 8)); break;
    case "KeyJ": if (S.rate > 1) setRate(S.rate / 2); else video.currentTime = Math.max(0, t - 5); break;
    case "ArrowLeft": video.currentTime = Math.max(0, t - (e.shiftKey ? 5 : 1)); break;
    case "ArrowRight": video.currentTime = Math.min(duration(), t + (e.shiftKey ? 5 : 1)); break;
    case "KeyI":
      if (e.shiftKey && seg) {
        const snapped = prevKf(t);
        if (snapped < seg.end - 0.3) { seg.start = snapped; video.currentTime = snapped; saveLocal(); renderAll(); }
        else toast("Başlangıç bitişten sonra olamaz", true);
      } else markIn();
      break;
    case "KeyO":
      if (e.shiftKey && seg) {
        if (t > seg.start + 0.3) { seg.end = t; saveLocal(); renderAll(); } else toast("Bitiş başlangıçtan önce olamaz", true);
      } else markOut();
      break;
    case "Escape": cancelMark(); break;
    case "KeyP": {
      const s = selSeg();
      if (s) { focusClip(s.id); setRate(1); togglePlay(); }
      break;
    }
    case "ArrowUp":
    case "ArrowDown": {
      const i = S.segs.findIndex((s) => s.id === S.sel);
      const j = e.code === "ArrowUp" ? i - 1 : i + 1;
      if (S.segs[j]) focusClip(S.segs[j].id);
      break;
    }
    case "Backspace":
    case "Delete": removeSel(); break;
    default:
      if (e.key === "?") $("help").showModal(); else handled = false;
  }
  if (handled) e.preventDefault();
});
video.addEventListener("ratechange", () => { $("tRate").textContent = video.playbackRate + "×"; });
$("helpBtn").onclick = () => $("help").showModal();
$("btnPlay").onclick = () => togglePlay();
$("btnBack").onclick = () => { video.currentTime = Math.max(0, video.currentTime - 1); };
$("btnFwd").onclick = () => { video.currentTime = Math.min(duration(), video.currentTime + 1); };
const syncPlayIcon = () => $("btnPlay").querySelector("use").setAttribute("href", video.paused ? "#i-play" : "#i-pause");
video.addEventListener("play", syncPlayIcon);
video.addEventListener("pause", syncPlayIcon);
// a clicked button must not keep focus, otherwise Space would press it again
document.addEventListener("click", (e) => {
  const b = e.target.closest("button");
  if (b && e.detail > 0 && !b.closest("dialog")) b.blur();
});

init().catch((e) => toast(e.message, true));
