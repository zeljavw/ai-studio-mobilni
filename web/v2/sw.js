// Ljuska aplikacije V2: prvo mreža, a bez mreže spremljena kopija. Povećaj VERSION pri svakoj izmjeni.
const VERSION = "ai-studio-v2-3";
const SHELL = ["./", "index.html", "style.css", "app.js", "api.js", "../lib.js", "manifest.webmanifest", "icon-192.png", "icon-512.png", "vendor/pdf.min.mjs", "vendor/pdf.worker.min.mjs"];
self.addEventListener("install", e => {
  e.waitUntil(caches.open(VERSION).then(c => c.addAll(SHELL.map(u => new Request(u, { cache: "reload" })))).then(() => self.skipWaiting()));
});
self.addEventListener("activate", e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k.startsWith("ai-studio-v2-") && k !== VERSION).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener("fetch", e => {
  const req = e.request;
  if (req.method !== "GET" || new URL(req.url).origin !== location.origin) return;
  e.respondWith((async () => {
    const cache = await caches.open(VERSION);
    try {
      const fresh = await fetch(req, { cache: "no-cache" });
      if (fresh.ok && !new URL(req.url).search.includes("check=")) cache.put(req, fresh.clone());
      return fresh;
    } catch {
      return (await cache.match(req, { ignoreSearch: true })) || new Response("Nema veze s internetom.", { status: 503, headers: { "Content-Type": "text/plain; charset=utf-8" } });
    }
  })());
});
