const CACHE_NAME = 'bismillah-flour-mill-v58';
const ASSETS = [
  './',
  './index.html',
  './track.html',
  './styles.css',
  './firebase-config.js',
  './cloud.js',
  './chatbot.js',
  './weight-assist.js',
  './customer-qr.js',
  './manifest.json',
  './track-manifest.json',
  './icon-192.png',
  './icon-512.png'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) => cache.addAll(ASSETS))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;
  const reqUrl = new URL(event.request.url);
  if (reqUrl.origin !== self.location.origin) return;

  const isFresh = reqUrl.pathname.endsWith('.html') ||
    reqUrl.pathname.endsWith('/') ||
    reqUrl.pathname.endsWith('styles.css') ||
    reqUrl.pathname.endsWith('firebase-config.js') ||
    reqUrl.pathname.endsWith('cloud.js') ||
    reqUrl.pathname.endsWith('chatbot.js') ||
    reqUrl.pathname.endsWith('weight-assist.js') ||
    reqUrl.pathname.endsWith('customer-qr.js');

  if (isFresh) {
    event.respondWith(
      fetch(event.request)
        .then((response) => {
          if (response && response.status === 200) {
            const copy = response.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(event.request, copy));
          }
          return response;
        })
        .catch(() => caches.match(event.request))
    );
    return;
  }

  event.respondWith(
    caches.match(event.request).then((cached) => {
      const fetchPromise = fetch(event.request)
        .then((response) => {
          if (response && response.status === 200) {
            const copy = response.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(event.request, copy));
          }
          return response;
        })
        .catch(() => cached);
      return cached || fetchPromise;
    })
  );
});
