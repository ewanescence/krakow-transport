const CACHE_NAME = 'krakow-transport-v12';
const APP_SHELL = [
  '/',
  '/index.html',
  '/manifest.webmanifest',
  '/css/app.css',
  '/js/app.js',
  '/js/api.js',
  '/js/i18n.js',
  '/js/map.js',
  '/js/ui.js',
  '/icons/icon.svg',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
  '/vendor/maplibre/maplibre-gl.js',
  '/vendor/maplibre/maplibre-gl.css',
  '/vendor/fonts/ibm-plex-sans-latin-400-normal.woff2',
  '/vendor/fonts/ibm-plex-sans-latin-ext-400-normal.woff2',
  '/vendor/fonts/ibm-plex-sans-latin-600-normal.woff2',
  '/vendor/fonts/ibm-plex-sans-latin-ext-600-normal.woff2',
  '/vendor/fonts/ibm-plex-sans-latin-700-normal.woff2',
  '/vendor/fonts/ibm-plex-sans-latin-ext-700-normal.woff2',
  '/vendor/fonts/ibm-plex-mono-latin-500-normal.woff2',
  '/vendor/fonts/ibm-plex-mono-latin-ext-500-normal.woff2',
  '/vendor/fonts/ibm-plex-mono-latin-700-normal.woff2',
  '/vendor/fonts/ibm-plex-mono-latin-ext-700-normal.woff2',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) =>
      cache.addAll(APP_SHELL.map((url) => new Request(url, { cache: 'reload' })))
    ).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    ).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/') || url.pathname === '/healthz') return;

  if (url.pathname.startsWith('/vendor/')) {
    event.respondWith(
      caches.match(request).then((cached) => cached || fetch(request).then((resp) => {
        if (resp.ok) {
          const copy = resp.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(request, copy));
        }
        return resp;
      }))
    );
    return;
  }

  event.respondWith(
    caches.match(request).then((cached) => {
      const fetchPromise = fetch(request, { cache: 'no-cache' }).then((resp) => {
        if (resp.ok) {
          const copy = resp.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(request, copy));
        }
        return resp;
      }).catch(() => cached || (request.mode === 'navigate' ? caches.match('/index.html') : undefined));
      return cached || fetchPromise;
    })
  );
});
