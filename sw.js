// Offline support.
// - App code (HTML, JS, CSS): network first with a short wait, so a published update shows up on the next
//   open; the saved copy is used when there's no connection.
// - Product, safety and alert data (db/), fonts, icons: saved copy first; they change only with a new VERSION.
// Every download skips the browser's HTTP cache, so a new version never stores stale files.
const VERSION = "octagono-1.8.2";
const SHELL = ["./", "index.html", "styles.css", "app.js", "logic.js", "ingredients.js", "despensa.js", "seguridad.js", "lugares.js", "vendor/zxing.min.js", "manifest.webmanifest",
  "fonts/anton.woff2", "fonts/worksans.woff2", "icons/icon-192.png", "icons/icon-512.png", "db/index.json", "db/cofepris.json"];
const CODE = /\.(html|js|css|webmanifest)$|\/$/;

self.addEventListener("install", e => {
  e.waitUntil(caches.open(VERSION)
    .then(c => c.addAll(SHELL.map(u => new Request(u, { cache: "reload" }))))
    .then(() => self.skipWaiting()));
});
self.addEventListener("activate", e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== VERSION).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener("fetch", e => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET" || url.origin !== location.origin) return; // live API calls go straight to the network
  e.respondWith((async () => {
    const cache = await caches.open(VERSION);
    const saved = () => cache.match(e.request, { ignoreSearch: true });
    const fromNetwork = async () => {
      const r = await fetch(e.request, { cache: "no-cache" }); // revalidates with the server (cheap when unchanged)
      if (r.ok) cache.put(e.request, r.clone());
      return r;
    };
    if (CODE.test(url.pathname) && !url.pathname.includes("/vendor/")) {
      try {
        return await Promise.race([fromNetwork(), new Promise((_, rej) => setTimeout(rej, 2500))]);
      } catch {
        return (await saved()) || (await cache.match("index.html")) || fromNetwork();
      }
    }
    const hit = await saved();
    if (hit) return hit;
    try { return await fromNetwork(); }
    catch { return (await cache.match("index.html")) || Response.error(); }
  })());
});
