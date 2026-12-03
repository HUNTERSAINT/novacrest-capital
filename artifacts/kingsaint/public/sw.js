// Novacrest Capital — minimal service worker (required for PWA installability)
const CACHE = "novacrest-v2";

self.addEventListener("install", (e) => {
  self.skipWaiting();
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))
    )
  );
  self.clients.claim();
});

self.addEventListener("fetch", (e) => {
  // Leave uploads and cross-origin requests to the browser; intercepting them
  // stops upload progress from being reported.
  if (e.request.method !== "GET" || new URL(e.request.url).origin !== self.location.origin) return;

  // Network-first: always try network, fall back to cache for navigation requests
  if (e.request.mode === "navigate") {
    e.respondWith(
      fetch(e.request).catch(() => caches.match("/index.html"))
    );
    return;
  }
  e.respondWith(fetch(e.request));
});
