/* __BUILD_CACHE__ is replaced by scripts/build.mjs at deploy time */
const CACHE = '__BUILD_CACHE__';
const SHELL = [
  '/',
  '/index.html',
  '/styles/app.css',
  '/scripts/app.js',
  '/manifest.webmanifest',
  '/images/logo.svg',
  '/images/tree-one.png',
  '/images/tree-two.png',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
  '/icons/icon-maskable-192.png',
  '/icons/icon-maskable-512.png',
  '/apple-touch-icon.png',
  '/icons/apple-touch-icon.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((cache) => cache.addAll(SHELL))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

function isNavigationOrHtml(request, url) {
  if (request.mode === 'navigate') return true;
  if (request.destination === 'document') return true;
  const path = url.pathname;
  if (path === '/' || path === '/index.html') return true;
  const accept = request.headers.get('Accept') || '';
  if (accept.includes('text/html')) return true;
  return false;
}

function isManifest(url) {
  return url.pathname === '/manifest.webmanifest' || url.pathname.endsWith('.webmanifest');
}

async function networkFirst(request) {
  const cache = await caches.open(CACHE);
  try {
    const response = await fetch(request);
    if (response && response.ok) {
      cache.put(request, response.clone());
    }
    return response;
  } catch {
    const cached = await cache.match(request);
    if (cached) return cached;
    // Offline fallback for navigations
    if (request.mode === 'navigate') {
      return (await cache.match('/index.html')) || (await cache.match('/'));
    }
    throw new Error('offline');
  }
}

async function cacheFirst(request, url) {
  const cached = await caches.match(request);
  const fetched = fetch(request)
    .then((response) => {
      if (
        response.ok &&
        (url.pathname.startsWith('/styles') ||
          url.pathname.startsWith('/scripts') ||
          url.pathname.startsWith('/images') ||
          url.pathname.startsWith('/icons') ||
          url.pathname === '/apple-touch-icon.png' ||
          url.pathname === '/apple-touch-icon-precomposed.png' ||
          url.pathname === '/favicon.ico')
      ) {
        const copy = response.clone();
        caches.open(CACHE).then((cache) => cache.put(request, copy));
      }
      return response;
    })
    .catch(() => cached);
  return cached || fetched;
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  // Always network for API
  if (url.pathname.startsWith('/api/')) {
    event.respondWith(fetch(request).catch(() => caches.match(request)));
    return;
  }

  // HTML navigations + web manifest: network-first so deploys/icons update on phones
  if (isNavigationOrHtml(request, url) || isManifest(url) || url.pathname === '/sw.js') {
    event.respondWith(networkFirst(request));
    return;
  }

  event.respondWith(cacheFirst(request, url));
});
