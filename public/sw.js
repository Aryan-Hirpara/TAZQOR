// TAZQOR Service Worker — Web Push + Offline Cache
// public/sw.js

const CACHE_NAME = "tazqor-v3";
const OFFLINE_URLS = ["/offline", "/manifest.webmanifest"];

// ── Install ───────────────────────────────────────────────
self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(OFFLINE_URLS))
  );
  self.skipWaiting();
});

// ── Activate ──────────────────────────────────────────────
self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    )
  );
  self.clients.claim();
});

// ── Fetch (offline fallback) ──────────────────────────────
self.addEventListener("fetch", (event) => {
  if (event.request.mode === "navigate") {
    event.respondWith(
      fetch(event.request).catch(() => caches.match("/offline"))
    );
  }
});

// ── Push ──────────────────────────────────────────────────
self.addEventListener("push", (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = { title: "TAZQOR", body: event.data ? event.data.text() : "New notification" };
  }

  const title = data.title || "TAZQOR";
  const origin = self.location.origin;
  const options = {
    body: data.body || "",
    icon: origin + "/icon-192.png",
    badge: origin + "/icon-192.png",
    image: data.image || undefined,
    tag: data.tag || ("tazqor-" + Date.now()),
    renotify: true,
    data: { url: data.url || "/dashboard" },
    actions: data.actions || [],
    vibrate: [300, 150, 300, 150, 300],
    requireInteraction: true,
    silent: false,
    timestamp: Date.now(),
  };

  event.waitUntil(self.registration.showNotification(title, options));
});

// ── Notification Click ────────────────────────────────────
self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const targetUrl = event.notification.data?.url || "/dashboard";

  event.waitUntil(
    self.clients
      .matchAll({ type: "window", includeUncontrolled: true })
      .then((clientList) => {
        for (const client of clientList) {
          if (client.url.includes(self.location.origin) && "focus" in client) {
            client.focus();
            client.navigate(targetUrl);
            return;
          }
        }
        return self.clients.openWindow(targetUrl);
      })
  );
});

