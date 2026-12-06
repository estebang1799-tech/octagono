// Super tab: shopping-list optimizer with PROFECO prices (CDMX).
// 1. Lista: your list (typed, pasted, photo or screenshot) is read by AI and matched to PROFECO's catalog;
//    only doubtful matches ask for review. Each line is an exact brand or "any brand".
// 2. Tiendas: up to K stores within a walking/driving time; price <-> health slider.
// 3. Plan: every combination of stores is tried; each item goes where it's best. Prices are the branch's own
//    measurement when PROFECO measured it, else the chain's typical price; everything says which and when.
// 4. Ticket: a photo of the receipt gets a grade (price vs. the CDMX average, and health).
// Data: db/super.json (catalog, stores, chain prices) and db/super_tiendas.json (branch prices), rebuilt monthly.

const $ = (s, r = document) => r.querySelector(s);
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const norm = s => String(s || "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[´'`’]/g, "").replace(/[^a-z0-9 ]+/g, " ")
  .replace(/\byoghurt/g, "yogurt").replace(/\s+/g, " ").trim();
const store = {
  get: (k, d) => { try { return JSON.parse(localStorage.getItem(k) || "null") ?? d; } catch { return d; } },
  set: (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} },
};
const money = n => n == null ? "—" : "$" + n.toLocaleString("es-MX", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const money0 = n => n == null ? "—" : "$" + Math.round(n).toLocaleString("es-MX");
const fdate = iso => new Date(String(iso).replace(/\//g, "-") + "T12:00:00").toLocaleDateString("es-MX", { day: "numeric", month: "short" });
const clamp = (x, a = 0, b = 100) => Math.max(a, Math.min(b, x));
const MODES = { pie: { label: "Caminando", verb: "caminando", mPerMin: 60, min: 5, max: 30 }, auto: { label: "En coche", verb: "en coche", mPerMin: 220, min: 5, max: 30 } };
const STOP = new Set("de con en la el y sabor bolsa caja botella lata paquete frasco pieza piezas bote vaso envase granel gr g kg ml lt l pz s m sm no retornable c para p".split(" "));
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
// chain badge: initials and color
const CHAIN_BADGE = [[/Bodega Aurrera/, "BA", "#2f8f3a"], [/Wal-mart/, "W", "#0071ce"], [/Soriana/, "S", "#d52b1e"], [/Chedraui/, "Ch", "#f47b20"],
  [/La Comer/, "LC", "#e35205"], [/Superissste/, "IS", "#8c2346"], [/Sumesa/, "Su", "#b8141b"], [/Oxxo/, "Ox", "#e30613"], [/7 Eleven/, "7", "#00843d"],
  [/Neto/, "N", "#c79a00"], [/Mercado|Central/, "M", "#8a6d3b"], [/U\.n\.a\.m/, "U", "#003d79"]];
const badge = s => { const b = CHAIN_BADGE.find(([re]) => re.test(s.cadena)) || [null, s.cadena.slice(0, 2), "#666"]; return `<span class="cbadge" style="--c:${b[2]}">${esc(b[1])}</span>`; };

/* What it looks like: an emoji per product (by name first, then by PROFECO category) on a tinted tile. */
const NAME_ICON = [[/pl[aá]tano/i, "🍌"], [/naranja|mandarina|toronja/i, "🍊"], [/lim[oó]n/i, "🍋"], [/manzana/i, "🍎"], [/aguacate/i, "🥑"], [/uva/i, "🍇"],
  [/sand[ií]a/i, "🍉"], [/pi[ñn]a/i, "🍍"], [/mango/i, "🥭"], [/fresa/i, "🍓"], [/pera\b/i, "🍐"], [/mel[oó]n/i, "🍈"], [/papaya|guayaba/i, "🥭"],
  [/jitomate|tomate/i, "🍅"], [/cebolla/i, "🧅"], [/^papa\b/i, "🥔"], [/zanahoria/i, "🥕"], [/chile|pimiento/i, "🌶️"], [/ajo\b/i, "🧄"], [/pepino|calabac/i, "🥒"],
  [/br[oó]coli/i, "🥦"], [/lechuga|espinaca|acelga|col\b/i, "🥬"], [/elote|ma[ií]z/i, "🌽"], [/huevo/i, "🥚"], [/yogh?urt/i, "🥣"], [/queso/i, "🧀"],
  [/mantequilla|margarina/i, "🧈"], [/leche/i, "🥛"], [/pollo|pechuga|muslo/i, "🍗"], [/res\b|bistec|molida|arrachera/i, "🥩"], [/cerdo|chuleta|tocino/i, "🥓"],
  [/jam[oó]n|salchicha|chorizo|salami/i, "🌭"], [/camar[oó]n/i, "🦐"], [/at[uú]n|sardina|pescado|filete|mojarra|salm[oó]n|tilapia/i, "🐟"], [/pulpo|calamar/i, "🦑"],
  [/arroz/i, "🍚"], [/avena|cereal|hojuela/i, "🥣"], [/pasta para sopa|espagueti|spaghetti|fideo|tallar/i, "🍝"], [/harina/i, "🌾"], [/galleta/i, "🍪"],
  [/frijol|lenteja|garbanzo|haba/i, "🫘"], [/tortilla|tostada/i, "🫓"], [/pan\b|bolillo|telera|concha/i, "🍞"], [/caf[eé]/i, "☕"], [/t[eé]\b/i, "🍵"],
  [/agua/i, "💧"], [/jugo|n[eé]ctar/i, "🧃"], [/refresco/i, "🥤"], [/cerveza/i, "🍺"], [/vino|tequila|brandy|ron\b|whisky|vodka|licor/i, "🍷"],
  [/chocolate|chocolat/i, "🍫"], [/dulce|caramelo|gomita|paleta/i, "🍬"], [/az[uú]car/i, "🍬"], [/sal\b/i, "🧂"], [/aceite/i, "🫒"], [/mayonesa|catsup|mostaza|salsa/i, "🥫"],
  [/papel/i, "🧻"], [/jab[oó]n|detergente|suavizante|cloro|limpiador|lavatrastes/i, "🧼"], [/pa[ñn]al/i, "👶"], [/shampoo|crema|desodorante|pasta dental|cepillo/i, "🧴"]];
const CAT_ICON = { "Frutas Frescas": "🍎", "Hortalizas Frescas": "🥬", "Legumbres Secas": "🫘", "Huevo": "🥚", "Carne de Ave": "🍗", "Carne y Visceras de Cerdo": "🥓",
  "Carne y Visceras de Res": "🥩", "Pescados y Mariscos": "🐟", "Pescados y Mariscos en Conserva": "🥫", "Carnes Frias Secas y Embutidos": "🌭", "Derivados de Leche": "🧀",
  "Leche Fresca": "🥛", "Leche Procesada": "🥛", "Pan": "🍞", "Galletas Pastas y Harinas de Trigo": "🍪", "Arroz y Cereales Preparados": "🍚", "Tortillas y Derivados del Maiz": "🫓",
  "Aceites y Grasas Veg. Comestibles": "🫒", "Grasas Animales Comestibles": "🧈", "Azucar": "🍬", "Cafe": "☕", "Te": "🍵", "Chocolates y Golosinas": "🍫", "Condimentos": "🧂",
  "Frutas y Legumbres Procesadas": "🥫", "Refrescos Envasados": "🥤", "Cerveza": "🍺", "Vinos y Licores": "🍷", "Alimentos Cocinados F/casa": "🍲",
  "Arts. de Papel P/higiene Personal": "🧻", "Arts. para el Cuidado Personal": "🧴", "Detergentes y Productos Similares": "🧼" };
const TINT = c => /Leche/.test(c) ? "dairy" : /Fresc|Legumbres Secas|Huevo/.test(c) ? "fresh" : /Carne|Pescad|Embutido/.test(c) ? "meat" : /Leche/.test(c) ? "dairy"
  : /Papel|Cuidado|Detergente/.test(c) ? "home" : /Refresco|Cerveza|Vino|Cafe|Te$/.test(c) ? "drink" : "pantry";
const iconOf = p => (NAME_ICON.find(([re]) => re.test(p.producto))?.[1]) || CAT_ICON[p.cat] || "🛒";
const tile = p => p ? `<span class="ptile t-${TINT(p.cat)}" aria-hidden="true">${iconOf(p)}</span>` : `<span class="ptile t-none" aria-hidden="true">?</span>`;
const hColor = h => h >= 75 ? "var(--good)" : h >= 50 ? "var(--ok)" : h >= 25 ? "var(--warn)" : "var(--bad)";
/** Health ring (0-100). Estimated scores show "≈". */
function ring(h, est, big) {
  if (h == null) return `<span class="ring na${big ? " big" : ""}" title="No aplica"><b>—</b></span>`;
  return `<span class="ring${big ? " big" : ""}" style="--c:${hColor(h)}" title="${est ? "Salud estimada" : "Salud"} ${h}/100"><svg viewBox="0 0 36 36" aria-hidden="true">
    <circle cx="18" cy="18" r="15.9" class="bg"/><circle cx="18" cy="18" r="15.9" class="fg" stroke-dasharray="${h} 100"/></svg><b>${est ? "≈" : ""}${h}</b></span>`;
}

let root = null, deps = null, D = null, ST = null, dataP = null;
let step = "lista", items = [], editing = null, here = null, cands = [], selected = new Set(), plan = null, busy = "", note = "";
let ticket = store.get("octagono.super.ticket", null), shareOpen = false, shared = store.get("octagono.super.abierta", null); // last checklist opened
const PLACES_KEY = "octagono.lugares"; // saved places (Casa, Trabajo…)
const savedPlaces = () => store.get(PLACES_KEY, []).filter(p => p && p.lat != null && p.lon != null);
let prefs = Object.assign({ k: 2, mode: "auto", minutes: 10, salud: 30 }, store.get("octagono.super.prefs", {}));
const saveState = () => { store.set("octagono.super.lista", items); store.set("octagono.super.prefs", prefs); };

export async function initSuper(el, d) {
  root = el; deps = d;
  items = store.get("octagono.super.lista", []);
  root.innerHTML = `<div class="sp-head"><h2 class="h2">Super</h2><span class="small muted" id="sp-sub">Precios PROFECO · CDMX</span></div>
    <nav class="steps" id="sp-steps" aria-label="Pasos">${[["lista", "Lista"], ["tiendas", "Tiendas"], ["plan", "Plan"], ["ticket", "Ticket"]]
      .map(([k, t], i) => `<button data-step="${k}"><i>${i + 1}</i>${t}</button>`).join("")}</nav>
    <div id="sp-body" class="sp-body"></div><div id="sp-sheet"></div>`;
  root.addEventListener("click", onClick); root.addEventListener("input", onInput); root.addEventListener("change", onChange); root.addEventListener("submit", onSubmit);
  render();
  loadData().then(() => { rematch(); render(); }).catch(() => { note = `<div class="msg err">No se pudieron cargar los precios de PROFECO. Revisa tu conexión.</div>`; render(); });
}
/** Add one line to the list from elsewhere in the app (e.g. a scanned product). */
export function addToList(text) {
  const l = store.get("octagono.super.lista", []); l.push({ texto: text, cantidad: 1 }); store.set("octagono.super.lista", l);
  if (root) { items = l; rematch(); render(); }
}

/* =========================================================
   Data + health scores for every food product
   ========================================================= */
const NONFOOD = /Papel|Cuidado Personal|Detergentes/;
// Nutritional quality by kind of food (0-100), following the usual dietary guidance: whole and fresh foods high,
// refined starches middle, ultra-processed snacks, sweets, sugary drinks and alcohol low. First match wins.
const TYPE_RULES = [
  [/^agua/, 95], [/refresco|bebida/, t => /light|sin azucar|zero|cero/.test(t) ? 40 : 10], [/jugo|nectar/, 30], [/cerveza/, 15], [/vino|licor|tequila|brandy|ron |whisky|vodka/, 10],
  [/^cafe/, 85], [/^te /, 90], [/chocolate|golosina|dulce|caramelo|chicle|malvavisco|gomita|paleta|mazapan|cajeta|mermelada|ate /, 15],
  [/^azucar/, 10], [/miel/, 30], [/sopa instantanea|instantanea|papas fritas|frituras|botana/, 15],
  [/galleta/, t => /salada/.test(t) ? 40 : /maria/.test(t) ? 30 : 25], [/pan de caja|pan blanco|pan tostado/, t => /integral|multigrano|avena|linaza/.test(t) ? 70 : 45],
  [/pan dulce|panque|pastel|bollo|dona|mantecada|concha/, 25], [/bolillo|telera/, 50], [/avena/, 90], [/granola/, 50], [/cereal|hojuela/, 40], [/empanizador/, 40],
  [/arroz/, t => /integral/.test(t) ? 85 : 65], [/pasta para sopa|spaghetti|espagueti|fideo|macarron/, t => /integral/.test(t) ? 75 : 60],
  [/harina/, t => /integral/.test(t) ? 80 : /maiz/.test(t) ? 75 : 55], [/tortilla de maiz|tortilla/, t => /harina|trigo/.test(t) ? 50 : 85], [/tostada/, 60],
  [/leche/, t => /condensada/.test(t) ? 15 : /sabor|chocolate|fresa|vainilla/.test(t) ? 40 : /polvo|evaporada/.test(t) ? 65 : 75],
  [/yogurt/, t => /natural|sin azucar|griego/.test(t) ? 80 : /bebible/.test(t) ? 45 : 50],
  [/queso/, t => /panela|fresco|cottage|requeson/.test(t) ? 70 : 55], [/crema|mantequilla|margarina/, 35], [/manteca/, 25],
  [/jamon|salchicha|chorizo|tocino|salami|mortadela|pavo|longaniza|embutido/, 30],
  [/atun|sardina|salmon/, t => /agua/.test(t) ? 85 : 70], [/chile|verdura|elote|chicharo|champinon|frijol|ensalada|durazno|pina|coctel de frutas/, 70],
  [/mayonesa/, 30], [/catsup|ketchup/, 35], [/mostaza|vinagre/, 65], [/consome|caldo|sazonador/, 30], [/mole|salsa|aderezo/, 45], [/^sal\b/, 50],
  [/aceite/, t => /oliva/.test(t) ? 85 : 70], [/gelatina|flan/, 30],
];
const CAT_BASE = { "Frutas Frescas": 100, "Hortalizas Frescas": 100, "Legumbres Secas": 95, "Huevo": 90, "Pescados y Mariscos": 90, "Carne de Ave": 85,
  "Carne y Visceras de Res": 75, "Carne y Visceras de Cerdo": 70, "Leche Fresca": 75, "Pescados y Mariscos en Conserva": 75, "Frutas y Legumbres Procesadas": 65,
  "Derivados de Leche": 55, "Carnes Frias Secas y Embutidos": 30, "Arroz y Cereales Preparados": 55, "Galletas Pastas y Harinas de Trigo": 45, "Pan": 45,
  "Chocolates y Golosinas": 15, "Refrescos Envasados": 15, "Leche Procesada": 65, "Aceites y Grasas Veg. Comestibles": 70, "Grasas Animales Comestibles": 25,
  "Tortillas y Derivados del Maiz": 75, "Condimentos": 50, "Azucar": 10, "Cafe": 85, "Te": 90, "Cerveza": 15, "Vinos y Licores": 10, "Alimentos Cocinados F/casa": 50 };
function typeScore(p) {
  if (p.fresh && CAT_BASE[p.cat] >= 70) return CAT_BASE[p.cat];
  const t = norm(p.producto + " " + p.pres), r = TYPE_RULES.find(([re]) => re.test(t));
  return r ? (typeof r[1] === "function" ? r[1](t) : r[1]) : CAT_BASE[p.cat] ?? 50;
}
function loadData() {
  return dataP ??= Promise.all([fetch("db/super.json").then(r => r.json()), fetch("db/super_tiendas.json").then(r => r.json())]).then(([a, b]) => {
    D = a; ST = b.precios;
    D.P = D.productos.map((r, i) => ({ i, producto: r[0], pres: r[1], marca: r[2], cat: r[3], avg: r[4], fresh: r[5] === 1, real: r[5] === 1 ? 95 : r[5], size: r[7] || countOf(r[1]), pop: 0,
      words: new Set(norm(r[0] + " " + r[1] + " " + r[2]).split(" ").filter(w => w && !STOP.has(w))),
      head: norm(r[0]).split(" ")[0],
      variant: new Set(norm(r[1]).split(" ").filter(w => w.length > 3 && !FORMAT.has(w) && !/^\d/.test(w))) }));
    for (const sid in ST) for (const pid in ST[sid]) D.P[pid].pop++; // how many branches carry it: a tie-breaker for common products
    D.byProducto = new Map(); for (const p of D.P) { const k = norm(p.producto); if (!D.byProducto.has(k)) D.byProducto.set(k, []); D.byProducto.get(k).push(p); }
    // Health = what kind of food it is (white bread is not oat, soda is not water) mixed with the Octágono score of the
    // exact product (seals, additives) when Open Food Facts identified it. Without that score it's the type alone (≈).
    // A foreign barcode scoring 90+ is usually an incomplete record of another country's version: ignored.
    // Non-food (paper, cleaning, personal care) has no health score.
    for (const p of D.P) {
      if (NONFOOD.test(p.cat)) { p.h = null; continue; }
      const base = typeScore(p), code = D.productos[p.i][6];
      const real = !p.fresh && p.real != null && !(code && !String(code).startsWith("750") && p.real >= 90) ? p.real : null;
      p.h = real != null ? Math.round(0.4 * real + 0.6 * base) : base;
      p.hEst = !p.fresh && real == null;
    }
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
// "tortillas" = "tortilla", "limones" = "limon"; a list word may also be the start of a longer catalog word ("ultra" -> "ultrapasteurizada")
const stem = w => w.length > 4 && w.endsWith("es") && !/[aeiou]es$/.test(w) ? w.slice(0, -2) : w.length > 3 && w.endsWith("s") ? w.slice(0, -1) : w;
const hits = (q, x) => { const a = stem(q), b = stem(x); return a === b || (a.length >= 4 && b.startsWith(a)); };
/** Catalog search: [relevance, product], most relevant first. The product's main word ("Pasta" in "Pasta para Sopa",
 *  not in "Jabón de Pasta") counts most, then the rest of its name; brand words count double. */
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
    if (qw.some(q => hits(q, p.head))) s += 1;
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
  const said = norm(q).split(" "), bwords = norm(best.marca).split(" ").filter(w => w.length > 2);
  const brandAsked = it.marca ? norm(best.marca).includes(norm(it.marca).split(" ")[0]) : said.some(x => x.length > 3 && bwords.includes(x)) && norm(best.marca) !== "s m";
  // sure when the line names the whole product ("huevo" -> Huevo) or a brand; "leche" could be several products, so it's asked
  const named = norm(best.producto).split(" ").filter(w => !STOP.has(w)).every(w => said.some(x => hits(x, w)));
  const sure = brandAsked || named || new Set(top.map(p => norm(p.producto))).size === 1;
  return { ...it, pid: best.i, generico: !brandAsked, revisar: !sure };
}
function parseSize(t) {
  const m = String(t).toLowerCase().replace(",", ".").match(/(\d+(?:\.\d+)?)\s*(kg|kilo|kilos|g|gr|gramos|l|lt|litro|litros|ml)\b/);
  if (!m) return null; const v = +m[1], u = m[2];
  return /^k/.test(u) ? [v * 1000, "g"] : /^g/.test(u) ? [v, "g"] : /^m/.test(u) ? [v, "ml"] : [v * 1000, "ml"];
}
/** Lines that were never matched (e.g. added from the scanner) get a guess once the catalog is loaded. */
function rematch() { if (!D) return; items = items.map(it => it.pid === undefined ? guess(it) : it); saveState(); }

async function readList(text, photo) {
  busy = photo ? "Leyendo la foto de tu lista…" : "Leyendo tu lista…"; render();
  let parsed = null;
  try { parsed = await deps.parseList(text, photo); }
  catch (e) { note = `<div class="msg err">${esc(e?.message || "No se pudo leer la lista con IA.")}${text ? " La leí línea por línea." : ""}</div>`; }
  busy = "";
  if (photo && !parsed) { if (!note) note = `<div class="msg err">Para leer fotos necesitas tu clave de la API en Ajustes.</div>`; return render(); }
  addLines(parsed || localParse(text));
  const ta = $("#sp-text", root); if (ta) ta.value = "";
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
const fmtDist = m => m < 1000 ? `${m} m` : `${(m / 1000).toFixed(1)} km`;
function locate() {
  busy = "Obteniendo tu ubicación…"; render();
  if (!navigator.geolocation) { busy = ""; note = `<div class="msg err">Este teléfono no da la ubicación. Escribe una dirección.</div>`; return render(); }
  navigator.geolocation.getCurrentPosition(p => findStores(p.coords.latitude, p.coords.longitude, "tu ubicación"),
    () => { busy = ""; note = `<div class="msg err">No se pudo obtener tu ubicación. Busca una dirección o usa un lugar guardado.</div>`; render(); },
    { enableHighAccuracy: false, timeout: 12000, maximumAge: 60000 });
}
async function geocode(q) {
  busy = "Buscando la dirección…"; render();
  try {
    const r = await (await fetch(`https://nominatim.openstreetmap.org/search?format=jsonv2&limit=1&countrycodes=mx&q=${encodeURIComponent(q + ", Ciudad de México")}`, { headers: { "Accept-Language": "es" } })).json();
    if (!r.length) { busy = ""; note = `<div class="msg err">No encontré “${esc(q)}”.</div>`; return render(); }
    findStores(+r[0].lat, +r[0].lon, r[0].display_name.split(",").slice(0, 2).join(","));
  } catch { busy = ""; note = `<div class="msg err">Sin conexión para buscar direcciones.</div>`; render(); }
}
async function findStores(lat, lon, label) {
  here = { lat, lon, label }; busy = "Buscando súpers cerca…"; render();
  const R = radius();
  const measured = D.tiendas.map((t, i) => ({ id: "q" + i, qi: i, nombre: t[0], cadena: D.cadenas[t[1]], dir: t[2], lat: t[4], lon: t[5], medida: true }))
    .filter(s => !/Tortiller|Panader|Pescader/.test(s.cadena));
  let osm = [], osmOk = true;
  try { osm = await fetchOSM(lat, lon, R); } catch { osmOk = false; /* measured stores still work */ }
  const all = [...measured];
  for (const o of osm) if (!all.some(s => s.cadena === o.cadena && distance(s.lat, s.lon, o.lat, o.lon) < 150)) all.push(o);
  cands = all.map(s => ({ ...s, dist: distance(lat, lon, s.lat, s.lon) })).filter(s => s.dist <= R && D.precio_cadena[D.cadenas.indexOf(s.cadena)]).sort((a, b) => a.dist - b.dist).slice(0, 30);
  selected = new Set(cands.map(s => s.id));
  busy = ""; plan = null; step = "tiendas";
  note = osmOk ? "" : `<p class="small muted" style="margin:0">OpenStreetMap no respondió: solo aparecen las sucursales que mide PROFECO.</p>`;
  render();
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
/** Price of product p at store s: the branch's own measurement, else the chain's typical price. */
function priceAt(s, p) {
  if (s.medida) { const m = ST[s.qi]?.[p.i]; if (m) return { precio: m[0], fuente: "medido", fecha: m[1] }; }
  const c = D.precio_cadena[D.cadenas.indexOf(s.cadena)]?.[p.i];
  return c ? { precio: c[0], fuente: "cadena", n: c[1] } : null;
}
/** CDMX average for what you asked: that product, or for "any brand" the average across equivalent brands (per same size). */
function avgOf(opts, ref) {
  const v = opts.filter(p => p.avg).map(p => ref.size && p.size ? p.avg * ref.size[0] / p.size[0] : p.avg);
  return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null;
}
const optionsFor = it => { const ref = D.P[it.pid]; const o = it.generico ? equivalents(ref) : [ref]; return o.length ? o : [ref]; };
function optimize() {
  const stores = cands.filter(s => selected.has(s.id));
  const w = prefs.salud / 100, K = Math.min(prefs.k, stores.length);
  const rows = items.filter(it => it.pid != null).map(it => {
    const ref = D.P[it.pid], opts = optionsFor(it), base = avgOf(opts, ref);
    // best option at each store: price relative to the CDMX average, mixed with health by the slider.
    // A small price term always stays, so "only health" still picks the cheaper of two equally healthy options.
    const best = stores.map(s => {
      let b = null;
      for (const p of opts) {
        const pr = priceAt(s, p); if (!pr) continue;
        const perRef = ref.size && p.size ? pr.precio * ref.size[0] / p.size[0] : pr.precio; // same quantity as what you asked for
        const rel = perRef / (base || perRef);
        const cost = p.h == null ? rel * (1 - w + 0.05) : (1 - w) * rel + w * (1 - p.h / 100) + 0.05 * rel;
        if (!b || cost < b.cost) b = { cost, p, ...pr, perRef };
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
  return { visits: visits.filter(v => v.lines.length), missing, unmatched, total, prom, ahorro: prom - total, ...basketHealth(lines.map(l => [l.b.p, l.it.cantidad || 1])), n: lines.length };
}
/** Basket health: the average of food products weighted by how many you buy; also how many were estimated. */
function basketHealth(pairs) {
  const food = pairs.filter(([p]) => p.h != null);
  const wsum = food.reduce((a, [, q]) => a + q, 0);
  return { salud: wsum ? Math.round(food.reduce((a, [p, q]) => a + p.h * q, 0) / wsum) : null, estimados: food.filter(([p]) => p.hEst).length, comida: food.length };
}

/* =========================================================
   4. Ticket: grade a real purchase
   ========================================================= */
async function gradeTicket(photo) {
  busy = "Leyendo tu ticket…"; note = ""; render();
  let t = null;
  try { t = await deps.parseTicket(photo); } catch (e) { note = `<div class="msg err">${esc(e?.message || "No se pudo leer el ticket.")}</div>`; }
  busy = "";
  if (!t || !t.items?.length) { if (!note) note = `<div class="msg err">No encontré productos en esa foto. Intenta con el ticket completo, plano y con buena luz.</div>`; return render(); }
  const lines = t.items.map(x => {
    const g = guess({ texto: x.texto, producto: x.producto || x.texto, marca: x.marca, tamano: x.tamano, cantidad: x.cantidad || 1 });
    const out = { texto: x.texto, cantidad: x.cantidad || 1, precio: +x.precio || null, pid: g.pid };
    if (g.pid == null || !out.precio) return out;
    const ref = D.P[g.pid], opts = optionsFor(g), avg = avgOf(opts, ref);
    const esperado = avg ? avg * out.cantidad : null, ratio = esperado ? out.precio / esperado : null;
    // a ratio far from 1 usually means the line was a different size or a weighed amount: not comparable
    out.cmp = ratio != null && ratio > 0.4 && ratio < 2.5; out.esperado = esperado;
    // cheapest nearby for the things you overpaid
    if (out.cmp && ratio > 1.08 && cands.length) {
      let best = null;
      for (const s of cands) for (const p of opts) { const pr = priceAt(s, p); if (!pr) continue; const per = (ref.size && p.size ? pr.precio * ref.size[0] / p.size[0] : pr.precio) * out.cantidad; if (!best || per < best.precio) best = { precio: per, s }; }
      if (best && best.precio < out.precio * 0.92) out.mejor = { precio: best.precio, tienda: best.s.nombre };
    }
    return out;
  });
  const cmp = lines.filter(l => l.cmp), pagado = cmp.reduce((a, l) => a + l.precio, 0), promedio = cmp.reduce((a, l) => a + l.esperado, 0);
  const ahorroPct = promedio ? (promedio - pagado) / promedio : null;
  const h = basketHealth(lines.filter(l => l.pid != null).map(l => [D.P[l.pid], l.cantidad]));
  const sPrecio = ahorroPct == null ? null : Math.round(clamp(50 + 250 * ahorroPct)); // 20% under the average = 100, average = 50, 20% over = 0
  const parts = [sPrecio, h.salud].filter(x => x != null);
  ticket = { fecha: t.fecha || new Date().toISOString().slice(0, 10), tienda: t.tienda || "", total: +t.total || lines.reduce((a, l) => a + (l.precio || 0), 0),
    lines, pagado, promedio, ahorroPct, sPrecio, ...h, score: parts.length ? Math.round(parts.reduce((a, b) => a + b, 0) / parts.length) : null,
    plan: plan ? { total: plan.total } : null };
  store.set("octagono.super.ticket", ticket);
  const hist = store.get("octagono.super.tickets", []); hist.unshift({ fecha: ticket.fecha, tienda: ticket.tienda, total: ticket.total, score: ticket.score, precio: sPrecio, salud: h.salud });
  store.set("octagono.super.tickets", hist.slice(0, 20));
  render(); scrollTo({ top: 0 });
}
const verdict = s => s == null ? "" : s >= 85 ? "¡Excelente compra!" : s >= 70 ? "Muy buena compra" : s >= 50 ? "Compra regular" : "Se puede mejorar";

/* =========================================================
   Rendering
   ========================================================= */
function render() {
  const done = { lista: items.length, tiendas: selected.size && here, plan: !!plan, ticket: !!ticket };
  $("#sp-steps", root).querySelectorAll("button").forEach(b => {
    const k = b.dataset.step; b.setAttribute("aria-current", k === step ? "step" : "false"); b.classList.toggle("done", !!done[k] && k !== step);
    b.disabled = (k === "plan" && !plan) || (k === "tiendas" && !items.length);
  });
  const body = $("#sp-body", root);
  if (!D) { body.innerHTML = note || `<div class="msg loading">Cargando precios de PROFECO…</div>`; return; }
  $("#sp-sub", root).textContent = `Precios PROFECO · CDMX · ${fdate(D.meta.desde)} al ${fdate(D.meta.hasta)}`;
  body.innerHTML = (busy ? `<div class="msg loading">${esc(busy)}</div>` : "") + note + (step === "lista" ? listHTML() : step === "tiendas" ? storesHTML() : step === "plan" ? planHTML() : step === "check" ? checkHTML() : ticketHTML());
  renderSheet();
}
function listHTML() {
  const rev = items.map((it, i) => [it, i]).filter(([it]) => it.revisar), ok = items.map((it, i) => [it, i]).filter(([it]) => !it.revisar);
  const est = items.reduce((a, it) => { if (it.pid == null) return a; const ref = D.P[it.pid], v = avgOf(optionsFor(it), ref); return a + (v || 0) * (it.cantidad || 1); }, 0);
  return `<div class="card add-card">
      <textarea class="field" id="sp-text" rows="3" placeholder="Escribe o pega tu lista: leche, 2 kg de jitomate, café Nescafé, pan Bimbo grande…" aria-label="Tu lista del súper"></textarea>
      <div class="row"><button class="btn y" data-act="leer" style="flex:1">Agregar</button>
        <button class="btn line" data-act="foto"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="3"/><circle cx="12" cy="12" r="3.2"/><path d="M8 5l1.5-2h5L16 5"/></svg>Foto o captura</button></div>
      <p class="small muted" style="margin:0">${deps.hasKey() ? "La IA entiende cantidades, marcas y tamaños. La foto puede ser de tu galería, una captura o la cámara." : "Sin clave de la API se lee un producto por línea. Con la clave (en Ajustes), la IA entiende cantidades, marcas y fotos."}</p>
    </div>
    ${items.length ? `
      <div class="sum-row"><div><b>${items.length}</b> productos</div><div><b>${money0(est)}</b> a precio promedio</div><button class="link small" data-act="vaciar">Vaciar</button></div>
      ${rev.length ? `<div class="group warn-group"><span class="label">Confirma ${rev.length === 1 ? "este producto" : `estos ${rev.length}`}</span>${rev.map(([it, i]) => itemCard(it, i)).join("")}</div>` : ""}
      ${ok.length ? `<div class="group">${rev.length ? `<span class="label">Listos</span>` : ""}${ok.map(([it, i]) => itemCard(it, i)).join("")}</div>` : ""}
      <div class="cta-bar"><button class="btn y big" data-act="a-tiendas">Elegir tiendas <span aria-hidden="true">→</span></button></div>`
    : `<div class="empty"><span>🛒</span><p>Tu lista está vacía. Escríbela arriba o súbela en foto.</p></div>`}
    ${openListCard()}${ticketLink()}`;
}
const openListCard = () => { if (!shared) return ""; const o = shared.data, total = o.s.reduce((a, s) => a + s[4].length, 0) + o.m.length, n = checks().length;
  return `<button class="card link-card" data-act="reabrir"><span class="ptile t-fresh">✅</span><span class="t"><b>${shared.mine ? "Tu lista de compras" : "Lista compartida"} · ${n}/${total}</b><span>${esc(fdate(o.d))} · ${esc(o.s.map(s => s[0]).join(", "))}</span></span><span aria-hidden="true">›</span></button>`; };
const ticketLink = () => step !== "ticket" ? `<button class="card link-card" data-step="ticket"><span class="ptile t-pantry">🧾</span><span class="t"><b>¿Ya compraste?</b><span>Sube tu ticket y califica tu compra</span></span><span aria-hidden="true">›</span></button>` : "";
function itemCard(it, i) {
  const p = it.pid != null ? D.P[it.pid] : null, opts = p ? optionsFor(it) : [];
  const brand = !p ? "Toca para buscarlo" : it.generico ? (opts.length > 1 ? `Cualquier marca · ${opts.length} opciones` : esc(p.marca === "S/M" ? "Sin marca" : p.marca)) : esc(p.marca);
  return `<div class="pcard${it.revisar ? " rev" : ""}">
    <button class="pc-main" data-edit="${i}">${tile(p)}<span class="t"><b>${esc(p ? p.producto : it.texto)}</b><span>${brand}</span>
      <span class="muted">${p ? esc(p.pres) : `“${esc(it.texto)}” no está en el catálogo`}</span>${it.revisar ? `<span class="chip-warn">${p ? "¿Es esto?" : "Sin coincidencia"}</span>` : ""}</span></button>
    <div class="step" role="group" aria-label="Cantidad"><button data-qi="${i}" data-d="-1" aria-label="Menos">−</button><b>${it.cantidad || 1}</b><button data-qi="${i}" data-d="1" aria-label="Más">+</button></div>
  </div>`;
}
function renderSheet() {
  const host = $("#sp-sheet", root);
  if (shareOpen && plan) { document.documentElement.classList.add("sheet-open"); host.innerHTML = shareSheetHTML(); return; }
  if (editing == null || !items[editing]) { host.innerHTML = ""; document.documentElement.classList.remove("sheet-open"); return; }
  const it = items[editing], p = it.pid != null ? D.P[it.pid] : null, brands = p ? equivalents(p) : [];
  const q = it._q ?? (it.producto || it.texto);
  document.documentElement.classList.add("sheet-open");
  host.innerHTML = `<div class="sheet-bg" data-act="cerrar"></div><div class="sheet" role="dialog" aria-modal="true" aria-label="Aclarar producto">
    <div class="grab" aria-hidden="true"></div>
    <div class="sh-head"><span class="small muted">Escribiste “${esc(it.texto)}”</span><button class="link small" data-act="quitar">Quitar</button></div>
    ${p ? `<div class="chosen">${tile(p)}<div class="t"><b>${esc(p.producto)}</b><span>${esc(p.pres)}</span><span class="muted">Prom. CDMX ${money(p.avg)}</span></div>${ring(p.h, p.hEst)}</div>
      <span class="label">Marca</span>
      <div class="chips scroll"><button data-brand="any" aria-pressed="${!!it.generico}">Cualquier marca${brands.length > 1 ? ` (${brands.length})` : ""}</button>${brands.map(b => `<button data-brand="${b.i}" aria-pressed="${!it.generico && it.pid === b.i}">${esc(b.marca === "S/M" ? "Sin marca" : b.marca)}</button>`).join("")}</div>` : `<p class="small" style="margin:0">No encontré “${esc(it.texto)}”. Búscalo con otras palabras:</p>`}
    <span class="label">${p ? "¿No es esto? Elige otro" : "Catálogo de PROFECO"}</span>
    <input class="field" id="sp-q" value="${esc(q)}" placeholder="Busca: yogurt natural, pasta spaghetti…" aria-label="Buscar en el catálogo" autocomplete="off">
    <div id="sp-res" class="sh-res">${resultsHTML(q)}</div>
    <button class="btn y big" data-act="listo">Listo</button>
  </div>`;
}
const resultsHTML = q => search(q, null, 20).map(r => `<button class="opt" data-pick="${r.i}">${tile(r)}<span class="t"><b>${esc(r.producto)}</b><span>${esc(r.pres)} · ${esc(r.marca === "S/M" ? "Sin marca" : r.marca)}</span></span><span class="pr">${money(r.avg)}</span></button>`).join("")
  || `<p class="small muted">Sin resultados. Prueba con otra palabra.</p>`;
function storesHTML() {
  const saved = savedPlaces(), M = MODES[prefs.mode];
  return `<div class="card">
      <span class="label">Desde dónde</span>
      <button class="btn y" data-act="locate"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.2" aria-hidden="true"><circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3"/><circle cx="12" cy="12" r="7"/></svg>Usar mi ubicación</button>
      <form class="row" data-form="geo" autocomplete="off"><input class="field" name="q" placeholder="o escribe una dirección o colonia" aria-label="Dirección"><button class="btn line">Buscar</button></form>
      ${saved.length ? `<div class="chips">${saved.map((p, i) => `<button data-saved="${i}">📍 ${esc(p.nombre)}</button>`).join("")}</div>` : ""}
    </div>
    <div class="card">
      <span class="label">Hasta dónde</span>
      <div class="seg" role="group">${Object.entries(MODES).map(([k, m]) => `<button data-mode="${k}" aria-pressed="${k === prefs.mode}">${k === "pie" ? "🚶" : "🚗"} ${m.label}</button>`).join("")}</div>
      <label class="slider" for="sp-min"><span><b id="sp-min-txt">${prefs.minutes} min</b> ${M.verb} <span class="muted" id="sp-r-txt">(≈ ${fmtDist(radius())})</span></span>
        <input type="range" id="sp-min" min="${M.min}" max="${M.max}" step="5" value="${prefs.minutes}"></label>
      <span class="label">A cuántas tiendas vas</span>
      <div class="seg" role="group">${[1, 2, 3].map(k => `<button data-k="${k}" aria-pressed="${k === prefs.k}">${k} ${k === 1 ? "tienda" : "tiendas"}</button>`).join("")}</div>
      <span class="label">Qué te importa más</span>
      ${saludSlider("sp-salud")}
    </div>
    ${here && !saved.some(p => Math.abs(p.lat - here.lat) < 1e-4 && Math.abs(p.lon - here.lon) < 1e-4) ? `<form class="row" data-form="save" autocomplete="off"><input class="field" name="q" placeholder="Guardar este punto como… (Casa, Trabajo)" aria-label="Nombre del lugar"><button class="btn line">Guardar</button></form>` : ""}
    ${here ? `<div class="group"><span class="label">${cands.length} súpers a ${prefs.minutes} min ${M.verb} de ${esc(here.label)} · ${selected.size} elegidos</span>
      ${cands.map(s => `<label class="stitem">${badge(s)}<span class="t"><b>${esc(s.nombre)}</b><span>${mins(s.dist)} min · ${fmtDist(s.dist)} · ${esc(s.cadena)}</span>
        <span class="${s.medida ? "ok" : "muted"}">${s.medida ? "● Precios medidos aquí" : "○ Precio típico de la cadena"}</span></span>
        <input type="checkbox" class="switch" data-store="${esc(s.id)}" ${selected.has(s.id) ? "checked" : ""} aria-label="Incluir ${esc(s.nombre)}"></label>`).join("") || `<div class="empty"><span>🏪</span><p>No hay súpers con precios en ese radio. Aumenta los minutos.</p></div>`}
      <form class="row" data-form="manual" autocomplete="off" style="margin-top:6px"><input class="field" name="q" placeholder="Agregar otra tienda medida por PROFECO" aria-label="Buscar tienda"><button class="btn line">Buscar</button></form>
      <div id="sp-manual"></div></div>
      <div class="cta-bar"><button class="btn y big" data-act="optimizar" ${selected.size ? "" : "disabled"}>Optimizar mi compra <span aria-hidden="true">→</span></button></div>` : ""}
    ${ticketLink()}`;
}
const saludTxt = () => prefs.salud === 0 ? "Solo precio" : prefs.salud === 100 ? "Solo salud" : prefs.salud < 50 ? `Más precio · ${100 - prefs.salud}/${prefs.salud}` : prefs.salud > 50 ? `Más salud · ${prefs.salud}/${100 - prefs.salud}` : "Equilibrado";
const saludSlider = id => `<label class="slider" for="${id}"><span class="sl-ends"><span>💰 Precio</span><b id="${id}-txt">${saludTxt()}</b><span>Salud 🥦</span></span>
  <input type="range" id="${id}" min="0" max="100" step="10" value="${prefs.salud}"></label>`;
function planHTML() {
  if (!plan) return `<div class="empty"><span>🧮</span><p>Elige tiendas y toca “Optimizar mi compra”.</p></div>`;
  const pct = plan.prom ? Math.round(100 * plan.ahorro / plan.prom) : 0;
  const tag = b => b.fuente === "medido" ? `<span class="src ok">● Medido aquí · ${fdate(b.fecha)}</span>` : `<span class="src">○ Típico de la cadena · ${b.n} ${b.n === 1 ? "sucursal" : "sucursales"}</span>`;
  return `<div class="card hero">
      <div class="hero-main"><span class="label">Total estimado</span><b class="big">${money(plan.total)}</b>
        <span class="pill-save ${plan.ahorro >= 0 ? "ok" : "bad"}">${plan.ahorro >= 0 ? "Ahorras" : "Pagas de más"} ${money(Math.abs(plan.ahorro))} (${Math.abs(pct)}%)</span>
        <span class="small muted">vs. precio promedio en la CDMX</span></div>
      <div class="hero-ring">${ring(plan.salud, false, true)}<span class="small muted">Salud de tu canasta${plan.estimados ? ` (${plan.estimados} ≈)` : ""}</span></div>
    </div>
    <div class="row"><button class="btn y" data-act="ir" style="flex:1">🛒 Ir de compras</button><button class="btn line" data-act="compartir"><svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M12 15V3M7 8l5-5 5 5"/><path d="M5 12v7a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-7"/></svg>Compartir</button></div>
    <div class="card tight">
      <div class="seg" role="group">${[1, 2, 3].map(k => `<button data-k="${k}" aria-pressed="${k === prefs.k}">${k} ${k === 1 ? "tienda" : "tiendas"}</button>`).join("")}</div>
      ${saludSlider("sp-salud2")}
    </div>
    ${plan.visits.map((v, n) => { const sub = v.lines.reduce((a, l) => a + l.pagas, 0), sv = v.lines.reduce((a, l) => a + l.promedio - l.pagas, 0);
      return `<section class="visit"><div class="vh">${badge(v.s)}<div class="t"><span class="label">Parada ${n + 1}</span><b>${esc(v.s.nombre)}</b><span>${mins(v.s.dist)} min · ${v.lines.length} productos · <a href="https://www.google.com/maps/dir/?api=1&destination=${v.s.lat},${v.s.lon}" target="_blank" rel="noopener">Cómo llegar</a></span></div>
        <div class="vt"><b>${money(sub)}</b><span class="${sv >= 0 ? "ok" : "bad"}">${sv >= 0 ? "−" : "+"}${money(Math.abs(sv))}</span></div></div>
        ${v.lines.map(l => { const d = l.promedio - l.pagas;
          return `<div class="pline">${tile(l.b.p)}<div class="pl-t"><b>${esc(l.it.cantidad || 1)} × ${esc(l.b.p.producto)}</b><span>${esc(l.b.p.pres)} · ${esc(l.b.p.marca === "S/M" ? "Sin marca" : l.b.p.marca)}</span>${tag(l.b)}</div>
          <div class="pl-p"><b>${money(l.pagas)}</b><span class="${d >= 0 ? "ok" : "bad"}">${d >= 0 ? "−" : "+"}${money(Math.abs(d))}</span></div>${ring(l.b.p.h, l.b.p.hEst)}</div>`; }).join("")}
      </section>`; }).join("")}
    ${plan.missing.length || plan.unmatched.length ? `<div class="msg"><b>Sin precio en estas tiendas:</b> ${esc([...plan.missing.map(r => r.ref.producto), ...plan.unmatched.map(it => it.texto)].join(", "))}. Cómpralos donde prefieras o agrega otra tienda.</div>` : ""}
    <div class="row"><button class="btn line" data-act="compartir"><svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M12 15V3M7 8l5-5 5 5"/><path d="M5 12v7a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-7"/></svg>Compartir</button><button class="btn y" data-step="ticket" style="flex:1">🧾 Ya compré: calificar ticket</button></div>
    <details class="card tight"><summary>Cómo se calcula</summary><ul class="small muted">
      <li>Precios de ${esc(D.meta.fuente)}, del ${fdate(D.meta.desde)} al ${fdate(D.meta.hasta)}. PROFECO los publica con unas semanas de retraso.</li>
      <li>“Medido aquí”: el precio más reciente que PROFECO tomó en esa sucursal. “Típico de la cadena”: la mediana de las sucursales que sí midió.</li>
      <li>El ahorro es contra el precio promedio de la CDMX de lo que pediste. En “cualquier marca”, contra el promedio de las marcas equivalentes al mismo tamaño. Entre tamaños distintos se compara por kilo, litro o pieza.</li>
      <li>Salud: parte de qué tipo de alimento es (frutas y verduras 100, avena 90, pan blanco 45, galletas dulces 25, refresco 10…). Cuando el producto exacto se identificó en Open Food Facts, se mezcla con su calificación de Octágono (sellos y aditivos): 60% tipo, 40% producto. Sin ese dato se usa solo el tipo y se marca con ≈. Papel, limpieza y cuidado personal no cuentan para la salud.</li>
      <li>El deslizador mezcla precio y salud; en “Solo salud” se elige la opción más sana y, si empatan, la más barata. La salud de la canasta pesa cada producto por la cantidad que compras.</li>
      <li>Se prueban todas las combinaciones de ${prefs.k} ${prefs.k === 1 ? "tienda" : "tiendas"} entre las que elegiste.</li></ul></details>`;
}
function ticketHTML() {
  const hist = store.get("octagono.super.tickets", []);
  const t = ticket;
  return `<div class="card">
      <div class="row" style="align-items:center;gap:12px"><span class="ptile t-pantry big">🧾</span><div><b>Califica tu compra</b><p class="small muted" style="margin:2px 0 0">Sube una foto del ticket. Comparo cada precio con el promedio de la CDMX y califico la salud de lo que compraste.</p></div></div>
      ${deps.hasKey() ? `<button class="btn y" data-act="ticket">Subir foto del ticket</button>` : `<button class="btn line" data-act="ajustes">Necesitas tu clave de la API: ir a Ajustes</button>`}
    </div>
    ${t ? `<div class="card hero">
        <div class="hero-main"><span class="label">${esc(t.tienda || "Tu compra")} · ${esc(fdate(t.fecha))}</span><b class="big">${t.score ?? "—"}<small>/100</small></b><span class="pill-save ${t.score >= 70 ? "ok" : t.score >= 50 ? "" : "bad"}">${verdict(t.score)}</span>
          <span class="small muted">Pagaste ${money(t.total)}</span></div>
        <div class="hero-ring">${ring(t.score, false, true)}</div>
      </div>
      <div class="bars card tight">
        ${bar("💰 Precio", t.sPrecio, t.ahorroPct == null ? "Sin productos comparables" : `${t.ahorroPct >= 0 ? "Ahorraste" : "Pagaste"} ${Math.abs(Math.round(100 * t.ahorroPct))}% ${t.ahorroPct >= 0 ? "menos" : "más"} que el promedio en ${t.lines.filter(l => l.cmp).length} productos`)}
        ${bar("🥦 Salud", t.salud, t.comida ? `${t.comida} alimentos${t.estimados ? `, ${t.estimados} estimados` : ""}` : "Sin alimentos reconocidos")}
      </div>
      ${t.lines.some(l => l.mejor) ? `<div class="card tight"><span class="label">La próxima vez</span>${t.lines.filter(l => l.mejor).slice(0, 4).map(l => `<p class="small" style="margin:0"><b>${esc(D.P[l.pid].producto)}</b>: pagaste ${money(l.precio)}; en ${esc(l.mejor.tienda)} cuesta ${money(l.mejor.precio)}.</p>`).join("")}</div>` : ""}
      <div class="group"><span class="label">Lo que compraste</span>${t.lines.map(l => { const p = l.pid != null ? D.P[l.pid] : null, d = l.cmp ? l.esperado - l.precio : null;
        return `<div class="pline">${tile(p)}<div class="pl-t"><b>${esc(l.cantidad)} × ${esc(p ? p.producto : l.texto)}</b><span>“${esc(l.texto)}”</span>${l.cmp ? `<span class="src">Promedio CDMX ${money(l.esperado)}</span>` : `<span class="src">${p ? "No comparable (otro tamaño o a granel)" : "No está en el catálogo"}</span>`}</div>
          <div class="pl-p"><b>${money(l.precio)}</b>${d != null ? `<span class="${d >= 0 ? "ok" : "bad"}">${d >= 0 ? "−" : "+"}${money(Math.abs(d))}</span>` : ""}</div>${p ? ring(p.h, p.hEst) : ""}</div>`; }).join("")}</div>` : ""}
    ${hist.length > 1 ? `<div class="group"><span class="label">Tus compras anteriores</span>${hist.slice(1, 8).map(h => `<div class="hrow"><span>${esc(fdate(h.fecha))} · ${esc(h.tienda || "Compra")}</span><span class="muted">${money(h.total)}</span><b style="color:${h.score != null ? hColor(h.score) : "inherit"}">${h.score ?? "—"}</b></div>`).join("")}</div>` : ""}`;
}
const bar = (label, v, sub) => `<div class="bar"><div class="row" style="justify-content:space-between"><b>${label}</b><b>${v ?? "—"}</b></div>
  <div class="track"><i style="width:${v ?? 0}%;background:${v != null ? hColor(v) : "var(--line)"}"></i></div><span class="small muted">${esc(sub)}</span></div>`;

/* =========================================================
   Share the result
   - Link: the whole plan packed (compressed) into the link itself; whoever opens it gets a checklist per store
     to tick off while shopping, and can copy it into their own list. Nothing is uploaded anywhere.
   - Text: a plain checklist for WhatsApp, Messages or Notes.
   ========================================================= */
function planData() {
  return { v: 1, d: new Date().toISOString().slice(0, 10), t: Math.round(plan.total * 100) / 100, a: Math.round(plan.ahorro * 100) / 100,
    s: plan.visits.map(v => [v.s.nombre, v.s.cadena, +(+v.s.lat).toFixed(5), +(+v.s.lon).toFixed(5),
      v.lines.map(l => [l.it.cantidad || 1, l.b.p.producto, l.b.p.marca === "S/M" ? "" : l.b.p.marca, l.b.p.pres, Math.round(l.pagas * 100) / 100, iconOf(l.b.p)])]),
    m: [...plan.missing.map(r => r.ref.producto), ...plan.unmatched.map(it => it.texto)] };
}
const b64u = bytes => { let s = ""; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000)); return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, ""); };
const unb64u = str => Uint8Array.from(atob(str.replace(/-/g, "+").replace(/_/g, "/")), c => c.charCodeAt(0));
async function packList(obj) {
  const bytes = new TextEncoder().encode(JSON.stringify(obj));
  if (typeof CompressionStream === "function") {
    const z = new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(new CompressionStream("deflate-raw"))).arrayBuffer());
    return "z" + b64u(z);
  }
  return "j" + b64u(bytes);
}
async function unpackList(str) {
  const bytes = unb64u(str.slice(1));
  const raw = str[0] === "z" ? new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream("deflate-raw"))).arrayBuffer()) : bytes;
  const o = JSON.parse(new TextDecoder().decode(raw));
  if (!o || !Array.isArray(o.s)) throw new Error("bad list");
  return o;
}
const hashStr = s => { let h = 5381; for (let i = 0; i < s.length; i++) h = (h * 33 + s.charCodeAt(i)) | 0; return (h >>> 0).toString(36); };
async function listLink() { return location.origin + location.pathname + "#lista=" + await packList(planData()); }
/** Opens a shared list (from a link) as a checklist. */
export async function openShared(packed) {
  try { const data = await unpackList(packed); shared = { id: hashStr(packed), data, mine: false }; store.set("octagono.super.abierta", shared); step = "check"; note = ""; }
  catch { note = `<div class="msg err">Esa liga de lista está incompleta o dañada. Pide que te la vuelvan a mandar.</div>`; }
  render(); scrollTo({ top: 0 });
}
function goShopping() { const data = planData(); shared = { id: "mine-" + hashStr(JSON.stringify(data.s)), data, mine: true }; store.set("octagono.super.abierta", shared); go("check"); }
const checks = () => store.get("octagono.super.check." + shared.id, []);
function checkHTML() {
  if (!shared) return `<div class="empty"><span>🛒</span><p>Sin lista abierta.</p></div>`;
  const o = shared.data, done = new Set(checks());
  const total = o.s.reduce((a, s) => a + s[4].length, 0) + o.m.length, n = done.size;
  const row = (key, icon, title, sub, price) => `<button class="ckrow${done.has(key) ? " done" : ""}" data-ck="${key}" aria-pressed="${done.has(key)}">
    <span class="ckbox" aria-hidden="true">${done.has(key) ? "✓" : ""}</span><span class="ptile">${icon}</span>
    <span class="t"><b>${esc(title)}</b>${sub ? `<span>${esc(sub)}</span>` : ""}</span>${price != null ? `<span class="pr">${money(price)}</span>` : ""}</button>`;
  return `<div class="card hero">
      <div class="hero-main"><span class="label">${shared.mine ? "Tu lista" : "Lista compartida"} · ${esc(fdate(o.d))}</span><b class="big">${n}<small>/${total}</small></b>
        <span class="small muted">Total estimado ${money(o.t)}${o.a > 0 ? ` · ahorro ${money(o.a)}` : ""}</span></div>
      <div class="hero-ring">${ring(total ? Math.round(100 * n / total) : 0, false, true).replace(/<b>\d+<\/b>/, `<b>${total ? Math.round(100 * n / total) : 0}%</b>`).replace(/--c:[^;"]+/, "--c:var(--good)")}</div>
    </div>
    <div class="track"><i style="width:${total ? 100 * n / total : 0}%;background:var(--good)"></i></div>
    ${o.s.map((s, si) => `<section class="visit"><div class="vh">${badge({ cadena: s[1] })}<div class="t"><span class="label">Parada ${si + 1}</span><b>${esc(s[0])}</b>
        <span><a href="https://www.google.com/maps/dir/?api=1&destination=${s[2]},${s[3]}" target="_blank" rel="noopener">Cómo llegar</a></span></div>
        <div class="vt"><b>${money(s[4].reduce((a, l) => a + l[4], 0))}</b><span class="muted">${s[4].filter((l, li) => done.has(si + "-" + li)).length}/${s[4].length}</span></div></div>
      ${s[4].map((l, li) => row(si + "-" + li, l[5] || "🛒", `${l[0]} × ${l[1]}`, [l[2], l[3]].filter(Boolean).join(" · "), l[4])).join("")}</section>`).join("")}
    ${o.m.length ? `<section class="visit"><div class="vh"><span class="cbadge" style="--c:#777">?</span><div class="t"><span class="label">Donde prefieras</span><b>Sin precio en esas tiendas</b></div><span></span></div>
      ${o.m.map((m, mi) => row("m-" + mi, "🛒", m, "", null)).join("")}</section>` : ""}
    <div class="row">${shared.mine ? `<button class="btn line" data-step="plan" style="flex:1">← Volver al plan</button>` : `<button class="btn y" data-act="importar" style="flex:1">Copiar a mi lista</button>`}
      ${n ? `<button class="btn line" data-act="desmarcar">Desmarcar todo</button>` : ""}</div>`;
}
function shareSheetHTML() {
  return `<div class="sheet-bg" data-act="cerrar-share"></div><div class="sheet" role="dialog" aria-modal="true" aria-label="Compartir lista">
    <div class="grab" aria-hidden="true"></div>
    <b style="font-size:18px">Compartir tu lista</b>
    <button class="share-opt" data-act="share-link"><span class="ptile t-pantry">🔗</span><span class="t"><b>Liga con casillas</b><span>Quien la abre ve tu lista por tienda y la va palomeando en el súper. No necesita instalar nada.</span></span><span class="pill-save ok">Recomendado</span></button>
    <button class="share-opt" data-act="share-text"><span class="ptile t-dairy">💬</span><span class="t"><b>Texto</b><span>Para pegar en WhatsApp o en Notas del iPhone.</span></span></button>
    <button class="btn line" data-act="cerrar-share">Cancelar</button>
  </div>`;
}
function planText() {
  const pct = plan.prom ? Math.round(100 * plan.ahorro / plan.prom) : 0, out = [];
  out.push("🛒 Mi súper (Octágono)");
  out.push(`Total estimado ${money(plan.total)}${plan.ahorro > 0 ? ` · ahorro ${money(plan.ahorro)} (${pct}%) vs. promedio CDMX` : ""}`);
  plan.visits.forEach((v, n) => {
    const sub = v.lines.reduce((a, l) => a + l.pagas, 0);
    out.push("", `📍 ${n + 1}. ${v.s.nombre} · ${money(sub)}`, `https://www.google.com/maps/dir/?api=1&destination=${v.s.lat},${v.s.lon}`);
    for (const l of v.lines) out.push(`☐ ${l.it.cantidad || 1} × ${l.b.p.producto} · ${l.b.p.marca === "S/M" ? "sin marca" : l.b.p.marca} · ${l.b.p.pres} · ${money(l.pagas)}`);
  });
  const miss = [...plan.missing.map(r => r.ref.producto), ...plan.unmatched.map(it => it.texto)];
  if (miss.length) out.push("", "Sin precio en estas tiendas:", ...miss.map(m => `☐ ${m}`));
  out.push("", `Precios PROFECO del ${fdate(D.meta.desde)} al ${fdate(D.meta.hasta)}.`);
  return out.join("\n");
}
async function shareOut(kind, btn) {
  if (!plan) return;
  const text = kind === "link" ? null : planText(), url = kind === "link" ? await listLink() : null;
  const payload = url ? { title: "Mi lista del súper", text: "🛒 Mi lista del súper (toca para abrirla con casillas)", url } : { title: "Mi súper", text };
  try { if (navigator.share) { await navigator.share(payload); shareOpen = false; return render(); } }
  catch (e) { if (e?.name === "AbortError") return; }
  try { await navigator.clipboard.writeText(url || text); flash(btn, url ? "✓ Liga copiada" : "✓ Texto copiado"); }
  catch { shareOpen = false; note = `<div class="card tight"><span class="label">Copia tu lista</span><textarea class="field" rows="6" readonly>${esc(url || text)}</textarea></div>`; render(); }
}
function flash(btn, msg) { if (!btn) return; const old = btn.innerHTML; btn.textContent = msg; setTimeout(() => { btn.innerHTML = old; }, 1800); }

/* =========================================================
   Events
   ========================================================= */
function recompute() { plan = optimize(); saveState(); render(); }
const go = s => { step = s; note = ""; editing = null; shareOpen = false; render(); scrollTo({ top: 0 }); };
function onClick(e) {
  const t = e.target, act = t.closest("[data-act]")?.dataset.act;
  const st = t.closest("[data-step]"); if (st && !st.disabled) return go(st.dataset.step);
  if (act === "leer") { const v = $("#sp-text", root).value.trim(); if (v) { note = ""; readList(v, null); } return; }
  if (act === "foto") { note = ""; return deps.pickPhoto().then(f => f && readList("", f)); }
  if (act === "ticket") return deps.pickPhoto().then(f => f && gradeTicket(f));
  if (act === "ajustes") return deps.openSettings();
  if (act === "compartir") { shareOpen = true; return renderSheet(); }
  if (act === "cerrar-share") { shareOpen = false; return render(); }
  if (act === "share-link" || act === "share-text") return shareOut(act === "share-link" ? "link" : "text", t.closest("[data-act]"));
  if (act === "ir") return goShopping();
  if (act === "reabrir") return go("check");
  const ck = t.closest("[data-ck]"); if (ck && shared) { const k = "octagono.super.check." + shared.id, c = new Set(checks()); c.has(ck.dataset.ck) ? c.delete(ck.dataset.ck) : c.add(ck.dataset.ck); store.set(k, [...c]); return render(); }
  if (act === "desmarcar" && shared) { store.set("octagono.super.check." + shared.id, []); return render(); }
  if (act === "importar" && shared) {
    const lines = [...shared.data.s.flatMap(s => s[4].map(l => ({ texto: [l[1], l[2]].filter(Boolean).join(" "), producto: l[1] + " " + l[3], marca: l[2] || null, cantidad: l[0] }))), ...shared.data.m.map(m => ({ texto: m, producto: m }))];
    addLines(lines); return go("lista");
  }
  if (act === "vaciar") { if (!confirm("¿Vaciar tu lista?")) return; items = []; plan = null; saveState(); return render(); }
  if (act === "a-tiendas") return go("tiendas");
  if (act === "locate") { note = ""; return locate(); }
  if (act === "optimizar") { plan = optimize(); note = plan ? "" : `<div class="msg err">Ninguna de esas tiendas tiene precios de tus productos.</div>`; step = "plan"; saveState(); render(); return scrollTo({ top: 0 }); }
  const qi = t.closest("[data-qi]"); if (qi) { const it = items[+qi.dataset.qi]; it.cantidad = Math.max(1, (it.cantidad || 1) + +qi.dataset.d); plan = null; saveState(); return render(); }
  const ed = t.closest("[data-edit]"); if (ed) { editing = +ed.dataset.edit; return renderSheet(); }
  if (act === "cerrar" || act === "listo") { if (editing != null && items[editing]) { if (act === "listo" || items[editing].pid != null) items[editing].revisar = items[editing].pid == null; delete items[editing]._q; } editing = null; plan = null; saveState(); return render(); }
  if (act === "quitar") { items.splice(editing, 1); editing = null; plan = null; saveState(); return render(); }
  const br = t.closest("[data-brand]"); if (br) { const it = items[editing]; if (br.dataset.brand === "any") it.generico = true; else { it.generico = false; it.pid = +br.dataset.brand; } it.revisar = false; saveState(); return renderSheet(); }
  const pk = t.closest("[data-pick]"); if (pk) { const it = items[editing]; it.pid = +pk.dataset.pick; it.generico = true; it.revisar = false; delete it._q; saveState(); renderSheet(); $(".sheet", root)?.scrollTo({ top: 0, behavior: "smooth" }); return; }
  const sv = t.closest("[data-saved]"); if (sv) { const p = savedPlaces()[+sv.dataset.saved]; if (p) { note = ""; findStores(p.lat, p.lon, p.nombre); } return; }
  const md = t.closest("[data-mode]"); if (md) { prefs.mode = md.dataset.mode; const M = MODES[prefs.mode]; prefs.minutes = clamp(prefs.minutes, M.min, M.max); saveState(); return here ? findStores(here.lat, here.lon, here.label) : render(); }
  const kb = t.closest("[data-k]"); if (kb) { prefs.k = +kb.dataset.k; saveState(); return plan ? recompute() : render(); }
  const add = t.closest("[data-addstore]"); if (add) { const i = +add.dataset.addstore, tt = D.tiendas[i];
    const s = { id: "q" + i, qi: i, nombre: tt[0], cadena: D.cadenas[tt[1]], dir: tt[2], lat: tt[4], lon: tt[5], medida: true, dist: here ? distance(here.lat, here.lon, tt[4], tt[5]) : 0 };
    if (!cands.some(c => c.id === s.id)) cands.push(s); selected.add(s.id); plan = null; return render(); }
}
let qTimer = null;
function onInput(e) {
  const id = e.target.id;
  if (id === "sp-min") { prefs.minutes = +e.target.value; $("#sp-min-txt", root).textContent = `${prefs.minutes} min`; $("#sp-r-txt", root).textContent = `(≈ ${fmtDist(radius())})`; }
  if (id === "sp-salud" || id === "sp-salud2") { prefs.salud = +e.target.value; const el = $("#" + id + "-txt", root); if (el) el.textContent = saludTxt(); }
  if (id === "sp-q") { clearTimeout(qTimer); const v = e.target.value; qTimer = setTimeout(() => { if (editing != null) { items[editing]._q = v; $("#sp-res", root).innerHTML = resultsHTML(v); } }, 180); }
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
  if (f.dataset.form === "geo" && q.length >= 3) { note = ""; return geocode(q); }
  if (f.dataset.form === "save" && q && here) { store.set(PLACES_KEY, [...savedPlaces().filter(p => p.nombre !== q), { nombre: q, lat: here.lat, lon: here.lon }].slice(-8)); return render(); }
  if (f.dataset.form === "manual") {
    const qn = norm(q).split(" ").filter(Boolean);
    const res = D.tiendas.map((t, i) => [t, i]).filter(([t]) => qn.every(w => norm(t[0] + " " + D.cadenas[t[1]] + " " + t[3]).includes(w))).slice(0, 10);
    $("#sp-manual", root).innerHTML = res.map(([t, i]) => `<button class="opt" data-addstore="${i}">${badge({ cadena: D.cadenas[t[1]] })}<span class="t"><b>${esc(t[0])}</b><span>${esc(D.cadenas[t[1]])} · ${esc(t[3])}</span></span><span class="pr">Agregar</span></button>`).join("") || `<p class="small muted">No encontré tiendas medidas con ese nombre.</p>`;
  }
}
document.addEventListener("keydown", e => { if (e.key === "Escape" && (editing != null || shareOpen)) { editing = null; shareOpen = false; render(); } });

// test hooks
export const _sp = { ready: () => !!D, findStores: (lat, lon, l) => findStores(lat, lon, l), addLines: l => addLines(l), items: () => items, plan: () => plan,
  optimize: () => (plan = optimize()), planText: () => plan && planText(), listLink: () => listLink(), goShopping: () => goShopping(), setSalud: v => { prefs.salud = v; plan = optimize(); render(); return plan; }, product: i => D.P[i] };
