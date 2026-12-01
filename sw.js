self.addEventListener('install', (e) => {
  self.skipWaiting();
});

self.addEventListener('fetch', (e) => {
  // ネットワーク優先（P2P通信を妨げないためキャッシュは最小限にする）
  e.respondWith(fetch(e.request));
});