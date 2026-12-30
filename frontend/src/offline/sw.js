/**
 * Keeps the app itself (and pictures the page stored) available without a network. Generic: the build fills in the
 * names and the file list (`serviceWorker()` in vite.config.ts). Data never passes through here; see store.ts.
 */
const VERSION = "__VERSION__";
// eslint-disable-next-line no-undef
const FILES = __FILES__;
const APP_PREFIX = "__NAME__-app-";
const CACHE = APP_PREFIX + VERSION;
// Filled by store.ts: files the user's content refers to, such as pictures.
const ATTACHMENT_CACHE = "__NAME__-attachments";
const ATTACHMENT_PATH = new RegExp("__ATTACHMENT_PATH__");

self.addEventListener("install", (event) => {
  event.waitUntil(
    (async () => {
      const entries = await Promise.all(
        FILES.map(async (url) => {
          const res = await fetch(url, { cache: "reload" });
          // The server answers unknown paths with index.html: never store that as a script.
          const html = (res.headers.get("content-type") ?? "").includes("text/html");
          if (!res.ok || html !== (url === "/")) throw new Error(`Cannot cache ${url}`);
          return [url, res];
        }),
      );
      const cache = await caches.open(CACHE);
      await Promise.all(entries.map(([url, res]) => cache.put(url, res)));
      // No skipWaiting: an open page still loads its own version's files on demand, so the new version waits
      // until every page is closed, or until the page asks (`update()` in store.ts).
    })(),
  );
});

self.addEventListener("message", (event) => {
  if (event.data === "activate") void self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      for (const key of await caches.keys()) if (key.startsWith(APP_PREFIX) && key !== CACHE) await caches.delete(key);
      await self.clients.claim();
    })(),
  );
});

self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== "GET" || url.origin !== self.location.origin) return;
  if (ATTACHMENT_PATH.test(url.pathname)) {
    event.respondWith(
      caches.open(ATTACHMENT_CACHE).then(async (cache) => (await cache.match(url.pathname)) ?? fetch(event.request)),
    );
    return;
  }
  const key = event.request.mode === "navigate" && !url.pathname.startsWith("/api") ? "/" : url.pathname;
  if (!FILES.includes(key)) return;
  event.respondWith(caches.open(CACHE).then(async (cache) => (await cache.match(key)) ?? fetch(event.request)));
});
