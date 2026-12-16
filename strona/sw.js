// Prosty service worker: pozwala zainstalować panel jako aplikację. Zawsze pobiera świeże dane z sieci.
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", e => e.waitUntil(self.clients.claim()));
self.addEventListener("fetch", () => {});
