// Despensa tab: what's at home (with expiry dates) and the shopping list. Everything stays on the phone
// (IndexedDB). Loaded on demand; app.js passes the helpers it needs from the scanner.

const $ = (s, r = document) => r.querySelector(s);
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const PLACES = ["Alacena", "Refri", "Congelador"];
const DAY = 864e5;

/* ---------- storage ---------- */
let dbp = null;
const db = () => dbp ??= new Promise((res, rej) => {
  const r = indexedDB.open("octagono-despensa", 1);
  r.onupgradeneeded = () => { r.result.createObjectStore("items", { keyPath: "id" }); r.result.createObjectStore("lista", { keyPath: "id" }); };
  r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
});
async function tx(store, mode, fn) {
  const d = await db();
  return new Promise((res, rej) => { const t = d.transaction(store, mode), s = t.objectStore(store), out = fn(s); t.oncomplete = () => res(out?.result ?? out); t.onerror = () => rej(t.error); });
}
const all = store => tx(store, "readonly", s => s.getAll());
const put = (store, v) => tx(store, "readwrite", s => s.put(v));
const del = (store, id) => tx(store, "readwrite", s => s.delete(id));

/* ---------- dates ---------- */
const today = () => { const d = new Date(); d.setHours(0, 0, 0, 0); return d; };
const daysLeft = iso => iso ? Math.round((new Date(iso + "T00:00:00") - today()) / DAY) : null;
const isoIn = n => { const d = today(); d.setDate(d.getDate() + n); return d.toISOString().slice(0, 10); };
function expiryText(n) {
  if (n == null) return { t: "Sin fecha", c: "var(--muted)" };
  if (n < 0) return { t: `Caducó hace ${-n} ${-n === 1 ? "día" : "días"}`, c: "var(--bad)" };
  if (n === 0) return { t: "Caduca hoy", c: "var(--bad)" };
  if (n <= 3) return { t: `Caduca en ${n} ${n === 1 ? "día" : "días"}`, c: "var(--bad)" };
  if (n <= 7) return { t: `Caduca en ${n} días`, c: "var(--warn)" };
  return { t: `Caduca el ${new Date(isoIn(n) + "T12:00:00").toLocaleDateString("es-MX", { day: "numeric", month: "short" })}`, c: "var(--muted)" };
}

/** Badge on the app icon with how many items expire within 3 days (where the phone supports it). */
export async function updateBadge() {
  try {
    const n = (await all("items")).filter(i => { const d = daysLeft(i.caduca); return d != null && d <= 3; }).length;
    if ("setAppBadge" in navigator) n ? navigator.setAppBadge(n) : navigator.clearAppBadge();
    return n;
  } catch { return 0; }
}

/** Called after any scan: crosses the product off the shopping list if it's there. Returns the item name or null. */
export async function onProductScanned(p) {
  if (!p?.codigo_barras) return null;
  const hit = (await all("lista")).find(l => !l.comprado && l.codigo === p.codigo_barras);
  if (!hit) return null;
  hit.comprado = true; await put("lista", hit); return hit.nombre;
}

/* ---------- "add to pantry" panel shown under a product result ---------- */
export function addPanel(host, p, deps) {
  let qty = 1, place = /congel/i.test(p.nombre || "") ? "Congelador" : "Alacena", date = null;
  host.innerHTML = `<div class="cap">
    <b>Guardar en mi despensa</b>
    <div class="row" style="align-items:center"><span class="small" style="flex:1">Cantidad</span>
      <div class="step"><button data-q="-1" aria-label="Menos">−</button><b id="dp-qty">1</b><button data-q="1" aria-label="Más">+</button></div></div>
    <div><span class="label">Dónde</span><div class="chips" id="dp-place">${PLACES.map(x => `<button data-p="${x}" aria-pressed="${x === place}">${x}</button>`).join("")}</div></div>
    <div><span class="label">Caduca</span><div class="chips" id="dp-exp">
      ${[["Sin fecha", null], ["3 días", 3], ["1 semana", 7], ["2 semanas", 14], ["1 mes", 30], ["6 meses", 182]].map(([t, n]) => `<button data-d="${n ?? ""}" aria-pressed="${n == null}">${t}</button>`).join("")}</div>
      <div class="row" style="margin-top:8px"><input class="field" type="date" id="dp-date" aria-label="Fecha de caducidad">${deps.readExpiry ? `<button class="btn line" id="dp-photo">Leer de foto</button>` : ""}</div>
      <p class="small muted" id="dp-st" style="margin:4px 0 0"></p></div>
    <div class="row"><button class="btn y" id="dp-save" style="flex:1">Guardar</button><button class="btn line" id="dp-cancel">Cancelar</button></div></div>`;
  const setDate = iso => { date = iso; $("#dp-date", host).value = iso || ""; $("#dp-exp", host).querySelectorAll("button").forEach(b => b.setAttribute("aria-pressed", b.dataset.d === "" ? !iso : !!iso && isoIn(+b.dataset.d) === iso)); };
  host.querySelector(".step").onclick = e => { const b = e.target.closest("[data-q]"); if (!b) return; qty = Math.max(1, qty + +b.dataset.q); $("#dp-qty", host).textContent = qty; };
  $("#dp-place", host).onclick = e => { const b = e.target.closest("[data-p]"); if (!b) return; place = b.dataset.p; $("#dp-place", host).querySelectorAll("button").forEach(x => x.setAttribute("aria-pressed", x === b)); };
  $("#dp-exp", host).onclick = e => { const b = e.target.closest("[data-d]"); if (b) setDate(b.dataset.d === "" ? null : isoIn(+b.dataset.d)); };
  $("#dp-date", host).onchange = e => setDate(e.target.value || null);
  $("#dp-photo", host)?.addEventListener("click", async () => {
    const st = $("#dp-st", host); st.textContent = "Toma una foto de la fecha de caducidad…";
    try { const iso = await deps.readExpiry(); if (iso) { setDate(iso); st.textContent = "Fecha leída de la foto. Revísala."; } else st.textContent = "No encontré una fecha en la foto. Elígela a mano."; }
    catch (e) { st.textContent = e?.message || "No se pudo leer la foto."; }
  });
  $("#dp-cancel", host).onclick = () => { host.innerHTML = ""; };
  $("#dp-save", host).onclick = async () => {
    const items = await all("items");
    const same = items.find(i => p.codigo_barras && i.codigo === p.codigo_barras && i.lugar === place && i.caduca === date);
    if (same) { same.qty += qty; await put("items", same); }
    else await put("items", { id: crypto.randomUUID(), nombre: p.nombre || "Producto", marca: p.marca || null, codigo: p.codigo_barras || null,
      qty, lugar: place, caduca: date, score: deps.score(p), added: Date.now() });
    host.innerHTML = `<div class="msg">Guardado en tu despensa (${esc(place)}).</div>`;
    updateBadge();
  };
}

/* ---------- the Despensa tab ---------- */
let root = null, deps = null, view = "casa", filter = "";
export async function initDespensa(el, d) {
  root = el; deps = d;
  root.innerHTML = `<h2 class="h2">Mi despensa</h2>
    <div class="stats" id="dp-stats"></div>
    <div class="chips" id="dp-view" role="tablist">
      <button data-v="casa" aria-pressed="true">En casa</button><button data-v="lista" aria-pressed="false">Lista del súper</button></div>
    <div id="dp-body"></div>`;
  $("#dp-view", root).onclick = e => { const b = e.target.closest("[data-v]"); if (!b) return; view = b.dataset.v; render(); };
  root.addEventListener("click", onClick);
  root.addEventListener("submit", onSubmit);
  await render();
}
export const refresh = () => root && render();

async function render() {
  const [items, lista] = await Promise.all([all("items"), all("lista")]);
  items.sort((a, b) => (daysLeft(a.caduca) ?? 9999) - (daysLeft(b.caduca) ?? 9999) || a.nombre.localeCompare(b.nombre, "es"));
  const soon = items.filter(i => { const n = daysLeft(i.caduca); return n != null && n <= 3; }).length;
  const scored = items.filter(i => i.score != null);
  const avg = scored.length ? Math.round(scored.reduce((a, i) => a + i.score, 0) / scored.length) : null;
  const pending = lista.filter(l => !l.comprado).length;
  $("#dp-stats", root).innerHTML = `<div><b>${items.length}</b><span>productos en casa</span></div>
    <div><b style="${soon ? "color:var(--bad)" : ""}">${soon}</b><span>caducan en 3 días</span></div>
    <div><b>${avg ?? "—"}</b><span>calificación promedio</span></div>`;
  $("#dp-view", root).querySelectorAll("button").forEach(b => { b.setAttribute("aria-pressed", b.dataset.v === view); if (b.dataset.v === "lista") b.textContent = `Lista del súper${pending ? ` (${pending})` : ""}`; });
  $("#dp-body", root).innerHTML = view === "casa" ? casaHTML(items) : listaHTML(lista);
  updateBadge();
}
function casaHTML(items) {
  const shown = filter ? items.filter(i => i.lugar === filter) : items;
  return `<div class="chips" id="dp-filter">${["", ...PLACES].map(p => `<button data-f="${p}" aria-pressed="${p === filter}">${p || "Todo"}</button>`).join("")}</div>
    <form class="row" data-form="casa"><input class="field" name="n" placeholder="Agregar algo sin código (ej. jitomate)" aria-label="Agregar a la despensa"><button class="btn line">Agregar</button></form>
    <p class="small muted" style="margin:0">Para agregar un producto empacado, escanéalo y toca “Guardar en mi despensa”.</p>
    ${shown.length ? `<div>${shown.map(i => { const e = expiryText(daysLeft(i.caduca));
      return `<div class="pitem" data-id="${esc(i.id)}">
        <div class="pi-main" ${i.codigo ? `data-open="${esc(i.codigo)}" role="button" tabindex="0"` : ""}><b>${esc(i.nombre)}</b>
          <span class="small"><span style="color:${e.c};font-weight:600">${e.t}</span> · ${esc(i.lugar)}${i.score != null ? ` · ${i.score}/100` : ""}</span></div>
        <div class="step"><button data-act="minus" aria-label="Quitar uno">−</button><b>${i.qty}</b><button data-act="plus" aria-label="Agregar uno">+</button></div>
      </div>`; }).join("")}</div>`
    : `<p class="muted small">${filter ? `Nada en ${esc(filter)}.` : "Tu despensa está vacía."}</p>`}`;
}
function listaHTML(lista) {
  lista.sort((a, b) => a.comprado - b.comprado || b.added - a.added);
  const bought = lista.filter(l => l.comprado).length;
  return `<form class="row" data-form="lista"><input class="field" name="n" placeholder="Agregar a la lista" aria-label="Agregar a la lista del súper"><button class="btn line">Agregar</button></form>
    <p class="small muted" style="margin:0">Lo que se acaba en tu despensa se agrega solo. En el súper, al escanear algo de la lista se tacha.</p>
    ${lista.length ? `<div>${lista.map(l => `<label class="litem${l.comprado ? " done" : ""}"><input type="checkbox" data-check="${esc(l.id)}" ${l.comprado ? "checked" : ""}>
      <span><b>${esc(l.nombre)}</b>${l.alt ? `<span class="small">Mejor opción: ${esc(l.alt.nombre)} (${l.alt.score}/100)</span>` : ""}</span></label>`).join("")}</div>
      ${bought ? `<button class="btn line" data-act="clear" style="width:100%">Borrar comprados (${bought})</button>` : ""}`
    : `<p class="muted small">Tu lista está vacía.</p>`}`;
}

async function onSubmit(e) {
  const f = e.target.closest("[data-form]"); if (!f) return;
  e.preventDefault();
  const n = f.n.value.trim(); if (!n) return;
  if (f.dataset.form === "casa") await put("items", { id: crypto.randomUUID(), nombre: n, codigo: null, qty: 1, lugar: filter || "Alacena", caduca: null, score: null, added: Date.now() });
  else await put("lista", { id: crypto.randomUUID(), nombre: n, codigo: null, comprado: false, added: Date.now() });
  render();
}
async function onClick(e) {
  const t = e.target;
  const f = t.closest("[data-f]"); if (f) { filter = f.dataset.f; return render(); }
  const open = t.closest("[data-open]"); if (open && !t.closest(".step")) return deps.openCode(open.dataset.open);
  const chk = t.closest("[data-check]");
  if (chk) { const l = (await all("lista")).find(x => x.id === chk.dataset.check); if (l) { l.comprado = chk.checked; await put("lista", l); render(); } return; }
  const act = t.closest("[data-act]"); if (!act) return;
  if (act.dataset.act === "clear") { for (const l of (await all("lista")).filter(x => x.comprado)) await del("lista", l.id); return render(); }
  const row = t.closest("[data-id]"); if (!row) return;
  const item = (await all("items")).find(i => i.id === row.dataset.id); if (!item) return;
  if (act.dataset.act === "plus") { item.qty++; await put("items", item); }
  else if (item.qty > 1) { item.qty--; await put("items", item); }
  else { await del("items", item.id); await toList(item); }
  render();
}
/** A finished item goes to the shopping list, with a healthier alternative when one exists. */
async function toList(item) {
  const lista = await all("lista");
  if (lista.some(l => !l.comprado && (l.codigo ? l.codigo === item.codigo : l.nombre === item.nombre))) return;
  const alt = item.codigo && item.score != null ? await deps.betterThan(item).catch(() => null) : null;
  await put("lista", { id: crypto.randomUUID(), nombre: item.nombre, codigo: item.codigo, comprado: false, added: Date.now(), alt });
}
