// Lugares tab: restaurants and cafés near you. Data is fetched live from the phone:
//  - OpenStreetMap (Overpass API): cuisine, opening hours, website. No key needed.
//  - INEGI DENUE: the official business directory (address, phone). Needs the user's free INEGI token.
// Your own list (want to go / been there, rating, notes) stays on the phone (localStorage).

const $ = (s, r = document) => r.querySelector(s);
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const norm = s => String(s || "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9 ]+/g, " ").replace(/\s+/g, " ").trim();
const store = {
  get: (k, d) => { try { return JSON.parse(localStorage.getItem(k) || "null") ?? d; } catch { return d; } },
  set: (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} },
};
const OVERPASS = ["https://overpass-api.de/api/interpreter", "https://overpass.kumi.systems/api/interpreter"];
const DENUE = "https://www.inegi.org.mx/app/api/denue/v1/consulta/Buscar";
// Search radius from travel time. Straight-line metres per minute, allowing for streets that don't go straight
// (walking ~4.8 km/h) and Mexico City traffic (~15 km/h by car).
const MODES = {
  pie: { label: "Caminando", verb: "caminando", mPerMin: 60, min: 5, max: 30, step: 5 },
  auto: { label: "En coche", verb: "en coche", mPerMin: 220, min: 5, max: 20, step: 5 },
};
const KINDS = { cafe: "Café", restaurante: "Restaurante", rapida: "Comida rápida", bar: "Bar" };
const CUISINE = {
  mexican: "Mexicana", tacos: "Tacos", taco: "Tacos", burrito: "Burritos", japanese: "Japonesa", sushi: "Sushi", ramen: "Ramen",
  chinese: "China", korean: "Coreana", thai: "Tailandesa", vietnamese: "Vietnamita", indian: "India", italian: "Italiana", pizza: "Pizza",
  burger: "Hamburguesas", chicken: "Pollo", seafood: "Mariscos", fish: "Pescados", steak_house: "Cortes", argentinian: "Argentina",
  spanish: "Española", french: "Francesa", american: "Americana", peruvian: "Peruana", lebanese: "Libanesa", mediterranean: "Mediterránea",
  vegetarian: "Vegetariana", vegan: "Vegana", coffee_shop: "Café", breakfast: "Desayunos", sandwich: "Sándwiches", bakery: "Panadería",
  ice_cream: "Helados", donut: "Donas", juice: "Jugos", regional: "Regional", international: "Internacional", asian: "Asiática",
};
// OpenStreetMap tags worth showing, as [tag, value test, label]
const FEATURES = [
  ["outdoor_seating", /yes/, "Terraza"], ["takeaway", /yes|only/, "Para llevar"], ["delivery", /yes/, "A domicilio"],
  ["internet_access", /wlan|yes/, "Wifi"], ["wheelchair", /yes/, "Accesible en silla de ruedas"], ["payment:cards", /yes/, "Acepta tarjeta"],
  ["payment:credit_cards", /yes/, "Acepta tarjeta"], ["reservation", /yes|recommended|required/, "Reservaciones"], ["diet:vegetarian", /yes|only/, "Opciones vegetarianas"],
  ["diet:vegan", /yes|only/, "Opciones veganas"], ["air_conditioning", /yes/, "Aire acondicionado"], ["smoking", /^no$/, "No se fuma"],
  ["dog", /yes/, "Se admiten perros"], ["breakfast", /yes/, "Desayunos"], ["live_music", /yes/, "Música en vivo"],
];

let root = null, here = null, places = [], kind = "", openOnly = false, view = "cerca", detailId = null, hourPick = null, deps = null;
let mode = "pie", minutes = 10, fetched = 0, loading = "", display = "lista";
const radius = () => minutes * MODES[mode].mPerMin;
const cache = new Map(); // recent searches: "lat,lon,radius" -> {t, osm, denue}
const list = () => store.get("octagono.comida", {});
const saveList = l => store.set("octagono.comida", l);

export function initLugares(el, d) {
  root = el; deps = d;
  const pref = store.get("octagono.lugares.modo", null);
  if (pref && MODES[pref.mode]) { mode = pref.mode; minutes = pref.minutes; }
  root.innerHTML = `<h2 class="h2">Comer cerca</h2>
    <div class="chips" id="lg-view"><button data-v="cerca" aria-pressed="true">Cerca de mí</button><button data-v="lista" aria-pressed="false">Mi lista</button></div>
    <div id="lg-body"></div>`;
  $("#lg-view", root).onclick = e => { const b = e.target.closest("[data-v]"); if (b) { view = b.dataset.v; detailId = null; render(); } };
  root.addEventListener("click", onClick);
  root.addEventListener("submit", onSubmit);
  root.addEventListener("change", onChange);
  root.addEventListener("input", onInput);
  render();
}

/* ---------- loading ---------- */
function locate() {
  setMsg(`<div class="msg">Obteniendo tu ubicación…</div>`);
  if (!navigator.geolocation) return setMsg(`<div class="msg err">Tu navegador no permite usar la ubicación. Busca una dirección.</div>`);
  navigator.geolocation.getCurrentPosition(p => load(p.coords.latitude, p.coords.longitude, "tu ubicación"),
    e => setMsg(`<div class="msg err">${e.code === 1 ? "No diste permiso de ubicación. Actívalo en los ajustes del navegador o busca una dirección." : "No se pudo obtener tu ubicación. Intenta de nuevo."}</div>`),
    { enableHighAccuracy: false, timeout: 12000, maximumAge: 60000 });
}
async function geocode(q) {
  setMsg(`<div class="msg">Buscando…</div>`);
  try {
    const u = `https://nominatim.openstreetmap.org/search?format=jsonv2&limit=1&countrycodes=mx&q=${encodeURIComponent(q)}`;
    const r = await (await fetch(u, { headers: { "Accept-Language": "es" } })).json();
    if (!r.length) return setMsg(`<div class="msg err">No encontré “${esc(q)}”. Prueba con calle y colonia.</div>`);
    load(+r[0].lat, +r[0].lon, r[0].display_name.split(",").slice(0, 2).join(","));
  } catch { setMsg(`<div class="msg err">Sin conexión para buscar direcciones.</div>`); }
}
/** Both sources run at once; results show as soon as the first one answers. */
async function load(lat, lon, label) {
  here = { lat, lon, label }; detailId = null; mapView = null;
  const R = radius(), key = `${lat.toFixed(3)},${lon.toFixed(3)},${R}`, token = deps.denueToken();
  const hit = cache.get(key);
  let osm = null, denue = null, osmDone = false, denueDone = !token;
  const show = () => {
    places = merge(osm || [], denue || []).map(p => ({ ...p, dist: distance(lat, lon, p.lat, p.lon) })).sort((x, y) => x.dist - y.dist);
    fetched = R;
    const waiting = [!osmDone && "OpenStreetMap", !denueDone && "el INEGI"].filter(Boolean);
    loading = waiting.length ? `Buscando en ${waiting.join(" y ")}…` : "";
    const notes = [];
    if (osmDone && !osm) notes.push("OpenStreetMap no respondió; faltan horarios y tipo de comida.");
    if (token && denueDone && !denue) notes.push("El INEGI no respondió o tu token no es válido (revísalo en Ajustes).");
    if (!token) notes.push(`Con un token gratis del INEGI aparecen todos los negocios registrados. <button class="link small" data-act="ajustes">Agregarlo en Ajustes</button>`);
    if (osmDone && denueDone && !osm && !denue) { places = []; return render(`<div class="msg err">No se pudieron consultar los lugares. Revisa tu conexión e intenta de nuevo.</div>`); }
    render(notes.length ? `<p class="small muted" style="margin:0">${notes.join(" ")}</p>` : "");
  };
  if (hit && Date.now() - hit.t < 15 * 60e3) { osm = hit.osm; denue = hit.denue; osmDone = denueDone = true; return show(); }
  places = []; loading = "Buscando lugares…"; render();
  const o = fetchOSM(lat, lon, R).then(v => { osm = v; }, () => {}).finally(() => { osmDone = true; if (here?.lat === lat) show(); });
  const d = token ? fetchDENUE(lat, lon, R, token).then(v => { denue = v; }, () => {}).finally(() => { denueDone = true; if (here?.lat === lat) show(); }) : null;
  await Promise.all([o, d]);
  if (osm || denue) cache.set(key, { t: Date.now(), osm, denue });
}
function timeout(ms) { const c = new AbortController(); setTimeout(() => c.abort(), ms); return c.signal; }
async function fetchOSM(lat, lon, R) {
  const q = `[out:json][timeout:15];(nwr["amenity"~"^(restaurant|cafe|fast_food|ice_cream|bar|pub|food_court)$"]["name"](around:${R},${lat},${lon}););out center tags 800;`;
  // ask every mirror at once and keep the first good answer
  const j = await Promise.any(OVERPASS.map(url => fetch(url, { method: "POST", body: "data=" + encodeURIComponent(q),
    headers: { "Content-Type": "application/x-www-form-urlencoded" }, signal: timeout(15000) }).then(r => r.ok ? r.json() : Promise.reject())));
  return (j.elements || []).map(e => {
    const t = e.tags || {}, la = e.lat ?? e.center?.lat, lo = e.lon ?? e.center?.lon;
    if (!t.name || la == null) return null;
    const am = t.amenity;
    return { id: "osm:" + e.type + e.id, nombre: t.name, lat: la, lon: lo,
      tipo: am === "cafe" || am === "ice_cream" ? "cafe" : am === "fast_food" || am === "food_court" ? "rapida" : am === "bar" || am === "pub" ? "bar" : "restaurante",
      cocina: (t.cuisine || "").split(";").map(c => CUISINE[c.trim()] || null).filter(Boolean),
      horario: t.opening_hours || null, web: t.website || t["contact:website"] || null, tel: t.phone || t["contact:phone"] || null,
      dir: [t["addr:street"], t["addr:housenumber"]].filter(Boolean).join(" ") || null,
      extras: [...new Set(FEATURES.filter(([k, re]) => re.test(t[k] || "")).map(f => f[2]))],
      menu: t["website:menu"] || t.menu || null, insta: t["contact:instagram"] || null, fb: t["contact:facebook"] || null,
      correo: t.email || t["contact:email"] || null, marca: t.brand || null, desc: t.description || null };
  }).filter(Boolean);
}
async function fetchDENUE(lat, lon, R, token) {
  // one query per kind of place keeps the answer small (asking for every business in the area is slow)
  const ask = word => fetch(`${DENUE}/${encodeURIComponent(word)}/${lat.toFixed(6)},${lon.toFixed(6)}/${Math.min(R, 5000)}/${encodeURIComponent(token)}`, { signal: timeout(20000) })
    .then(r => r.text()).then(t => t.trim().startsWith("[") ? JSON.parse(t) : Promise.reject(new Error(t.slice(0, 80))));
  let rows = (await Promise.allSettled(["restaurantes", "cafeterías", "bares"].map(ask))).filter(r => r.status === "fulfilled").flatMap(r => r.value);
  if (!rows.length && R <= 1500) rows = await ask("todos"); // keyword search gave nothing: fall back to everything nearby
  const seen = new Set();
  return rows.filter(e => !seen.has(e.Id) && seen.add(e.Id) && /restaurante|cafeter|preparaci[oó]n de (alimentos|otros alimentos)|fuentes de sodas|bares|cantinas/i.test(e.Clase_actividad || "")).map(e => {
    const c = e.Clase_actividad || "";
    return { id: "denue:" + e.Id, nombre: tidy(e.Nombre || e.Razon_social), lat: +e.Latitud, lon: +e.Longitud,
      tipo: /cafeter|fuentes de sodas|never/i.test(c) ? "cafe" : /bares|cantinas/i.test(c) ? "bar" : /autoservicio|para llevar|tacos y tortas|antojitos|pizzas|hamburguesas/i.test(c) ? "rapida" : "restaurante",
      cocina: /mariscos|pescados/i.test(c) ? ["Mariscos"] : /tacos y tortas/i.test(c) ? ["Tacos y tortas"] : /antojitos/i.test(c) ? ["Antojitos"] : /pizzas|hamburguesas|pollos/i.test(c) ? ["Pizza, hamburguesas o pollo"] : [],
      horario: null, web: e.Sitio_internet || null, tel: e.Telefono || null, correo: e.Correo_e || null, extras: [],
      dir: [tidy(e.Tipo_vialidad), tidy(e.Calle), e.Num_Exterior, e.Colonia ? "col. " + tidy(e.Colonia) : "", e.CP ? "C.P. " + e.CP : ""].filter(Boolean).join(" ").trim() || null,
      inegi: { razon: e.Razon_social ? tidy(e.Razon_social) : null, actividad: c || null, tamano: e.Estrato || null,
        plaza: e.CentroComercial ? tidy(e.CentroComercial) : null, local: e.NumLocal || null } };
  }).filter(p => p.nombre && Number.isFinite(p.lat));
}
const tidy = s => String(s || "").toLowerCase().replace(/(^|[\s(.\-])\S/g, m => m.toUpperCase()).trim();
/** The same place often exists in both sources: join when names are alike and they're within 80 m. */
function merge(osm, denue) {
  const out = osm.map(o => ({ ...o })), used = new Set();
  for (const d of denue) {
    const nd = norm(d.nombre).split(" ").filter(w => w.length > 2);
    const m = out.find(o => o.id.startsWith("osm:") && !used.has(o.id) && distance(o.lat, o.lon, d.lat, d.lon) < 80 && nd.some(w => norm(o.nombre).includes(w)));
    if (m) { used.add(m.id); Object.assign(m, { dir: m.dir || d.dir, tel: m.tel || d.tel, web: m.web || d.web, correo: m.correo || d.correo, inegi: d.inegi, cocina: m.cocina.length ? m.cocina : d.cocina }); }
    else out.push(d);
  }
  return out;
}

/* ---------- opening hours (common OpenStreetMap formats) ---------- */
const DAYS = ["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"];
/** true / false, or null when the format isn't understood. */
export function isOpen(oh, when = new Date()) {
  if (!oh) return null;
  if (/^\s*24\/7\s*$/.test(oh)) return true;
  const day = when.getDay(), mins = when.getHours() * 60 + when.getMinutes();
  // OpenStreetMap rule: days a schedule doesn't mention are closed. Only "off" rules and no hours at all means unknown.
  let understood = false, open = false, covered = false, hasHours = false;
  for (const rule of oh.split(";").map(s => s.trim()).filter(Boolean)) {
    const m = rule.match(/^((?:[A-Z][a-z](?:-[A-Z][a-z])?,?)+)?\s*(.+)$/);
    if (!m) continue;
    const days = m[1] ? expandDays(m[1]) : [0, 1, 2, 3, 4, 5, 6];
    if (!days) continue;
    const times = m[2].trim();
    if (/^off|closed$/i.test(times)) { understood = true; if (days.includes(day)) { open = false; covered = true; } continue; }
    const ranges = [...times.matchAll(/(\d{1,2}):(\d{2})\s*-\s*(\d{1,2}):(\d{2})/g)];
    if (!ranges.length) continue;
    understood = true; hasHours = true;
    const yesterday = (day + 6) % 7;
    if (days.includes(day)) covered = true;
    for (const r of ranges) {
      const a = +r[1] * 60 + +r[2], b = +r[3] * 60 + +r[4];
      if (b <= a && days.includes(yesterday) && mins < b) covered = true;
      if (b > a ? days.includes(day) && mins >= a && mins < b
        : (days.includes(day) && mins >= a) || (days.includes(yesterday) && mins < b)) open = true; // ranges past midnight
    }
  }
  return understood && (covered || hasHours) ? open : null;
}
function expandDays(s) {
  const out = [];
  for (const part of s.split(",").filter(Boolean)) {
    const [a, b] = part.split("-"), i = DAYS.indexOf(a), j = b ? DAYS.indexOf(b) : i;
    if (i < 0 || j < 0) return null;
    for (let k = i; ; k = (k + 1) % 7) { out.push(k); if (k === j) break; }
  }
  return out;
}
const HOURS_ES = s => s.replace(/Mo/g, "Lu").replace(/Tu/g, "Ma").replace(/We/g, "Mi").replace(/Th/g, "Ju").replace(/Fr/g, "Vi").replace(/Sa/g, "Sá").replace(/Su/g, "Do").replace(/off/g, "cerrado").replace(/;\s*/g, " · ");

/* ---------- rendering ---------- */
function setMsg(h) { const m = $("#lg-msg", root); if (m) m.innerHTML = h; else render(h); }
const mins = (m, md = mode) => Math.max(1, Math.round(m / MODES[md].mPerMin));
function render(msg) {
  $("#lg-view", root).querySelectorAll("button").forEach(b => b.setAttribute("aria-pressed", b.dataset.v === view));
  const body = $("#lg-body", root);
  if (detailId) return renderDetail(body);
  if (view === "lista") return renderList(body);
  const saved = deps.savedPlaces(), M = MODES[mode], R = radius();
  const shown = places.filter(p => p.dist <= R && (!kind || p.tipo === kind) && (!openOnly || isOpen(p.horario) === true));
  const L = list();
  body.innerHTML = `
    <div class="tbox search-box">
      <span class="label">Buscar lugares</span>
      <form class="row" data-form="geo" autocomplete="off"><input class="field" name="q" placeholder="Dirección o colonia" aria-label="Buscar dirección"><button class="btn">Buscar</button></form>
      <button class="btn y" data-act="locate" style="width:100%">Usar mi ubicación</button>
      ${saved.length ? `<div class="chips">${saved.map((p, i) => `<button data-saved="${i}">${esc(p.nombre)}</button>`).join("")}</div>` : ""}
      <hr class="thin">
      <span class="label">A qué distancia</span>
      <div class="chips" id="lg-mode">${Object.entries(MODES).map(([k, m]) => `<button data-mode="${k}" aria-pressed="${k === mode}">${m.label}</button>`).join("")}</div>
      <label class="slider" for="lg-min"><span><b id="lg-min-txt">${minutes} min</b> ${M.verb} <span class="muted" id="lg-r-txt">(≈ ${fmtDist(R)})</span></span>
        <input type="range" id="lg-min" min="${M.min}" max="${M.max}" step="${M.step}" value="${minutes}" aria-label="Minutos ${M.verb}"></label>
    </div>
    <div id="lg-msg">${msg || ""}</div>
    ${loading ? `<div class="msg loading">${esc(loading)}</div>` : ""}
    ${here ? `<div class="chips" id="lg-kind">${[["", "Todo"], ...Object.entries(KINDS)].map(([k, t]) => `<button data-kind="${k}" aria-pressed="${k === kind}">${t}</button>`).join("")}
      <label class="chk"><input type="checkbox" id="lg-open" ${openOnly ? "checked" : ""}> Abierto ahora</label></div>
      <div class="seg2" id="lg-disp" role="group" aria-label="Ver como"><button data-disp="lista" aria-pressed="${display === "lista"}">Lista</button><button data-disp="mapa" aria-pressed="${display === "mapa"}">Mapa</button></div>
      <p class="small muted" style="margin:0">${shown.length} lugares a ${minutes} min ${M.verb} de ${esc(here.label)}.</p>
      ${display === "mapa" ? `<div class="lg-map-wrap"><div id="lg-map"></div><button class="btn y lg-here" data-act="here" hidden>Buscar en esta zona</button></div>
        <div class="map-legend small">${Object.entries(KIND_COLOR).map(([k, c]) => `<span><i style="background:${c}"></i>${KINDS[k]}</span>`).join("")}<span><i style="background:#9a9a9a"></i>Cerrado</span></div>` : ""}
      <div ${display === "mapa" ? "hidden" : ""}>${shown.map(p => { const o = isOpen(p.horario), mine = L[p.id];
        return `<button class="lgitem" data-id="${esc(p.id)}"><span class="t"><b>${esc(p.nombre)}</b>
          <span>${esc([...new Set([KINDS[p.tipo], ...p.cocina.slice(0, 2)])].join(" · "))}${o === true ? ` · <i class="open">Abierto</i>` : o === false ? ` · <i class="closed">Cerrado</i>` : ""}${p.extras?.length ? " · " + esc(p.extras.slice(0, 2).join(" · ")) : ""}</span></span>
          <span class="d">${mine?.estado === "fui" ? `${"★".repeat(mine.rating || 0)}<br>` : mine?.estado === "quiero" ? "Quiero ir<br>" : ""}${mins(p.dist)} min<br><span class="muted">${fmtDist(p.dist)}</span></span></button>`; }).join("")
        || (loading ? "" : `<p class="muted small">No hay lugares con esos filtros. Prueba con más minutos.</p>`)}</div>` : ""}`;
  if (here && display === "mapa") drawMap(shown);
}

/* ---------- map (Leaflet + OpenStreetMap tiles, loaded on first use) ---------- */
const KIND_COLOR = { cafe: "#8a5a2b", restaurante: "#d0301e", rapida: "#e08a00", bar: "#6b3fa0" };
let leafletP = null, map = null, mapView = null;
function loadLeaflet() {
  return leafletP ??= new Promise((res, rej) => {
    if (window.L) return res(window.L);
    const css = document.createElement("link"); css.rel = "stylesheet"; css.href = "vendor/leaflet/leaflet.css"; document.head.append(css);
    const s = document.createElement("script"); s.src = "vendor/leaflet/leaflet.js"; s.onload = () => res(window.L); s.onerror = () => { leafletP = null; rej(); }; document.head.append(s);
  });
}
async function drawMap(shown) {
  let L;
  try { L = await loadLeaflet(); } catch { const el = $("#lg-map", root); if (el) el.innerHTML = `<div class="msg err">No se pudo cargar el mapa. Revisa tu conexión.</div>`; return; }
  const el = $("#lg-map", root); if (!el) return;
  // the list re-renders often; the map is rebuilt each time but keeps where you were looking
  if (map) { mapView = { center: map.getCenter(), zoom: map.getZoom() }; map.remove(); map = null; }
  map = L.map(el, { preferCanvas: true, zoomControl: true });
  L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", { maxZoom: 19, attribution: "© OpenStreetMap" }).addTo(map);
  L.circle([here.lat, here.lon], { radius: radius(), color: "#0b0b0b", weight: 2, fill: true, fillOpacity: 0.04 }).addTo(map);
  L.circleMarker([here.lat, here.lon], { radius: 8, color: "#fff", weight: 3, fillColor: "#1a73e8", fillOpacity: 1 }).addTo(map).bindTooltip(here.label);
  for (const p of shown) {
    const closed = isOpen(p.horario) === false;
    L.circleMarker([p.lat, p.lon], { radius: 7, color: "#fff", weight: 1.5, fillColor: closed ? "#9a9a9a" : KIND_COLOR[p.tipo], fillOpacity: .95 })
      .addTo(map)
      .bindPopup(`<b>${esc(p.nombre)}</b><br>${esc([KINDS[p.tipo], ...p.cocina.slice(0, 1)].join(" · "))} · ${mins(p.dist)} min<br><button class="link" data-open="${esc(p.id)}">Ver detalle</button>`);
  }
  if (mapView) map.setView(mapView.center, mapView.zoom);
  else map.fitBounds(L.latLng(here.lat, here.lon).toBounds(radius() * 2.1));
  // Leaflet stops clicks inside popups from reaching the page, so wire the button when a popup opens
  map.on("popupopen", ev => ev.popup.getElement()?.querySelector("[data-open]")?.addEventListener("click", b => {
    detailId = b.currentTarget.dataset.open; hourPick = null; render(); scrollTo({ top: 0 });
  }));
  const searchHere = $(".lg-here", root);
  map.on("moveend", () => {
    const c = map.getCenter();
    if (searchHere) searchHere.hidden = distance(here.lat, here.lon, c.lat, c.lng) < radius() * 0.4;
  });
  setTimeout(() => map?.invalidateSize(), 60);
}
const url = u => /^https?:/.test(u) ? u : "https://" + u;
const social = (v, base) => v ? (/^https?:/.test(v) ? v : base + v.replace(/^@/, "")) : null;
async function renderDetail(body) {
  const p = places.find(x => x.id === detailId) || list()[detailId]?.lugar;
  if (!p) { detailId = null; return render(); }
  const mine = list()[detailId] || {}, o = isOpen(p.horario);
  const hour = hourPick ?? new Date().getHours();
  const dist = here ? distance(here.lat, here.lon, p.lat, p.lon) : null;
  const maps = `https://www.google.com/maps/dir/?api=1&destination=${p.lat},${p.lon}`;
  const reviews = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(p.nombre + " " + (p.dir || ""))}`;
  const g = p.inegi || {};
  const links = [p.web && [url(p.web), "Sitio web"], p.menu && [url(p.menu), "Menú"], social(p.insta, "https://instagram.com/") && [social(p.insta, "https://instagram.com/"), "Instagram"],
    social(p.fb, "https://facebook.com/") && [social(p.fb, "https://facebook.com/"), "Facebook"]].filter(Boolean);
  body.innerHTML = `<button class="link" data-act="back" style="align-self:flex-start">← Volver</button>
    <article class="res"><hr>
      <div><h2 style="font-size:22px">${esc(p.nombre)}</h2>
        <div class="small muted">${esc([...new Set([KINDS[p.tipo], ...(p.cocina || [])]), p.marca && p.marca !== p.nombre ? "Cadena: " + p.marca : null].filter(Boolean).join(" · "))}</div></div>
      ${dist != null ? `<div class="stats" style="grid-template-columns:repeat(3,1fr)"><div><b>${fmtDist(dist)}</b><span>distancia</span></div>
        <div><b>${mins(dist, "pie")} min</b><span>caminando</span></div><div><b>${mins(dist, "auto")} min</b><span>en coche</span></div></div>` : ""}
      ${p.horario ? `<p style="margin:0"><b style="color:${o ? "var(--good)" : o === false ? "var(--bad)" : "inherit"}">${o ? "Abierto ahora" : o === false ? "Cerrado ahora" : "Horario"}</b> · <span class="small">${esc(HOURS_ES(p.horario))}</span></p>` : `<p class="small muted" style="margin:0">Sin horario publicado.</p>`}
      ${p.desc ? `<p style="margin:0">${esc(p.desc)}</p>` : ""}
      ${p.extras?.length ? `<div class="chips tags">${p.extras.map(x => `<span>${esc(x)}</span>`).join("")}</div>` : ""}
      <div class="row"><a class="btn line" href="${maps}" target="_blank" rel="noopener" style="flex:1;text-decoration:none">Cómo llegar</a>
        <a class="btn line" href="${reviews}" target="_blank" rel="noopener" style="flex:1;text-decoration:none">Reseñas y fotos</a></div>
      <div><div class="label" style="margin-bottom:4px">Contacto</div>
        ${p.dir ? `<p style="margin:0">${esc(p.dir)}${g.plaza ? ` · En ${esc(g.plaza)}${g.local ? ", local " + esc(g.local) : ""}` : ""}</p>` : ""}
        ${p.tel ? `<p style="margin:0">Tel. <span class="sel">${esc(p.tel)}</span></p>` : ""}
        ${p.correo ? `<p style="margin:0">Correo: <span class="sel">${esc(p.correo)}</span></p>` : ""}
        ${links.length ? `<p style="margin:4px 0 0;display:flex;gap:14px;flex-wrap:wrap">${links.map(([h, t]) => `<a href="${esc(h)}" target="_blank" rel="noopener">${t}</a>`).join("")}</p>` : ""}
        ${!p.dir && !p.tel && !p.correo && !links.length ? `<p class="small muted" style="margin:0">Sin datos de contacto publicados.</p>` : ""}</div>
      ${g.actividad || g.tamano || g.razon ? `<div><div class="label" style="margin-bottom:4px">Registro oficial (INEGI)</div>
        ${g.actividad ? `<p style="margin:0" class="small">${esc(g.actividad)}</p>` : ""}
        ${g.tamano ? `<p style="margin:0" class="small">Tamaño: ${esc(g.tamano)}</p>` : ""}
        ${g.razon && norm(g.razon) !== norm(p.nombre) ? `<p style="margin:0" class="small">Razón social: ${esc(g.razon)}</p>` : ""}</div>` : ""}
      <div><div class="label" style="margin-bottom:6px">Seguridad a la hora que vas</div>
        <div class="chips" id="lg-hour">${[["Ahora", new Date().getHours()], ["Desayuno", 9], ["Comida", 14], ["Cena", 21], ["Noche", 23]].map(([t, h]) => `<button data-hour="${h}" aria-pressed="${h === hour}">${t}</button>`).join("")}</div>
        <div id="lg-risk" class="small muted" style="margin-top:8px">Calculando…</div></div>
      <div class="block" style="border:0"><div class="label">En mi lista</div>
        <div class="chips"><button data-act="quiero" aria-pressed="${mine.estado === "quiero"}">Quiero ir</button><button data-act="fui" aria-pressed="${mine.estado === "fui"}">Ya fui</button>${mine.estado ? `<button data-act="quitar">Quitar</button>` : ""}</div>
        ${mine.estado === "fui" ? `<div class="stars" role="group" aria-label="Tu calificación">${[1, 2, 3, 4, 5].map(n => `<button data-star="${n}" aria-label="${n} estrellas">${n <= (mine.rating || 0) ? "★" : "☆"}</button>`).join("")}</div>
          <textarea class="field" id="lg-note" rows="3" placeholder="Qué pediste, si regresarías…">${esc(mine.nota || "")}</textarea>` : ""}
      </div>
    </article>`;
  try {
    const r = await deps.riskNear(p.lat, p.lon, hour);
    const el = $("#lg-risk", root); if (!el) return;
    el.innerHTML = !r.inCdmx ? "Solo hay datos de seguridad para la CDMX."
      : `Zona de nivel <b style="color:${r.color}">${esc(r.level)}</b>. A 300 m hubo <b>${r.total}</b> delitos de alto impacto en el último año; <b>${r.inWindow}</b> fueron entre las ${esc(r.window)}.`;
  } catch { const el = $("#lg-risk", root); if (el) el.textContent = "No se pudieron cargar los datos de seguridad."; }
}
function renderList(body) {
  const L = Object.entries(list()).map(([id, v]) => ({ id, ...v }));
  const want = L.filter(x => x.estado === "quiero"), been = L.filter(x => x.estado === "fui").sort((a, b) => (b.rating || 0) - (a.rating || 0));
  const row = x => `<button class="lgitem" data-id="${esc(x.id)}"><span class="t"><b>${esc(x.lugar.nombre)}</b><span>${esc([KINDS[x.lugar.tipo], ...(x.lugar.cocina || [])].slice(0, 3).join(" · "))}${x.nota ? " · " + esc(x.nota.slice(0, 60)) : ""}</span></span><span class="d">${x.rating ? "★".repeat(x.rating) : ""}</span></button>`;
  body.innerHTML = `<div><div class="label">Quiero ir (${want.length})</div>${want.map(row).join("") || `<p class="small muted">Toca “Quiero ir” en un lugar para guardarlo aquí.</p>`}</div>
    <div><div class="label">Ya fui (${been.length})</div>${been.map(row).join("") || `<p class="small muted">Marca “Ya fui” y califica para recordar a dónde regresar.</p>`}</div>`;
}

/* ---------- events ---------- */
function onClick(e) {
  const t = e.target;
  const act = t.closest("[data-act]")?.dataset.act;
  if (act === "locate") return locate();
  if (act === "ajustes") return deps.openSettings();
  if (act === "back") { detailId = null; hourPick = null; return render(); }
  const sv = t.closest("[data-saved]"); if (sv) { const p = deps.savedPlaces()[+sv.dataset.saved]; if (p) load(p.lat, p.lon, p.nombre); return; }
  const k = t.closest("[data-kind]"); if (k) { kind = k.dataset.kind; return render(); }
  const md = t.closest("[data-mode]");
  if (md && md.dataset.mode !== mode) { mode = md.dataset.mode; minutes = Math.min(Math.max(minutes, MODES[mode].min), MODES[mode].max); return applyRadius(); }
  const ds = t.closest("[data-disp]"); if (ds) { display = ds.dataset.disp; mapView = null; return render(); }
  if (act === "here" && map) { const c = map.getCenter(); mapView = null; return load(c.lat, c.lng, "esta zona del mapa"); }
  const op = t.closest("[data-open]"); if (op) { detailId = op.dataset.open; hourPick = null; render(); return scrollTo({ top: 0 }); }
  const it = t.closest(".lgitem"); if (it) { detailId = it.dataset.id; hourPick = null; render(); return scrollTo({ top: 0 }); }
  const h = t.closest("[data-hour]"); if (h) { hourPick = +h.dataset.hour; return render(); }
  const p = places.find(x => x.id === detailId) || list()[detailId]?.lugar;
  if (!p) return;
  const L = list(), id = detailId, cur = L[id] || {};
  const { dist, ...lugar } = p; // everything shown in the detail is kept, so it opens the same from the list
  if (act === "quiero" || act === "fui") { L[id] = { ...cur, estado: act, lugar, fecha: cur.fecha || new Date().toISOString().slice(0, 10) }; saveList(L); return render(); }
  if (act === "quitar") { delete L[id]; saveList(L); return render(); }
  const st = t.closest("[data-star]"); if (st) { L[id] = { ...cur, rating: +st.dataset.star }; saveList(L); return render(); }
}
function onSubmit(e) {
  const f = e.target.closest("[data-form=geo]"); if (!f) return;
  e.preventDefault(); const q = f.q.value.trim(); if (q.length >= 3) geocode(q);
}
/* the slider only redraws its label while dragging; letting go applies the new radius */
function onInput(e) {
  if (e.target.id !== "lg-min") return;
  minutes = +e.target.value;
  $("#lg-min-txt", root).textContent = `${minutes} min`; $("#lg-r-txt", root).textContent = `(≈ ${fmtDist(radius())})`;
}
/** A smaller radius filters what's loaded (instant); a bigger one searches again. */
function applyRadius() {
  store.set("octagono.lugares.modo", { mode, minutes });
  if (here && radius() > fetched) return load(here.lat, here.lon, here.label);
  render();
}
function onChange(e) {
  if (e.target.id === "lg-min") { minutes = +e.target.value; return applyRadius(); }
  if (e.target.id === "lg-open") { openOnly = e.target.checked; return render(); }
  if (e.target.id === "lg-note") { const L = list(); if (L[detailId]) { L[detailId].nota = e.target.value.trim(); saveList(L); } }
}

/* ---------- helpers ---------- */
function distance(a, b, c, d) { const k = Math.cos(a * Math.PI / 180) * 111320, dy = (c - a) * 110574, dx = (d - b) * k; return Math.round(Math.sqrt(dx * dx + dy * dy)); }
const fmtDist = m => m < 1000 ? `${m} m` : `${(m / 1000).toFixed(1)} km`;

// test hook
export const _lg = { load: (lat, lon, label) => load(lat, lon, label), map: () => map };
