// Super tab: shopping-list optimizer with PROFECO prices (CDMX).
// 1. Your list (typed, pasted or photographed) is read by AI and matched to PROFECO's catalog.
// 2. You review the matches (only the doubtful ones need it): an exact brand, or "any brand".
// 3. Up to K stores within a walking/driving time; price <-> health slider.
// 4. Every combination of stores is tried; each item goes where it's best. Prices are the store's own
//    measurement when PROFECO measured it, else the chain's typical price; everything says which.
// Data: db/super.json (catalog, stores, chain prices) and db/super_tiendas.json (store prices), built monthly.

const $ = (s, r = document) => r.querySelector(s);
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const norm = s => String(s || "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[´'`’]/g, "").replace(/[^a-z0-9 ]+/g, " ").replace(/\s+/g, " ").trim();
const store = {
  get: (k, d) => { try { return JSON.parse(localStorage.getItem(k) || "null") ?? d; } catch { return d; } },
  set: (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} },
};
const money = n => n == null ? "—" : "$" + n.toLocaleString("es-MX", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const fdate = iso => new Date(iso.replace(/\//g, "-") + "T12:00:00").toLocaleDateString("es-MX", { day: "numeric", month: "short" });
const MODES = { pie: { label: "Caminando", verb: "caminando", mPerMin: 60, min: 5, max: 30 }, auto: { label: "En coche", verb: "en coche", mPerMin: 220, min: 5, max: 30 } };
const STOP = new Set("de con en la el y sabor bolsa caja botella lata paquete frasco pieza piezas bote vaso envase granel gr g kg ml lt l pz s m sm no retornable c".split(" "));
const FORMAT = new Set("bolsa caja botella botellas lata latas frasco paquete pieza piezas bote vaso envase granel plastico tetrapack sobre barra rebanadas triangular bloque retornable no canasta unidades presentacion aprox doypack chico grande mediano".split(" "));
// OpenStreetMap store names -> PROFECO chain names (prices are taken from the chain when the branch wasn't measured)
const CHAIN_PATTERNS = [
  [/bodega aurrera express|mi bodega/i, "Bodega Aurrera Express"], [/bodega aurrera/i, "Bodega Aurrera"],
  [/walmart express|superama/i, "Wal-mart Express"], [/wal-?mart/i, "Wal-mart"],
  [/mega soriana|soriana mega/i, "Mega Soriana"], [/soriana h[ií]per|hipermercado soriana/i, "Hipermercado Soriana"],
  [/soriana s[uú]per/i, "Soriana Super"], [/soriana mercado|mercado soriana/i, "Mercado Soriana"], [/soriana/i, "Hipermercado Soriana"],
  [/chedraui selecto/i, "Chedraui Selecto"], [/chedraui/i, "Chedraui"], [/la comer|fresko/i, "La Comer"], [/sumesa/i, "Sumesa"],
  [/super ?issste|tienda issste/i, "Superissste"], [/7[- ]?eleven/i, "7 Eleven"], [/oxxo/i, "Oxxo"], [/\bneto\b/i, "Neto (super Precio)"],
];

let root = null, deps = null, D = null, ST = null, dataP = null;
let step = "lista", items = [], editing = null, here = null, cands = [], selected = new Set(), plan = null, busy = "";
let prefs = Object.assign({ k: 2, mode: "auto", minutes: 10, salud: 30 }, store.get("octagono.super.prefs", {}));
const saveState = () => { store.set("octagono.super.lista", items); store.set("octagono.super.prefs", prefs); };

export async function initSuper(el, d) {
  root = el; deps = d;
  items = store.get("octagono.super.lista", []);
  root.innerHTML = `<h2 class="h2">Super</h2>
    <div class="steps" id="sp-steps">${[["lista", "1. Lista"], ["tiendas", "2. Tiendas"], ["plan", "3. Resultado"]].map(([k, t]) => `<button data-step="${k}">${t}</button>`).join("")}</div>
    <div id="sp-body"></div>`;
  root.addEventListener("click", onClick); root.addEventListener("input", onInput); root.addEventListener("change", onChange); root.addEventListener("submit", onSubmit);
  render();
  loadData().then(() => { rematch(); render(); }).catch(() => { busy = ""; render(`<div class="msg err">No se pudieron cargar los precios de PROFECO. Revisa tu conexión.</div>`); });
}
/** Add one line to the list from elsewhere in the app (e.g. a scanned product). */
export function addToList(text) {
  const l = store.get("octagono.super.lista", []); l.push({ texto: text, cantidad: 1 }); store.set("octagono.super.lista", l);
  if (root) { items = l; rematch(); render(); }
}
function loadData() {
  return dataP ??= Promise.all([fetch("db/super.json").then(r => r.json()), fetch("db/super_tiendas.json").then(r => r.json())]).then(([a, b]) => {
    D = a; ST = b.precios;
    D.P = D.productos.map((r, i) => ({ i, producto: r[0], pres: r[1], marca: r[2], cat: r[3], avg: r[4], salud: r[5] === 1 ? "fresco" : r[5], size: r[7] || countOf(r[1]), pop: 0,
      words: new Set(norm(r[0] + " " + r[1] + " " + r[2]).split(" ").filter(w => w && !STOP.has(w))),
      variant: new Set(norm(r[1]).split(" ").filter(w => w.length > 3 && !FORMAT.has(w) && !/^\d/.test(w))) }));
    for (const sid in ST) for (const pid in ST[sid]) D.P[pid].pop++; // how many branches carry it: a tie-breaker for common products
    D.byProducto = new Map(); for (const p of D.P) { const k = norm(p.producto); if (!D.byProducto.has(k)) D.byProducto.set(k, []); D.byProducto.get(k).push(p); }
  }).catch(e => { dataP = null; throw e; });
}

/* =========================================================
   1. List: AI reading + matching to the catalog
   ========================================================= */
/** Packs sold by count ("C/12", "4 Rollos", "20 Piezas"), so a 4-roll pack isn't compared with a 32-roll one. */
function countOf(pres) { const m = String(pres).match(/c\/\s*(\d+)|(\d+)\s*(?:rollos?|piezas?|pzas?|pz|tabletas|sobres|unidades|bolsas|latas)\b/i); return m ? [+(m[1] || m[2]), "pz"] : null; }
/** Same kind of product, same variant words, similar size: the "any brand" choices for a product. */
function equivalents(ref) {
  return (D.byProducto.get(norm(ref.producto)) || []).filter(p => {
    if (!!p.size !== !!ref.size) return false;
    if (p.size && (p.size[1] !== ref.size[1] || Math.abs(p.size[0] - ref.size[0]) / ref.size[0] > 0.2)) return false;
    const a = ref.variant, b = p.variant;
    return [...a].every(w => b.has(w)) || [...b].every(w => a.has(w));
  });
}
/** Catalog search: products whose words best cover the query (brand counts double). */
// "tortillas" = "tortilla", "limones" = "limon"; a list word may also be the start of a longer catalog word ("ultra" -> "ultrapasteurizada")
const stem = w => w.length > 4 && w.endsWith("es") && !/[aeiou]es$/.test(w) ? w.slice(0, -2) : w.length > 3 && w.endsWith("s") ? w.slice(0, -1) : w;
const hits = (q, x) => { const a = stem(q), b = stem(x); return a === b || (a.length >= 4 && b.startsWith(a)); };
/** Catalog search: [relevance, product], most relevant first. Brand words count double, naming the product itself counts most. */
function rank(q, brand) {
  const qw = norm(q).split(" ").filter(w => w && !STOP.has(w)), bw = norm(brand || "").split(" ").filter(w => w && !STOP.has(w));
  if (!qw.length && !bw.length) return [];
  const scored = [];
  for (const p of D.P) {
    let s = 0;
    for (const w of qw) if ([...p.words].some(x => hits(w, x))) s += 1;
    if (!s) continue;
    for (const w of bw) if (norm(p.marca).includes(w)) s += 2;
    const name = norm(p.producto).split(" ").filter(w => !STOP.has(w));
    s += 1.5 * name.filter(w => qw.some(q => hits(q, w))).length / name.length;
    scored.push([Math.round((s - p.words.size * 0.02) * 10) / 10, p]);
  }
  return scored.sort((a, b) => b[0] - a[0] || b[1].pop - a[1].pop);
}
const search = (q, brand, limit = 12) => rank(q, brand).slice(0, limit).map(x => x[1]);
/** Best guess for a list line. Confident guesses are applied; doubtful ones are flagged for review. */
function guess(it) {
  const q = [it.producto || it.texto, it.variante, it.tamano].filter(Boolean).join(" ");
  const ranked = rank(q, it.marca);
  if (!ranked.length) return { ...it, pid: null, generico: true, revisar: true };
  // among equally good matches, the most common product (the one most branches carry)
  const top = ranked.filter(r => r[0] >= ranked[0][0] - 0.15).map(r => r[1]), found = ranked.slice(0, 15).map(r => r[1]);
  const groupPop = new Map(); for (const p of top) groupPop.set(norm(p.producto), (groupPop.get(norm(p.producto)) || 0) + p.pop);
  let best = top.sort((a, b) => groupPop.get(norm(b.producto)) - groupPop.get(norm(a.producto)) || b.pop - a.pop)[0];
  if (it.tamano) { const want = parseSize(it.tamano); if (want) { const near = found.filter(p => p.size && p.size[1] === want[1] && norm(p.producto) === norm(best.producto)).sort((a, b) => Math.abs(a.size[0] - want[0]) - Math.abs(b.size[0] - want[0]))[0]; if (near) best = near; } }
  // a brand counts as asked for when the AI found one, or when the line itself names the product's brand ("coca cola")
  const said = norm(q).split(" "), bwords = norm(best.marca).split(" ").filter(w => w.length > 2 && w !== "s m");
  const brandAsked = it.marca ? norm(best.marca).includes(norm(it.marca).split(" ")[0]) : said.some(x => x.length > 3 && bwords.includes(x)) && norm(best.marca) !== "s m";
  // sure when the line names the whole product ("huevo" -> Huevo) or a brand; "leche" could be several products, so it's asked
  const named = norm(best.producto).split(" ").filter(w => !STOP.has(w)).every(w => said.some(x => hits(x, w)));
  const sure = brandAsked || named || new Set(top.map(p => norm(p.producto))).size === 1;
  return { ...it, pid: best.i, generico: !brandAsked, revisar: !sure };
}
function parseSize(t) {
  const m = String(t).toLowerCase().replace(",", ".").match(/(\d+(?:\.\d+)?)\s*(kg|kilo|kilos|g|gr|gramos|l|lt|litro|litros|ml)/);
  if (!m) return null; const v = +m[1], u = m[2];
  return /^k/.test(u) ? [v * 1000, "g"] : /^g/.test(u) ? [v, "g"] : /^m/.test(u) ? [v, "ml"] : [v * 1000, "ml"];
}
/** Lines that were never matched (e.g. added from the scanner) get a guess once the catalog is loaded. */
function rematch() { if (!D) return; items = items.map(it => it.pid === undefined ? guess(it) : it); saveState(); }

async function readList(text, photo) {
  busy = "Leyendo tu lista…"; render();
  let parsed = null;
  try { parsed = await deps.parseList(text, photo); } catch (e) { busy = ""; return render(`<div class="msg err">${esc(e?.message || "No se pudo leer la lista con IA.")} La leo línea por línea.</div>`), addLines(localParse(text)); }
  busy = "";
  addLines(parsed || localParse(text));
}
function localParse(text) {
  return String(text || "").split(/\n|,|;/).map(s => s.trim()).filter(Boolean).map(s => {
    const m = s.match(/^(\d+(?:[.,]\d+)?)\s*(?:x\s*)?(.*)$/i);
    return { texto: s, producto: m ? m[2] : s, cantidad: m ? +m[1].replace(",", ".") : 1 };
  });
}
function addLines(lines) {
  items = items.concat(lines.map(l => guess({ texto: l.texto || l.producto, producto: l.producto, marca: l.marca || null, variante: l.variante || null, tamano: l.tamano || null, cantidad: l.cantidad || 1 })));
  saveState(); plan = null; render();
}

/* =========================================================
   2. Stores near you (measured branches + chain branches from OpenStreetMap)
   ========================================================= */
const radius = () => prefs.minutes * MODES[prefs.mode].mPerMin;
function distance(a, b, c, d) { const k = Math.cos(a * Math.PI / 180) * 111320, dy = (c - a) * 110574, dx = (d - b) * k; return Math.round(Math.sqrt(dx * dx + dy * dy)); }
const mins = m => Math.max(1, Math.round(m / MODES[prefs.mode].mPerMin));
async function locate() {
  busy = "Obteniendo tu ubicación…"; render();
  navigator.geolocation?.getCurrentPosition(p => findStores(p.coords.latitude, p.coords.longitude, "tu ubicación"),
    () => { busy = ""; render(`<div class="msg err">No se pudo obtener tu ubicación. Busca una dirección o usa un lugar guardado.</div>`); },
    { enableHighAccuracy: false, timeout: 12000, maximumAge: 60000 });
}
async function geocode(q) {
  busy = "Buscando la dirección…"; render();
  try {
    const r = await (await fetch(`https://nominatim.openstreetmap.org/search?format=jsonv2&limit=1&countrycodes=mx&q=${encodeURIComponent(q + ", Ciudad de México")}`, { headers: { "Accept-Language": "es" } })).json();
    if (!r.length) { busy = ""; return render(`<div class="msg err">No encontré “${esc(q)}”.</div>`); }
    findStores(+r[0].lat, +r[0].lon, r[0].display_name.split(",").slice(0, 2).join(","));
  } catch { busy = ""; render(`<div class="msg err">Sin conexión para buscar direcciones.</div>`); }
}
async function findStores(lat, lon, label) {
  here = { lat, lon, label }; busy = "Buscando súpers cerca…"; render();
  const R = radius();
  const measured = D.tiendas.map((t, i) => ({ id: "q" + i, qi: i, nombre: t[0], cadena: D.cadenas[t[1]], dir: t[2], lat: t[4], lon: t[5], medida: true }))
    .filter(s => !/Tortiller|Panader|Pescader/.test(s.cadena));
  let osm = [];
  try { osm = await fetchOSM(lat, lon, R); } catch { /* measured stores still work */ }
  const all = [...measured];
  for (const o of osm) if (!all.some(s => s.cadena === o.cadena && distance(s.lat, s.lon, o.lat, o.lon) < 150)) all.push(o);
  cands = all.map(s => ({ ...s, dist: distance(lat, lon, s.lat, s.lon) })).filter(s => s.dist <= R && D.precio_cadena[D.cadenas.indexOf(s.cadena)]).sort((a, b) => a.dist - b.dist).slice(0, 30);
  selected = new Set(cands.map(s => s.id));
  busy = ""; plan = null; step = "tiendas"; render(osm.length ? "" : `<p class="small muted" style="margin:0">OpenStreetMap no respondió: solo aparecen las sucursales que mide PROFECO.</p>`);
}
async function fetchOSM(lat, lon, R) {
  const q = `[out:json][timeout:15];(nwr["shop"~"^(supermarket|convenience|department_store|wholesale)$"](around:${R},${lat},${lon}););out center tags 300;`;
  const urls = ["https://overpass-api.de/api/interpreter", "https://overpass.kumi.systems/api/interpreter"];
  const j = await Promise.any(urls.map(u => fetch(u, { method: "POST", body: "data=" + encodeURIComponent(q), headers: { "Content-Type": "application/x-www-form-urlencoded" } }).then(r => r.ok ? r.json() : Promise.reject())));
  return (j.elements || []).map(e => {
    const t = e.tags || {}, name = [t.brand, t.name].filter(Boolean).join(" "), la = e.lat ?? e.center?.lat, lo = e.lon ?? e.center?.lon;
    const chain = CHAIN_PATTERNS.find(([re]) => re.test(name))?.[1];
    return chain && la ? { id: "o" + e.type + e.id, nombre: t.name || chain, cadena: chain, dir: [t["addr:street"], t["addr:housenumber"]].filter(Boolean).join(" "), lat: la, lon: lo, medida: false } : null;
  }).filter(Boolean);
}

/* =========================================================
   3. Optimizer
   ========================================================= */
/** Price of product p at store s: the store's own measurement, else the chain's typical price. */
function priceAt(s, p) {
  if (s.medida) { const m = ST[s.qi]?.[p.i]; if (m) return { precio: m[0], fuente: "medido", fecha: m[1] }; }
  const c = D.precio_cadena[D.cadenas.indexOf(s.cadena)]?.[p.i];
  return c ? { precio: c[0], fuente: "cadena", n: c[1] } : null;
}
const healthOf = p => p.salud === "fresco" ? 95 : p.salud;
function optimize() {
  const stores = cands.filter(s => selected.has(s.id));
  const w = prefs.salud / 100, K = Math.min(prefs.k, stores.length);
  const rows = items.filter(it => it.pid != null).map(it => {
    const ref = D.P[it.pid], opts = it.generico ? equivalents(ref) : [ref];
    const base = avgOf(opts.length ? opts : [ref], ref);
    const known = opts.map(healthOf).filter(h => h != null), neutral = known.length ? known.reduce((a, b) => a + b, 0) / known.length : 60;
    // best option at each store: weighted mix of price (relative to the CDMX average) and health
    const best = stores.map(s => {
      let b = null;
      for (const p of opts) {
        const pr = priceAt(s, p); if (!pr) continue;
        const perRef = ref.size && p.size ? pr.precio * ref.size[0] / p.size[0] : pr.precio; // same quantity as what you asked for
        const h = healthOf(p) ?? neutral;
        const cost = (1 - w) * (perRef / (base || perRef)) + w * (1 - h / 100);
        if (!b || cost < b.cost) b = { cost, p, ...pr, perRef, h: healthOf(p) };
      }
      return b;
    });
    return { it, ref, base, best };
  });
  // try every combination of up to K stores; fewest missing items first, then lowest cost
  let bestPlan = null;
  const n = stores.length, idx = [];
  const consider = combo => {
    let missing = 0, cost = 0;
    for (const r of rows) { let m = Infinity; for (const j of combo) if (r.best[j] && r.best[j].cost < m) m = r.best[j].cost; if (m === Infinity) missing++; else cost += m * (r.it.cantidad || 1); }
    const key = missing * 1e6 + cost + combo.length * 1e-6;
    if (!bestPlan || key < bestPlan.key) bestPlan = { key, combo: [...combo] };
  };
  const rec = (start, depth) => { if (depth) consider(idx); if (depth === K) return; for (let j = start; j < n; j++) { idx.push(j); rec(j + 1, depth + 1); idx.pop(); } };
  rec(0, 0);
  if (!bestPlan || !bestPlan.combo.length) return null;
  const visits = bestPlan.combo.map(j => ({ s: stores[j], lines: [] })), missing = [];
  for (const r of rows) {
    let pick = null;
    for (const v of visits) { const b = r.best[stores.indexOf(v.s)]; if (b && (!pick || b.cost < pick.b.cost)) pick = { v, b }; }
    if (!pick) { missing.push(r); continue; }
    const q = r.it.cantidad || 1;
    pick.v.lines.push({ ...r, b: pick.b, pagas: pick.b.precio * q, promedio: (r.base || pick.b.perRef) * q * (r.ref.size && pick.b.p.size ? pick.b.p.size[0] / r.ref.size[0] : 1) });
  }
  const unmatched = items.filter(it => it.pid == null);
  const lines = visits.flatMap(v => v.lines);
  const total = lines.reduce((a, l) => a + l.pagas, 0), prom = lines.reduce((a, l) => a + l.promedio, 0);
  const hs = lines.map(l => l.b.h).filter(h => h != null);
  return { visits: visits.filter(v => v.lines.length), missing, unmatched, total, prom, ahorro: prom - total, salud: hs.length ? Math.round(hs.reduce((a, b) => a + b, 0) / hs.length) : null, conSalud: hs.length, n: lines.length };
}
/** CDMX average for what you asked: that product, or for "any brand" the average across equivalent brands (per same size). */
function avgOf(opts, ref) {
  const v = opts.filter(p => p.avg).map(p => ref.size && p.size ? p.avg * ref.size[0] / p.size[0] : p.avg);
  return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null;
}

/* =========================================================
   Rendering
   ========================================================= */
function render(msg = "") {
  $("#sp-steps", root).querySelectorAll("button").forEach(b => { b.setAttribute("aria-pressed", b.dataset.step === step); b.disabled = (b.dataset.step === "plan" && !plan) || (b.dataset.step === "tiendas" && !items.length); });
  const body = $("#sp-body", root);
  if (!D) return body.innerHTML = `<div class="msg loading">Cargando precios de PROFECO…</div>${msg}`;
  if (editing != null) return renderEdit(body);
  body.innerHTML = (busy ? `<div class="msg loading">${esc(busy)}</div>` : "") + msg + (step === "lista" ? listHTML() : step === "tiendas" ? storesHTML() : planHTML());
}
function listHTML() {
  const rev = items.filter(it => it.revisar).length;
  return `<div class="tbox">
      <label class="label" for="sp-text">Tu lista del súper</label>
      <textarea class="field" id="sp-text" rows="4" placeholder="Escribe o pega tu lista: leche, 2 kg de jitomate, café Nescafé, pan Bimbo grande…"></textarea>
      <div class="row"><button class="btn y" data-act="leer" style="flex:1">Agregar a la lista</button><button class="btn line" data-act="foto">Desde foto</button></div>
      <p class="small muted" style="margin:0">${deps.hasKey() ? "La IA entiende cantidades, marcas y tamaños." : "Sin clave de la API se lee una línea por producto. Con la clave, la IA entiende cantidades, marcas y fotos."}</p>
    </div>
    ${items.length ? `<div class="row" style="justify-content:space-between;align-items:baseline"><span class="label">${items.length} productos${rev ? ` · <b style="color:var(--warn)">${rev} por revisar</b>` : ""}</span><button class="link small" data-act="vaciar">Vaciar lista</button></div>
    <div>${items.map((it, i) => itemRow(it, i)).join("")}</div>
    <button class="btn y big" data-act="a-tiendas">Siguiente: elegir tiendas</button>` : `<p class="muted small">Tu lista está vacía.</p>`}`;
}
function itemRow(it, i) {
  const p = it.pid != null ? D.P[it.pid] : null, eq = p && it.generico ? equivalents(p) : [];
  return `<button class="spitem${it.revisar ? " rev" : ""}" data-edit="${i}"><span class="t"><b>${esc(it.cantidad || 1)} × ${esc(p ? p.producto : it.texto)}</b>
    <span>${p ? esc(p.pres) + " · " + (it.generico ? `Cualquier marca (${eq.length})` : esc(p.marca)) : "Sin coincidencia en PROFECO"}</span>
    <span class="muted">“${esc(it.texto)}”</span></span><span class="d">${it.revisar ? "Revisar" : "Cambiar"}</span></button>`;
}
function renderEdit(body) {
  const it = items[editing], p = it.pid != null ? D.P[it.pid] : null;
  const q = it._q ?? (it.producto || it.texto);
  const res = search(q, null, 14);
  const brands = p ? equivalents(p) : [];
  body.innerHTML = `<button class="link" data-act="cerrar" style="align-self:flex-start">← Volver a la lista</button>
    <div class="tbox"><span class="label">Escribiste</span><b>“${esc(it.texto)}”</b>
      <div class="row" style="align-items:center"><span class="small" style="flex:1">Cantidad${p ? ` de “${esc(p.pres)}”` : ""}</span>
        <div class="step"><button data-qty="-1" aria-label="Menos">−</button><b>${it.cantidad || 1}</b><button data-qty="1" aria-label="Más">+</button></div></div></div>
    ${p ? `<div><span class="label">Elegiste</span><p style="margin:4px 0 8px"><b>${esc(p.producto)}</b> · ${esc(p.pres)}</p>
      <div class="chips"><button data-brand="any" aria-pressed="${!!it.generico}">Cualquier marca (${brands.length})</button>${brands.map(b => `<button data-brand="${b.i}" aria-pressed="${!it.generico && it.pid === b.i}">${esc(b.marca === "S/M" ? "Sin marca" : b.marca)}</button>`).join("")}</div></div>` : ""}
    <form data-form="buscar" class="row" autocomplete="off"><input class="field" name="q" value="${esc(q)}" aria-label="Buscar en el catálogo de PROFECO"><button class="btn line">Buscar</button></form>
    <div><span class="label">Otras opciones del catálogo</span>${res.map(r => `<button class="spitem" data-pick="${r.i}"><span class="t"><b>${esc(r.producto)}</b><span>${esc(r.pres)} · ${esc(r.marca)}</span></span><span class="d">${money(r.avg)}</span></button>`).join("") || `<p class="small muted">Sin resultados. Prueba con otra palabra.</p>`}</div>
    <div class="row"><button class="btn y" data-act="listo" style="flex:1">Listo</button><button class="btn line" data-act="quitar">Quitar de la lista</button></div>`;
}
function storesHTML() {
  const saved = deps.savedPlaces(), M = MODES[prefs.mode];
  return `<div class="tbox search-box">
      <span class="label">¿Desde dónde?</span>
      <form class="row" data-form="geo" autocomplete="off"><input class="field" name="q" placeholder="Dirección o colonia" aria-label="Dirección"><button class="btn">Buscar</button></form>
      <button class="btn y" data-act="locate" style="width:100%">Usar mi ubicación</button>
      ${saved.length ? `<div class="chips">${saved.map((p, i) => `<button data-saved="${i}">${esc(p.nombre)}</button>`).join("")}</div>` : ""}
      <hr class="thin">
      <span class="label">Hasta dónde</span>
      <div class="chips" id="sp-mode">${Object.entries(MODES).map(([k, m]) => `<button data-mode="${k}" aria-pressed="${k === prefs.mode}">${m.label}</button>`).join("")}</div>
      <label class="slider" for="sp-min"><span><b id="sp-min-txt">${prefs.minutes} min</b> ${M.verb} <span class="muted" id="sp-r-txt">(≈ ${fmtDist(radius())})</span></span>
        <input type="range" id="sp-min" min="${M.min}" max="${M.max}" step="5" value="${prefs.minutes}"></label>
      <hr class="thin">
      <span class="label">¿A cuántas tiendas vas?</span>
      <div class="chips" id="sp-k">${[1, 2, 3].map(k => `<button data-k="${k}" aria-pressed="${k === prefs.k}">${k} ${k === 1 ? "tienda" : "tiendas"}</button>`).join("")}</div>
      <hr class="thin">
      <span class="label">¿Qué te importa más?</span>
      <label class="slider" for="sp-salud"><span id="sp-salud-txt">${saludTxt()}</span>
        <input type="range" id="sp-salud" min="0" max="100" step="10" value="${prefs.salud}"><span class="row small muted" style="justify-content:space-between"><span>Precio</span><span>Salud</span></span></label>
    </div>
    ${here ? `<div><span class="label">${cands.length} súpers a ${prefs.minutes} min ${M.verb} de ${esc(here.label)}</span>
      ${cands.map(s => `<label class="stitem"><input type="checkbox" data-store="${esc(s.id)}" ${selected.has(s.id) ? "checked" : ""}>
        <span class="t"><b>${esc(s.nombre)}</b><span>${esc(s.cadena)} · ${mins(s.dist)} min (${fmtDist(s.dist)})</span>
        <span class="${s.medida ? "ok" : "muted"}">${s.medida ? "Precios medidos aquí por PROFECO" : "Precio típico de la cadena"}</span></span></label>`).join("") || `<p class="small muted">No hay súpers con precios en ese radio. Aumenta los minutos.</p>`}
      <form class="row" data-form="manual" autocomplete="off" style="margin-top:10px"><input class="field" name="q" placeholder="Agregar otra tienda medida por PROFECO" aria-label="Buscar tienda"><button class="btn line">Buscar</button></form>
      <div id="sp-manual"></div></div>
      <button class="btn y big" data-act="optimizar" ${selected.size ? "" : "disabled"}>Optimizar mi compra</button>` : ""}`;
}
const saludTxt = () => prefs.salud === 0 ? "<b>Solo precio</b>" : prefs.salud === 100 ? "<b>Solo salud</b>" : prefs.salud < 50 ? `<b>Más precio</b> (${100 - prefs.salud}% precio, ${prefs.salud}% salud)` : prefs.salud > 50 ? `<b>Más salud</b> (${prefs.salud}% salud, ${100 - prefs.salud}% precio)` : "<b>Equilibrado</b>";
const fmtDist = m => m < 1000 ? `${m} m` : `${(m / 1000).toFixed(1)} km`;
function planHTML() {
  if (!plan) return `<p class="muted small">Elige tiendas y toca “Optimizar mi compra”.</p>`;
  const pct = plan.prom ? Math.round(100 * plan.ahorro / plan.prom) : 0;
  const tag = b => b.fuente === "medido" ? `<span class="src ok">Medido aquí · ${fdate(b.fecha)}</span>` : `<span class="src">Típico de la cadena (${b.n} ${b.n === 1 ? "sucursal" : "sucursales"})</span>`;
  const hchip = h => h == null ? `<span class="hs muted">Sin calif.</span>` : `<span class="hs" style="color:${h >= 75 ? "var(--good)" : h >= 50 ? "var(--ok)" : h >= 25 ? "var(--warn)" : "var(--bad)"}">${h === 95 ? "Fresco" : h + "/100"}</span>`;
  return `<div class="stats" style="grid-template-columns:repeat(3,1fr)">
      <div><b>${money(plan.total)}</b><span>total estimado</span></div>
      <div><b style="color:${plan.ahorro >= 0 ? "var(--good)" : "var(--bad)"}">${money(Math.abs(plan.ahorro))}</b><span>${plan.ahorro >= 0 ? "ahorras" : "pagas de más"} (${Math.abs(pct)}%) vs. promedio CDMX</span></div>
      <div><b>${plan.salud ?? "—"}</b><span>salud promedio${plan.conSalud < plan.n ? ` (${plan.conSalud} de ${plan.n} calificados)` : ""}</span></div></div>
    <div class="chips" id="sp-k2">${[1, 2, 3].map(k => `<button data-k="${k}" aria-pressed="${k === prefs.k}">${k} ${k === 1 ? "tienda" : "tiendas"}</button>`).join("")}</div>
    <label class="slider" for="sp-salud2"><span id="sp-salud-txt2">${saludTxt()}</span><input type="range" id="sp-salud2" min="0" max="100" step="10" value="${prefs.salud}"></label>
    ${plan.visits.map(v => { const sub = v.lines.reduce((a, l) => a + l.pagas, 0), sv = v.lines.reduce((a, l) => a + l.promedio - l.pagas, 0);
      return `<section class="visit"><div class="vh"><div><b>${esc(v.s.nombre)}</b><span>${esc(v.s.cadena)} · ${mins(v.s.dist)} min · ${v.lines.length} productos</span></div>
        <div class="vt"><b>${money(sub)}</b><span>${sv >= 0 ? "ahorras" : "pagas de más"} ${money(Math.abs(sv))}</span></div></div>
        <a class="small" href="https://www.google.com/maps/dir/?api=1&destination=${v.s.lat},${v.s.lon}" target="_blank" rel="noopener">Cómo llegar</a>
        ${v.lines.map(l => `<div class="pline"><div class="pl-t"><b>${esc(l.it.cantidad || 1)} × ${esc(l.b.p.producto)}</b><span>${esc(l.b.p.pres)} · ${esc(l.b.p.marca)}</span>${tag(l.b)}</div>
          <div class="pl-p"><b>${money(l.pagas)}</b><span class="${l.promedio - l.pagas >= 0 ? "ok" : "bad"}">${l.promedio - l.pagas >= 0 ? "−" : "+"}${money(Math.abs(l.promedio - l.pagas))}</span>${hchip(l.b.h)}</div></div>`).join("")}
      </section>`; }).join("")}
    ${plan.missing.length || plan.unmatched.length ? `<div class="msg"><b>Sin precio en estas tiendas:</b> ${esc([...plan.missing.map(r => r.ref.producto), ...plan.unmatched.map(it => it.texto)].join(", "))}. Cómpralos donde prefieras o agrega otra tienda.</div>` : ""}
    <details><summary>Cómo se calcula</summary><ul class="small muted">
      <li>Precios de ${esc(D.meta.fuente)}, del ${fdate(D.meta.desde)} al ${fdate(D.meta.hasta)}. PROFECO los publica con unas semanas de retraso.</li>
      <li>“Medido aquí”: el precio más reciente que PROFECO tomó en esa sucursal. “Típico de la cadena”: la mediana de las sucursales que sí midió.</li>
      <li>El ahorro es contra el precio promedio de la CDMX de lo que pediste. En “cualquier marca”, contra el promedio de las marcas equivalentes al mismo tamaño.</li>
      <li>Al comparar marcas de tamaños distintos se usa el precio por kilo o litro.</li>
      <li>Salud: calificación de Octágono (Open Food Facts) cuando el producto se pudo identificar; frutas, verduras, carne y huevo cuentan como frescos. “Sin calif.” cuenta como neutro.</li>
      <li>Se prueban todas las combinaciones de ${prefs.k} ${prefs.k === 1 ? "tienda" : "tiendas"} entre las que elegiste; el resultado es el mejor posible con esos datos.</li></ul></details>`;
}

/* =========================================================
   Events
   ========================================================= */
function recompute() { plan = optimize(); saveState(); render(); }
function onClick(e) {
  const t = e.target, act = t.closest("[data-act]")?.dataset.act;
  const st = t.closest("[data-step]"); if (st && !st.disabled) { step = st.dataset.step; editing = null; return render(); }
  if (act === "leer") { const v = $("#sp-text", root).value.trim(); if (v) readList(v, null); return; }
  if (act === "foto") return deps.pickPhoto().then(f => f && readList("", f));
  if (act === "vaciar") { items = []; plan = null; saveState(); return render(); }
  if (act === "a-tiendas") { step = "tiendas"; return render(); }
  if (act === "locate") return locate();
  if (act === "optimizar") { plan = optimize(); step = "plan"; saveState(); render(plan ? "" : `<div class="msg err">Ninguna de esas tiendas tiene precios de tus productos.</div>`); return scrollTo({ top: 0 }); }
  const ed = t.closest("[data-edit]"); if (ed) { editing = +ed.dataset.edit; render(); return scrollTo({ top: 0 }); }
  if (act === "cerrar" || act === "listo") { if (editing != null) { items[editing].revisar = false; delete items[editing]._q; } editing = null; plan = null; saveState(); return render(); }
  if (act === "quitar") { items.splice(editing, 1); editing = null; plan = null; saveState(); return render(); }
  const qb = t.closest("[data-qty]"); if (qb) { const it = items[editing]; it.cantidad = Math.max(1, (it.cantidad || 1) + +qb.dataset.qty); saveState(); return render(); }
  const br = t.closest("[data-brand]"); if (br) { const it = items[editing]; if (br.dataset.brand === "any") it.generico = true; else { it.generico = false; it.pid = +br.dataset.brand; } it.revisar = false; saveState(); return render(); }
  const pk = t.closest("[data-pick]"); if (pk) { const it = items[editing]; it.pid = +pk.dataset.pick; it.generico = true; it.revisar = false; delete it._q; saveState(); render(); return scrollTo({ top: 0 }); }
  const sv = t.closest("[data-saved]"); if (sv) { const p = deps.savedPlaces()[+sv.dataset.saved]; if (p) findStores(p.lat, p.lon, p.nombre); return; }
  const md = t.closest("[data-mode]"); if (md) { prefs.mode = md.dataset.mode; saveState(); return here ? findStores(here.lat, here.lon, here.label) : render(); }
  const kb = t.closest("[data-k]"); if (kb) { prefs.k = +kb.dataset.k; saveState(); return plan ? recompute() : render(); }
  const add = t.closest("[data-addstore]"); if (add) { const i = +add.dataset.addstore, tt = D.tiendas[i];
    const s = { id: "q" + i, qi: i, nombre: tt[0], cadena: D.cadenas[tt[1]], dir: tt[2], lat: tt[4], lon: tt[5], medida: true, dist: here ? distance(here.lat, here.lon, tt[4], tt[5]) : 0 };
    if (!cands.some(c => c.id === s.id)) cands.push(s); selected.add(s.id); plan = null; return render(); }
}
function onInput(e) {
  if (e.target.id === "sp-min") { prefs.minutes = +e.target.value; $("#sp-min-txt", root).textContent = `${prefs.minutes} min`; $("#sp-r-txt", root).textContent = `(≈ ${fmtDist(radius())})`; }
  if (e.target.id === "sp-salud" || e.target.id === "sp-salud2") { prefs.salud = +e.target.value; const el = $("#" + (e.target.id === "sp-salud" ? "sp-salud-txt" : "sp-salud-txt2"), root); if (el) el.innerHTML = saludTxt(); }
}
function onChange(e) {
  if (e.target.id === "sp-min") { saveState(); if (here) findStores(here.lat, here.lon, here.label); }
  if (e.target.id === "sp-salud") saveState();
  if (e.target.id === "sp-salud2") recompute();
  const cb = e.target.closest("[data-store]"); if (cb) { cb.checked ? selected.add(cb.dataset.store) : selected.delete(cb.dataset.store); plan = null; const b = root.querySelector('[data-act="optimizar"]'); if (b) b.disabled = !selected.size; }
}
function onSubmit(e) {
  const f = e.target.closest("[data-form]"); if (!f) return; e.preventDefault();
  const q = f.q.value.trim();
  if (f.dataset.form === "geo" && q.length >= 3) return geocode(q);
  if (f.dataset.form === "buscar") { items[editing]._q = q; return render(); }
  if (f.dataset.form === "manual") {
    const qn = norm(q).split(" ").filter(Boolean);
    const res = D.tiendas.map((t, i) => [t, i]).filter(([t]) => qn.every(w => norm(t[0] + " " + D.cadenas[t[1]] + " " + t[3]).includes(w))).slice(0, 10);
    $("#sp-manual", root).innerHTML = res.map(([t, i]) => `<button class="spitem" data-addstore="${i}"><span class="t"><b>${esc(t[0])}</b><span>${esc(D.cadenas[t[1]])} · ${esc(t[3])}</span></span><span class="d">Agregar</span></button>`).join("") || `<p class="small muted">No encontré tiendas medidas con ese nombre.</p>`;
  }
}

// test hooks
export const _sp = { ready: () => !!D, findStores: (lat, lon, l) => findStores(lat, lon, l), addLines: l => addLines(l), items: () => items, plan: () => plan, optimize: () => (plan = optimize()) };
