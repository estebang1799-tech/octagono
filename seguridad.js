// Seguridad tab: crime around a place in CDMX, from bundled prosecutor data (db/seg.json, db/seg_pts.json).
// Loaded on demand the first time the tab opens; the map library loads only when the map is shown.

const $ = (s, r = document) => r.querySelector(s);
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const store = {
  get: k => { try { return JSON.parse(localStorage.getItem(k) || "null"); } catch { return null; } },
  set: (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} },
};
const RADIUS = 500; // metres considered "around" a place
const LEVELS = [ // by density percentile across the city's police quadrants
  { max: 20, name: "Muy bajo", color: "var(--good)", hex: "#138a43" },
  { max: 40, name: "Bajo", color: "var(--ok)", hex: "#5f9a1f" },
  { max: 60, name: "Medio", color: "var(--warn)", hex: "#d9a400" },
  { max: 80, name: "Alto", color: "#e0631a", hex: "#e0631a" },
  { max: 101, name: "Muy alto", color: "var(--bad)", hex: "#d0301e" },
];
const levelOf = pct => LEVELS.find(l => pct < l.max);
const HOURS = [["0–4", 0], ["4–8", 4], ["8–12", 8], ["12–16", 12], ["16–20", 16], ["20–24", 20]];

let DATA = null, PTS = null, root = null, current = null, map = null, mapLayers = null;

export async function initSeguridad(el) {
  root = el;
  root.innerHTML = `
    <h2 class="h2">Seguridad CDMX</h2>
    <p class="small muted" style="margin:0" id="seg-src">Cargando datos de la Fiscalía…</p>
    <button class="btn y big" id="seg-here">Usar mi ubicación</button>
    <form class="row" id="seg-search" autocomplete="off">
      <input class="field" id="seg-q" placeholder="o busca una dirección o colonia" aria-label="Buscar dirección o colonia">
      <button class="btn line" type="submit">Buscar</button>
    </form>
    <div class="chips" id="seg-places"></div>
    <div id="seg-msg"></div>
    <div id="seg-res"></div>
    <div id="seg-map-wrap" hidden><div id="seg-map"></div><p class="small muted" style="margin:6px 0 0">Toca el mapa para revisar otra zona. Colores: nivel de cada cuadrante policiaco.</p></div>`;
  $("#seg-here", root).onclick = useLocation;
  $("#seg-search", root).onsubmit = e => { e.preventDefault(); search($("#seg-q", root).value.trim()); };
  $("#seg-places", root).onclick = e => {
    const b = e.target.closest("[data-i]"); if (!b) return;
    const pl = (store.get("octagono.lugares") || [])[+b.dataset.i];
    if (b.dataset.del != null) { removePlace(+b.dataset.i); return; }
    if (pl) analyze(pl.lat, pl.lon, pl.nombre);
  };
  renderPlaces();
  try {
    const [d, p] = await Promise.all([fetch("db/seg.json").then(r => r.json()), fetch("db/seg_pts.json").then(r => r.json())]);
    DATA = d; PTS = p;
    DATA.cuad.forEach(c => { c.tot = c.cur.reduce((a, b) => a + b, 0); c.ptot = c.prev.reduce((a, b) => a + b, 0); c.bbox = bbox(c.poly); });
    $("#seg-src", root).textContent = `Delitos de alto impacto registrados por la Fiscalía de la CDMX del ${fdate(DATA.meta.desde)} al ${fdate(DATA.meta.hasta)}. No incluye delitos que no se denunciaron.`;
  } catch {
    $("#seg-src", root).textContent = "No se pudieron cargar los datos de seguridad. Revisa tu conexión y vuelve a abrir esta pestaña.";
  }
}

/* ---------- places ---------- */
function useLocation() {
  const msg = $("#seg-msg", root);
  if (!navigator.geolocation) { msg.innerHTML = `<div class="msg err">Tu navegador no permite usar la ubicación. Busca una dirección.</div>`; return; }
  msg.innerHTML = `<div class="msg">Obteniendo tu ubicación…</div>`;
  navigator.geolocation.getCurrentPosition(
    pos => { msg.innerHTML = ""; analyze(pos.coords.latitude, pos.coords.longitude, "Tu ubicación"); },
    err => { msg.innerHTML = `<div class="msg err">${err.code === 1 ? "No diste permiso de ubicación. Actívalo en los ajustes del navegador o busca una dirección." : "No se pudo obtener tu ubicación. Intenta de nuevo o busca una dirección."}</div>`; },
    { enableHighAccuracy: false, timeout: 12000, maximumAge: 60000 });
}
async function search(q) {
  const msg = $("#seg-msg", root);
  if (q.length < 3) return;
  msg.innerHTML = `<div class="msg">Buscando…</div>`;
  try {
    // OpenStreetMap's geocoder, limited to Mexico City
    const u = `https://nominatim.openstreetmap.org/search?format=jsonv2&limit=1&countrycodes=mx&viewbox=-99.37,19.60,-98.94,19.04&bounded=1&q=${encodeURIComponent(q + ", Ciudad de México")}`;
    const r = await (await fetch(u, { headers: { "Accept-Language": "es" } })).json();
    if (!r.length) { msg.innerHTML = `<div class="msg err">No encontré “${esc(q)}” en la CDMX. Prueba con calle y colonia.</div>`; return; }
    msg.innerHTML = "";
    analyze(+r[0].lat, +r[0].lon, r[0].display_name.split(",").slice(0, 3).join(","));
  } catch { msg.innerHTML = `<div class="msg err">Sin conexión para buscar direcciones. Usa tu ubicación o un lugar guardado.</div>`; }
}
function renderPlaces() {
  const pl = store.get("octagono.lugares") || [];
  $("#seg-places", root).innerHTML = pl.map((p, i) => `<span class="place"><button data-i="${i}">${esc(p.nombre)}</button><button data-i="${i}" data-del="1" aria-label="Borrar ${esc(p.nombre)}">×</button></span>`).join("");
}
function savePlace() {
  if (!current) return;
  const name = $("#seg-pname", root)?.value.trim(); if (!name) return;
  const pl = (store.get("octagono.lugares") || []).filter(p => p.nombre !== name);
  pl.push({ nombre: name, lat: current.lat, lon: current.lon }); store.set("octagono.lugares", pl.slice(-8));
  current.label = name; renderPlaces(); render();
}
function removePlace(i) {
  const pl = store.get("octagono.lugares") || []; pl.splice(i, 1); store.set("octagono.lugares", pl); renderPlaces();
}

/* ---------- analysis ---------- */
function analyze(lat, lon, label) {
  if (!DATA) { $("#seg-msg", root).innerHTML = `<div class="msg">Los datos aún se están cargando…</div>`; return; }
  const cuad = DATA.cuad.find(c => lat >= c.bbox[0] && lat <= c.bbox[2] && lon >= c.bbox[1] && lon <= c.bbox[3] && inPoly(lat, lon, c.poly));
  const k = Math.cos(lat * Math.PI / 180) * 111320;
  const near = [];
  for (const r of PTS.rows) {
    const dy = (r[0] / 1e4 - lat) * 110574, dx = (r[1] / 1e4 - lon) * k;
    if (dx * dx + dy * dy <= RADIUS * RADIUS) near.push(r);
  }
  current = { lat, lon, label, cuad, near };
  render();
  if (map) showOnMap();
  $("#seg-res", root).scrollIntoView({ behavior: "smooth", block: "start" });
}
function render() {
  const { label, cuad, near } = current, G = DATA.meta.grupos;
  const box = $("#seg-res", root);
  if (!cuad && !near.length) {
    box.innerHTML = `<div class="msg err">Este punto está fuera de la Ciudad de México o no hay datos. La información solo cubre la CDMX.</div>`;
    return;
  }
  const byG = G.map((_, i) => near.filter(r => r[2] === i).length);
  const hours = HOURS.map(([, h]) => near.filter(r => r[4] >= h && r[4] < h + 4).length);
  const maxH = Math.max(...hours), peak = hours.indexOf(maxH);
  const last90 = near.filter(r => r[3] >= dayCount() - 90).length;
  const recent = [...near].sort((a, b) => b[3] - a[3]).slice(0, 5);
  const lv = cuad ? levelOf(cuad.pct) : null;
  const trend = cuad && cuad.ptot ? Math.round(100 * (cuad.tot - cuad.ptot) / cuad.ptot) : null;
  const maxG = Math.max(1, ...byG);
  const saved = (store.get("octagono.lugares") || []).some(p => p.lat === current.lat && p.lon === current.lon);
  box.innerHTML = `<article class="res">
    <hr>
    <div class="res-head">
      <div style="min-width:0"><h2>${esc(label)}</h2>
        ${cuad ? `<div class="small muted">Cuadrante ${esc(cuad.id)} · Sector ${esc(cuad.sec)} · ${esc(cuad.alc)}</div>` : ""}</div>
      ${lv ? `<div class="score"><b style="color:${lv.color};font-size:38px">${esc(lv.name)}</b><span class="muted">nivel de la zona</span></div>` : ""}
    </div>
    ${lv ? `<div class="scale" aria-hidden="true" style="grid-template-columns:repeat(5,1fr)">${LEVELS.map(l => `<i style="${l === lv ? "background:" + l.hex : ""}"></i>`).join("")}</div>
      <p style="margin:0">Hay más delitos por km² que en el <b>${cuad.pct}%</b> de las zonas de la CDMX.
      ${trend != null ? (trend <= -5 ? `Bajaron <b>${-trend}%</b> contra el año anterior.` : trend >= 5 ? `Subieron <b>${trend}%</b> contra el año anterior.` : "Casi igual que el año anterior.") : ""}</p>` : ""}
    <div class="stats" style="grid-template-columns:repeat(2,1fr)">
      <div><b>${near.length}</b><span>delitos a ${RADIUS} m en 12 meses</span></div>
      <div><b>${last90}</b><span>en los últimos 3 meses</span></div>
    </div>
    ${near.length ? `<div><div class="label" style="margin-bottom:6px">Qué pasa más a ${RADIUS} m</div>
      <div class="bars">${G.map(([, name], i) => byG[i] ? `<div class="bar-row"><span>${esc(name)}</span><i style="width:${Math.round(100 * byG[i] / maxG)}%"></i><b>${byG[i]}</b></div>` : "").join("")}</div></div>
    <div><div class="label" style="margin-bottom:6px">A qué hora</div>
      <div class="hours">${hours.map((n, i) => `<div><i style="height:${maxH ? Math.max(4, Math.round(56 * n / maxH)) : 4}px;${i === peak ? "background:var(--bad)" : ""}"></i><span>${HOURS[i][0]}</span></div>`).join("")}</div>
      <p class="small" style="margin:6px 0 0">Horario con más delitos: <b>${HOURS[peak][0]} h</b>.</p></div>
    <div><div class="label" style="margin-bottom:2px">Los más recientes</div>
      ${recent.map(r => `<div class="add"><div>${esc(G[r[2]][1])}</div><span class="small muted">${fdate(addDays(PTS.inicio, r[3]))} · ${String(r[4]).padStart(2, "0")}:00</span></div>`).join("")}</div>`
    : `<p class="small muted" style="margin:0">No hay delitos de alto impacto registrados a ${RADIUS} m en los últimos 12 meses.</p>`}
    ${saved ? "" : `<div class="row"><input class="field" id="seg-pname" placeholder="Nombre (Casa, Trabajo…)" aria-label="Nombre del lugar"><button class="btn line" id="seg-save">Guardar lugar</button></div>`}
    <button class="btn line" id="seg-showmap" style="width:100%">${map ? "Ver en el mapa" : "Abrir mapa"}</button>
    <p class="small muted" style="margin:0">Datos de denuncias: una zona con más afluencia de gente (comercios, oficinas) suele tener más reportes aunque la gente no viva ahí.</p>
  </article>`;
  $("#seg-save", root)?.addEventListener("click", savePlace);
  $("#seg-showmap", root).onclick = openMap;
}

/* ---------- map (Leaflet + OpenStreetMap, loaded on demand) ---------- */
let leafletP = null;
function loadLeaflet() {
  return leafletP ??= new Promise((res, rej) => {
    const css = document.createElement("link"); css.rel = "stylesheet"; css.href = "vendor/leaflet/leaflet.css"; document.head.append(css);
    const s = document.createElement("script"); s.src = "vendor/leaflet/leaflet.js"; s.onload = () => res(window.L); s.onerror = rej; document.head.append(s);
  });
}
async function openMap() {
  const wrap = $("#seg-map-wrap", root); wrap.hidden = false;
  let L;
  try { L = await loadLeaflet(); } catch { wrap.innerHTML = `<div class="msg err">No se pudo cargar el mapa.</div>`; return; }
  if (!map) {
    map = L.map("seg-map", { zoomControl: true, attributionControl: true, preferCanvas: true });
    L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", { maxZoom: 19, attribution: "© OpenStreetMap" }).addTo(map);
    L.layerGroup(DATA.cuad.map(c => L.polygon(c.poly, { color: levelOf(c.pct).hex, weight: 1, fillOpacity: 0.22, interactive: false }))).addTo(map);
    mapLayers = L.layerGroup().addTo(map);
    map.on("click", e => analyze(e.latlng.lat, e.latlng.lng, "Punto en el mapa"));
  }
  showOnMap();
  wrap.scrollIntoView({ behavior: "smooth", block: "start" });
}
function showOnMap() {
  const L = window.L; if (!L || !map || !current) return;
  mapLayers.clearLayers();
  L.circle([current.lat, current.lon], { radius: RADIUS, color: "#0b0b0b", weight: 2, fill: false }).addTo(mapLayers);
  for (const r of current.near) L.circleMarker([r[0] / 1e4, r[1] / 1e4], { radius: 3, color: "#d0301e", weight: 0, fillOpacity: .8 }).addTo(mapLayers);
  map.setView([current.lat, current.lon], 15);
  setTimeout(() => map.invalidateSize(), 50);
}

/* ---------- geometry & dates ---------- */
function bbox(poly) { let a = 90, b = 180, c = -90, d = -180; for (const [y, x] of poly) { a = Math.min(a, y); b = Math.min(b, x); c = Math.max(c, y); d = Math.max(d, x); } return [a, b, c, d]; }
function inPoly(y, x, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [yi, xi] = poly[i], [yj, xj] = poly[j];
    if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
const addDays = (iso, n) => { const d = new Date(iso + "T12:00:00"); d.setDate(d.getDate() + n); return d.toISOString().slice(0, 10); };
const dayCount = () => Math.round((new Date(DATA.meta.hasta + "T12:00:00") - new Date(PTS.inicio + "T12:00:00")) / 864e5);
const fdate = iso => new Date(iso + "T12:00:00").toLocaleDateString("es-MX", { day: "numeric", month: "short", year: "numeric" });

/** Loads the crime data without drawing the tab (used by the Lugares tab). */
let dataP = null;
export function ensureData() {
  if (DATA) return Promise.resolve();
  return dataP ??= Promise.all([fetch("db/seg.json").then(r => r.json()), fetch("db/seg_pts.json").then(r => r.json())]).then(([d, p]) => {
    DATA = d; PTS = p;
    DATA.cuad.forEach(c => { c.tot = c.cur.reduce((a, b) => a + b, 0); c.ptot = c.prev.reduce((a, b) => a + b, 0); c.bbox = bbox(c.poly); });
  }).catch(e => { dataP = null; throw e; });
}
/** Crime around a point: total in 12 months within `radius` m, how many in the 4-hour window that contains
 *  `hour`, the zone level, and whether the point is in CDMX at all. */
export async function riskNear(lat, lon, hour, radius = 300) {
  await ensureData();
  const cuad = DATA.cuad.find(c => lat >= c.bbox[0] && lat <= c.bbox[2] && lon >= c.bbox[1] && lon <= c.bbox[3] && inPoly(lat, lon, c.poly));
  if (!cuad) return { inCdmx: false };
  const k = Math.cos(lat * Math.PI / 180) * 111320, h0 = Math.floor(hour / 4) * 4;
  let total = 0, inWindow = 0;
  for (const r of PTS.rows) {
    const dy = (r[0] / 1e4 - lat) * 110574, dx = (r[1] / 1e4 - lon) * k;
    if (dx * dx + dy * dy > radius * radius) continue;
    total++; if (r[4] >= h0 && r[4] < h0 + 4) inWindow++;
  }
  const lv = levelOf(cuad.pct);
  return { inCdmx: true, total, inWindow, window: `${h0}–${h0 + 4} h`, level: lv.name, color: lv.color, pct: cuad.pct };
}

// test hook
export const _seg = { analyze: (lat, lon, label) => analyze(lat, lon, label), ready: () => !!DATA };
