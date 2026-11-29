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
const RADIUS = 800;
const OVERPASS = ["https://overpass-api.de/api/interpreter", "https://overpass.kumi.systems/api/interpreter"];
const DENUE = "https://www.inegi.org.mx/app/api/denue/v1/consulta/Buscar/todos";
const KINDS = { cafe: "Café", restaurante: "Restaurante", rapida: "Comida rápida", bar: "Bar" };
const CUISINE = {
  mexican: "Mexicana", tacos: "Tacos", taco: "Tacos", burrito: "Burritos", japanese: "Japonesa", sushi: "Sushi", ramen: "Ramen",
  chinese: "China", korean: "Coreana", thai: "Tailandesa", vietnamese: "Vietnamita", indian: "India", italian: "Italiana", pizza: "Pizza",
  burger: "Hamburguesas", chicken: "Pollo", seafood: "Mariscos", fish: "Pescados", steak_house: "Cortes", argentinian: "Argentina",
  spanish: "Española", french: "Francesa", american: "Americana", peruvian: "Peruana", lebanese: "Libanesa", mediterranean: "Mediterránea",
  vegetarian: "Vegetariana", vegan: "Vegana", coffee_shop: "Café", breakfast: "Desayunos", sandwich: "Sándwiches", bakery: "Panadería",
  ice_cream: "Helados", donut: "Donas", juice: "Jugos", regional: "Regional", international: "Internacional", asian: "Asiática",
};

let root = null, here = null, places = [], kind = "", openOnly = false, view = "cerca", detailId = null, hourPick = null, deps = null;
const list = () => store.get("octagono.comida", {});
const saveList = l => store.set("octagono.comida", l);

export function initLugares(el, d) {
  root = el; deps = d;
  root.innerHTML = `<h2 class="h2">Comer cerca</h2>
    <div class="chips" id="lg-view"><button data-v="cerca" aria-pressed="true">Cerca de mí</button><button data-v="lista" aria-pressed="false">Mi lista</button></div>
    <div id="lg-body"></div>`;
  $("#lg-view", root).onclick = e => { const b = e.target.closest("[data-v]"); if (b) { view = b.dataset.v; detailId = null; render(); } };
  root.addEventListener("click", onClick);
  root.addEventListener("submit", onSubmit);
  root.addEventListener("change", onChange);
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
async function load(lat, lon, label) {
  here = { lat, lon, label }; detailId = null;
  setMsg(`<div class="msg">Buscando restaurantes y cafés cerca de ${esc(label)}…</div>`);
  const token = deps.denueToken();
  const [osm, denue] = await Promise.allSettled([fetchOSM(lat, lon), token ? fetchDENUE(lat, lon, token) : Promise.resolve(null)]);
  const a = osm.status === "fulfilled" ? osm.value : null, b = denue.status === "fulfilled" ? denue.value : null;
  if (!a && !b) {
    places = [];
    return setMsg(`<div class="msg err">No se pudieron consultar los lugares. Revisa tu conexión e intenta de nuevo.</div>`);
  }
  places = merge(a || [], b || []).map(p => ({ ...p, dist: distance(lat, lon, p.lat, p.lon) })).filter(p => p.dist <= RADIUS).sort((x, y) => x.dist - y.dist);
  const notes = [];
  if (!a) notes.push("OpenStreetMap no respondió; faltan horarios y tipo de comida.");
  if (token && !b) notes.push("El DENUE no respondió o tu token no es válido (revísalo en Ajustes).");
  if (!token) notes.push(`Con un token gratis del INEGI aparecen todos los negocios registrados. <button class="link small" data-act="ajustes">Agregarlo en Ajustes</button>`);
  setMsg(notes.length ? `<p class="small muted" style="margin:0">${notes.join(" ")}</p>` : "");
  render();
}
async function fetchOSM(lat, lon) {
  const q = `[out:json][timeout:20];(nwr["amenity"~"^(restaurant|cafe|fast_food|ice_cream|bar|pub|food_court)$"](around:${RADIUS},${lat},${lon}););out center tags 400;`;
  for (const url of OVERPASS) {
    try {
      const r = await fetch(url, { method: "POST", body: "data=" + encodeURIComponent(q), headers: { "Content-Type": "application/x-www-form-urlencoded" } });
      if (!r.ok) continue;
      const j = await r.json();
      return (j.elements || []).map(e => {
        const t = e.tags || {}, la = e.lat ?? e.center?.lat, lo = e.lon ?? e.center?.lon;
        if (!t.name || la == null) return null;
        const am = t.amenity;
        return { id: "osm:" + e.type + e.id, nombre: t.name, lat: la, lon: lo,
          tipo: am === "cafe" ? "cafe" : am === "fast_food" || am === "food_court" ? "rapida" : am === "bar" || am === "pub" ? "bar" : am === "ice_cream" ? "cafe" : "restaurante",
          cocina: (t.cuisine || "").split(";").map(c => CUISINE[c.trim()] || null).filter(Boolean),
          horario: t.opening_hours || null, web: t.website || t["contact:website"] || null, tel: t.phone || t["contact:phone"] || null,
          dir: [t["addr:street"], t["addr:housenumber"]].filter(Boolean).join(" ") || null, veg: /yes|only/.test(t["diet:vegetarian"] || "") };
      }).filter(Boolean);
    } catch { /* try the next mirror */ }
  }
  throw new Error("osm");
}
async function fetchDENUE(lat, lon, token) {
  const r = await fetch(`${DENUE}/${lat.toFixed(6)},${lon.toFixed(6)}/${RADIUS}/${encodeURIComponent(token)}`);
  const txt = await r.text();
  if (!r.ok || !txt.trim().startsWith("[")) throw new Error("denue");
  return JSON.parse(txt).filter(e => /restaurante|cafeter|preparaci[oó]n de (alimentos|otros alimentos)|fuentes de sodas|bares|cantinas/i.test(e.Clase_actividad || "")).map(e => {
    const c = e.Clase_actividad || "";
    return { id: "denue:" + e.Id, nombre: tidy(e.Nombre || e.Razon_social), lat: +e.Latitud, lon: +e.Longitud,
      tipo: /cafeter|fuentes de sodas|never/i.test(c) ? "cafe" : /bares|cantinas/i.test(c) ? "bar" : /autoservicio|para llevar|tacos y tortas|antojitos|pizzas|hamburguesas/i.test(c) ? "rapida" : "restaurante",
      cocina: /mariscos|pescados/i.test(c) ? ["Mariscos"] : /tacos y tortas/i.test(c) ? ["Tacos y tortas"] : /antojitos/i.test(c) ? ["Antojitos"] : /pizzas|hamburguesas|pollos/i.test(c) ? ["Pizza, hamburguesas o pollo"] : [],
      horario: null, web: e.Sitio_internet || null, tel: e.Telefono || null,
      dir: [tidy(e.Tipo_vialidad), tidy(e.Calle), e.Num_Exterior, e.Colonia ? "col. " + tidy(e.Colonia) : ""].filter(Boolean).join(" ").trim() || null,
      empleados: e.Estrato || null };
  }).filter(p => p.nombre && Number.isFinite(p.lat));
}
const tidy = s => String(s || "").toLowerCase().replace(/(^|[\s(.\-])\S/g, m => m.toUpperCase()).trim();
/** The same place often exists in both sources: join when names are alike and they're within 80 m. */
function merge(osm, denue) {
  const out = [...osm], used = new Set();
  for (const d of denue) {
    const nd = norm(d.nombre).split(" ").filter(w => w.length > 2);
    const m = osm.find(o => !used.has(o.id) && distance(o.lat, o.lon, d.lat, d.lon) < 80 && nd.some(w => norm(o.nombre).includes(w)));
    if (m) { used.add(m.id); Object.assign(m, { dir: m.dir || d.dir, tel: m.tel || d.tel, web: m.web || d.web, empleados: d.empleados, cocina: m.cocina.length ? m.cocina : d.cocina }); }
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
function render(msg) {
  $("#lg-view", root).querySelectorAll("button").forEach(b => b.setAttribute("aria-pressed", b.dataset.v === view));
  const body = $("#lg-body", root);
  if (detailId) return renderDetail(body);
  if (view === "lista") return renderList(body);
  const saved = deps.savedPlaces();
  const shown = places.filter(p => (!kind || p.tipo === kind) && (!openOnly || isOpen(p.horario) === true));
  const L = list();
  body.innerHTML = `
    <button class="btn y big" data-act="locate">Usar mi ubicación</button>
    <form class="row" data-form="geo" autocomplete="off"><input class="field" name="q" placeholder="o busca una dirección o colonia" aria-label="Buscar dirección"><button class="btn line">Buscar</button></form>
    ${saved.length ? `<div class="chips">${saved.map((p, i) => `<button data-saved="${i}">${esc(p.nombre)}</button>`).join("")}</div>` : ""}
    <div id="lg-msg">${msg || ""}</div>
    ${here ? `<div class="chips" id="lg-kind">${[["", "Todo"], ...Object.entries(KINDS)].map(([k, t]) => `<button data-kind="${k}" aria-pressed="${k === kind}">${t}</button>`).join("")}
      <label class="chk"><input type="checkbox" id="lg-open" ${openOnly ? "checked" : ""}> Abierto ahora</label></div>
      <p class="small muted" style="margin:0">${shown.length} lugares a menos de ${RADIUS} m de ${esc(here.label)}.</p>
      <div>${shown.map(p => { const o = isOpen(p.horario), mine = L[p.id];
        return `<button class="lgitem" data-id="${esc(p.id)}"><span class="t"><b>${esc(p.nombre)}</b>
          <span>${esc([KINDS[p.tipo], ...p.cocina.slice(0, 2)].join(" · "))}${o === true ? ` · <i class="open">Abierto</i>` : o === false ? ` · <i class="closed">Cerrado</i>` : ""}</span></span>
          <span class="d">${mine?.estado === "fui" ? `${"★".repeat(mine.rating || 0)}<br>` : mine?.estado === "quiero" ? "Quiero ir<br>" : ""}${fmtDist(p.dist)}</span></button>`; }).join("")
        || `<p class="muted small">No hay lugares con esos filtros.</p>`}</div>` : ""}`;
}
async function renderDetail(body) {
  const p = places.find(x => x.id === detailId) || list()[detailId]?.lugar;
  if (!p) { detailId = null; return render(); }
  const mine = list()[detailId] || {}, o = isOpen(p.horario);
  const hour = hourPick ?? new Date().getHours();
  const maps = `https://www.google.com/maps/dir/?api=1&destination=${p.lat},${p.lon}`;
  body.innerHTML = `<button class="link" data-act="back" style="align-self:flex-start">← Volver</button>
    <article class="res"><hr>
      <div><h2 style="font-size:22px">${esc(p.nombre)}</h2>
        <div class="small muted">${esc([KINDS[p.tipo], ...p.cocina].join(" · "))}${p.dist != null ? " · " + fmtDist(p.dist) : ""}</div></div>
      ${p.horario ? `<p style="margin:0"><b style="color:${o ? "var(--good)" : o === false ? "var(--bad)" : "inherit"}">${o ? "Abierto ahora" : o === false ? "Cerrado ahora" : "Horario"}</b> · <span class="small">${esc(HOURS_ES(p.horario))}</span></p>` : `<p class="small muted" style="margin:0">Sin horario publicado.</p>`}
      ${p.dir ? `<p style="margin:0">${esc(p.dir)}</p>` : ""}
      ${p.tel ? `<p style="margin:0">Tel. <span class="sel">${esc(p.tel)}</span></p>` : ""}
      ${p.web ? `<a href="${esc(/^https?:/.test(p.web) ? p.web : "https://" + p.web)}" target="_blank" rel="noopener">Sitio web</a>` : ""}
      <a class="btn line" href="${maps}" target="_blank" rel="noopener" style="text-decoration:none">Cómo llegar</a>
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
  const it = t.closest(".lgitem"); if (it) { detailId = it.dataset.id; hourPick = null; render(); return scrollTo({ top: 0 }); }
  const h = t.closest("[data-hour]"); if (h) { hourPick = +h.dataset.hour; return render(); }
  const p = places.find(x => x.id === detailId) || list()[detailId]?.lugar;
  if (!p) return;
  const L = list(), id = detailId, cur = L[id] || {};
  const lugar = { nombre: p.nombre, tipo: p.tipo, cocina: p.cocina, lat: p.lat, lon: p.lon, horario: p.horario, dir: p.dir, tel: p.tel, web: p.web };
  if (act === "quiero" || act === "fui") { L[id] = { ...cur, estado: act, lugar, fecha: cur.fecha || new Date().toISOString().slice(0, 10) }; saveList(L); return render(); }
  if (act === "quitar") { delete L[id]; saveList(L); return render(); }
  const st = t.closest("[data-star]"); if (st) { L[id] = { ...cur, rating: +st.dataset.star }; saveList(L); return render(); }
}
function onSubmit(e) {
  const f = e.target.closest("[data-form=geo]"); if (!f) return;
  e.preventDefault(); const q = f.q.value.trim(); if (q.length >= 3) geocode(q);
}
function onChange(e) {
  if (e.target.id === "lg-open") { openOnly = e.target.checked; return render(); }
  if (e.target.id === "lg-note") { const L = list(); if (L[detailId]) { L[detailId].nota = e.target.value.trim(); saveList(L); } }
}

/* ---------- helpers ---------- */
function distance(a, b, c, d) { const k = Math.cos(a * Math.PI / 180) * 111320, dy = (c - a) * 110574, dx = (d - b) * k; return Math.round(Math.sqrt(dx * dx + dy * dy)); }
const fmtDist = m => m < 1000 ? `${m} m` : `${(m / 1000).toFixed(1)} km`;

// test hook
export const _lg = { load: (lat, lon, label) => load(lat, lon, label) };
