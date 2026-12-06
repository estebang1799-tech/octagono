// End-to-end smoke test. Serve the app first: python3 -m http.server 8765 (from the repo root).
// Usage: node tools/e2e_test.cjs [outdir-for-screenshots]
const { chromium, devices } = require("playwright");
const path = require("path");
const out = process.argv[2] || ".";
const URL = process.env.APP_URL || "http://127.0.0.1:8765/";
const ok = (c, m) => { console.log((c ? "PASS " : "FAIL ") + m); if (!c) process.exitCode = 1; };

(async () => {
  const proxy = process.env.HTTPS_PROXY ? { server: process.env.HTTPS_PROXY, bypass: "127.0.0.1,localhost" } : undefined;
  const b = await chromium.launch({ proxy, args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"] });
  const ctx = await b.newContext({ ...devices["iPhone 13"], permissions: ["camera"], deviceScaleFactor: 2 });
  const p = await ctx.newPage();
  const errors = [];
  p.on("pageerror", e => errors.push(e.message));
  // the fake-key checks below cause expected 401 responses; anything else is a real error
  p.on("console", m => { if (m.type() === "error" && !/status of 401/.test(m.text())) errors.push(m.text()); });

  await p.goto(URL);
  await p.waitForFunction(() => /productos/.test(document.querySelector("#dbinfo").textContent), null, { timeout: 10000 });
  ok(await p.isVisible("text=Ejemplo. Escanea un producto"), "example result shown on first run");
  ok((await p.$$(".ingr li")).length >= 8, "ingredient breakdown lists each ingredient");
  ok(await p.isVisible(".ingr li.ojo >> text=Azúcar de mesa"), "breakdown explains sugar and flags it");
  await p.screenshot({ path: path.join(out, "1-inicio.png"), fullPage: false });

  // 1. code from the bundled database
  const bundled = await p.evaluate(async () => (await (await fetch("db/index.json")).json()).rows.find(r => r[3] != null && r[4] >= 2)[0]);
  await p.fill("#code-in", bundled); await p.click("#code-form button[type=submit]");
  await p.waitForSelector(".res-head h2");
  await p.waitForSelector(`.res-head .code:has-text("${bundled}")`, { timeout: 10000 }).catch(() => {});
  ok(await p.isVisible("text=Datos de Open Food Facts."), `bundled product ${bundled} opens`);
  ok((await p.$$(".seal")).length >= 2, "warning seals rendered");
  await p.screenshot({ path: path.join(out, "2-resultado.png"), fullPage: true });

  // 2. history persisted in IndexedDB
  const openHist = async () => { await p.click("#tab-mas"); await p.click('[data-go="hist"]'); };
  await openHist();
  ok((await p.$$(".hitem")).length === 1, "viewed product saved to history");
  await p.reload(); await openHist();
  ok((await p.$$(".hitem")).length === 1, "history survives reload");

  // 3. live Open Food Facts lookup for a code not in the bundle
  const live = "3017620422003"; // Nutella (France), not in the Mexico bundle
  await p.click("#tab-scan");
  await p.evaluate(c => window.__octagono.handleCode(c), live);
  await p.waitForSelector(".res-head h2", { timeout: 15000 }).catch(() => {});
  const liveName = await p.$eval(".res-head h2", e => e.textContent).catch(() => "");
  ok(/nutella/i.test(liveName), `live lookup works (${liveName || "no result"})`);

  // 4. unknown code -> label capture panel (no API key)
  await p.evaluate(() => { window.__octagono.handleCode("0000000000017"); });
  await p.waitForSelector(".cap", { timeout: 15000 });
  ok(await p.isVisible("text=agrega tu clave de la API"), "unknown product asks for label photos / API key");
  await p.click(".cap .cancel");

  // 5. compare via search
  await p.click("#tab-mas"); await p.click('[data-go="cmp"]');
  const firstWord = await p.evaluate(async () => (await (await fetch("db/index.json")).json()).rows.find(r => r[3] != null)[1].split(" ")[0]);
  await p.fill('[data-q="0"]', firstWord); await p.click('[data-hits="0"] button[data-code]');
  await p.waitForSelector('.cmp-col [data-clear="0"]', { timeout: 15000 }).catch(() => {});
  const secondWord = await p.evaluate(async () => { const rows = (await (await fetch("db/index.json")).json()).rows.filter(r => r[3] != null); return rows[rows.length - 1][1].split(" ")[0]; });
  await p.fill('[data-q="1"]', secondWord); await p.click('[data-hits="1"] button[data-code]');
  await p.waitForSelector("#cmp-table tr:nth-child(5)", { timeout: 15000 }).catch(() => {});
  ok((await p.$$("#cmp-table tr")).length > 5, "compare table shows two products");
  await p.screenshot({ path: path.join(out, "3-comparar.png"), fullPage: true });

  // 5b. COFEPRIS: a product named in an alert shows the warning; the Alerts tab lists everything
  const pedia = await p.evaluate(async () => (await (await fetch("db/index.json")).json()).rows.find(r => /pediasure/i.test(r[1]))?.[0]);
  await p.click("#tab-scan");
  await p.evaluate(c => { window.__octagono.handleCode(c); }, pedia);
  await p.waitForSelector(".res .warn", { timeout: 10000 }).catch(() => {});
  ok(await p.isVisible("text=PediaSure chocolate alterado"), `COFEPRIS warning on ${pedia}`);
  await p.screenshot({ path: path.join(out, "6-alerta-producto.png"), fullPage: true });
  await p.click("#tab-mas"); await p.click('[data-go="alert"]');
  ok((await p.$$(".aitem")).length >= 40, "alerts tab lists COFEPRIS alerts");
  ok(await p.isVisible("#alert-mine .warn"), "alerts tab flags products in history");
  await p.click('#alert-cats [data-cat="bebidas"]');
  ok((await p.$$(".aitem")).length === 3, "category filter works");
  await p.screenshot({ path: path.join(out, "7-alertas.png"), fullPage: false });

  // 5c. AI label reading path with a fake key: SDK loads, request reaches the API, 401 is reported clearly
  await p.click("#open-settings");
  await p.fill("#key-in", "sk-ant-api03-fake-key-for-testing"); await p.click("#key-save");
  await p.click("#key-test");
  await p.waitForFunction(() => !/Probando/.test(document.querySelector("#key-test-state").textContent), null, { timeout: 30000 }).catch(() => {});
  const keyMsg = await p.textContent("#key-test-state");
  ok(/no es válida/.test(keyMsg), `key test reaches the API (${keyMsg.trim()})`);
  await p.click("#tab-scan");
  await p.evaluate(() => { window.__octagono.handleCode("0000000000024"); });
  await p.waitForSelector(".cap .slots", { timeout: 15000 });
  const [chooser] = await Promise.all([p.waitForEvent("filechooser"), p.click('.cap [data-pick="0"]')]);
  await chooser.setFiles(path.join(__dirname, "..", "icons", "icon-512.png"));
  await p.click(".cap .go");
  await p.waitForFunction(() => { const s = document.querySelector(".cap .st"); return s && !/Leyendo/.test(s.textContent) && s.textContent; }, null, { timeout: 45000 }).catch(() => {});
  const capMsg = (await p.textContent(".cap .st").catch(() => "")) || "";
  ok(/no es válida/.test(capMsg), `label reading reaches the API (${capMsg.trim()})`);
  await p.click(".cap .cancel");
  await p.evaluate(() => localStorage.removeItem("octagono.apikey"));

  // 5d. An unknown barcode stays in history as pending even though the photos were cancelled
  await openHist();
  ok(await p.isVisible('.hitem >> text=PENDIENTE'), "unknown barcode saved as pending");
  ok(!(await p.$("#tab-desp")) && !(await p.$("#view-desp")), "Despensa tab is gone");

  // 5e. Super: list without an API key (one line per product), stores, optimizer
  await p.route(/overpass/, r => r.fulfill({ contentType: "application/json", body: JSON.stringify({ elements: [
    { type: "node", id: 9, lat: 19.4335, lon: -99.1945, tags: { shop: "supermarket", name: "Bodega Aurrera Prueba", brand: "Bodega Aurrera" } },
    { type: "node", id: 10, lat: 19.4338, lon: -99.1941, tags: { shop: "supermarket", name: "Tienda sin cadena" } } ] }) }));
  await p.click("#tab-super");
  await p.waitForSelector("#sp-text", { timeout: 15000 });
  await p.fill("#sp-text", "2 leche\nhuevo\nfrijol\narroz\nPapel higiénico");
  await p.click('[data-act="leer"]');
  await p.waitForFunction(() => document.querySelectorAll(".pcard").length === 5, null, { timeout: 5000 }).catch(() => {});
  ok((await p.$$(".pcard")).length === 5, "list lines matched to the PROFECO catalog");
  ok(await p.isVisible('.pcard:has-text("Leche") .step b:text-is("2")'), "quantity read from the line");
  await p.click('.pc-main:has-text("Leche")');
  ok(await p.isVisible('.sheet [data-brand="any"]'), "clarification sheet offers any brand or a specific one");
  await p.fill("#sp-q", "yogurt natural");
  await p.waitForSelector('#sp-res .opt:has-text("Yoghurt")', { timeout: 3000 }).catch(() => {});
  ok(await p.isVisible('#sp-res .opt:has-text("Yoghurt")'), "catalog search finds yogurt (spelled Yoghurt by PROFECO)");
  await p.click('.sheet [data-act="listo"]');
  ok(!(await p.$(".sheet")), "sheet closes");
  const m = await p.evaluate(async () => { const s = await window.__octagono.sup(); const n0 = s.items().length;
    s.addLines([{ texto: "pasta", producto: "pasta" }, { texto: "yogurt", producto: "yogurt" }, { texto: "pan blanco bimbo", producto: "pan blanco bimbo" }]);
    const it = s.items().slice(n0); const r = it.map(i => s.product(i.pid)); return { pasta: r[0]?.producto, yog: r[1]?.producto, pan: r[2]?.producto, panH: r[2]?.h };
  });
  ok(m.pasta === "Pasta para Sopa", `"pasta" is pasta, not soap (${m.pasta})`);
  ok(/yoghurt/i.test(m.yog || ""), `"yogurt" found (${m.yog})`);
  ok(/pan de caja/i.test(m.pan || "") && m.panH <= 60, `white bread is not rated healthy (${m.pan} ${m.panH})`);
  await p.screenshot({ path: path.join(out, "8-super-lista.png"), fullPage: true });
  await p.click('[data-act="a-tiendas"]');
  // a spot with measured branches nearby (the Wal-mart closest to Polanco in the data)
  const spot = await p.evaluate(async () => { const d = await (await fetch("db/super.json")).json(); const i = d.cadenas.indexOf("Wal-mart");
    const t = d.tiendas.filter(t => t[1] === i).sort((a, b) => Math.hypot(a[4] - 19.433, a[5] + 99.19) - Math.hypot(b[4] - 19.433, b[5] + 99.19))[0]; return [t[4], t[5]]; });
  await p.evaluate(([la, lo]) => window.__octagono.sup().then(s => s.findStores(la, lo, "Prueba")), spot);
  await p.waitForSelector(".stitem", { timeout: 10000 }).catch(() => {});
  const nst = (await p.$$(".stitem")).length;
  ok(nst >= 1, `stores within reach listed (${nst})`);
  ok(await p.isVisible('.stitem >> text=Precios medidos aquí'), "measured branch is labeled");
  await p.click('[data-act="optimizar"]');
  await p.waitForSelector(".visit", { timeout: 10000 }).catch(() => {});
  ok((await p.$$(".visit")).length >= 1 && (await p.$$(".pline")).length >= 3, "optimizer splits the list by store");
  ok(await p.isVisible("text=vs. precio promedio en la CDMX"), "savings against the CDMX average shown");
  const hs = await p.evaluate(async () => { const s = await window.__octagono.sup(); const a = s.setSalud(0).salud, b = s.setSalud(100).salud; s.setSalud(30); return [a, b]; });
  ok(hs[1] >= hs[0], `more weight on health never lowers basket health (${hs[0]} -> ${hs[1]})`);
  ok((await p.$$(".pline .src")).length === (await p.$$(".pline")).length, "every price says where it comes from");
  await p.evaluate(() => { window.__shared = null; navigator.share = d => { window.__shared = d; return Promise.resolve(); }; });
  await p.click('[data-act="compartir"] >> nth=0');
  const shared = await p.evaluate(() => window.__shared?.text || "");
  ok(/📍 1\. /.test(shared) && /☐ \d+ × /.test(shared) && /google\.com\/maps/.test(shared), "result shared as a checklist per store");
  await p.screenshot({ path: path.join(out, "9-super-resultado.png"), fullPage: true });
  await p.unroute(/overpass/);
  // ticket: the receipt photo is read by the API (answered here with a fixture) and graded
  await p.evaluate(() => localStorage.setItem("octagono.apikey", "sk-ant-test"));
  const ticketJSON = { tienda: "Walmart", fecha: "2026-11-20", total: 120, items: [
    { texto: "LECHE ALPURA 1L", producto: "Leche ultrapasteurizada", marca: "Alpura", tamano: "1 l", cantidad: 2, precio: 58 },
    { texto: "HUEVO BCO 12", producto: "Huevo", marca: null, tamano: "12 piezas", cantidad: 1, precio: 34 },
    { texto: "COCA COLA 600", producto: "Refresco", marca: "Coca Cola", tamano: "600 ml", cantidad: 1, precio: 18 } ] };
  await p.route(/api\.anthropic\.com/, r => r.fulfill({ status: 200, headers: { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "content-type": "application/json" },
    body: JSON.stringify({ id: "msg_1", type: "message", role: "assistant", model: "claude-haiku-5-5", content: [{ type: "text", text: JSON.stringify(ticketJSON) }],
      stop_reason: "end_turn", stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } }) }));
  await p.click('.sp-body [data-step="ticket"]');
  const [tch] = await Promise.all([p.waitForEvent("filechooser"), p.click('[data-act="ticket"]')]);
  await tch.setFiles(path.join(__dirname, "..", "icons", "icon-512.png"));
  await p.waitForSelector(".bars", { timeout: 20000 }).catch(() => {});
  ok(await p.isVisible(".hero >> text=/100"), "receipt graded out of 100");
  ok((await p.$$(".sp-body .pline")).length === 3, "each receipt line compared");
  await p.screenshot({ path: path.join(out, "10-super-ticket.png"), fullPage: true });
  await p.unroute(/api\.anthropic\.com/);
  await p.evaluate(() => localStorage.removeItem("octagono.apikey"));

  ok(!(await p.$("#tab-seg")) && !(await p.$("#view-seg")), "Seguridad tab is gone");

  // 5f. Lugares: OpenStreetMap + DENUE (both answered with fixtures in their real formats), merge, filters, list
  await p.route(/overpass/, r => r.fulfill({ contentType: "application/json", body: JSON.stringify({ elements: [
    { type: "node", id: 1, lat: 19.4330, lon: -99.1940, tags: { amenity: "cafe", name: "Café Prueba", cuisine: "coffee_shop", opening_hours: "24/7", website: "https://cafe.example", outdoor_seating: "yes", internet_access: "wlan", "contact:instagram": "cafeprueba" } },
    { type: "node", id: 2, lat: 19.4340, lon: -99.1950, tags: { amenity: "restaurant", name: "Taquería La Prueba", cuisine: "mexican;tacos", opening_hours: "Mo off" } },
    { type: "way", id: 3, center: { lat: 19.4315, lon: -99.1960 }, tags: { amenity: "restaurant", name: "Sushi Demo", cuisine: "sushi" } },
    { type: "node", id: 4, lat: 19.4370, lon: -99.1945, tags: { amenity: "bar", name: "Bar Lejano" } },
  ] }) }));
  await p.route(/inegi\.org\.mx\/app\/api\/denue/, r => r.fulfill({ contentType: "text/plain", body: JSON.stringify([
    { Id: "100", Nombre: "TAQUERIA LA PRUEBA", Clase_actividad: "Restaurantes con servicio de preparación de tacos y tortas", Estrato: "6 a 10 personas",
      Tipo_vialidad: "CALLE", Calle: "HOMERO", Num_Exterior: "100", Colonia: "POLANCO V SECCION", Telefono: "5555555555", Latitud: "19.43405", Longitud: "-99.19502" },
    { Id: "101", Nombre: "FONDA DOÑA DEMO", Clase_actividad: "Restaurantes con servicio de preparación de alimentos a la carta o de comida corrida",
      Calle: "MASARYK", Num_Exterior: "20", Colonia: "POLANCO", Latitud: "19.4320", Longitud: "-99.1930" },
    { Id: "102", Nombre: "FERRETERIA NO", Clase_actividad: "Comercio al por menor en ferreterías", Latitud: "19.4325", Longitud: "-99.1946" },
  ]) }));
  await p.evaluate(() => localStorage.setItem("octagono.denue", "11111111-2222-3333-4444-555555555555"));
  await p.click("#tab-lug");
  await p.waitForFunction(() => window.__octagono.lug(), null, { timeout: 10000 });
  await p.evaluate(() => window.__octagono.lug().load(19.4326, -99.1945, "Polanco"));
  await p.waitForSelector(".lgitem", { timeout: 10000 }).catch(() => {});
  ok((await p.$$(".lgitem")).length === 5, "OSM and DENUE merged, non-food business dropped");
  await p.fill('[data-form="save"] input', "Casa"); await p.click('[data-form="save"] button');
  ok(await p.isVisible('[data-saved] >> text=Casa'), "a searched place can be saved for later");
  await p.$eval("#lg-min", el => { el.value = "5"; el.dispatchEvent(new Event("input", { bubbles: true })); el.dispatchEvent(new Event("change", { bubbles: true })); });
  ok((await p.$$(".lgitem")).length === 4 && await p.isVisible("text=a 5 min caminando"), "5 min walking leaves out the place 490 m away");
  await p.click('#lg-mode [data-mode="auto"]');
  await p.waitForSelector(".lgitem", { timeout: 10000 }).catch(() => {});
  ok((await p.$$(".lgitem")).length === 5 && await p.isVisible("text=en coche"), "car mode searches a wider area");
  await p.click('#lg-mode [data-mode="pie"]');
  // map view: markers with popups that open the detail, and "search this area" after panning
  await p.click('#lg-disp [data-disp="mapa"]');
  await p.waitForFunction(() => window.__octagono.lug().map()?.getContainer().querySelector(".leaflet-pane"), null, { timeout: 15000 }).catch(() => {});
  ok(await p.isVisible("#lg-map") && await p.isVisible(".map-legend"), "map view with legend");
  await p.screenshot({ path: path.join(out, "12-lugares-mapa.png") });
  await p.evaluate(() => { const m = window.__octagono.lug().map(); m.eachLayer(l => { if (l.getPopup?.() && /Café Prueba/.test(l.getPopup().getContent())) l.openPopup(); }); });
  await p.click('.leaflet-popup [data-open]');
  ok(await p.isVisible("#lg-body h2 >> text=Café Prueba"), "marker popup opens the place detail");
  await p.click('[data-act="back"]');
  await p.waitForFunction(() => window.__octagono.lug().map()?.getContainer().isConnected, null, { timeout: 10000 }).catch(() => {});
  await p.evaluate(() => { const m = window.__octagono.lug().map(); m.panBy([300, 300], { animate: false }); m.fire("moveend"); });
  ok(await p.isVisible(".lg-here"), "panning offers to search this area");
  await p.click('#lg-disp [data-disp="lista"]');
  ok(await p.isVisible(".lgitem >> text=Abierto"), "opening hours shown");
  await p.click('#lg-kind [data-kind="cafe"]');
  ok((await p.$$(".lgitem")).length === 1, "filter by type");
  await p.screenshot({ path: path.join(out, "10-lugares.png"), fullPage: true });
  await p.click('#lg-kind [data-kind=""]');
  await p.click('.lgitem >> text=Café Prueba');
  ok(await p.isVisible(".tags >> text=Terraza") && await p.isVisible("text=Reseñas y fotos") && await p.isVisible("text=Instagram"), "detail shows features, reviews link and social media");
  ok(await p.isVisible(".stats >> text=caminando") && await p.isVisible(".stats >> text=en coche"), "detail shows walking and driving time");
  await p.click('[data-act="back"]');
  await p.click('.lgitem >> text=Taquería La Prueba');
  ok(!(await p.$("text=Seguridad a la hora que vas")), "no safety block in the place detail");
  ok(await p.isVisible("text=5555555555"), "DENUE phone merged into the OSM place");
  await p.screenshot({ path: path.join(out, "11-lugar.png"), fullPage: true });
  await p.click('[data-act="fui"]'); await p.click('[data-star="4"]');
  await p.click('#lg-view [data-v="lista"]');
  ok(await p.isVisible(".lgitem >> text=★★★★"), "rated place appears in my list");

  // 6. camera overlay opens and closes
  await p.click("#tab-scan"); await p.click("#scan-btn");
  await p.waitForSelector("#cam:not([hidden])", { timeout: 5000 }).catch(() => {});
  ok(await p.isVisible("#cam"), "camera scanner opens");
  await p.waitForTimeout(800);
  await p.screenshot({ path: path.join(out, "4-camara.png") });
  await p.click("#cam-close");
  ok(!(await p.isVisible("#cam")), "camera scanner closes");

  // 7. settings + dark mode render
  await p.click("#open-settings");
  ok(await p.isVisible("text=Clave de la API de Claude"), "settings open");
  await p.emulateMedia({ colorScheme: "dark" });
  await openHist();
  await p.screenshot({ path: path.join(out, "5-historial-oscuro.png") });

  // 8. service worker registered
  ok(await p.evaluate(async () => !!(await navigator.serviceWorker.getRegistration())), "service worker registered");
  const wide = await p.evaluate(() => document.documentElement.scrollWidth > innerWidth);
  ok(!wide, "no horizontal scroll at phone width");
  ok(errors.length === 0, "no console errors" + (errors.length ? ": " + errors.join(" | ") : ""));
  await b.close();
})();
