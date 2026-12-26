/* ===================================================================
   Zone 7 Rotaract service worker - the whole site works offline.

   Strategy
     - one runtime cache holds everything:
         · a small precache (every public page, the shared JS, club
           logos, icons - ~2.7 MB) installed once, so any page opens
           without ever having been visited
         · anything visited afterwards (media, bundles, data files)
     - navigations: network-first, falling back to the cached copy of
       that page (clean URLs match their .html file), then /offline.html
     - same-origin assets (js, css, images, fonts): stale-while-revalidate
     - never cached: non-GET, range requests (video seeking), /api/*,
       /admin* (private tool), cross-origin requests - Supabase data has
       its own cached fallback in zone7-data.js.

   Bump VERSION to invalidate every cache on the next visit.
=================================================================== */
const VERSION = "z7-v10";
const RUNTIME = VERSION + "-runtime";
const OFFLINE_URL = "/offline.html";
const PRECACHE = [
  "/", "/404.html", "/about.html", "/baneshwor.html", "/club-guides.html", "/club-tools.html", "/club.html",
  "/contact.html", "/district-3292.html", "/district-overview.html", "/flood-help.html", "/gallery.html",
  "/guides.html", "/handbook-grants.html", "/handbook-health.html", "/handbook-newclub.html",
  "/handbook-projects.html", "/handbook-twinship.html", "/handbook.html", "/join.html", "/mail.html",
  "/meetings.html", "/members.html", "/merch.html", "/ne-about.html", "/offline.html",
  "/pending-applications.html", "/project.html", "/rasuwa-flood-map.html", "/rkt-quiz.html", "/search.html",
  "/selftest.html", "/tripureswor-neo.html", "/tutorial-assembly.html", "/tutorial-blood.html",
  "/tutorial-board.html", "/tutorial-drr.html", "/tutorial-meetings.html", "/tutorial-zrr.html",
  "/tutorials-digital.html", "/tutorials-execution.html", "/tutorials-finance.html",
  "/tutorials-international.html", "/tutorials-leadership.html", "/tutorials-makeup.html",
  "/tutorials-profdev.html", "/tutorials-publicimage.html", "/tutorials-recognition.html",
  "/tutorials-sponsor.html", "/tutorials-wellbeing.html", "/tutorials.html", "/volunteers.html",
  "/zone7-data.js", "/site-nav.js", "/site-transition.js", "/z7-lazy.js", "/members-roster.js",
  "/site-index.js", "/learn-index.js", "/learn-search.js", "/learn-deep.js",
  "/media/logos/balkumari.jpg", "/media/logos/baneshwor.jpg", "/media/logos/kathmanduheight.jpg",
  "/media/logos/kathmanduwest.jpg", "/media/logos/liberty.jpg", "/media/logos/newroadcity.jpg",
  "/media/logos/rotaract-logo.png", "/media/logos/Rotaract-Simple_CMYK-C.png",
  "/media/logos/Rotaract-Simple_CMYK-Crop.png", "/media/logos/RotaryMoE-R_Black.png",
  "/media/logos/RotaryMoE-R_REV.png", "/media/logos/sankhu.jpg", "/media/logos/sukedhara.jpg",
  "/media/logos/tripureswor.jpg", "/media/logos/zone7-logo.webp",
  "/icons/zone7-icon.svg",
  "/favicon.ico", "/favicon-192.png", "/apple-touch-icon.png", "/site.webmanifest"
];
const CORE = new Set(PRECACHE.map((u) => new URL(u, self.location.origin).pathname));
const MAX_RUNTIME = 320; // entries; oldest non-core entries are dropped first

async function trim(cache) {
  const keys = await cache.keys();
  if (keys.length <= MAX_RUNTIME) return;
  const extra = keys.length - MAX_RUNTIME;
  const droppable = keys.filter((k) => !CORE.has(new URL(k.url).pathname));
  await Promise.all(droppable.slice(0, extra).map((k) => cache.delete(k)));
}

async function put(cacheName, req, res) {
  if (!res || !res.ok || res.status !== 200) return;
  const cache = await caches.open(cacheName);
  await cache.put(req, res.clone());
  if (cacheName === RUNTIME) await trim(cache);
}

/* offline navigation lookup: exact URL, clean-URL <-> .html variants, then
   the same path ignoring the query string. */
async function matchNav(req) {
  const hit = await caches.match(req);
  if (hit) return hit;
  const url = new URL(req.url);
  const p = url.pathname;
  const alts = [];
  if (p.endsWith("/")) alts.push(p + "index.html");
  else if (p.endsWith(".html")) alts.push(p.slice(0, -5));
  else alts.push(p + ".html");
  for (const alt of alts) {
    const h = await caches.match(alt);
    if (h) return h;
  }
  return caches.match(req, { ignoreSearch: true });
}

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(RUNTIME)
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
  /* Supabase public storage media (report covers, galleries) is worth keeping
     offline too; its REST API is not. */
  const sbMedia = url.hostname.endsWith(".supabase.co") && url.pathname.startsWith("/storage/v1/object/public/");
  if (url.origin !== self.location.origin && !sbMedia) return;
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
          return (await matchNav(req)) || (await caches.match(OFFLINE_URL));
        }
      })()
    );
    return;
  }
  if (priv) return;

  /* Supabase media arrives as no-cors (opaque) responses, which can't be
     stored cheaply. Refetch it in cors mode - Supabase allows it - and cache
     that readable copy under the same URL. */
  if (sbMedia) {
    event.respondWith(
      (async () => {
        const corsReq = new Request(req.url, { mode: "cors", credentials: "omit" });
        const hit = await caches.match(corsReq);
        if (hit) {
          event.waitUntil(
            fetch(corsReq)
              .then((res) => put(RUNTIME, corsReq, res))
              .catch(() => {})
          );
          return hit;
        }
        try {
          const res = await fetch(corsReq);
          await put(RUNTIME, corsReq, res);
          return res;
        } catch (err) {
          return Response.error();
        }
      })()
    );
    return;
  }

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
