// Sprema ljusku aplikacije (stranice, stilove, skripte) da se otvara i bez interneta.
// Težine modela sprema sama biblioteka (WebLLM) u preglednik, ne ovdje.
const VERSION = "ai-studio-mobilni-6";
const SHELL = ["./", "index.html", "style.css", "themes.css", "app.js", "lib.js", "llm-worker.js", "gpu-diag.js", "web-llm.js", "manifest.webmanifest", "icon-192.png", "icon-512.png", "icon-maskable-512.png"];

self.addEventListener("install", e => {
  e.waitUntil(caches.open(VERSION).then(c => c.addAll(SHELL.map(u => new Request(u, { cache: "reload" })))).then(() => self.skipWaiting()));
});
self.addEventListener("activate", e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k.startsWith("ai-studio-mobilni-") && k !== VERSION).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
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
      return fresh;
    } catch {
      if (hit) return hit;
      if (req.mode === "navigate") { const home = await cache.match("index.html"); if (home) return home; }
      return new Response("Nema veze s internetom.", { status: 503, headers: { "Content-Type": "text/plain; charset=utf-8" } });
    }
  })());
});
