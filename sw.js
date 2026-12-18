/* ===================================================================
   Zone 7 Rotaract service worker - keeps visited pages working offline.

   Strategy
     - navigations: network-first, falling back to the cached copy of
       that page, then /offline.html
     - same-origin assets (js, css, images, fonts): stale-while-revalidate
     - never cached: non-GET, range requests (video seeking), /api/*,
       /admin* (private tool), cross-origin requests - Supabase data has
       its own cached fallback in zone7-data.js.

   Bump VERSION to invalidate every cache on the next visit.
=================================================================== */
const VERSION = "z7-v1";
const SHELL = VERSION + "-shell";
const RUNTIME = VERSION + "-runtime";
const OFFLINE_URL = "/offline.html";
const PRECACHE = ["/", OFFLINE_URL, "/favicon.ico", "/favicon-192.png", "/apple-touch-icon.png"];
const MAX_RUNTIME = 400; // entries; oldest are dropped first

async function trim(cache) {
  const keys = await cache.keys();
  if (keys.length <= MAX_RUNTIME) return;
  await Promise.all(keys.slice(0, keys.length - MAX_RUNTIME).map((k) => cache.delete(k)));
}

async function put(cacheName, req, res) {
  if (!res || !res.ok || res.status !== 200) return;
  const cache = await caches.open(cacheName);
  await cache.put(req, res.clone());
  if (cacheName === RUNTIME) await trim(cache);
}

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(SHELL)
      .then((cache) => Promise.allSettled(PRECACHE.map((url) => cache.add(url))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => !k.startsWith(VERSION)).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  if (req.headers.has("range")) return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith("/api/")) return;
  /* admin is a private tool: never cached, but still gets the offline page */
  const priv = url.pathname === "/admin" || url.pathname.startsWith("/admin/") || url.pathname.startsWith("/admin.");

  if (req.mode === "navigate") {
    event.respondWith(
      (async () => {
        try {
          const res = await fetch(req);
          if (!priv) await put(RUNTIME, req, res);
          return res;
        } catch (err) {
          if (priv) return caches.match(OFFLINE_URL);
          const hit = (await caches.match(req)) || (await caches.match(req, { ignoreSearch: true }));
          return hit || (await caches.match(OFFLINE_URL));
        }
      })()
    );
    return;
  }
  if (priv) return;

  event.respondWith(
    (async () => {
      const hit = await caches.match(req);
      if (hit) {
        event.waitUntil(
          fetch(req)
            .then((res) => put(RUNTIME, req, res))
            .catch(() => {})
        );
        return hit;
      }
      try {
        const res = await fetch(req);
        await put(RUNTIME, req, res);
        return res;
      } catch (err) {
        return Response.error();
      }
    })()
  );
});
