// Argus Eye offline copy. The build writes the real list of files and a version made from their contents
// (see vite.config.ts), so each build is cached whole, as one set: a page and the code it needs always match.
// A new build changes this file, so the browser installs the new set and drops the old one.
// Earlier versions cached files one at a time, which could pair an old page with code that no longer existed
// (a blank screen). Responses that are not the real file are never cached now.
const VERSION = "__VERSION__";
const FILES = __FILES__;
const CACHE = "argus-eye-" + VERSION;

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys()
      .then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET" || url.origin !== location.origin) return; // relay and chain: always live
  // Any page address is the same app: answer with this build's page, stored as "/" (the host redirects /index.html there).
  const key = e.request.mode === "navigate" ? "/" : url.pathname;
  if (!FILES.includes(key)) return; // not part of this build: let the network answer, cache nothing
  e.respondWith(caches.open(CACHE).then((c) => c.match(key)).then((hit) => hit || fetch(e.request)));
});
