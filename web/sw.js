// Sprema ljusku aplikacije (stranice, stilove, skripte) da se otvara i bez interneta.
// Težine modela sprema sama biblioteka (WebLLM) u preglednik, ne ovdje.
const VERSION = "ai-studio-mobilni-11";
const SHELL = ["./", "index.html", "style.css", "themes.css", "app.js", "lib.js", "llm-worker.js", "gpu-diag.js", "web-llm.js", "manifest.webmanifest", "icon-192.png", "icon-512.png", "icon-maskable-512.png"];

self.addEventListener("install", e => {
  e.waitUntil(caches.open(VERSION).then(c => c.addAll(SHELL.map(u => new Request(u, { cache: "reload" })))).then(() => self.skipWaiting()));
});
self.addEventListener("activate", e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k.startsWith("ai-studio-mobilni-") && k !== VERSION).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
// GitHub Pages ne šalje zaglavlja za višenitni rad (SharedArrayBuffer), pa ih dodajemo ovdje.
// "credentialless" ne traži posebna zaglavlja od HuggingFacea i drugih izvora modela.
function isolated(resp) {
  if (!resp || resp.type === "opaque" || resp.status === 0) return resp;
  const h = new Headers(resp.headers);
  h.set("Cross-Origin-Opener-Policy", "same-origin");
  h.set("Cross-Origin-Embedder-Policy", "credentialless");
  return new Response(resp.body, { status: resp.status, statusText: resp.statusText, headers: h });
}
self.addEventListener("fetch", e => {
  const req = e.request, url = new URL(req.url);
  if (req.method !== "GET" || url.origin !== location.origin) return;   // modeli s HuggingFacea idu mimo ovoga
  e.respondWith((async () => {
    const cache = await caches.open(VERSION);
    const hit = await cache.match(req, { ignoreSearch: true });
    // prvo mreža (da nove verzije stignu), a bez mreže spremljena kopija
    try {
      const fresh = await fetch(req, { cache: "no-cache" });
      if (fresh.ok) cache.put(req, fresh.clone());
      return isolated(fresh);
    } catch {
      if (hit) return isolated(hit);
      if (req.mode === "navigate") { const home = await cache.match("index.html"); if (home) return isolated(home); }
      return new Response("Nema veze s internetom.", { status: 503, headers: { "Content-Type": "text/plain; charset=utf-8" } });
    }
  })());
});
