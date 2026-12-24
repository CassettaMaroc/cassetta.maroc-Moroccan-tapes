/* Cassetta Maroc offline service worker */
const VERSION = "cassetta-maroc-v1";
const SHELL_CACHE = VERSION + "-shell";
const MEDIA_CACHE = VERSION + "-media";
const SHELL = ["./", "./index.html", "./manifest.webmanifest", "./offline.js", "./icon.svg"];

self.addEventListener("install", event => {
  event.waitUntil(caches.open(SHELL_CACHE).then(cache => cache.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", event => {
  event.waitUntil(
    caches.keys().then(keys => Promise.all(keys.filter(key => key.startsWith("cassetta-maroc-") && key !== SHELL_CACHE && key !== MEDIA_CACHE).map(key => caches.delete(key)))).then(() => self.clients.claim())
  );
});

async function cacheResponse(request, response) {
  if (response && (response.ok || response.type === "opaque")) {
    try { const cache = await caches.open(MEDIA_CACHE); await cache.put(request, response.clone()); } catch (e) {}
  }
  return response;
}

self.addEventListener("fetch", event => {
  const request = event.request;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  const sameOrigin = url.origin === self.location.origin;

  if (request.mode === "navigate") {
    event.respondWith(fetch(request).then(response => {
      const copy = response.clone();
      caches.open(SHELL_CACHE).then(cache => cache.put("./", copy));
      return response;
    }).catch(() => caches.match(request).then(hit => hit || caches.match("./index.html"))));
    return;
  }

  if (!sameOrigin && url.hostname === "archive.org" && url.pathname.startsWith("/metadata/")) {
    event.respondWith(fetch(request).then(response => {
      if (response.ok) {
        const copy = response.clone();
        caches.open(MEDIA_CACHE).then(cache => cache.put(request, copy));
      }
      return response;
    }).catch(() => caches.match(request)));
    return;
  }

  if (!sameOrigin && (request.destination === "image" || request.destination === "audio" || request.destination === "video")) {
    event.respondWith(caches.open(MEDIA_CACHE).then(cache => cache.match(request, {ignoreVary:true})).then(hit => {
      if (hit) return hit;
      return fetch(request).then(response => cacheResponse(request, response));
    }).catch(() => caches.match(request)));
    return;
  }

  if (sameOrigin) {
    event.respondWith(caches.match(request).then(hit => hit || fetch(request).then(response => {
      if (response.ok) caches.open(SHELL_CACHE).then(cache => cache.put(request, response.clone()));
      return response;
    })));
  }
});

self.addEventListener("message", event => {
  const data = event.data || {};
  if (data.type !== "CACHE_MEDIA" || !data.url) return;
  const port = event.ports && event.ports[0];
  event.waitUntil((async () => {
    try {
      const url = new URL(data.url);
      if (!/^https?:$/.test(url.protocol)) throw new Error("Only HTTP(S) media can be saved.");
      const cache = await caches.open(MEDIA_CACHE);
      const request = new Request(url.href, {method:"GET", mode:"cors", credentials:"omit"});
      let response;
      try {
        response = await fetch(request);
      } catch (corsError) {
        response = await fetch(new Request(url.href, {method:"GET", mode:"no-cors"}));
      }
      if (!response.ok && response.type !== "opaque") throw new Error("Download failed (" + response.status + ").");
      await cache.put(request, response.clone());
      if (port) port.postMessage({ok:true, url:url.href, opaque:response.type === "opaque"});
    } catch (error) {
      if (port) port.postMessage({ok:false, url:data.url, error:error.message || "Download failed"});
    }
  })());
});
