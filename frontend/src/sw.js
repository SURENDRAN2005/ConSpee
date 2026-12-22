const RUNTIME = VERSION.replace("shell", "runtime");
self.addEventListener("install", (e) =>
  e.waitUntil(caches.open(VERSION).then((cache) => cache.addAll(CORE))),
);
self.addEventListener("activate", (e) =>
  e.waitUntil(
    (async () => {
      for (const key of await caches.keys())
        if (
          ((key.startsWith("conspee-runtime-") && key !== RUNTIME) ||
            key.startsWith("conspee-shell-") ||
            /^conspee-[a-f0-9]{14}$/.test(key)) &&
          key !== VERSION
        )
          await caches.delete(key);
      await clients.claim();
    })(),
  ),
);
self.addEventListener("message", (e) => {
  if (e.data === "activate") self.skipWaiting();
  if (e.data === "pack")
    e.waitUntil(
      caches
        .open(VERSION)
        .then((cache) => cache.addAll(EXTRA))
        .then(
          () => e.ports[0].postMessage(true),
          () => e.ports[0].postMessage(false),
        ),
    );
});
self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url),
    path = url.pathname;
  if (
    url.origin !== location.origin ||
    e.request.method !== "GET" ||
    path.startsWith("/api") ||
    path === "/health"
  )
    return;
  const page =
    e.request.mode === "navigate" && !path.split("/").at(-1).includes(".");
  const ai = path.startsWith("/ai/") || path === "/voice-worker.js";
  if (!page && !ai && !CORE.includes(path) && !EXTRA.includes(path)) return;
  e.respondWith(
    (async () => {
      const cache = await caches.open(ai ? RUNTIME : VERSION);
      const key = page ? "/index.html" : path;
      const saved = await cache.match(key);
      if (saved) return saved;
      const fresh = await fetch(e.request);
      if (fresh.ok && fresh.status === 200)
        await cache.put(key, fresh.clone()).catch(() => {});
      return fresh;
    })(),
  );
});
